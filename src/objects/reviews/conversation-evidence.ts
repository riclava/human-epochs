import type { Pool, PoolClient } from "pg";
import { retireReviewTurns } from "../conversations/conversations.js";

function missingEvidence(user: string, conversation: string, requestIds: string) {
  return `EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(${requestIds}) AS used(request_id)
    LEFT JOIN conversation_turns t ON t.user_id = ${user} AND t.conversation_id = ${conversation}
      AND t.request_id = used.request_id::uuid AND t.kind = 'user' AND t.status = 'complete'
    WHERE t.request_id IS NULL OR t.reply_blocks @> '[{"kind":"unavailable"}]'
      OR EXISTS (
        SELECT 1 FROM conversation_memory_sources s
        JOIN personal_memories m ON m.user_id = s.user_id AND m.id = s.memory_id
        WHERE s.user_id = t.user_id AND s.request_id = t.request_id
          AND (m.body IS NULL OR NOT m.authorized_for_tutoring OR m.expires_at <= clock_timestamp())
      )
  )`;
}

// Shared by readers that join a review invitation r to its origin turn.
export const conversationReviewAvailable = `NOT ${missingEvidence("r.user_id", "origin.conversation_id", "r.proposal->'conversationEvidence'")}`;

export async function reviewConversationEvidenceAvailable(
  db: Pool | PoolClient, userId: string, conversationId: string, requestIds: string[],
) {
  if (!requestIds.length) return false;
  const { rows: [verdict] } = await db.query<{ available: boolean }>(
    `SELECT NOT ${missingEvidence("$1::uuid", "$2::uuid", "to_jsonb($3::uuid[])")} AS available`,
    [userId, conversationId, requestIds],
  );
  return verdict!.available;
}

export async function retireConversationReviews(db: PoolClient, userId: string, requestIds: string[]) {
  if (!requestIds.length) return;
  const { rows: invitations } = await db.query<{ id: string }>(`
    DELETE FROM review_invitations WHERE user_id = $1 AND proposal->'conversationEvidence' ?| $2::text[] RETURNING id
  `, [userId, requestIds]);
  await retireReviewTurns(db, userId, invitations.map(row => row.id));
}
