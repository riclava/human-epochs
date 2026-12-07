import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createApp } from '../src/app/create-app.js'
import type { ConversationSnapshot, SendConversationCommand } from '../src/contracts/conversation.js'
import type { LearningRecord } from '../src/contracts/learning.js'
import { readConversationTurn } from './fixtures/conversation-stream.js'
import { login, useTestDatabase } from './fixtures/test-database.js'
import { createTestUser, removeTestUser } from './fixtures/users.js'

const pool = useTestDatabase()
const replies = {
  '先聊聊温度的影响': '温度变化会让读数暂时漂移。',
  '什么时候校准？': '传感器需要先预热五分钟，然后才能校准。',
  '还要记录什么？': '应记录环境温度，以便比较测量结果。',
  '另一段会话讨论什么？': '这是另一段会话的私有标记。',
}
const first = {
  topic: '校准条件', question: '校准前需要预热多久？', knowledgePoint: '预热时长',
  answer: '预热五分钟', hint: '回想校准前的等待时间。',
  practice: { type: 'single_choice', options: ['五分钟', '十分钟'] }, correctChoices: [1],
}
const next = {
  topic: '校准记录', question: '记录哪些信息有助于对照测量结果？', knowledgePoint: '校准记录信息',
  answer: '环境温度和读数', hint: '从环境和测量两个方面想。',
  practice: { type: 'multiple_choice', options: ['环境温度', '设备颜色', '读数'] }, correctChoices: [1, 3],
}
const judgment = {
  topic: '校准前后的读数', question: '温度变化后，读数会立即稳定。', knowledgePoint: '短暂漂移',
  answer: '错误，读数会暂时漂移。', hint: '考虑刚刚发生变化的时刻。',
  practice: { type: 'true_false', options: ['正确', '错误'] }, correctChoices: [2],
}
const fill = {
  topic: '材料用语', question: '读数的短暂偏离在讨论里称为____。', knowledgePoint: '读数偏离的名称',
  answer: '漂移', hint: '找出表示缓慢偏离的词。', practice: { type: 'fill_blank' },
}
const short = {
  topic: '记录与比较', question: '为什么拿到读数时要记录测量条件？', knowledgePoint: '记录条件的用途',
  answer: '便于比较不同测量结果。', hint: '想想两次测量的差别。', practice: { type: 'short_answer' },
}
const variant = { topic: first.topic, question: '三分钟后能校准吗？为什么？', answer: '不能，预热需满五分钟。', afterDays: 2 }

type PracticeInput = {
  origin: { question: string; reply: string }
  history: { requestId: string; question?: string; reply?: string }[]
  previousQuestions: { question: string; knowledgePoint?: string }[]
  feedback?: string
}
const jsonReply = (value: object) => ({ kind: 'text' as const, text: JSON.stringify(value) })

function practiceApi(server: ReturnType<typeof createApp>, cookie: string, conversationId: string) {
  const address = '/api/conversations/' + conversationId
  const headers = { cookie }
  return {
    async send(messageText: string, fields: Partial<SendConversationCommand> = {}) {
      const response = await server.inject({ method: 'POST', url: '/api/conversation', headers,
        payload: { conversationId, requestId: randomUUID(), messageText, ...fields } })
      assert.equal(response.statusCode, 200, response.payload)
      return readConversationTurn(response.payload, String(response.headers['content-type']))
    },
    snapshot: async () => (await server.inject({ url: address, headers })).json<ConversationSnapshot>(),
    start: (originRequestId: string, commandId = randomUUID(), previousQuestionRequestId?: string) => server.inject({
      method: 'POST', url: address + '/practice', headers, payload: { commandId, originRequestId, previousQuestionRequestId },
    }),
    review: (operation: string, reviewInvitationId: string, commandId = randomUUID()) => server.inject({
      method: 'POST', url: '/api/reviews/commands', headers, payload: { operation, commandId, reviewInvitationId },
    }),
    learning: async () => (await server.inject({ url: '/api/reviews', headers })).json<LearningRecord>(),
  }
}

function latestQuestion(snapshot: ConversationSnapshot) {
  const question = snapshot.turns.at(-1)
  assert.ok(question?.kind === 'review_question')
  return question
}

