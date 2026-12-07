import type { Pool, PoolClient } from 'pg'
import {
  activeLearningGoalLimit, learningGoalCommandSchema, learningGoalLimit, type IndependentReviewAnswer, type LearningGoal,
  type LearningGoalActivity, type LearningGoalCommand, type LearningGoalList,
} from '../../contracts/learning-goal.js'
import type { ObjectDefinition } from '../definition.js'
import { readProposal } from '../proposals.js'
import { conversationReviewAvailable } from '../reviews/conversation-evidence.js'
import { reviewProposalSourceAvailable, type SavedSource } from '../reviews/invitations.js'
import type { ReviewProposal } from '../reviews/proposal.js'

export type GoalRefusal = 'conflict' | 'missing' | 'limit' | 'invalid_proposal'

export async function readLearningGoals(db: Pool | PoolClient, userId: string): Promise<LearningGoalList> {
  const { rows } = await db.query<Omit<LearningGoal, 'activity'> & { updatedAt: Date }>(`
    SELECT id, revision, title, motivation, progress, status, proposal_block_id AS "proposalBlockId", updated_at AS "updatedAt"
    FROM learning_goals WHERE user_id = $1
    ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, updated_at DESC, id
  `, [userId])
  const activity = await readGoalActivity(db, userId)
  return { goals: rows.map(row => ({ ...row, updatedAt: row.updatedAt.toISOString(), activity: activity(row.id) })) }
}

// Every goal title, in any status, so the Agent does not propose a goal the user already has.
export async function readGoalTitles(db: Pool | PoolClient, userId: string) {
  const { rows } = await db.query<{ title: string }>('SELECT title FROM learning_goals WHERE user_id = $1', [userId])
  return rows.map(row => row.title)
}

type ConversationRow = { goalId: string; id: string; title: string; updatedAt: Date; reviewDue: boolean }
type ReviewRow = { goalId: string; topics: number; due: number; latestResult: LearningGoalActivity['latestResult'] }

type IndependentAnswerRow = Omit<IndependentReviewAnswer, 'answeredAt' | 'sourceLabel'> & {
  goalId: string; answeredAt: Date; proposal: ReviewProposal; originRequestId: string; discussionVersion: string | null; sources?: SavedSource[]
}

async function readIndependentAnswers(db: Pool | PoolClient, userId: string) {
  const { rows } = await db.query<IndependentAnswerRow>(`
    SELECT c.goal_id AS "goalId", answer.conversation_id AS "conversationId", a.request_id AS "requestId",
      a.note, a.answered_at AS "answeredAt", r.proposal, r.origin_request_id AS "originRequestId",
      origin.material_context->>'discussionVersion' AS "discussionVersion", origin.material_context->'sources' AS sources
    FROM review_attempts a
    JOIN review_invitations r ON r.user_id = a.user_id AND r.id = a.review_invitation_id
    JOIN conversation_turns origin ON origin.user_id = r.user_id AND origin.request_id = r.origin_request_id
    JOIN conversations c ON c.user_id = origin.user_id AND c.id = origin.conversation_id
    JOIN conversation_turns evidence ON evidence.user_id = r.user_id AND evidence.request_id = r.id
    JOIN conversation_turns answer ON answer.user_id = a.user_id AND answer.request_id = a.request_id AND answer.review_invitation_id = r.id
    WHERE a.user_id = $1 AND c.goal_id IS NOT NULL AND a.outcome = 'recalled' AND r.hint_claimed_at IS NULL AND NOT r.cancelled
      AND origin.status = 'complete' AND evidence.status = 'complete' AND answer.status = 'complete' AND answer.kind = 'user'
      AND NOT origin.reply_blocks @> '[{"kind":"unavailable"}]' AND NOT answer.reply_blocks @> '[{"kind":"unavailable"}]'
      AND NOT coalesce(evidence.reply_blocks @> '[{"kind":"unavailable"}]', false)
      AND ${conversationReviewAvailable}
    ORDER BY a.answered_at DESC, answer.position DESC
  `, [userId])
  const latest = new Map<string, IndependentReviewAnswer>()
  for (const { goalId, answeredAt, conversationId, note, requestId, proposal, originRequestId, discussionVersion, sources } of rows) {
    if (latest.has(goalId) || !reviewProposalSourceAvailable(originRequestId, discussionVersion, sources, proposal)) continue
    latest.set(goalId, { answeredAt: answeredAt.toISOString(), conversationId, note, requestId,
      sourceLabel: proposal.source.label, topic: proposal.topic })
  }
  return latest
}

