import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { touchConversation } from "../conversations/conversations.js";
import { readReviewInvitations } from "./invitations.js";

// A published question becomes the next turn in its conversation. An active reply or practice already holds that place.
export async function publishReviewQuestion(
  db: PoolClient, userId: string, conversationId: string, requestId: string, reviewInvitationId: string, question: string,
  locationId?: string, skipQuestionRequestId?: string,
) {
  const { rows: [latest] } = await db.query<{ requestId: string; generating: boolean; kind: string; reviewInvitationId: string | null }>(`
    SELECT request_id AS "requestId", (status = 'pending' AND lease_until > clock_timestamp()) AS generating, kind,
      review_invitation_id AS "reviewInvitationId"
    FROM conversation_turns WHERE user_id = $1 AND conversation_id = $2 ORDER BY position DESC LIMIT 1
  `, [userId, conversationId]);
  if (latest?.generating || (latest?.kind === "review_question" && latest.requestId !== skipQuestionRequestId && latest.reviewInvitationId
    && (await readReviewInvitations(db, userId, [latest.reviewInvitationId])).length)) return false;
  if (!await touchConversation(db, userId, conversationId, question, undefined, locationId)) return false;
  const questionBlocks = JSON.stringify([{ id: randomUUID(), kind: "text", text: question }]);
  const inserted = await db.query(`
    INSERT INTO conversation_turns (user_id, conversation_id, request_id, question_blocks, status, review_invitation_id, kind, published_at)
    VALUES ($1, $2, $3, $4, 'complete', $5, 'review_question', clock_timestamp()) ON CONFLICT (user_id, request_id) DO NOTHING
  `, [userId, conversationId, requestId, questionBlocks, reviewInvitationId]);
  if (inserted.rowCount !== 1) return false;
  await db.query(`
    UPDATE conversation_turns SET status = 'failed', lease_until = NULL
    WHERE user_id = $1 AND conversation_id = $2 AND status IN ('pending', 'retryable')
  `, [userId, conversationId]);
  return true;
}