test('a reply starts a private conversation practice, shares hint and feedback across devices, and confirms scheduling', async t => {
  const user = await createTestUser(pool)
  t.after(() => removeTestUser(pool, user.id))
  const generatedFrom: PracticeInput[] = []
  const server = createApp(pool, async ({ messages, system }) => {
    if (system.startsWith('根据用户提供的对话出一道练习题')) {
      generatedFrom.push(JSON.parse(messages[0]!.content!))
      return jsonReply(first)
    }
    if (system.startsWith('根据对话中的练习题评阅这次作答')) {
      return jsonReply({ feedback: '你选对了预热时间。', result: 'forgotten', note: '校准前需要预热五分钟。', variant })
    }
    return { kind: 'text', text: replies[messages.at(-1)!.content as keyof typeof replies] }
  })
  t.after(() => server.close())
  const [desktop, phone, other] = await Promise.all([
    login(server, user.email), login(server, user.email), login(server, 'bob@example.test'),
  ])
  const conversationId = randomUUID()
  const desktopApi = practiceApi(server, desktop, conversationId)
  const phoneApi = practiceApi(server, phone, conversationId)
  const earlier = await desktopApi.send('先聊聊温度的影响')
  const origin = await desktopApi.send('什么时候校准？')
  const later = await desktopApi.send('还要记录什么？')
  await practiceApi(server, desktop, randomUUID()).send('另一段会话讨论什么？')
  assert.equal(origin.canStartPractice, true)
  assert.equal((await practiceApi(server, other, conversationId).start(origin.requestId)).statusCode, 404)
  assert.equal((await practiceApi(server, desktop, randomUUID()).start(origin.requestId)).statusCode, 404)

  const commandId = randomUUID()
  const opened = await Promise.all([desktopApi.start(origin.requestId, commandId), phoneApi.start(origin.requestId)])
  for (const response of opened) assert.equal(response.statusCode, 200, response.payload)
  const { questionRequestId } = opened[0]!.json()
  assert.deepEqual(opened[1]!.json(), { questionRequestId })
  assert.equal((await phoneApi.snapshot()).turns.length, 4)
  assert.deepEqual(generatedFrom[0]?.origin, { question: origin.messageText, reply: replies['什么时候校准？'] })
  assert.ok(generatedFrom[0]?.history.some(item => item.requestId === earlier.requestId && item.reply === replies['先聊聊温度的影响']))
  assert.ok(generatedFrom[0]?.history.some(item => item.requestId === later.requestId && item.reply === replies['还要记录什么？']))
  assert.ok(!JSON.stringify(generatedFrom).includes('这是另一段会话的私有标记。'))

  const calls = generatedFrom.length
  assert.deepEqual((await phoneApi.start(origin.requestId, commandId)).json(), { questionRequestId })
  assert.equal(generatedFrom.length, calls)
  const question = latestQuestion(await phoneApi.snapshot())
  assert.deepEqual(question.practice, first.practice)
  assert.deepEqual(question.hint, {})
  assert.ok(!JSON.stringify(question).includes(first.hint))
  assert.ok(!JSON.stringify(question).includes('correctChoices'))

  const invitationId = question.reviewInvitationId!
  const invalid = await server.inject({ method: 'POST', url: '/api/conversation', headers: { cookie: phone },
    payload: { conversationId, requestId: randomUUID(), messageText: '1,2', reviewInvitationId: invitationId } })
  assert.equal(invalid.statusCode, 409)
  assert.equal(latestQuestion(await phoneApi.snapshot()).requestId, questionRequestId)
  const claimId = randomUUID()
  const claims = await Promise.all([
    desktopApi.review('request_hint', invitationId, claimId),
    phoneApi.review('request_hint', invitationId, claimId),
  ])
  for (const claim of claims) {
    assert.equal(claim.statusCode, 200, claim.payload)
    assert.ok(!claim.payload.includes(first.hint))
  }
  assert.deepEqual(latestQuestion(await phoneApi.snapshot()).hint, { text: first.hint })

  const feedback = await phoneApi.send('1', { reviewInvitationId: invitationId })
  assert.ok(feedback.messageText.includes(first.practice.options[0]!))
  assert.equal(feedback.practiceChoiceText, '1')
  const replayedFeedback = await desktopApi.send('1', { requestId: feedback.requestId, reviewInvitationId: invitationId })
  assert.equal(replayedFeedback.messageText, feedback.messageText)
  assert.deepEqual(feedback.practiceNext, { originRequestId: origin.requestId, previousQuestionRequestId: questionRequestId })
  const followup = feedback.practiceFollowup!
  assert.deepEqual(followup, { reviewInvitationId: feedback.requestId, scheduled: false })
  const learning = (await desktopApi.learning()).topics[0]!
  assert.equal(learning.nextReviewAt, null)
  assert.equal(learning.attempts[0]!.result, 'partial')

  assert.equal((await desktopApi.review('schedule_followup', followup.reviewInvitationId)).statusCode, 200)
  assert.equal((await desktopApi.learning()).topics[0]!.nextReviewInvitationId, followup.reviewInvitationId)
  const recorded = (await phoneApi.snapshot()).turns.at(-1)
  assert.ok(recorded?.kind === 'user')
  assert.deepEqual(recorded.practiceFollowup, { ...followup, scheduled: true })
})

