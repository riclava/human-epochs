import type { Pool, PoolClient } from "pg";
import { conversationCommandSchema, conversationTitle, conversationTitleLimit, type ConversationList } from "../../contracts/conversation.js";
import type { ObjectDefinition } from "../definition.js";

export async function isDeletedConversation(db: Pool | PoolClient, userId: string, conversationId: string) {
  const { rowCount } = await db.query("SELECT 1 FROM deleted_conversations WHERE user_id = $1 AND id = $2", [userId, conversationId]);
  return rowCount === 1;
}

// Creates the conversation on its first turn and marks it as recently used on every later turn.
// The title and goal come from the first turn only; the goal must be the user's own. A deleted conversation is never
// recreated.
export async function touchConversation(db: PoolClient, userId: string, conversationId: string, firstText: string, goalId?: string) {
  if (await isDeletedConversation(db, userId, conversationId)) return false;
  await db.query(`
    INSERT INTO conversations (user_id, id, title, goal_id)
    VALUES ($1, $2, $3, (SELECT id FROM learning_goals WHERE user_id = $1 AND id = $4))
    ON CONFLICT (user_id, id) DO UPDATE SET updated_at = clock_timestamp()
  `, [userId, conversationId, conversationTitle(firstText) || "新对话", goalId ?? null]);
  return true;
}

export async function readConversationHeading(db: Pool | PoolClient, userId: string, conversationId: string) {
  const { rows: [conversation] } = await db.query<{ title: string; goalId: string | null }>(
    'SELECT title, goal_id AS "goalId" FROM conversations WHERE user_id = $1 AND id = $2', [userId, conversationId],
  );
  return { title: conversation?.title ?? null, goalId: conversation?.goalId ?? null };
}

export async function listConversations(db: Pool | PoolClient, userId: string): Promise<ConversationList> {
  const { rows } = await db.query<{ conversationId: string; title: string; updatedAt: Date; goalId: string | null }>(`
    SELECT id AS "conversationId", title, updated_at AS "updatedAt", goal_id AS "goalId" FROM conversations
    WHERE user_id = $1 ORDER BY updated_at DESC, id LIMIT 200
  `, [userId]);
  return { conversations: rows.map(row => ({ ...row, updatedAt: row.updatedAt.toISOString() })) };
}

// Replies that showed something now gone keep their place in the conversation but lose their content.
export async function retireReplies(db: PoolClient, userId: string, requestIds: string[]) {
  if (!requestIds.length) return;
  await db.query(`
    UPDATE conversation_turns t SET reply_blocks = (
      SELECT jsonb_agg(jsonb_build_object('kind', 'unavailable', 'id', block->>'id') ORDER BY position)
      FROM jsonb_array_elements(t.reply_blocks) WITH ORDINALITY AS b(block, position)
    ) WHERE t.user_id = $1 AND t.request_id = ANY($2::uuid[]) AND t.reply_blocks IS NOT NULL
  `, [userId, requestIds]);
}

// Deleting a conversation removes its turns and everything derived only from them: replies, review invitations,
// memory suggestions, extraction jobs and summaries. Records the user confirmed elsewhere survive: a personal memory
// saved from one of its messages loses only its source link, and an activity started from a discussion loses only
// the link to that discussion.
async function deleteConversation(db: PoolClient, userId: string, conversationId: string) {
  const turns = "SELECT request_id FROM conversation_turns WHERE user_id = $1 AND conversation_id = $2";
  await db.query(`UPDATE personal_memories SET source_request_id = NULL WHERE user_id = $1 AND source_request_id IN (${turns})`,
    [userId, conversationId]);
  await db.query(`
    DELETE FROM discussion_activities WHERE user_id = $1 AND (discussion_id IN (${turns}) OR source_request_id IN (${turns}))
  `, [userId, conversationId]);
  const deleted = await db.query("DELETE FROM conversations WHERE user_id = $1 AND id = $2", [userId, conversationId]);
  if (!deleted.rowCount) return false;
  await db.query("INSERT INTO deleted_conversations (user_id, id) VALUES ($1, $2)", [userId, conversationId]);
  return true;
}

// Only the user's own goal can hold the conversation.
async function setConversationGoal(db: PoolClient, userId: string, conversationId: string, goalId: string | null) {
  const updated = await db.query(`
    UPDATE conversations SET goal_id = $3 WHERE user_id = $1 AND id = $2
      AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM learning_goals WHERE user_id = $1 AND id = $3))
  `, [userId, conversationId, goalId]);
  return updated.rowCount === 1;
}

async function renameConversation(db: PoolClient, userId: string, conversationId: string, title: string) {
  const renamed = await db.query("UPDATE conversations SET title = $3 WHERE user_id = $1 AND id = $2", [userId, conversationId, title]);
  return renamed.rowCount === 1;
}

export const conversationObject: ObjectDefinition<"conversation", "missing"> = {
  type: "conversation",
  schema: conversationCommandSchema,
  invalid: `请输入 1 至 ${conversationTitleLimit} 个字的标题。`,
  refusals: { missing: [404, "找不到这个对话。请刷新对话列表。"] },
  read: (db, userId) => listConversations(db, userId),
  async execute(db, userId, command) {
    const { conversationId } = command;
    const done = command.operation === "delete" ? await deleteConversation(db, userId, conversationId)
      : command.operation === "set_goal" ? await setConversationGoal(db, userId, conversationId, command.goalId)
      : await renameConversation(db, userId, conversationId, command.title);
    return done ? { objectId: conversationId, result: null } : "missing";
  },
};
