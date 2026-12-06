import type { Pool, PoolClient } from "pg";
import type { ConversationSource, ReviewInvitation } from "../../contracts/conversation.js";
import { publishedDiscussions } from "../../courses/catalog.js";
import type { ReviewProposal } from "./proposal.js";

interface StoredReviewInvitation {
  reviewInvitationId: string;
  originRequestId: string;
  proposal: ReviewProposal;
  dueAt: Date;
  scheduled: boolean;
  manual: boolean;
  questionRequestId: string | null;
  questionConversationId: string | null;
  hintClaimed: boolean;
  discussionVersion: string | null;
  sources: SavedSource[];
  conversationTitle: string | null;
}

const reviewRows = `
  SELECT r.id AS "reviewInvitationId", r.origin_request_id AS "originRequestId", r.proposal,
    r.due_at AS "dueAt", r.scheduled, r.manual,
    r.question_request_id AS "questionRequestId", question.conversation_id AS "questionConversationId",
    (r.hint_claimed_at IS NOT NULL) AS "hintClaimed", origin.material_context->>'discussionVersion' AS "discussionVersion",
    origin.material_context->'sources' AS sources, conversation.title AS "conversationTitle"
  FROM review_invitations r
  JOIN conversation_turns origin ON origin.user_id = r.user_id AND origin.request_id = r.origin_request_id
  JOIN conversation_turns evidence ON evidence.user_id = r.user_id AND evidence.request_id = r.id
  LEFT JOIN conversation_turns question ON question.user_id = r.user_id AND question.request_id = r.question_request_id
  LEFT JOIN conversations conversation ON conversation.user_id = r.user_id AND conversation.id = origin.conversation_id
  WHERE r.user_id = $1 AND NOT r.cancelled AND origin.status = 'complete' AND evidence.status = 'complete'
    AND NOT origin.reply_blocks @> '[{"kind":"unavailable"}]'
    AND NOT coalesce(evidence.reply_blocks @> '[{"kind":"unavailable"}]', false)`;

// A discussion's saved source. Course sources keep their text; a source the user attached keeps only a reference.
export type SavedSource = { id: string; label: string; text?: string; deleted?: true };

// A course source must still match the published course, so a course update retires reviews of old wording.
// A material the user brought (a "material:" ID) lives in the material store and is checked by its ID; a course
// source that is no longer published is not valid.
export function reviewSourceValid(discussionVersion: string | null, source: SavedSource) {
  const discussion = publishedDiscussions.find(item => item.discussionVersion === discussionVersion);
  const published = discussion && [...discussion.sources, ...discussion.supplements].find(item => item.id === source.id);
  if (published) return source.text === undefined || (published.label === source.label && published.text === source.text);
  return source.id.startsWith("material:");
}

// The review's evidence must come from one of the sources its discussion read. Course evidence is the whole course
// source and must equal the saved one; the user's own evidence is the passage around the quote.
export function reviewSourceAvailable(discussionVersion: string | null, sources: SavedSource[] | undefined, evidence: ConversationSource) {
  const saved = sources?.find(candidate => candidate.id === evidence.id);
  if (!saved || saved.deleted || saved.label !== evidence.label) return false;
  if (saved.text !== undefined && saved.text !== evidence.text) return false;
  return reviewSourceValid(discussionVersion, evidence.id.startsWith("material:") ? { id: evidence.id, label: evidence.label } : evidence);
}

function sourceAvailable(review: StoredReviewInvitation) {
  return reviewSourceAvailable(review.discussionVersion, review.sources, review.proposal.source);
}

export async function readReviewInvitations(db: Pool | PoolClient, userId: string, ids: string[]) {
  if (!ids.length) return [];
  const result = await db.query<StoredReviewInvitation>(reviewRows + " AND r.id = ANY($2::uuid[])", [userId, ids]);
  return result.rows.filter(sourceAvailable);
}

