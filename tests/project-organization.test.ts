import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createApp } from '../src/app/create-app.js'
import type { ConversationList, ConversationSnapshot, SendConversationCommand } from '../src/contracts/conversation.js'
import type { CommandResponse } from '../src/contracts/objects.js'
import type { ProjectList } from '../src/contracts/project.js'
import type { SearchResponse } from '../src/contracts/search.js'
import type { MaterialPrompt } from '../src/runtime/model.js'
import { readConversationTurn } from './fixtures/conversation-stream.js'
import { login, useTestDatabase } from './fixtures/test-database.js'
import { createTestUser, removeTestUser } from './fixtures/users.js'

const pool = useTestDatabase()

function client(server: ReturnType<typeof createApp>, cookie: string) {
  const get = (url: string) => server.inject({ url, headers: { cookie } })
  const post = (url: string, payload: object) => server.inject({ method: 'POST', url, headers: { cookie }, payload })
  const project = (input: object) => post('/api/projects/commands', input)
  return {
    get,
    post,
    project,
    async createLocation(name: string, parentId: string | null = null) {
      const commandId = randomUUID()
      const response = await project({ operation: 'create', commandId, parentId, name })
      assert.equal(response.statusCode, 200, response.payload)
      assert.deepEqual(response.json<CommandResponse<'project'>>().view.locations.find(location => location.id === commandId),
        { id: commandId, name, parentId })
      return commandId
    },
    send: (input: SendConversationCommand) => post('/api/conversation', input),
    move: (conversationId: string, locationId: string | null, commandId = randomUUID()) =>
      post('/api/conversations/commands', { operation: 'set_location', commandId, conversationId, locationId }),
    snapshot: async (conversationId: string) => (await get('/api/conversations/' + conversationId)).json<ConversationSnapshot>(),
    scoped: async (locationId: string) => (await get(`/api/projects/${locationId}/conversations`)).json<ConversationList>().conversations,
    search: async (q: string) => (await get('/api/conversation-search?q=' + encodeURIComponent(q))).json<SearchResponse>(),
  }
}

test('projects organize conversations, receipts, and search independently of goals and the model', { timeout: 15_000 }, async t => {
  const user = await createTestUser(pool)
  t.after(() => removeTestUser(pool, user.id))
  const contexts: string[] = []
  const server = createApp(pool, async input => {
    contexts.push(JSON.stringify(input.messages))
    return { kind: 'text', text: '好的。' }
  })
  t.after(() => server.close())
  const desktop = client(server, await login(server, user.email))
  const phone = client(server, await login(server, user.email))
  const root = await desktop.createLocation('准备日本旅行')
  const branch = await desktop.createLocation('口语训练', root)
  const folder = await desktop.createLocation('餐厅练习', branch)
  const goalId = randomUUID()
  assert.equal((await desktop.post('/api/learning-goals/commands', {
    operation: 'create', commandId: goalId, title: '会用日语点餐', motivation: '', progress: '', status: 'active',
  })).statusCode, 200)

  const first = { requestId: randomUUID(), conversationId: randomUUID(), locationId: folder, goalId, messageText: '怎么问有没有素食？' }
  const answer = await desktop.send(first)
  assert.equal(answer.statusCode, 200, answer.payload)
  await readConversationTurn(answer.payload, String(answer.headers['content-type']))
  const peer = { requestId: randomUUID(), conversationId: randomUUID(), locationId: folder, messageText: '怎么用日语问过敏原？' }
  assert.equal((await phone.send(peer)).statusCode, 200)
  assert.equal(contexts.length, 2)
  assert.ok(!contexts[1]?.includes(first.messageText), 'the second conversation has its own history')
  assert.ok(contexts.every(context => !['准备日本旅行', '口语训练', '餐厅练习'].some(name => context.includes(name))))
  const placed = await phone.snapshot(first.conversationId)
  assert.deepEqual({ locationId: placed.locationId, goalId: placed.goalId }, { locationId: folder, goalId })
  assert.deepEqual((await phone.scoped(folder)).map(item => item.conversationId), [peer.conversationId, first.conversationId])
  assert.deepEqual(await phone.scoped(branch), [], 'only the current directory is returned')
  assert.deepEqual((await phone.search('素食')).results[0]?.locationPath, ['准备日本旅行', '口语训练', '餐厅练习'])

  const renamed = await desktop.project({ commandId: randomUUID(), operation: 'rename', locationId: folder, name: '点餐' })
  assert.equal(renamed.statusCode, 200, renamed.payload)
  assert.deepEqual((await phone.search('素食')).results[0]?.locationPath, ['准备日本旅行', '口语训练', '点餐'])
  const moveId = randomUUID()
  assert.equal((await phone.move(first.conversationId, root, moveId)).statusCode, 200)
  assert.equal((await desktop.move(first.conversationId, null)).statusCode, 200)
  const repeatedMove = await phone.move(first.conversationId, root, moveId)
  assert.equal(repeatedMove.statusCode, 200)
  assert.equal(repeatedMove.json<CommandResponse<'conversation'>>().view.conversations.find(item => item.conversationId === first.conversationId)?.locationId, null)
  assert.equal((await desktop.send(first)).statusCode, 200, 'a late resend keeps the saved turn')
  assert.equal((await phone.send({ ...first, requestId: randomUUID(), locationId: root, messageText: '怎么问可以不放肉吗？' })).statusCode, 200)
  const snapshot = await phone.snapshot(first.conversationId)
  assert.deepEqual([snapshot.locationId, snapshot.goalId, snapshot.turns.length], [null, goalId, 2])
  assert.deepEqual((await desktop.search('素食')).results[0]?.locationPath, [])
})

