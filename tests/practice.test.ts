import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createApp } from '../src/app/create-app.js'
import type { ConversationSnapshot } from '../src/contracts/conversation.js'
import type { LearningRecord } from '../src/contracts/learning.js'
import type { MaterialPrompt } from '../src/runtime/model.js'
import type { PracticeEvidence } from '../src/runtime/practice.js'
import { readConversationTurn } from './fixtures/conversation-stream.js'
import { login, useTestDatabase } from './fixtures/test-database.js'
import { createTestUser, removeTestUser } from './fixtures/users.js'

const pool = useTestDatabase()
const notes = { label: '校准笔记', text: '传感器预热五分钟后，才可以开始校准。' }
const question = '什么时候可以开始校准？'
const hint = '留意原文里「才」前面写的条件。'
const variant = '开机两分钟后能校准吗？为什么？'

test('a cited reply opens one practice across devices, reveals the hint on request, and schedules the variant only on confirmation', async t => {
  const user = await createTestUser(pool)
  t.after(() => removeTestUser(pool, user.id))
  let practiceCalls = 0
  const server = createApp(pool, async ({ messages, system }) => {
    if (system.startsWith('根据用户提供的原文出一道练习题')) {
      const evidence: PracticeEvidence = JSON.parse(messages[0]!.content!)
      assert.equal(evidence.source.text, notes.text)
      assert.equal(evidence.discussionQuestion, '解释这条校准规则')
      return { kind: 'text', text: JSON.stringify({ topic: '校准条件', question, answer: '预热后才能校准。', hint,
        sourceId: evidence.source.id, quote: ++practiceCalls === 1 ? '捏造的引文。' : notes.text, afterDays: 2 }) }
    }
    const prompt: MaterialPrompt = JSON.parse(messages[0]!.content!)
    const source = prompt.sources[0]!
    const block = { kind: 'text', text: '预热五分钟后才可以校准。', citations: [{ sourceId: source.id, quote: notes.text }] }
    if (!prompt.review) return { kind: 'text', text: JSON.stringify({ blocks: [block] }) }
    assert.equal(prompt.review.hintUsed, true)
    return { kind: 'text', text: JSON.stringify({ blocks: [block], reviewAnswered: true,
      reviewOutcome: { result: 'recalled', note: '你说对了预热条件。' },
      review: { topic: '校准条件', question: variant, answer: '不能，预热要满五分钟。', afterDays: 2,
        sourceId: source.id, quote: notes.text } }) }
  })
  t.after(() => server.close())
  const desktop = await login(server, user.email)
  const phone = await login(server, user.email)
  const other = await login(server, 'bob@example.test')
  const conversationId = randomUUID()
  const address = '/api/conversations/' + conversationId
  const send = async (cookie: string, messageText: string, fields: object) => {
    const response = await server.inject({ method: 'POST', url: '/api/conversation', headers: { cookie },
      payload: { conversationId, requestId: randomUUID(), messageText, ...fields } })
    assert.equal(response.statusCode, 200, response.payload)
    return readConversationTurn(response.payload, String(response.headers['content-type']))
  }
  const snapshot = async (cookie: string) => (await server.inject({ url: address, headers: { cookie } })).json<ConversationSnapshot>()
  const start = (cookie: string, commandId: string, originRequestId: string) => server.inject({ method: 'POST', url: address + '/practice',
    headers: { cookie }, payload: { commandId, originRequestId } })
  const review = (cookie: string, operation: string, reviewInvitationId: string, commandId = randomUUID()) => server.inject({
    method: 'POST', url: '/api/reviews/commands', headers: { cookie }, payload: { operation, commandId, reviewInvitationId },
  })

  const origin = await send(desktop, '解释这条校准规则', { materialSelection: { excerpt: notes } })
  assert.equal(origin.canStartPractice, true)
  const commandId = randomUUID()
  assert.equal((await start(other, commandId, origin.requestId)).statusCode, 404)
  assert.equal((await start(desktop, commandId, origin.requestId)).statusCode, 503, 'a fabricated citation cannot start an exercise')
  assert.equal((await snapshot(desktop)).turns.length, 1)
  const opened = await Promise.all([start(desktop, commandId, origin.requestId), start(phone, randomUUID(), origin.requestId)])
  for (const reply of opened) assert.equal(reply.statusCode, 200, reply.payload)
  const { questionRequestId } = opened[0]!.json()
  assert.deepEqual(opened[1]!.json(), { questionRequestId })
  const calls = practiceCalls
  assert.deepEqual((await start(phone, commandId, origin.requestId)).json(), { questionRequestId })
  assert.equal(practiceCalls, calls, 'a replay uses the saved receipt before calling the model')
  const before = (await snapshot(phone)).turns
  assert.equal(before.length, 2)
  const turn = before.at(-1)!
  assert.ok(turn.kind === 'review_question')
  assert.equal(turn.requestId, questionRequestId)
  assert.deepEqual(turn.hint, {})
  assert.ok(!JSON.stringify(before).includes(hint))

  const invitationId = turn.reviewInvitationId!
  const claimId = randomUUID()
  const claims = await Promise.all([review(desktop, 'request_hint', invitationId, claimId), review(phone, 'request_hint', invitationId, claimId)])
  for (const claim of claims) {
    assert.equal(claim.statusCode, 200, claim.payload)
    assert.ok(!claim.payload.includes(hint), 'receipt does not duplicate source text')
  }
  const resumed = (await snapshot(phone)).turns.at(-1)!
  assert.ok(resumed.kind === 'review_question')
  assert.deepEqual(resumed.hint, { text: hint })

  const feedback = await send(phone, '预热五分钟以后', { reviewInvitationId: invitationId })
  const followup = feedback.practiceFollowup!
  assert.deepEqual(followup, { reviewInvitationId: feedback.requestId, scheduled: false })
  async function record() {
    return (await server.inject({ url: '/api/reviews', headers: { cookie: desktop } })).json<LearningRecord>().topics[0]!
  }
  assert.equal((await record()).nextReviewAt, null)
  assert.equal((await record()).attempts[0]!.result, 'partial', 'an answer after a hint is not independent recall')
  const scheduled = await review(desktop, 'schedule_followup', followup.reviewInvitationId)
  assert.equal(scheduled.statusCode, 200, scheduled.payload)
  assert.equal((await record()).nextReviewInvitationId, followup.reviewInvitationId)
  assert.deepEqual((await snapshot(phone)).turns.at(-1), { ...feedback, practiceFollowup: { ...followup, scheduled: true } })

  const materialId = origin.materialContext!.sources[0]!.id.replace('material:', '')
  const deleted = await server.inject({ method: 'POST', url: '/api/materials/commands', headers: { cookie: desktop },
    payload: { operation: 'delete', materialId, commandId: randomUUID() } })
  assert.equal(deleted.statusCode, 200, deleted.payload)
  const retired = await snapshot(phone)
  assert.ok(!JSON.stringify(retired).includes(hint))
  assert.ok(!JSON.stringify(retired).includes(question))
  assert.equal((await start(desktop, randomUUID(), origin.requestId)).statusCode, 404)
  const exported = await server.inject({ url: '/api/account/export', headers: { cookie: desktop } })
  assert.ok(!exported.payload.includes(question))
  assert.ok(!exported.payload.includes(hint))
})