export async function readDueReviewInvitation(
  db: PoolClient, userId: string, now: Date, { remindersOnly = true, unnotifiedOnly = false } = {},
): Promise<ReviewInvitation | undefined> {
  const result = await db.query<StoredReviewInvitation>(reviewRows + `
    AND r.scheduled AND r.question_request_id IS NULL AND r.due_at <= $2
    AND (NOT $3::boolean OR EXISTS (SELECT 1 FROM users WHERE id = $1 AND review_reminders_enabled))
    AND (NOT $4::boolean OR r.notified_at IS NULL)
    ORDER BY r.due_at, origin.position, r.id`, [userId, now, remindersOnly, unnotifiedOnly]);
  const review = result.rows.find(sourceAvailable);
  if (review) return { reviewInvitationId: review.reviewInvitationId, topic: review.proposal.topic, sourceLabel: review.proposal.source.label,
    conversationTitle: review.conversationTitle };
}

export async function scheduleReviewInvitation(
  db: PoolClient, userId: string, evidenceId: string, originRequestId: string,
  discussion: { discussionVersion: string | null; sources: SavedSource[] }, proposal: ReviewProposal, now: Date, scheduled = true,
) {
  if (!reviewSourceAvailable(discussion.discussionVersion, discussion.sources, proposal.source)) return;
  const { rowCount: stopped } = await db.query(
    "SELECT 1 FROM review_topic_stops WHERE user_id = $1 AND origin_request_id = $2", [userId, originRequestId],
  );
  if (stopped) return;
  const { rows: [pending] } = await db.query<{ id: string }>(`
    SELECT id FROM review_invitations
    WHERE user_id = $1 AND origin_request_id = $2 AND question_request_id IS NULL AND NOT cancelled
  `, [userId, originRequestId]);
  if (pending) {
    if ((await readReviewInvitations(db, userId, [pending.id])).length) return;
    await db.query('UPDATE review_invitations SET cancelled = true WHERE user_id = $1 AND id = $2', [userId, pending.id]);
  }
  const dueAt = new Date(now.getTime() + proposal.afterDays * 86_400_000);
  await db.query(`
    INSERT INTO review_invitations (user_id, id, origin_request_id, due_at, proposal, scheduled) VALUES ($1, $2, $3, $4, $5, $6)
  `, [userId, evidenceId, originRequestId, dueAt, proposal, scheduled]);
}

// Reschedule proposals among these blocks that the user confirmed. The confirming command names the proposal in its
// receipt, so every device marks it as done.
export async function readConfirmedReschedules(db: PoolClient, userId: string, blockIds: string[]) {
  const { rows } = await db.query<{ blockId: string }>(`
    SELECT result->>'proposalBlockId' AS "blockId" FROM command_receipts
    WHERE user_id = $1 AND object_type = 'review' AND result ? 'proposalBlockId' AND result->>'proposalBlockId' = ANY($2::text[])
  `, [userId, blockIds]);
  return rows.map(row => row.blockId);
}

type ReviewQuestion = { questionRequestId: string; conversationId: string };

// A reminder can be deferred or accepted when due. The user can also explicitly start a scheduled review early.
export async function answerReviewInvitation(
  db: PoolClient, userId: string, reviewInvitationId: string, now: Date,
  action: { operation: "later" } | { operation: "accept" | "start_review"; question: ReviewQuestion; publishQuestion: (question: string) => Promise<boolean> },
): Promise<"missing" | "conflict" | ReviewQuestion | null> {
  const params = [userId, reviewInvitationId];
  const { rows: [invitation] } = await db.query<StoredReviewInvitation>(reviewRows + `
    AND r.id = $2`, params);
  if (!invitation) return "missing";
  if (!sourceAvailable(invitation)) return "conflict";
  if (!invitation.scheduled) return "conflict";
  if (invitation.questionRequestId) {
    return action.operation !== "later" && invitation.questionConversationId
      ? { questionRequestId: invitation.questionRequestId, conversationId: invitation.questionConversationId }
      : "conflict";
  }
  if (action.operation !== "start_review" && invitation.dueAt > now) return "conflict";
  if (action.operation === "later") {
    await db.query("UPDATE review_invitations SET due_at = $3 WHERE user_id = $1 AND id = $2", [...params, new Date(now.getTime() + 86_400_000)]);
    return null;
  }
  if (!await action.publishQuestion(invitation.proposal.question)) return "conflict";
  await db.query("UPDATE review_invitations SET question_request_id = $3 WHERE user_id = $1 AND id = $2", [...params, action.question.questionRequestId]);
  return action.question;
}