test('deleting locations preserves conversations and project ownership protects draft attachments', { timeout: 15_000 }, async t => {
  const user = await createTestUser(pool)
  t.after(() => removeTestUser(pool, user.id))
  const server = createApp(pool, null)
  t.after(() => server.close())
  const owner = client(server, await login(server, user.email))
  const other = client(server, await login(server, 'bob@example.test'))
  const create = { operation: 'create', commandId: randomUUID(), parentId: null, name: '课程学习' }
  const root = create.commandId
  assert.equal((await owner.project(create)).statusCode, 200)
  const folder = await owner.createLocation('课堂笔记', root)
  const nested = await owner.createLocation('自己练习', folder)
  const foreign = await other.createLocation('别人的项目')
  const first = { conversationId: randomUUID(), requestId: randomUUID(), messageText: '怎么看锋面？' }
  const second = { conversationId: randomUUID(), requestId: randomUUID(), messageText: '怎么看高压区？' }

  assert.equal((await owner.get(`/api/projects/${foreign}/conversations`)).statusCode, 404)
  assert.equal((await other.project({ operation: 'create', commandId: randomUUID(), parentId: folder, name: '越权目录' })).statusCode, 404)
  const refused = await owner.send({ ...first, locationId: foreign, materialSelection: { excerpt: { label: '待发送材料', text: '这份材料尚未保存。' } } })
  assert.equal(refused.statusCode, 404)
  assert.equal(refused.json().reason, 'invalid_location')
  assert.equal((await owner.snapshot(first.conversationId)).title, null)
  assert.equal((await pool.query('SELECT 1 FROM materials WHERE user_id = $1 AND id = $2', [user.id, first.requestId])).rowCount, 0)
  assert.equal((await owner.send({ ...first, locationId: folder })).statusCode, 200, 'the unreceived draft can choose an available directory')
  assert.equal((await owner.send({ ...second, locationId: nested })).statusCode, 200)
  assert.equal((await owner.move(first.conversationId, foreign)).statusCode, 404)
  assert.equal((await other.move(first.conversationId, foreign)).statusCode, 404)

  const removeFolder = { operation: 'delete', commandId: randomUUID(), locationId: folder }
  assert.equal((await owner.project(removeFolder)).statusCode, 200)
  assert.equal((await owner.project(removeFolder)).statusCode, 200, 'deleting twice with the same command uses its receipt')
  const list = (await owner.get('/api/projects')).json<ProjectList>().locations
  assert.deepEqual(list.find(item => item.id === nested), { id: nested, name: '自己练习', parentId: root })
  assert.equal((await owner.snapshot(first.conversationId)).locationId, root)
  assert.equal((await owner.snapshot(second.conversationId)).locationId, nested)
  assert.deepEqual((await owner.search('高压')).results[0]?.locationPath, ['课程学习', '自己练习'])

  assert.equal((await owner.project({ operation: 'delete', commandId: randomUUID(), locationId: root })).statusCode, 200)
  const replay = await owner.project(create)
  assert.equal(replay.statusCode, 200, replay.payload)
  assert.deepEqual(replay.json<CommandResponse<'project'>>().view.locations, [], 'replaying creation cannot resurrect the project')
  for (const command of [first, second]) {
    const snapshot = await owner.snapshot(command.conversationId)
    assert.equal(snapshot.locationId, null)
    assert.equal(snapshot.turns[0]?.requestId, command.requestId)
  }
})

