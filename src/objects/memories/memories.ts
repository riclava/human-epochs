import type { Pool, PoolClient } from 'pg'
import { personalMemoryCommandSchema, type PersonalMemory, type PersonalMemoryCommand, type PersonalMemorySnapshot } from '../../contracts/personal-memory.js'
import { retireReplies } from '../conversations/conversations.js'
import type { ObjectDefinition } from '../definition.js'
import { acceptCandidate, readCandidateState, rejectCandidate, setSuggestions } from './candidates.js'
import { selectMemories } from './relevance.js'

const columns = `id, revision, kind, body, topic, authorized_for_tutoring AS "authorizedForTutoring", expires_at AS "expiresAt",
  source_request_id AS "sourceRequestId"`

export type MemoryRefusal = 'conflict' | 'missing' | 'invalid_source'
type MemoryCommand = Extract<PersonalMemoryCommand, { operation: 'remember' | 'correct' | 'forget' }>

export async function readPersonalMemories(db: Pool | PoolClient, userId: string): Promise<PersonalMemorySnapshot> {
  const result = await db.query<PersonalMemory>(`
    SELECT ${columns} FROM personal_memories
    WHERE user_id = $1 AND body IS NOT NULL ORDER BY updated_at DESC, id
  `, [userId])
  return { memories: result.rows, ...await readCandidateState(db, userId) }
}

// Reads the memories this purpose may use, then keeps the few that relate to the question. Ranking happens in code so
// the same rule also fences replies derived from memories in the history.
export async function recallPersonalMemories(
  db: PoolClient, userId: string, purpose: 'tutoring', question: string,
): Promise<PersonalMemory[]> {
  const result = await db.query<PersonalMemory>(`
    SELECT ${columns} FROM personal_memories
    WHERE user_id = $1 AND body IS NOT NULL AND authorized_for_tutoring AND $2 = 'tutoring'
      AND (expires_at IS NULL OR expires_at > clock_timestamp())
    ORDER BY updated_at DESC, id LIMIT 200
  `, [userId, purpose])
  return selectMemories(question, result.rows)
}

// A corrected or forgotten memory retires what was derived from it: summaries are rebuilt, and replies that used it
// lose their content.
async function invalidateMemory(db: PoolClient, userId: string, id: string) {
  await db.query(`UPDATE users SET memory_revision = memory_revision + 1 WHERE id = $1`, [userId])
  await db.query(`
    UPDATE conversation_summaries SET status = 'failed', summary = NULL, lease_until = NULL
    WHERE user_id = $1 AND status <> 'failed'
  `, [userId])
  const { rows } = await db.query<{ requestId: string }>(
    'SELECT request_id AS "requestId" FROM conversation_memory_sources WHERE user_id = $1 AND memory_id = $2', [userId, id])
  await retireReplies(db, userId, rows.map(row => row.requestId))
}

export async function readMemorySource(db: Pool | PoolClient, userId: string, requestId: string) {
  const source = await db.query<{ messageText: string }>(`
    SELECT message_text AS "messageText" FROM conversation_turns
    WHERE user_id = $1 AND request_id = $2 AND kind = 'user' AND status = 'complete'
  `, [userId, requestId])
  return source.rows[0]
}

async function changeMemory(db: PoolClient, userId: string, command: MemoryCommand): Promise<MemoryRefusal | null> {
  const id = command.operation === 'remember' ? command.commandId : command.id
  if (command.operation !== 'remember') {
    const current = await db.query<{ revision: number }>(`
      SELECT revision FROM personal_memories WHERE user_id = $1 AND id = $2 AND body IS NOT NULL
    `, [userId, id])
    if (!current.rows[0]) return 'missing'
    if (current.rows[0].revision !== command.expectedRevision) return 'conflict'
  }
  if (command.operation !== 'forget' && command.sourceRequestId && !await readMemorySource(db, userId, command.sourceRequestId)) {
    return 'invalid_source'
  }
  await writeMemory(db, userId, id, command)
  if (command.operation !== 'remember') await invalidateMemory(db, userId, id)
  return null
}

function memoryOf(command: PersonalMemoryCommand) {
  switch (command.operation) {
    case 'remember': return command.commandId
    case 'correct': case 'forget': return command.id
    case 'accept_candidate': case 'reject_candidate': return command.candidateId
    case 'set_suggestions': return null
  }
}

export const memoryObject: ObjectDefinition<'memory', MemoryRefusal> = {
  type: 'memory',
  schema: personalMemoryCommandSchema,
  invalid: '请核对记忆内容和有效期后重试。',
  refusals: {
    conflict: [409, '这条记忆已更新。请重新读取后再修改。'],
    missing: [404, '找不到这条记忆。请重新读取对话。'],
    invalid_source: [400, '请从自己的已完成对话中选择来源。'],
  },
  read: (db, userId) => readPersonalMemories(db, userId),
  async execute(db, userId, command) {
    const refusal = command.operation === 'accept_candidate' ? await acceptCandidate(db, userId, command)
      : command.operation === 'reject_candidate' ? await rejectCandidate(db, userId, command.candidateId)
      : command.operation === 'set_suggestions' ? await setSuggestions(db, userId, command.enabled)
      : await changeMemory(db, userId, command)
    return refusal ?? { objectId: memoryOf(command), result: null }
  },
}

async function writeMemory(db: PoolClient, userId: string, id: string, command: MemoryCommand) {
  if (command.operation === 'forget') {
    await db.query(`
      UPDATE personal_memories SET body = NULL, topic = '', authorized_for_tutoring = false, expires_at = NULL,
        source_request_id = NULL, revision = revision + 1, updated_at = clock_timestamp()
      WHERE user_id = $1 AND id = $2
    `, [userId, id])
    return
  }
  await db.query(`
    INSERT INTO personal_memories (user_id, id, kind, body, topic, authorized_for_tutoring, expires_at, source_request_id)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    ON CONFLICT (user_id, id) DO UPDATE SET kind = EXCLUDED.kind, body = EXCLUDED.body, topic = EXCLUDED.topic,
      authorized_for_tutoring = EXCLUDED.authorized_for_tutoring, expires_at = EXCLUDED.expires_at, source_request_id = EXCLUDED.source_request_id,
      revision = personal_memories.revision + 1, updated_at = clock_timestamp()
  `, [userId, id, command.kind, command.body, command.topic, command.authorizedForTutoring, command.expiresAt, command.sourceRequestId ?? null])
}

// Forgets a memory saved under a delegation when the user undoes it; replies that used it lose their text as with any
// forget. Returns false when the memory is already gone.
export async function forgetPersonalMemory(db: PoolClient, userId: string, id: string) {
  const { rowCount } = await db.query(
    'SELECT 1 FROM personal_memories WHERE user_id = $1 AND id = $2 AND body IS NOT NULL FOR UPDATE', [userId, id])
  if (!rowCount) return false
  await writeMemory(db, userId, id, { operation: 'forget', id, expectedRevision: 1, commandId: id })
  await invalidateMemory(db, userId, id)
  return true
}