// Conversations, review counts and answers under each goal, read for the whole list.
async function readGoalActivity(db: Pool | PoolClient, userId: string) {
  const { rows: conversations } = await db.query<ConversationRow>(`
    SELECT c.goal_id AS "goalId", c.id, c.title, c.updated_at AS "updatedAt", EXISTS (
      SELECT 1 FROM review_invitations r JOIN conversation_turns o ON o.user_id = r.user_id AND o.request_id = r.origin_request_id
      WHERE r.user_id = c.user_id AND o.conversation_id = c.id AND r.scheduled AND r.question_request_id IS NULL AND NOT r.cancelled
        AND r.due_at <= clock_timestamp()
        AND NOT EXISTS (SELECT 1 FROM review_topic_stops s WHERE s.user_id = r.user_id AND s.origin_request_id = r.origin_request_id)
    ) AS "reviewDue"
    FROM conversations c WHERE c.user_id = $1 AND c.goal_id IS NOT NULL ORDER BY c.updated_at DESC, c.id
  `, [userId])
  const { rows: reviews } = await db.query<ReviewRow>(`
    SELECT c.goal_id AS "goalId", count(DISTINCT r.origin_request_id)::int AS topics,
      count(*) FILTER (WHERE r.scheduled AND r.question_request_id IS NULL AND NOT r.cancelled AND r.due_at <= clock_timestamp()
        AND NOT EXISTS (SELECT 1 FROM review_topic_stops s WHERE s.user_id = r.user_id AND s.origin_request_id = r.origin_request_id))::int AS due,
      (SELECT a.outcome FROM review_attempts a JOIN review_invitations ri ON ri.user_id = a.user_id AND ri.id = a.review_invitation_id
        JOIN conversation_turns ro ON ro.user_id = ri.user_id AND ro.request_id = ri.origin_request_id
        JOIN conversations rc ON rc.user_id = ro.user_id AND rc.id = ro.conversation_id
        WHERE a.user_id = $1 AND rc.goal_id = c.goal_id ORDER BY a.answered_at DESC LIMIT 1) AS "latestResult"
    FROM review_invitations r
    JOIN conversation_turns o ON o.user_id = r.user_id AND o.request_id = r.origin_request_id
    JOIN conversations c ON c.user_id = o.user_id AND c.id = o.conversation_id AND c.goal_id IS NOT NULL
    WHERE r.user_id = $1 GROUP BY c.goal_id
  `, [userId])
  const latestIndependentAnswers = await readIndependentAnswers(db, userId)
  return (goalId: string): LearningGoalActivity => {
    const owned = conversations.filter(row => row.goalId === goalId)
    const review = reviews.find(row => row.goalId === goalId)
    return {
      conversationCount: owned.length,
      conversations: owned.slice(0, 3).map(row => ({ id: row.id, title: row.title, updatedAt: row.updatedAt.toISOString(), reviewDue: row.reviewDue })),
      reviewTopics: review?.topics ?? 0, dueReviews: review?.due ?? 0, latestResult: review?.latestResult ?? null,
      latestIndependentAnswer: latestIndependentAnswers.get(goalId) ?? null,
    }
  }
}

// The active goal of the conversation a turn is in, which the Agent may propose new progress for.
export async function readConversationGoal(db: Pool | PoolClient, userId: string, requestId: string) {
  const { rows: [goal] } = await db.query<Pick<LearningGoal, 'id' | 'title' | 'motivation' | 'progress'>>(`
    SELECT g.id, g.title, g.motivation, g.progress FROM conversation_turns t
    JOIN conversations c ON c.user_id = t.user_id AND c.id = t.conversation_id
    JOIN learning_goals g ON g.user_id = c.user_id AND g.id = c.goal_id AND g.status = 'active'
    WHERE t.user_id = $1 AND t.request_id = $2
  `, [userId, requestId])
  return goal
}

