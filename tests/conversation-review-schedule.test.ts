import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { createApp } from '../src/app/create-app.js'
import type { ConversationSnapshot } from '../src/contracts/conversation.js'
import type { MaterialPrompt, ModelClient } from '../src/runtime/model.js'
import { readConversationTurn } from './fixtures/conversation-stream.js'
import { login, useTestDatabase } from './fixtures/test-database.js'
import { createTestUser, removeTestUser } from './fixtures/users.js'

const pool = useTestDatabase()
const quote = '气温会下降。'
const date = (dateText: string, review = 1, topicText?: string) =>
  '```review_schedule\n' + JSON.stringify({ dateText, review, topicText }) + '\n```'

async function setup(t: TestContext, reply: (question: string) => string | Promise<string>) {
  const user = await createTestUser(pool)
  t.after(() => removeTestUser(pool, user.id))
  let now = new Date('2026-12-06T17:00:00Z')
  const inputs: string[] = []
  const model: ModelClient = async ({ messages, format }) => {
    const question = messages.at(-1)!.content
    assert.ok(typeof question === 'string')
    if (format === 'text') {
      inputs.push(messages.map(message => message.content).join('\n'))
      return { kind: 'text', text: await reply(question) }
    }
    const prompt: MaterialPrompt = JSON.parse(question)
    const sourceId = prompt.sources[0]!.id
    const topic = prompt.question.replace('会怎样？', '')
    return { kind: 'text', text: JSON.stringify({
      blocks: [{ kind: 'text', text: quote, citations: [{ sourceId, quote }] }],
      review: { topic, question: '气温怎么变？', answer: '会下降。', afterDays: 3, sourceId, quote },
    }) }
  }
  const server = createApp(pool, model, undefined, undefined, { reviewNow: () => now })
  t.after(() => server.close())
  const cookie = await login(server, user.email)
  const secondCookie = await login(server, user.email)
  const post = (url: string, payload: object, as = cookie) => server.inject({ method: 'POST', url, payload, headers: { cookie: as } })
  const send = async (messageText: string, conversationId: string, extra: object = {}) => {
    const response = await post('/api/conversation', { conversationId, requestId: randomUUID(), messageText, timeZone: 'Asia/Singapore', ...extra })
    assert.equal(response.statusCode, 200, response.body)
    return readConversationTurn(response.payload, String(response.headers['content-type']))
  }
  const schedule = (topic: string, conversationId: string) => send(`${topic}会怎样？`, conversationId,
    { materialSelection: { excerpt: { label: `${topic}笔记`, text: quote } } })
  const snapshot = async (conversationId: string) => (await server.inject({ url: '/api/conversations/' + conversationId,
    headers: { cookie: secondCookie } })).json<ConversationSnapshot>()
  const dueAt = async (id: string) => (await pool.query<{ dueAt: Date }>(
    'SELECT due_at AS "dueAt" FROM review_invitations WHERE user_id = $1 AND id = $2', [user.id, id],
  )).rows[0]?.dueAt.toISOString()
  return { send, schedule, snapshot, dueAt, post, inputs, secondCookie, setNow: (time: string) => { now = new Date(time) } }
}

