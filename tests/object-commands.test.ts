import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createCommandIds } from '../clients/web/src/objects-client.js'
import { commandFingerprint } from '../src/objects/commands.js'

test('a command fingerprint covers nested content and ignores key order and the command ID', () => {
  const proposal = (blockId: string) => ({ operation: 'create', commandId: randomUUID(), title: '看懂天气图', motivation: '', progress: '',
    status: 'active', proposal: { requestId: '00000000-0000-4000-8000-000000000001', blockId } })
  const first = proposal('00000000-0000-4000-8000-000000000002')
  assert.notEqual(commandFingerprint('goal', first), commandFingerprint('goal', proposal('00000000-0000-4000-8000-000000000003')),
    'another proposal is other content')
  const reordered = { proposal: { blockId: first.proposal.blockId, requestId: first.proposal.requestId }, status: first.status,
    progress: first.progress, motivation: first.motivation, title: first.title, operation: first.operation, commandId: randomUUID() }
  assert.equal(commandFingerprint('goal', reordered), commandFingerprint('goal', first))
  assert.notEqual(commandFingerprint('delegation', first), commandFingerprint('goal', first), 'the object type is part of the content')
})

test('the Web reuses a command ID while the same content is retried, and only until it gets an answer', () => {
  const ids = createCommandIds()
  const rename = { operation: 'rename', conversationId: 'a', title: '星图' }
  const sent = ids.take(rename)
  assert.equal(ids.take({ ...rename }).id, sent.id, 'a retry after a lost answer keeps the ID')
  assert.notEqual(ids.take({ ...rename, title: '月相' }).id, sent.id, 'other content is another command')
  sent.settle()
  assert.notEqual(ids.take(rename).id, sent.id, 'after an answer the same content is a new command')
})
