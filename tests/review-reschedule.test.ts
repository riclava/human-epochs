import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { ConversationContent } from '../src/contracts/conversation.js'
import type { ReviewCommand } from '../src/contracts/learning.js'
import { publishedDiscussions } from '../src/courses/catalog.js'
import { lockUser, runCommand } from '../src/objects/commands.js'
import { conversationObject } from '../src/objects/conversations/conversations.js'
import { readPendingReviews } from '../src/objects/reviews/invitations.js'
import { applyReviewSchedule, readReviewScheduleOutcomes, type ReviewScheduleTarget } from '../src/objects/reviews/reschedule.js'
import { reviewObject } from '../src/objects/reviews/reviews.js'
import { inTransaction } from '../src/storage/transaction.js'
import { useTestDatabase } from './fixtures/test-database.js'
import { createTestUser, removeTestUser } from './fixtures/users.js'

const pool = useTestDatabase()
const date = (day: number) => new Date(Date.UTC(2026, 3, day, 9))

test('a review move and its undo keep a single receipt and preserve the prior reminder state', async t => {
  const user = await createTestUser(pool)
  t.after(() => removeTestUser(pool, user.id))
  const conversationId = randomUUID()
  const scheduleConversationId = randomUUID()
  const reviewId = randomUUID()
  const discussion = publishedDiscussions[0]!
  const source = discussion.sources[0]!
  const oldDueAt = date(3)
  const now = () => date(4)
  const context = { discussionVersion: discussion.discussionVersion, sources: discussion.sources }
  const proposal = { topic: discussion.title, source, quote: source.text, question: discussion.question, answer: '不能。' }

  await pool.query(`INSERT INTO conversations (user_id, id, title) VALUES ($1, $2, $3), ($1, $4, '复习安排')`,
    [user.id, conversationId, discussion.title, scheduleConversationId])
  await pool.query(`
    INSERT INTO conversation_turns (user_id, conversation_id, request_id, message_text, reply_blocks, status, published_at, material_context, material_selection)
    VALUES ($1, $2, $3, $4, '[{"kind":"text","text":"可以复习。"}]', 'complete', $5, $6, '{}')
  `, [user.id, conversationId, reviewId, discussion.question, date(1), context])
  await pool.query(`
    INSERT INTO review_invitations (user_id, id, origin_request_id, due_at, notified_at, proposal) VALUES ($1, $2, $2, $3, $3, $4)
  `, [user.id, reviewId, oldDueAt, proposal])

  const target = () => inTransaction(pool, async db => (await readPendingReviews(db, user.id))[0]!)
  const state = async () => (await pool.query<{ due_at: Date; notified_at: Date | null; schedule_revision: number }>(`
    SELECT due_at, notified_at, schedule_revision FROM review_invitations WHERE user_id = $1 AND id = $2
  `, [user.id, reviewId])).rows[0]!
  const acknowledgement = { kind: 'text', id: randomUUID(), text: '好的。' } as const
  const publish = (dueAt: Date, expected: ReviewScheduleTarget) => inTransaction(pool, async db => {
    await lockUser(db, user.id)
    const requestId = randomUUID()
    const blockId = randomUUID()
    const blocks: ConversationContent = [acknowledgement, {
      kind: 'review_schedule', id: blockId, reviewInvitationId: reviewId, topic: proposal.topic, dueAt: dueAt.toISOString(),
    }]
    await db.query(`
      INSERT INTO conversation_turns (user_id, conversation_id, request_id, message_text, reply_blocks, status, published_at)
      VALUES ($1, $2, $3, '改一下复习时间', $4, 'complete', $5)
    `, [user.id, scheduleConversationId, requestId, JSON.stringify(blocks), now()])
    await applyReviewSchedule(db, user.id, requestId, blocks, now(), expected)
    await applyReviewSchedule(db, user.id, requestId, blocks, now(), expected)
    return { requestId, blockId }
  })
  const outcomes = (...ids: string[]) => inTransaction(pool, db => readReviewScheduleOutcomes(db, user.id, ids))
  const undo = (command: ReviewCommand, userId = user.id) => runCommand(pool, userId, 'review', command, {
    execute: db => reviewObject.execute(db, userId, command, { now }), view: db => reviewObject.read(db, userId, { now }),
  })

  const firstSchedule = await target()
  const first = await publish(date(6), firstSchedule)
  assert.deepEqual(await state(), { due_at: date(6), notified_at: null, schedule_revision: 1 }, 'a move rearms the reminder and replay does not change it again')
  assert.deepEqual((await outcomes(first.blockId))[first.blockId], { status: 'moved', dueAt: date(6).toISOString(), undoable: true })
  const unchanged = await publish(date(6), await target())
  assert.deepEqual((await outcomes(unchanged.blockId, first.blockId)), {
    [unchanged.blockId]: { status: 'unchanged', dueAt: date(6).toISOString(), undoable: false },
    [first.blockId]: { status: 'moved', dueAt: date(6).toISOString(), undoable: true },
  }, 'requesting the same due time does not supersede the preceding change')

  const late = await publish(date(7), firstSchedule)
  assert.deepEqual((await outcomes(late.blockId))[late.blockId], { status: 'unavailable' }, 'an older reply cannot replace the newly published date')

  const firstUndo = { operation: 'undo_reschedule' as const, commandId: randomUUID(), proposal: first }
  assert.deepEqual(await undo(firstUndo, randomUUID()), { kind: 'refused', reason: 'missing' }, 'the receipt is scoped to the owner')
  assert.deepEqual(await undo({ ...firstUndo, proposal: { ...first, requestId: late.requestId } }), { kind: 'refused', reason: 'missing' })
  assert.equal((await undo(firstUndo)).kind, 'done')
  assert.equal((await undo(firstUndo)).kind, 'done', 'the same command can be retried')
  assert.deepEqual(await state(), { due_at: oldDueAt, notified_at: oldDueAt, schedule_revision: 2 })
  assert.deepEqual((await outcomes(first.blockId))[first.blockId], { status: 'undone', dueAt: oldDueAt.toISOString(), undoable: false })

  const second = await publish(date(6), await target())
  await publish(date(7), await target())
  await publish(date(6), await target())
  assert.equal((await state()).schedule_revision, 5)
  assert.deepEqual((await outcomes(second.blockId))[second.blockId], { status: 'moved', dueAt: date(6).toISOString(), undoable: false })
  assert.deepEqual(await undo({ operation: 'undo_reschedule', commandId: randomUUID(), proposal: second }),
    { kind: 'refused', reason: 'reschedule_changed' }, 'returning to an earlier date does not reactivate its undo')

  const expired = await publish(date(3), { ...await target(), immediateUntil: now() })
  assert.deepEqual((await outcomes(expired.blockId))[expired.blockId], { status: 'unavailable' }, 'today requests expire with the local day')
  const immediate = await publish(date(3), { ...await target(), immediateUntil: date(5) })
  assert.deepEqual(await state(), { due_at: now(), notified_at: null, schedule_revision: 6 })
  assert.deepEqual((await outcomes(immediate.blockId))[immediate.blockId], { status: 'moved', dueAt: now().toISOString(), undoable: true })

  const deletion = { operation: 'delete' as const, commandId: randomUUID(), conversationId }
  const deleted = await runCommand(pool, user.id, 'conversation', deletion, {
    execute: db => conversationObject.execute(db, user.id, deletion, { now }), view: db => conversationObject.read(db, user.id, { now }),
  })
  assert.equal(deleted.kind, 'done')
  for (const { requestId, blockId } of [late, immediate]) {
    const { rows: [turn] } = await pool.query<{ reply_blocks: ConversationContent }>(`
      SELECT reply_blocks FROM conversation_turns WHERE user_id = $1 AND request_id = $2
    `, [user.id, requestId])
    assert.deepEqual(turn?.reply_blocks, [acknowledgement, { kind: 'unavailable', id: blockId }],
      'deleting the review source removes the topic from schedule cards in other conversations, even without a receipt')
  }
  assert.deepEqual(await undo({ operation: 'undo_reschedule', commandId: randomUUID(), proposal: immediate }),
    { kind: 'refused', reason: 'missing' }, 'deleting the review also removes its undo receipt')
})
