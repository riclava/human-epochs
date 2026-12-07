import type { PoolClient } from 'pg'
import type { ConversationContent } from '../../contracts/conversation.js'
import type { ReviewScheduleOutcome } from '../../contracts/learning.js'
import type { ProposalReference } from '../proposals.js'
import { readReviewInvitations } from './invitations.js'

export interface ReviewScheduleTarget {
  reviewInvitationId: string
  scheduleRevision: number
  // When today's default time passed, the request means to make the review due immediately on that local day.
  immediateUntil?: Date
}

interface WaitingSchedule {
  dueAt: Date
  notifiedAt: string | null
  scheduleRevision: number
}

async function lockWaitingSchedule(db: PoolClient, userId: string, reviewInvitationId: string) {
  const { rows: [schedule] } = await db.query<WaitingSchedule>(`
    SELECT due_at AS "dueAt", notified_at::text AS "notifiedAt", schedule_revision AS "scheduleRevision"
    FROM review_invitations
    WHERE user_id = $1 AND id = $2 AND scheduled AND question_request_id IS NULL AND NOT cancelled
    FOR UPDATE
  `, [userId, reviewInvitationId])
  if (!schedule || !(await readReviewInvitations(db, userId, [reviewInvitationId])).length) return null
  return schedule
}

async function writeSchedule(db: PoolClient, userId: string, reviewInvitationId: string, dueAt: Date, notifiedAt: string | null) {
  await db.query(`
    UPDATE review_invitations SET due_at = $3, notified_at = $4, schedule_revision = schedule_revision + 1
    WHERE user_id = $1 AND id = $2
  `, [userId, reviewInvitationId, dueAt, notifiedAt])
}

// Only the schedule the reply was based on can move. The reply and the receipt commit together.
export async function applyReviewSchedule(
  db: PoolClient, userId: string, requestId: string, blocks: ConversationContent, now: Date, expected?: ReviewScheduleTarget,
) {
  const block = blocks.find(item => item.kind === 'review_schedule')
  if (!block || !expected || block.reviewInvitationId !== expected.reviewInvitationId) return
  let dueAt = new Date(block.dueAt)
  if (!(dueAt > now)) {
    if (!(dueAt <= now && expected.immediateUntil && expected.immediateUntil > now)) return
    dueAt = now
  }
  const { reviewInvitationId } = block
  const before = await lockWaitingSchedule(db, userId, reviewInvitationId)
  if (!before || before.scheduleRevision !== expected.scheduleRevision) return
  const moved = before.dueAt.getTime() !== dueAt.getTime()
  const { rowCount } = await db.query(`
    INSERT INTO review_reschedules
      (user_id, block_id, request_id, review_invitation_id, before_at, due_at, before_notified_at, schedule_revision)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (user_id, block_id) DO NOTHING
  `, [userId, block.id, requestId, reviewInvitationId, before.dueAt, dueAt, before.notifiedAt, before.scheduleRevision + Number(moved)])
  if (rowCount && moved) await writeSchedule(db, userId, reviewInvitationId, dueAt, null)
}

interface ReviewReschedule {
  reviewInvitationId: string
  scheduleRevision: number
  beforeAt: Date
  dueAt: Date
  beforeNotifiedAt: string | null
  undoneAt: Date | null
}

export async function undoReviewSchedule(db: PoolClient, userId: string, proposal: ProposalReference, now: Date) {
  const { rows: [receipt] } = await db.query<ReviewReschedule>(`
    SELECT review_invitation_id AS "reviewInvitationId", schedule_revision AS "scheduleRevision",
      before_at AS "beforeAt", due_at AS "dueAt", before_notified_at::text AS "beforeNotifiedAt", undone_at AS "undoneAt"
    FROM review_reschedules WHERE user_id = $1 AND request_id = $2 AND block_id = $3 FOR UPDATE
  `, [userId, proposal.requestId, proposal.blockId])
  if (!receipt) return 'missing'
  const { reviewInvitationId } = receipt
  if (receipt.undoneAt) return { reviewInvitationId }
  const current = await lockWaitingSchedule(db, userId, reviewInvitationId)
  if (!current || current.scheduleRevision !== receipt.scheduleRevision || current.dueAt.getTime() !== receipt.dueAt.getTime()
    || receipt.beforeAt.getTime() === receipt.dueAt.getTime()) return 'reschedule_changed'
  await writeSchedule(db, userId, reviewInvitationId, receipt.beforeAt, receipt.beforeNotifiedAt)
  await db.query('UPDATE review_reschedules SET undone_at = $3 WHERE user_id = $1 AND block_id = $2', [userId, proposal.blockId, now])
  return { reviewInvitationId }
}

export async function readReviewScheduleOutcomes(db: PoolClient, userId: string, blockIds: string[]): Promise<Record<string, ReviewScheduleOutcome>> {
  if (!blockIds.length) return {}
  const { rows } = await db.query<{
    blockId: string; reviewInvitationId: string; beforeAt: Date; dueAt: Date; undoneAt: Date | null; undoable: boolean
  }>(`
    SELECT s.block_id AS "blockId", s.review_invitation_id AS "reviewInvitationId", s.before_at AS "beforeAt",
      s.due_at AS "dueAt", s.undone_at AS "undoneAt",
      (s.undone_at IS NULL AND s.before_at <> s.due_at AND r.due_at = s.due_at AND r.schedule_revision = s.schedule_revision
        AND r.scheduled AND r.question_request_id IS NULL AND NOT r.cancelled) AS undoable
    FROM review_reschedules s JOIN review_invitations r ON r.user_id = s.user_id AND r.id = s.review_invitation_id
    WHERE s.user_id = $1 AND s.block_id = ANY($2::uuid[])
  `, [userId, blockIds])
  const undoableIds = [...new Set(rows.filter(row => row.undoable).map(row => row.reviewInvitationId))]
  const available = new Set((await readReviewInvitations(db, userId, undoableIds)).map(row => row.reviewInvitationId))
  const outcomes: Record<string, ReviewScheduleOutcome> = Object.fromEntries(blockIds.map(id => [id, { status: 'unavailable' }]))
  for (const row of rows) {
    if (row.undoneAt) outcomes[row.blockId] = { status: 'undone', dueAt: row.beforeAt.toISOString(), undoable: false }
    else if (row.beforeAt.getTime() === row.dueAt.getTime()) outcomes[row.blockId] = { status: 'unchanged', dueAt: row.dueAt.toISOString(), undoable: false }
    else outcomes[row.blockId] = { status: 'moved', dueAt: row.dueAt.toISOString(), undoable: row.undoable && available.has(row.reviewInvitationId) }
  }
  return outcomes
}