test('only a clear date and target cause a move, and another session can undo it', async t => {
  const activity = await setup(t, question => {
    if (question.includes('星期五') || question.includes('假如')) return date('星期五')
    if (question.includes('往后推两天')) return date('往后推两天', 1, '冷锋')
    if (question.includes('周五')) return date(question.includes('下午三点') ? '周五下午三点' : question.includes('周五15:30') ? '周五15:30' : '周五', 1, '暖锋')
    return '你想改到哪一天？\n\n' + date('明天')
  })
  const conversationId = randomUUID()
  const cold = await activity.schedule('冷锋', randomUUID())
  const original = await activity.dueAt(cold.requestId)
  assert.ok(original)

  for (const question of ['复习往后推几天吧', '假如把复习移到星期五会怎样？', '天气预报说星期五有雨。']) {
    const response = await activity.send(question, conversationId)
    assert.ok(response.replyBlocks?.every(block => block.kind !== 'review_schedule'), question)
    assert.equal(await activity.dueAt(cold.requestId), original)
  }
  assert.doesNotMatch(activity.inputs.at(-1)!, /"reviewSchedule"/u)

  const delta = await activity.send('把冷锋的复习往后推两天。', conversationId)
  const deltaBlock = delta.replyBlocks!.find(block => block.kind === 'review_schedule')!
  assert.equal(await activity.dueAt(cold.requestId), '2026-12-11T17:00:00.000Z')
  const undoDelta = { operation: 'undo_reschedule', proposal: { requestId: delta.requestId, blockId: deltaBlock.id }, commandId: randomUUID() }
  assert.equal((await activity.post('/api/reviews/commands', undoDelta)).statusCode, 200)
  assert.equal(await activity.dueAt(cold.requestId), original)

  const warm = await activity.schedule('暖锋', randomUUID())
  const warmBefore = await activity.dueAt(warm.requestId)
  assert.ok(warmBefore)
  assert.ok((await activity.send('把复习改到周五。', conversationId)).replyBlocks?.every(block => block.kind !== 'review_schedule'))
  const moved = await activity.send('把暖锋的复习改到周五下午三点。', conversationId)
  const move = moved.replyBlocks!.find(block => block.kind === 'review_schedule')!
  assert.equal(move.reviewInvitationId, warm.requestId)
  assert.equal(await activity.dueAt(cold.requestId), original)
  assert.equal(await activity.dueAt(warm.requestId), '2026-12-11T07:00:00.000Z')
  assert.deepEqual((await activity.snapshot(conversationId)).reviewScheduleOutcomes[move.id], {
    status: 'moved', dueAt: '2026-12-11T07:00:00.000Z', undoable: true,
  })
  const undo = { operation: 'undo_reschedule', proposal: { requestId: moved.requestId, blockId: move.id }, commandId: randomUUID() }
  for (let i = 0; i < 2; i++) assert.equal((await activity.post('/api/reviews/commands', undo, activity.secondCookie)).statusCode, 200)
  assert.equal(await activity.dueAt(warm.requestId), warmBefore)
  assert.deepEqual((await activity.snapshot(conversationId)).reviewScheduleOutcomes[move.id], { status: 'undone', dueAt: warmBefore, undoable: false })
  await activity.send('把暖锋复习改到周五15:30。', conversationId)
  assert.equal(await activity.dueAt(warm.requestId), '2026-12-11T07:30:00.000Z')
})

test('a retry preserves its original local day and cannot move a replacement review', async t => {
  let fail = false
  const activity = await setup(t, () => {
    if (fail) throw new Error('Temporary model error')
    return date('明天')
  })
  const originId = randomUUID()
  const conversationId = randomUUID()
  const original = await activity.schedule('冷锋', originId)
  const first = { requestId: randomUUID() }
  fail = true
  assert.equal((await activity.send('把复习改到明天。', conversationId, first)).status, 'retryable')
  fail = false
  activity.setNow('2026-12-07T04:00:00Z')
  assert.equal((await activity.send('把复习改到明天。', conversationId, { ...first, timeZone: 'America/Los_Angeles' })).status, 'complete')
  assert.equal(await activity.dueAt(original.requestId), '2026-12-08T01:00:00.000Z')

  const second = { requestId: randomUUID() }
  fail = true
  assert.equal((await activity.send('把复习改到明天。', conversationId, second)).status, 'retryable')
  assert.equal((await activity.post('/api/conversations/commands', { operation: 'delete', conversationId: originId, commandId: randomUUID() })).statusCode, 200)
  const replacement = await activity.schedule('暖锋', randomUUID())
  const before = await activity.dueAt(replacement.requestId)
  fail = false
  const retried = await activity.send('把复习改到明天。', conversationId, second)
  assert.equal(retried.status, 'complete')
  assert.ok(retried.replyBlocks?.every(block => block.kind !== 'review_schedule'))
  assert.equal(await activity.dueAt(replacement.requestId), before)
})