// The goals an online conversation reads as background.
export async function readActiveGoals(db: Pool | PoolClient, userId: string) {
  const { rows } = await db.query<Pick<LearningGoal, 'title' | 'motivation' | 'progress'>>(`
    SELECT title, motivation, progress FROM learning_goals WHERE user_id = $1 AND status = 'active'
    ORDER BY updated_at DESC, id LIMIT ${activeLearningGoalLimit}
  `, [userId])
  return rows
}

async function counts(db: PoolClient, userId: string, excluding: string | null) {
  const { rows: [row] } = await db.query<{ total: number; active: number }>(`
    SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'active')::int AS active
    FROM learning_goals WHERE user_id = $1 AND ($2::uuid IS NULL OR id <> $2)
  `, [userId, excluding])
  return row!
}

async function create(db: PoolClient, userId: string, command: Extract<LearningGoalCommand, { operation: 'create' }>): Promise<GoalRefusal | null> {
  const { total, active } = await counts(db, userId, null)
  if (total >= learningGoalLimit || (command.status === 'active' && active >= activeLearningGoalLimit)) return 'limit'
  if (command.proposal && !await readProposal(db, userId, 'goal_proposal', command.proposal)) return 'invalid_proposal'
  const inserted = await db.query(`
    INSERT INTO learning_goals (user_id, id, title, motivation, progress, status, proposal_request_id, proposal_block_id)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING
  `, [userId, command.commandId, command.title, command.motivation, command.progress, command.status,
    command.proposal?.requestId ?? null, command.proposal?.blockId ?? null])
  if (!inserted.rowCount) return 'conflict'
  // The conversation the proposal came from joins the new goal unless it already belongs to one.
  if (command.proposal) await db.query(`
    UPDATE conversations c SET goal_id = $3 FROM conversation_turns t
    WHERE c.user_id = $1 AND c.goal_id IS NULL AND t.user_id = c.user_id AND t.conversation_id = c.id AND t.request_id = $2
  `, [userId, command.proposal.requestId, command.commandId])
  return null
}

async function change(db: PoolClient, userId: string, command: Exclude<LearningGoalCommand, { operation: 'create' }>): Promise<GoalRefusal | null> {
  const { rows: [current] } = await db.query<{ revision: number }>(
    'SELECT revision FROM learning_goals WHERE user_id = $1 AND id = $2', [userId, command.id])
  if (!current) return 'missing'
  if (current.revision !== command.expectedRevision) return 'conflict'
  if (command.operation === 'delete') {
    // The conversations stay; they only stop belonging to the goal.
    await db.query('UPDATE conversations SET goal_id = NULL WHERE user_id = $1 AND goal_id = $2', [userId, command.id])
    await db.query('DELETE FROM learning_goals WHERE user_id = $1 AND id = $2', [userId, command.id])
    return null
  }
  if (command.status === 'active' && (await counts(db, userId, command.id)).active >= activeLearningGoalLimit) return 'limit'
  await db.query(`
    UPDATE learning_goals SET title = $3, motivation = $4, progress = $5, status = $6, revision = revision + 1,
      updated_at = clock_timestamp()
    WHERE user_id = $1 AND id = $2
  `, [userId, command.id, command.title, command.motivation, command.progress, command.status])
  return null
}

export const goalObject: ObjectDefinition<'goal', GoalRefusal> = {
  type: 'goal',
  schema: learningGoalCommandSchema,
  invalid: '请检查目标的标题和说明。',
  refusals: {
    conflict: [409, '这个目标已在别处修改。请刷新后再试。'],
    missing: [404, '找不到这个目标。请刷新目标列表。'],
    limit: [409, `最多保存 ${learningGoalLimit} 个目标，同时进行中的最多 ${activeLearningGoalLimit} 个。请先暂停或完成一个。`],
    invalid_proposal: [400, '找不到这条提议。请刷新对话后再试。'],
  },
  read: (db, userId) => readLearningGoals(db, userId),
  async execute(db, userId, command) {
    const refusal = command.operation === 'create' ? await create(db, userId, command) : await change(db, userId, command)
    return refusal ?? { objectId: command.operation === 'create' ? command.commandId : command.id, result: null }
  },
}
