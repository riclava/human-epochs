import type { Pool, PoolClient } from "pg";
import {
  conversationCommandSchema, conversationTitle, conversationTitleLimit, type ConversationCommand, type ConversationList, type ConversationListItem,
} from "../../contracts/conversation.js";
import type { ObjectDefinition } from "../definition.js";

export async function isDeletedConversation(db: Pool | PoolClient, userId: string, conversationId: string) {
  const { rowCount } = await db.query("SELECT 1 FROM deleted_conversations WHERE user_id = $1 AND id = $2", [userId, conversationId]);
  return rowCount === 1;
}

// A location only matters before a conversation exists. The receipt checks it under the user's lock, before any
// writes for the new turn.
export async function canStartConversationAt(db: PoolClient, userId: string, conversationId: string, locationId: string) {
  const { rows: [result] } = await db.query<{ allowed: boolean }>(`
    SELECT EXISTS (SELECT 1 FROM conversations WHERE user_id = $1 AND id = $2)
      OR EXISTS (SELECT 1 FROM project_locations WHERE user_id = $1 AND id = $3) AS allowed
  `, [userId, conversationId, locationId]);
  return result!.allowed;
}

// Creates the conversation on its first turn and marks it as recently used on every later turn. Writing in an archived
// conversation brings it back. Its title, goal and location are set from the first turn, in the user's own scope.
// A deleted conversation is never recreated.
export async function touchConversation(
  db: PoolClient, userId: string, conversationId: string, firstText: string, goalId?: string, locationId?: string,
) {
  if (await isDeletedConversation(db, userId, conversationId)) return false;
  await db.query(`
    INSERT INTO conversations (user_id, id, title, goal_id, location_id)
    VALUES ($1, $2, $3, (SELECT id FROM learning_goals WHERE user_id = $1 AND id = $4),
      (SELECT id FROM project_locations WHERE user_id = $1 AND id = $5))
    ON CONFLICT (user_id, id) DO UPDATE SET updated_at = clock_timestamp(), archived_at = NULL
  `, [userId, conversationId, conversationTitle(firstText) || "新对话", goalId ?? null, locationId ?? null]);
  return true;
}

// Whether a conversation, as `c`, has a turn published after the user last read it, or a reply being written now.
const unread = `EXISTS (SELECT 1 FROM conversation_turns t WHERE t.user_id = c.user_id AND t.conversation_id = c.id
  AND t.published_at > coalesce(c.read_at, '-infinity'))`;
const replying = `EXISTS (SELECT 1 FROM conversation_turns t WHERE t.user_id = c.user_id AND t.conversation_id = c.id
  AND t.status = 'pending' AND t.lease_until > clock_timestamp())`;

export async function readConversationHeading(db: Pool | PoolClient, userId: string, conversationId: string) {
  const { rows: [conversation] } = await db.query<{ title: string; goalId: string | null; locationId: string | null; unread: boolean }>(`
    SELECT title, goal_id AS "goalId", location_id AS "locationId", ${unread} AS unread
    FROM conversations c WHERE user_id = $1 AND id = $2
  `, [userId, conversationId]);
  return conversation ?? { title: null, goalId: null, locationId: null, unread: false };
}

const listLimit = 200;
const listFields = `c.id AS "conversationId", c.title, c.updated_at AS "updatedAt", c.goal_id AS "goalId", c.location_id AS "locationId",
  c.pinned_at IS NOT NULL AS pinned, c.archived_at IS NOT NULL AS archived, ${unread} AS unread, ${replying} AS replying`;
type ConversationListRow = Omit<ConversationListItem, "updatedAt"> & { updatedAt: Date };

function conversationList(rows: ConversationListRow[]): ConversationList {
  const conversations = rows.map(row => ({ ...row, updatedAt: row.updatedAt.toISOString() }));
  conversations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.conversationId.localeCompare(b.conversationId));
  return { conversations };
}