// Only prompts and push delivery are disabled. The learner can still find scheduled reviews.
export async function stopReviewReminders(db: PoolClient, userId: string) {
  await db.query("UPDATE users SET review_reminders_enabled = false WHERE id = $1", [userId]);
}

export async function scheduleFollowup(db: PoolClient, userId: string, reviewInvitationId: string) {
  const [review] = await readReviewInvitations(db, userId, [reviewInvitationId]);
  if (!review || review.questionRequestId) return false;
  const updated = await db.query(`
    UPDATE review_invitations r SET scheduled = true
    WHERE r.user_id = $1 AND r.id = $2 AND NOT r.cancelled AND NOT EXISTS (
      SELECT 1 FROM review_topic_stops s WHERE s.user_id = r.user_id AND s.origin_request_id = r.origin_request_id
    )
  `, [userId, reviewInvitationId]);
  return updated.rowCount === 1;
}

// Only the current unanswered question can reveal a hint. The receipt need not duplicate that text.
export async function claimReviewHint(db: PoolClient, userId: string, reviewInvitationId: string, now: Date) {
  const [review] = await readReviewInvitations(db, userId, [reviewInvitationId]);
  if (!review?.proposal.hint || !review.questionConversationId) return false;
  if (review.hintClaimed) return true;
  const claimed = await db.query(`
    UPDATE review_invitations r SET hint_claimed_at = $3
    WHERE r.user_id = $1 AND r.id = $2
      AND r.question_request_id = (
        SELECT request_id FROM conversation_turns WHERE user_id = $1 AND conversation_id = $4 ORDER BY position DESC LIMIT 1
      )
      AND NOT EXISTS (SELECT 1 FROM review_attempts a WHERE a.user_id = r.user_id AND a.review_invitation_id = r.id)
  `, [userId, reviewInvitationId, now, review.questionConversationId]);
  return claimed.rowCount === 1;
}

// Moves a review that has not been asked yet to a new due time, and returns the old one. A moved review is announced
// again when it falls due.
export async function moveReviewInvitation(db: PoolClient, userId: string, reviewInvitationId: string, dueAt: Date, expected?: Date) {
  const { rows: [review] } = await db.query<{ dueAt: Date }>(`
    SELECT due_at AS "dueAt" FROM review_invitations
    WHERE user_id = $1 AND id = $2 AND scheduled AND question_request_id IS NULL AND NOT cancelled FOR UPDATE
  `, [userId, reviewInvitationId]);
  if (!review || (expected && review.dueAt.getTime() !== expected.getTime())) return null;
  if (!(await readReviewInvitations(db, userId, [reviewInvitationId])).length) return null;
  await db.query(`UPDATE review_invitations SET due_at = $3, notified_at = NULL WHERE user_id = $1 AND id = $2`,
    [userId, reviewInvitationId, dueAt]);
  return { before: review.dueAt };
}

// The earliest waiting review, due or not, which the Agent may offer to move.
export async function readPendingReview(db: PoolClient, userId: string) {
  const { rows } = await db.query<StoredReviewInvitation>(reviewRows + `
    AND r.scheduled AND r.question_request_id IS NULL ORDER BY r.due_at, origin.position, r.id`, [userId]);
  const review = rows.find(sourceAvailable);
  return review && { reviewInvitationId: review.reviewInvitationId, topic: review.proposal.topic, dueAt: review.dueAt };
}
