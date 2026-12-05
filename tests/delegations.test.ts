import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createApp } from '../src/app/create-app.js'
import { processNextDelegatedReminder } from '../src/objects/delegations/actions.js'
import { processNextMemoryExtraction } from '../src/objects/memories/extraction.js'
import { defaultAgentSettings } from '../src/contracts/agent-settings.js'
import type { ConversationSnapshot, ConversationTurn } from '../src/contracts/conversation.js'
import type { DelegationView } from '../src/contracts/delegation.js'
import type { LearningGoalList } from '../src/contracts/learning-goal.js'
import type { ModelClient } from '../src/runtime/model.js'
import { createTestUser, removeTestUser } from './fixtures/activity.js'
import { readConversationTurn } from './fixtures/conversation-stream.js'
import { login, useTestDatabase } from './fixtures/test-database.js'

const pool = useTestDatabase()
const fenced = (kind: string, value: object) => '好的。\n\n```' + kind + '\n' + JSON.stringify(value) + '\n```'
const blocksOf = (turn: ConversationTurn) => turn.kind === 'user' ? turn.replyBlocks ?? [] : []

test('a progress grant updates the goal within its period and count, and each update can be undone', { timeout: 20_000 }, async t => {
  const user = await createTestUser(pool)
  t.after(() => removeTestUser(pool, user.id))
  let reply = '好的。'
  const model: ModelClient = async () => ({ kind: 'text', text: reply })
  const server = createApp(pool, model)
  t.after(() => server.close())
  const cookie = await login(server, user.email)
  const conversationId = randomUUID()
  const goalId = randomUUID()
  const send = async (text: string, asReply: string) => {
    reply = asReply
    const response = await server.inject({ method: 'POST', url: '/api/conversation', headers: { cookie },
      payload: { conversationId, requestId: randomUUID(), messageText: text, goalId } })
    return readConversationTurn(response.payload, String(response.headers['content-type']))
  }
  const run = (payload: object, asCookie = cookie) => server.inject({ method: 'POST', url: '/api/delegations/commands',
    headers: { cookie: asCookie }, payload: { commandId: randomUUID(), ...payload } })
  const view = async () => (await server.inject({ url: '/api/delegations', headers: { cookie } })).json<DelegationView>()
  const progress = async () => (await server.inject({ url: '/api/learning-goals', headers: { cookie } })).json<LearningGoalList>().goals[0]!.progress
  const outcomes = async () => (await server.inject({ url: '/api/conversations/' + conversationId, headers: { cookie } }))
    .json<ConversationSnapshot>().proposalOutcomes
  await server.inject({ method: 'POST', url: '/api/learning-goals/commands', headers: { cookie }, payload: {
    operation: 'create', commandId: goalId, title: '看懂天气图', motivation: '', progress: '认识了等压线', status: 'active' } })

  // Without a grant, progress stays a proposal.
  const proposed = await send('我能认出冷锋符号了', fenced('goal_progress', { progress: '我能认出冷锋符号' }))
  assert.ok(blocksOf(proposed).some(block => block.kind === 'goal_progress_proposal'))
  assert.equal(await progress(), '认识了等压线')

  // The Agent proposes a grant for this conversation's goal; the user accepts it.
  const asked = await send('以后你直接帮我更新进展就行', fenced('delegation', { action: 'goal_progress', days: 7, maxUses: 2, reason: '你说以后直接更新', goalId: randomUUID() }))
  const offer = blocksOf(asked).find(block => block.kind === 'delegation_proposal')
  assert.ok(offer?.kind === 'delegation_proposal')
  assert.equal(offer.goalId, goalId, 'the goal comes from the conversation, not the model')
  const proposal = { requestId: asked.requestId, blockId: offer.id }
  const period = { days: 7, maxUses: 2 }
  assert.equal((await run({ operation: 'grant', grant: { action: 'reschedule_review', ...period }, proposal })).json().reason, 'invalid_proposal')
  const grantCommand = { operation: 'grant', commandId: randomUUID(), grant: { action: 'goal_progress', goalId, ...period }, proposal }
  const granted = await run(grantCommand)
  assert.equal(granted.statusCode, 200, granted.payload)
  const [delegation] = granted.json<{ view: DelegationView }>().view.delegations
  assert.deepEqual([delegation!.action, delegation!.goal, delegation!.state, delegation!.uses, delegation!.proposalBlockId],
    ['goal_progress', { id: goalId, title: '看懂天气图' }, 'active', 0, offer.id])
  assert.equal((await run(grantCommand)).json<{ view: DelegationView }>().view.delegations.length, 1, 'a replayed grant changes nothing')
  assert.equal((await run({ ...grantCommand, grant: { ...grantCommand.grant, maxUses: 3 } })).statusCode, 409, 'a command ID is not reused')
  assert.equal((await run({ ...grantCommand, commandId: randomUUID() })).statusCode, 409, 'one grant per proposal')
  const bob = await login(server, 'bob@example.test')
  assert.equal((await run({ operation: 'grant', grant: { action: 'goal_progress', goalId, ...period } }, bob)).statusCode, 404, 'only the owner\'s goal')
  const again = await send('那就这样吧', fenced('delegation', { action: 'goal_progress', days: 7, maxUses: 2 }))
  assert.ok(!blocksOf(again).some(block => block.kind === 'delegation_proposal'), 'a grant in force is not proposed again')

  // Under the grant, progress is written with the reply and recorded.
  const first = await send('我能区分冷锋和暖锋了', fenced('goal_progress', { progress: '我能区分冷锋和暖锋' }))
  const firstBlock = blocksOf(first).find(block => block.kind === 'goal_progress_proposal')!
  assert.equal(await progress(), '我能区分冷锋和暖锋')
  assert.deepEqual(await outcomes(), { [firstBlock.id]: 'delegated' })
  let current = await view()
  assert.equal(current.delegations[0]!.uses, 1)
  assert.deepEqual(current.executions.map(item => [item.action, item.target, item.result, item.undoable, item.conversationId]),
    [['goal_progress', '看懂天气图', '我能区分冷锋和暖锋', true, conversationId]])

  const undo = { operation: 'undo', commandId: randomUUID(), action: 'goal_progress', operationId: firstBlock.id }
  assert.equal((await run(undo)).statusCode, 200)
  assert.equal(await progress(), '认识了等压线', 'undoing puts the earlier progress back')
  assert.deepEqual(await outcomes(), {})
  assert.equal((await run(undo)).statusCode, 200, 'a replayed undo changes nothing')
  assert.equal((await view()).executions[0]!.undoable, false)

  // The second use is the last; then the grant is used up and proposals stay proposals.
  const second = await send('我能看懂锢囚锋了', fenced('goal_progress', { progress: '我能看懂锢囚锋' }))
  assert.equal(await progress(), '我能看懂锢囚锋')
  assert.equal((await view()).delegations[0]!.state, 'used_up')
  await send('还有静止锋', fenced('goal_progress', { progress: '我能看懂静止锋' }))
  assert.equal(await progress(), '我能看懂锢囚锋')
  const secondBlock = blocksOf(second).find(block => block.kind === 'goal_progress_proposal')!
  const goal = (await server.inject({ url: '/api/learning-goals', headers: { cookie } })).json<LearningGoalList>().goals[0]!
  await server.inject({ method: 'POST', url: '/api/learning-goals/commands', headers: { cookie }, payload: {
    operation: 'update', commandId: randomUUID(), id: goalId, expectedRevision: goal.revision, title: goal.title, motivation: '',
    progress: '我自己改过', status: 'active' } })
  assert.equal((await run({ operation: 'undo', action: 'goal_progress', operationId: secondBlock.id })).json().reason, 'changed',
    'an object changed since cannot be undone')

  // Renewing sets a new period from now; the count cannot fall below what was used.
  current = await view()
  const { id, revision } = current.delegations[0]!
  assert.equal((await run({ operation: 'update', id, expectedRevision: revision, days: 1, maxUses: 1 })).json().reason, 'below_used')
  assert.equal((await run({ operation: 'update', id, expectedRevision: revision + 5, days: 1, maxUses: 5 })).statusCode, 409)
  assert.equal((await run({ operation: 'update', id, expectedRevision: revision, days: 1, maxUses: 5 })).json<{ view: DelegationView }>().view.delegations[0]!.state, 'active')
  await pool.query(`UPDATE delegations SET expires_at = now() - interval '1 minute' WHERE user_id = $1`, [user.id])
  assert.equal((await view()).delegations[0]!.state, 'expired')
  await send('我会看高压脊了', fenced('goal_progress', { progress: '我会看高压脊' }))
  assert.equal(await progress(), '我自己改过', 'an expired grant does nothing')

  await pool.query(`UPDATE delegations SET expires_at = now() + interval '1 day' WHERE user_id = $1`, [user.id])
  assert.equal((await run({ operation: 'revoke', id })).json<{ view: DelegationView }>().view.delegations[0]!.state, 'revoked')
  assert.equal((await run({ operation: 'revoke', id })).statusCode, 200, 'revoking twice changes nothing')
  assert.equal((await run({ operation: 'update', id, expectedRevision: revision + 2, days: 1, maxUses: 5 })).json().reason, 'revoked')
  await send('我会看低压槽了', fenced('goal_progress', { progress: '我会看低压槽' }))
  assert.equal(await progress(), '我自己改过', 'a revoked grant does nothing')

  const exported = (await server.inject({ url: '/api/account/export', headers: { cookie } })).json()
  assert.deepEqual(exported.delegations.map((item: { action: string; executions: unknown[] }) => [item.action, item.executions.length]),
    [['goal_progress', 2]])
  // Deleting the goal leaves the grant nothing to act on, so it goes with it.
  const latest = (await server.inject({ url: '/api/learning-goals', headers: { cookie } })).json<LearningGoalList>().goals[0]!
  await server.inject({ method: 'POST', url: '/api/learning-goals/commands', headers: { cookie }, payload: {
    operation: 'delete', commandId: randomUUID(), id: goalId, expectedRevision: latest.revision } })
  assert.deepEqual((await view()).delegations, [])
})