// The most recently used first. Pinned conversations are read first, so a long history cannot push them past the limit.
export async function listConversations(db: Pool | PoolClient, userId: string): Promise<ConversationList> {
  const { rows } = await db.query<ConversationListRow>(`
    SELECT ${listFields}
    FROM conversations c WHERE c.user_id = $1 ORDER BY c.pinned_at IS NULL, c.updated_at DESC, c.id LIMIT ${listLimit}
  `, [userId]);
  return conversationList(rows);
}

// The left join distinguishes a missing location from an empty one in the same read.
export async function listConversationsAt(db: Pool | PoolClient, userId: string, locationId: string): Promise<ConversationList | null> {
  const { rows } = await db.query<ConversationListRow | { conversationId: null }>(`
    SELECT ${listFields}
    FROM project_locations p LEFT JOIN conversations c ON c.user_id = p.user_id AND c.location_id = p.id
    WHERE p.user_id = $1 AND p.id = $2
  `, [userId, locationId]);
  return rows.length ? conversationList(rows.filter(row => row.conversationId !== null)) : null;
}

// Relocates conversations before the project domain removes locations. Applies to both open and archived items.
export async function relocateConversations(db: PoolClient, userId: string, locationIds: string[], destinationId: string | null) {
  await db.query("UPDATE conversations SET location_id = $3 WHERE user_id = $1 AND location_id = ANY($2::uuid[])",
    [userId, locationIds, destinationId]);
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

// A review can have been opened in a different conversation from its evidence.
export async function retireReviewTurns(db: PoolClient, userId: string, invitationIds: string[]) {
  if (!invitationIds.length) return;
  const filter = "user_id = $1 AND review_invitation_id = ANY($2::uuid[])";
  const { rows } = await db.query<{ requestId: string }>(`
    SELECT request_id AS "requestId" FROM conversation_turns WHERE ${filter} AND reply_blocks IS NOT NULL
  `, [userId, invitationIds]);
  await retireReplies(db, userId, rows.map(row => row.requestId));
  await db.query(`
    UPDATE conversation_turns t SET question_blocks = (
      SELECT jsonb_agg(jsonb_build_object('kind', 'unavailable', 'id', block->>'id') ORDER BY position)
      FROM jsonb_array_elements(t.question_blocks) WITH ORDINALITY AS b(block, position)
    ) WHERE ${filter} AND question_blocks IS NOT NULL
  `, [userId, invitationIds]);
  // An ordinary reply can show a review topic in an inline reschedule result.
  const scheduleBlock = "block->>'kind' = 'review_schedule' AND block->>'reviewInvitationId' = ANY($2::text[])";
  await db.query(`
    UPDATE conversation_turns t SET reply_blocks = (
      SELECT jsonb_agg(CASE WHEN ${scheduleBlock} THEN jsonb_build_object('kind', 'unavailable', 'id', block->>'id')
        ELSE block END ORDER BY position)
      FROM jsonb_array_elements(t.reply_blocks) WITH ORDINALITY AS b(block, position)
    ) WHERE t.user_id = $1 AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(t.reply_blocks) AS b(block) WHERE ${scheduleBlock}
    )
  `, [userId, invitationIds]);
}

// Deleting a conversation removes its turns and everything derived only from them: replies, review invitations,
// memory suggestions, extraction jobs and summaries. Records the user confirmed elsewhere survive: a personal memory
// saved from one of its messages loses only its source link.
async function deleteConversation(db: PoolClient, userId: string, conversationId: string) {
  const turns = "SELECT request_id FROM conversation_turns WHERE user_id = $1 AND conversation_id = $2";
  const { rows: invitations } = await db.query<{ id: string }>(`
    SELECT id FROM review_invitations WHERE user_id = $1 AND (id IN (${turns}) OR origin_request_id IN (${turns}))
  `, [userId, conversationId]);
  await retireReviewTurns(db, userId, invitations.map(invitation => invitation.id));
  await db.query(`UPDATE personal_memories SET source_request_id = NULL WHERE user_id = $1 AND source_request_id IN (${turns})`,
    [userId, conversationId]);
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

async function setConversationLocation(db: PoolClient, userId: string, conversationId: string, locationId: string | null) {
  const updated = await db.query(`
    UPDATE conversations SET location_id = $3 WHERE user_id = $1 AND id = $2
      AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM project_locations WHERE user_id = $1 AND id = $3))
  `, [userId, conversationId, locationId]);
  return updated.rowCount === 1;
}

async function renameConversation(db: PoolClient, userId: string, conversationId: string, title: string) {
  const renamed = await db.query("UPDATE conversations SET title = $3 WHERE user_id = $1 AND id = $2", [userId, conversationId, title]);
  return renamed.rowCount === 1;
}

// Pinning brings an archived conversation back, and archiving takes the pin away; pinning again keeps the first time.
async function pinConversation(db: PoolClient, userId: string, conversationId: string, pinned: boolean) {
  const updated = await db.query(`
    UPDATE conversations SET pinned_at = CASE WHEN $3 THEN coalesce(pinned_at, clock_timestamp()) END,
      archived_at = CASE WHEN $3 THEN NULL ELSE archived_at END
    WHERE user_id = $1 AND id = $2
  `, [userId, conversationId, pinned]);
  return updated.rowCount === 1;
}

async function archiveConversation(db: PoolClient, userId: string, conversationId: string, archived: boolean) {
  const updated = await db.query(`
    UPDATE conversations SET archived_at = CASE WHEN $3 THEN coalesce(archived_at, clock_timestamp()) END,
      pinned_at = CASE WHEN $3 THEN NULL ELSE pinned_at END
    WHERE user_id = $1 AND id = $2
  `, [userId, conversationId, archived]);
  return updated.rowCount === 1;
}

// Moves the read mark up to the given turn of this conversation, or to its latest published turn. The mark never
// moves back here, so a late command from a device that saw less cannot make a newer reply unread again.
async function markRead(db: PoolClient, userId: string, conversationId: string, throughRequestId: string | null) {
  const updated = await db.query(`
    UPDATE conversations c SET read_at = greatest(c.read_at, (
      SELECT max(t.published_at) FROM conversation_turns t
      WHERE t.user_id = c.user_id AND t.conversation_id = c.id AND ($3::uuid IS NULL OR t.request_id = $3)
    ))
    WHERE c.user_id = $1 AND c.id = $2 AND ($3::uuid IS NULL OR EXISTS (
      SELECT 1 FROM conversation_turns t WHERE t.user_id = c.user_id AND t.conversation_id = c.id AND t.request_id = $3
    ))
  `, [userId, conversationId, throughRequestId]);
  return updated.rowCount === 1;
}

// Marking as unread is the user's own choice, so it clears the mark entirely.
async function markUnread(db: PoolClient, userId: string, conversationId: string) {
  const updated = await db.query("UPDATE conversations SET read_at = NULL WHERE user_id = $1 AND id = $2", [userId, conversationId]);
  return updated.rowCount === 1;
}

function applyCommand(db: PoolClient, userId: string, command: ConversationCommand) {
  const { conversationId } = command;
  switch (command.operation) {
    case "rename": return renameConversation(db, userId, conversationId, command.title);
    case "delete": return deleteConversation(db, userId, conversationId);
    case "set_goal": return setConversationGoal(db, userId, conversationId, command.goalId);
    case "set_location": return setConversationLocation(db, userId, conversationId, command.locationId);
    case "pin": return pinConversation(db, userId, conversationId, command.pinned);
    case "archive": return archiveConversation(db, userId, conversationId, command.archived);
    case "mark_read": return markRead(db, userId, conversationId, command.throughRequestId ?? null);
    case "mark_unread": return markUnread(db, userId, conversationId);
  }
}

export const conversationObject: ObjectDefinition<"conversation", "missing" | "missing_location"> = {
  type: "conversation",
  schema: conversationCommandSchema,
  invalid: `请输入 1 至 ${conversationTitleLimit} 个字的标题。`,
  refusals: {
    missing: [404, "找不到这个对话。请刷新对话列表。"],
    missing_location: [404, "找不到对话或所选目录。请刷新后重新选择。"],
  },
  read: (db, userId) => listConversations(db, userId),
  async execute(db, userId, command) {
    if (await applyCommand(db, userId, command)) return { objectId: command.conversationId, result: null };
    return command.operation === "set_location" ? "missing_location" : "missing";
  },
};