test('accepting a review as the first turn places the conversation and replays even after its folder is removed', { timeout: 15_000 }, async t => {
  const user = await createTestUser(pool)
  t.after(() => removeTestUser(pool, user.id))
  let time = Date.parse('2026-11-28T08:00:00Z')
  const quote = '冷锋过境以后一般会降温'
  const server = createApp(pool, async ({ messages }) => {
    const prompt: MaterialPrompt = JSON.parse(String(messages.at(-1)!.content))
    const sourceId = prompt.sources[0]!.id
    return { kind: 'text', text: JSON.stringify({
      blocks: [{ kind: 'text', text: '可以从原文确认气温变化。', citations: [{ sourceId, quote }] }],
      review: { topic: '冷锋', question: '冷锋过境后气温一般怎样？', answer: '下降。', afterDays: 1, sourceId, quote },
    }) }
  }, undefined, undefined, { reviewNow: () => new Date(time) })
  t.after(() => server.close())
  const owner = client(server, await login(server, user.email))
  const phone = client(server, await login(server, user.email))
  const project = await owner.createLocation('气象练习')
  const folder = await owner.createLocation('待做复习', project)
  const sourceConversation = randomUUID()

  async function makeDue(conversationId: string) {
    const response = await owner.send({ conversationId, requestId: randomUUID(), locationId: project, messageText: '聊聊冷锋',
      materialSelection: { excerpt: { label: '气象笔记', text: `${quote}，还可能出现降水。` } } })
    assert.equal(response.statusCode, 200, response.payload)
    await readConversationTurn(response.payload, String(response.headers['content-type']))
    time += 25 * 3_600_000
  }

  await makeDue(sourceConversation)
  const draft = randomUUID()
  const reviewInvitationId = (await owner.snapshot(draft)).reviewInvitation!.reviewInvitationId
  const accept = { operation: 'accept', commandId: randomUUID(), conversationId: draft, reviewInvitationId, locationId: folder }
  const review = (payload: object, device = owner) => device.post('/api/reviews/commands', payload)
  const refused = await review({ ...accept, locationId: randomUUID() })
  assert.equal(refused.statusCode, 404)
  assert.equal(refused.json().reason, 'invalid_location')
  const refusedDraft = await phone.snapshot(draft)
  assert.equal(refusedDraft.reviewInvitation?.reviewInvitationId, reviewInvitationId)
  assert.equal(refusedDraft.title, null)
  assert.equal((await review({ ...accept, operation: 'start_review' })).statusCode, 400)

  const started = await review(accept)
  assert.equal(started.statusCode, 200, started.payload)
  assert.deepEqual(started.json<CommandResponse<'review'>>().result, { questionRequestId: accept.commandId, conversationId: draft })
  assert.equal((await phone.snapshot(draft)).locationId, folder)
  assert.equal((await owner.project({ operation: 'delete', commandId: randomUUID(), locationId: folder })).statusCode, 200)
  for (const command of [accept, { ...accept, commandId: randomUUID(), conversationId: randomUUID() }]) {
    const replay = await review(command, phone)
    assert.equal(replay.statusCode, 200, replay.payload)
    assert.deepEqual(replay.json<CommandResponse<'review'>>().result, started.json<CommandResponse<'review'>>().result)
  }
  const promoted = await phone.snapshot(draft)
  assert.equal(promoted.locationId, project)
  assert.deepEqual(promoted.turns.map(({ requestId, kind }) => [requestId, kind]), [[accept.commandId, 'review_question']])

  await makeDue(randomUUID())
  const second = (await phone.snapshot(sourceConversation)).reviewInvitation!.reviewInvitationId
  assert.equal((await review({ ...accept, commandId: randomUUID(), conversationId: sourceConversation, reviewInvitationId: second })).statusCode, 200)
  assert.equal((await phone.snapshot(sourceConversation)).locationId, project, 'accepting in a saved conversation keeps its location')
})