test('reviews move by confirmation or under a grant, due reviews are mailed once, and granted memory kinds are saved', { timeout: 20_000 }, async t => {
  const user = await createTestUser(pool)
  t.after(() => removeTestUser(pool, user.id))
  let time = Date.parse('2026-03-02T08:00:00Z')
  const now = () => new Date(time)
  const day = 86_400_000
  let reply = '好的。'
  const ordinaryInputs: string[] = []
  const quote = '冷锋过境时气温下降'
  const model: ModelClient = async ({ messages }) => {
    const last = String(messages.at(-1)!.content)
    if (last.startsWith('{')) {
      const sourceId = JSON.parse(last).sources[0].id
      return { kind: 'text', text: JSON.stringify({
        blocks: [{ kind: 'text', text: '会降温。', citations: [{ sourceId, quote }] }],
        review: { topic: '冷锋过境', question: '冷锋过境时气温怎么变？', answer: '下降。', afterDays: 2, sourceId, quote },
      }) }
    }
    ordinaryInputs.push(JSON.stringify(messages))
    return { kind: 'text', text: reply }
  }
  const sent: { to: string; subject: string; text: string }[] = []
  const mail = { send: async (message: { to: string; subject: string; text: string }) => { sent.push(message) }, baseUrl: 'https://learn.example.test' }
  const server = createApp(pool, model, undefined, undefined, { reviewNow: now, mail })
  t.after(() => server.close())
  const cookie = await login(server, user.email)
  const conversationId = randomUUID()
  const send = async (text: string, asReply = '好的。', materialSelection?: object) => {
    reply = asReply
    const response = await server.inject({ method: 'POST', url: '/api/conversation', headers: { cookie },
      payload: { conversationId, requestId: randomUUID(), messageText: text, ...(materialSelection ? { materialSelection } : {}) } })
    return readConversationTurn(response.payload, String(response.headers['content-type']))
  }
  const run = (payload: object) => server.inject({ method: 'POST', url: '/api/delegations/commands', headers: { cookie },
    payload: { commandId: randomUUID(), ...payload } })
  const view = async () => (await server.inject({ url: '/api/delegations', headers: { cookie } })).json<DelegationView>()
  const dueAt = async () => (await pool.query<{ due: Date }>('SELECT due_at AS due FROM review_invitations WHERE user_id = $1', [user.id])).rows[0]!.due.getTime()

  await send('冷锋过境会怎样？', '好的。', { excerpt: { label: '锋面笔记', text: '冷锋过境时气温下降、气压上升。' } })
  assert.equal(await dueAt(), time + 2 * day)

  // The Agent sees the waiting review and proposes moving it; the user confirms.
  const asked = await send('这周太忙了，复习往后推几天吧', fenced('review_schedule', { afterDays: 5, reviewInvitationId: randomUUID() }))
  assert.match(ordinaryInputs.at(-1)!, /pendingReview.*冷锋过境.*dueInDays/u)
  const move = blocksOf(asked).find(block => block.kind === 'review_schedule_proposal')
  assert.ok(move?.kind === 'review_schedule_proposal')
  const [review] = (await pool.query<{ id: string }>('SELECT id FROM review_invitations WHERE user_id = $1', [user.id])).rows
  assert.deepEqual([move.reviewInvitationId, move.topic], [review!.id, '冷锋过境'])
  const confirm = (afterDays: number) => server.inject({ method: 'POST', url: '/api/reviews/commands', headers: { cookie }, payload: {
    commandId: randomUUID(), reviewInvitationId: review!.id, operation: 'reschedule', afterDays,
    proposal: { requestId: asked.requestId, blockId: move.id } } })
  assert.equal((await confirm(9)).statusCode, 404, 'only what the proposal said')
  const confirmed = await confirm(5)
  assert.equal(confirmed.statusCode, 200, confirmed.payload)
  assert.deepEqual(confirmed.json().result, { proposalBlockId: move.id })
  assert.deepEqual((await server.inject({ url: '/api/conversations/' + conversationId, headers: { cookie } })).json<ConversationSnapshot>().proposalOutcomes,
    { [move.id]: 'accepted' })
  assert.equal(await dueAt(), time + 5 * day)

  // Under a grant the next move happens with the reply, and undoing it restores the confirmed date.
  assert.equal((await run({ operation: 'grant', grant: { action: 'reschedule_review', days: 30, maxUses: 3 } })).statusCode, 200)
  const moved = await send('还是明天复习吧', fenced('review_schedule', { afterDays: 1 }))
  const movedBlock = blocksOf(moved).find(block => block.kind === 'review_schedule_proposal')!
  assert.equal(await dueAt(), time + day)
  assert.equal((await view()).executions[0]!.result, new Date(time + day).toISOString())
  assert.equal((await run({ operation: 'undo', action: 'reschedule_review', operationId: movedBlock.id })).statusCode, 200)
  assert.equal(await dueAt(), time + 5 * day)

  // A mail reminder goes to the confirmed address, once per due review.
  await pool.query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [user.id])
  const mailGrant = { operation: 'grant', grant: { action: 'email_review_reminder', days: 30, maxUses: 5 } }
  assert.equal((await run(mailGrant)).json().reason, 'email_unavailable', 'only a confirmed address')
  await pool.query('UPDATE users SET email_verified_at = now() WHERE id = $1', [user.id])
  assert.equal((await run(mailGrant)).json<{ view: DelegationView }>().view.delegations.find(item => item.action === 'email_review_reminder')!.email, user.email)
  assert.equal(await processNextDelegatedReminder(pool, mail, now), false, 'nothing is due yet')
  time += 6 * day
  assert.equal(await processNextDelegatedReminder(pool, mail, now), true)
  assert.equal(await processNextDelegatedReminder(pool, mail, now), false, 'each review is mailed once')
  assert.deepEqual(sent.map(message => [message.to, message.subject]), [[user.email, '该复习了']])
  assert.match(sent[0]!.text, /「冷锋过境」.*\nhttps:\/\/learn\.example\.test\/#\/today/u)
  const mailed = (await view()).executions.find(item => item.action === 'email_review_reminder')!
  assert.deepEqual([mailed.target, mailed.undoable], ['冷锋过境', false])
  assert.equal((await run({ operation: 'undo', action: 'email_review_reminder', operationId: mailed.operationId })).json().reason, 'not_undoable')

  // Stated facts are saved at once under a grant; wishes and inferences still wait for the user.
  await server.inject({ method: 'POST', url: '/api/personal-memories/commands', headers: { cookie },
    payload: { operation: 'set_suggestions', commandId: randomUUID(), enabled: true } })
  assert.equal((await run({ operation: 'grant', grant: { action: 'save_memory', memoryKinds: ['statement'], days: 30, maxUses: 5 } })).statusCode, 200)
  await send('我在气象站做志愿者，想学会自己判断天气。')
  const candidate = (kind: string, quoted: string) => ({ kind, body: quoted, quote: quoted, reason: '以后有用', topic: '', tutoring: true })
  const extractor: ModelClient = async () => ({ kind: 'text', text: JSON.stringify({ candidates: [
    candidate('statement', '我在气象站做志愿者'), candidate('wish', '想学会自己判断天气'), candidate('inference', '气象站'),
  ] }) })
  assert.equal(await processNextMemoryExtraction(pool, async () => ({ model: extractor, settings: defaultAgentSettings }), undefined, undefined, now), true)
  const memories = (await server.inject({ url: '/api/personal-memories', headers: { cookie } })).json()
  assert.deepEqual(memories.memories.map((item: { body: string }) => item.body), ['我在气象站做志愿者'])
  assert.deepEqual(memories.candidates.map((item: { kind: string }) => item.kind).sort(), ['inference', 'wish'])
  const saved = (await view()).executions.find(item => item.action === 'save_memory')!
  assert.deepEqual([saved.target, saved.undoable], ['我在气象站做志愿者', true])
  assert.equal((await run({ operation: 'undo', action: 'save_memory', operationId: saved.operationId })).statusCode, 200)
  assert.deepEqual((await server.inject({ url: '/api/personal-memories', headers: { cookie } })).json().memories, [], 'undoing forgets it')
  assert.equal((await view()).executions.find(item => item.action === 'save_memory')!.target, null, 'the record no longer shows it')
})