test('next question deduplicates normalized wording and knowledge points, including across devices and skipped questions', async t => {
  const user = await createTestUser(pool)
  t.after(() => removeTestUser(pool, user.id))
  const attempts: PracticeInput[] = []
  const server = createApp(pool, async ({ messages, system }) => {
    if (!system.startsWith('根据用户提供的对话出一道练习题')) return { kind: 'text', text: replies['什么时候校准？'] }
    const input: PracticeInput = JSON.parse(messages[0]!.content!)
    attempts.push(input)
    const count = input.previousQuestions.length
    if (count === 0) return jsonReply(first)
    if (count === 1) return jsonReply(input.feedback ? next : {
      ...first, question: '校准前，需要预热多久？', knowledgePoint: '暖机持续时间',
    })
    if (count === 2) return jsonReply(input.feedback ? judgment : {
      ...judgment, question: '校准前，五分钟和十分钟哪个正确？', knowledgePoint: first.knowledgePoint,
    })
    return jsonReply(count === 3 ? fill : short)
  })
  t.after(() => server.close())
  const [desktop, phone] = await Promise.all([login(server, user.email), login(server, user.email)])
  const conversationId = randomUUID()
  const desktopApi = practiceApi(server, desktop, conversationId)
  const phoneApi = practiceApi(server, phone, conversationId)
  const origin = await desktopApi.send('什么时候校准？')
  assert.equal((await desktopApi.start(origin.requestId)).statusCode, 200)
  const firstTurn = latestQuestion(await phoneApi.snapshot())
  assert.deepEqual(firstTurn.practiceNext, { originRequestId: origin.requestId, previousQuestionRequestId: firstTurn.requestId })

  const continued = await Promise.all([
    desktopApi.start(origin.requestId, randomUUID(), firstTurn.requestId),
    phoneApi.start(origin.requestId, randomUUID(), firstTurn.requestId),
  ])
  for (const response of continued) assert.equal(response.statusCode, 200, response.payload)
  assert.deepEqual(continued[0]!.json(), continued[1]!.json())
  assert.equal((await phoneApi.snapshot()).turns.length, 3)
  let current = latestQuestion(await phoneApi.snapshot())
  assert.deepEqual(current.practice, next.practice)
  assert.ok(attempts.some(input => input.feedback && input.previousQuestions.some(item => item.question === first.question)))

  for (const expected of [judgment, fill, short]) {
    const response = await desktopApi.start(origin.requestId, randomUUID(), current.requestId)
    assert.equal(response.statusCode, 200, response.payload)
    current = latestQuestion(await phoneApi.snapshot())
    assert.deepEqual(current.practice, expected.practice)
    assert.ok(current.questionBlocks.some(block => block.kind === 'text' && block.text === expected.question))
  }
  const lastAttempt = attempts.at(-1)!
  assert.deepEqual(new Set(lastAttempt.previousQuestions.map(item => item.knowledgePoint)),
    new Set([first, next, judgment, fill].map(item => item.knowledgePoint)))
  assert.ok(!JSON.stringify(lastAttempt).includes(first.hint))
  const exhausted = await desktopApi.start(origin.requestId, randomUUID(), current.requestId)
  assert.equal(exhausted.statusCode, 503)
  assert.equal(latestQuestion(await phoneApi.snapshot()).requestId, current.requestId)
  assert.equal((await desktopApi.learning()).topics[0]?.attempts.length ?? 0, 0)
})

test('deleting material discussed earlier retires practice based on its published explanation', async t => {
  const user = await createTestUser(pool)
  t.after(() => removeTestUser(pool, user.id))
  const notes = { label: '校准笔记', text: '传感器预热五分钟后，才可以开始校准。' }
  const server = createApp(pool, async ({ format, messages, system }) => {
    if (system.startsWith('根据用户提供的对话出一道练习题')) {
      const input: PracticeInput = JSON.parse(messages[0]!.content!)
      assert.ok(input.history.some(item => item.reply === notes.text))
      return jsonReply(first)
    }
    if (format === 'json') {
      const { sources } = JSON.parse(messages[0]!.content!)
      return jsonReply({ blocks: [{ kind: 'text', text: notes.text, citations: [{ sourceId: sources[0].id, quote: notes.text }] }] })
    }
    return { kind: 'text', text: replies['什么时候校准？'] }
  })
  t.after(() => server.close())
  const cookie = await login(server, user.email)
  const api = practiceApi(server, cookie, randomUUID())
  const materialTurn = await api.send('请讲解这份校准笔记', { materialSelection: { excerpt: notes } })
  const origin = await api.send('什么时候校准？')
  assert.equal((await api.start(origin.requestId)).statusCode, 200)
  const question = latestQuestion(await api.snapshot())
  assert.equal((await api.review('request_hint', question.reviewInvitationId!)).statusCode, 200)

  const materialId = materialTurn.materialContext!.sources[0]!.id.replace('material:', '')
  const deletion = await server.inject({ method: 'POST', url: '/api/materials/commands', headers: { cookie },
    payload: { operation: 'delete', materialId, commandId: randomUUID() } })
  assert.equal(deletion.statusCode, 200, deletion.payload)
  const retired = await api.snapshot()
  const retiredQuestion = latestQuestion(retired)
  assert.equal(retiredQuestion.practice, undefined)
  assert.equal(retiredQuestion.practiceNext, undefined)
  assert.ok(!JSON.stringify(retired).includes(first.question))
  assert.ok(!JSON.stringify(retired).includes(first.hint))
  const exported = await server.inject({ url: '/api/account/export', headers: { cookie } })
  assert.equal(exported.statusCode, 200, exported.payload)
  assert.ok(!exported.payload.includes(first.question))
  assert.ok(!exported.payload.includes(first.hint))
})
