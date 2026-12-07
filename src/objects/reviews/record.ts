import type { Pool, PoolClient } from "pg";
import type { LearningRecord, LearningTopic, ReviewResult } from "../../contracts/learning.js";
import { reviewProposalSourceAvailable, type SavedSource } from "./invitations.js";
import { conversationReviewAvailable } from "./conversation-evidence.js";
import type { ReviewOutcome, ReviewProposal } from "./proposal.js";

// Stored in the same transaction as the feedback it judges, so a published answer always has its result.
export async function recordReviewAttempt(
  db: PoolClient, userId: string, requestId: string, reviewInvitationId: string, outcome: ReviewOutcome, now: Date,
) {
  await db.query(`
    INSERT INTO review_attempts (user_id, request_id, review_invitation_id, outcome, note, answered_at)
    VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING
  `, [userId, requestId, reviewInvitationId, outcome.result, outcome.note, now]);
}


interface InvitationRow {
  id: string;
  originRequestId: string;
  proposal: ReviewProposal;
  dueAt: Date;
  questionRequestId: string | null;
  cancelled: boolean;
  discussionVersion: string | null;
  sources: SavedSource[];
  conversationId: string;
  conversationTitle: string | null;
  goalId: string | null;
}

export async function readLearningRecord(db: Pool | PoolClient, userId: string): Promise<LearningRecord> {
  const { rows: invitations } = await db.query<InvitationRow>(`
    SELECT r.id, r.origin_request_id AS "originRequestId", r.proposal, r.due_at AS "dueAt",
      r.question_request_id AS "questionRequestId", r.cancelled,
      origin.material_context->>'discussionVersion' AS "discussionVersion", origin.material_context->'sources' AS sources,
      origin.conversation_id AS "conversationId", conversation.title AS "conversationTitle", conversation.goal_id AS "goalId"
    FROM review_invitations r
    JOIN conversation_turns origin ON origin.user_id = r.user_id AND origin.request_id = r.origin_request_id
    JOIN conversation_turns evidence ON evidence.user_id = r.user_id AND evidence.request_id = r.id
    LEFT JOIN conversations conversation ON conversation.user_id = r.user_id AND conversation.id = origin.conversation_id
    WHERE r.user_id = $1 AND r.scheduled AND origin.status = 'complete' AND evidence.status = 'complete'
      AND NOT origin.reply_blocks @> '[{"kind":"unavailable"}]'
      AND NOT coalesce(evidence.reply_blocks @> '[{"kind":"unavailable"}]', false)
      AND ${conversationReviewAvailable}
    ORDER BY evidence.position
  `, [userId]);
  const { rows: attempts } = await db.query<{ invitationId: string; result: ReviewResult; note: string; answeredAt: Date }>(`
    SELECT review_invitation_id AS "invitationId", outcome AS result, note, answered_at AS "answeredAt"
    FROM review_attempts WHERE user_id = $1 ORDER BY answered_at, request_id
  `, [userId]);
  const stopped = new Set((await db.query<{ originRequestId: string }>(
    'SELECT origin_request_id AS "originRequestId" FROM review_topic_stops WHERE user_id = $1', [userId],
  )).rows.map(row => row.originRequestId));
  const { rows: [user] } = await db.query<{ enabled: boolean }>(
    "SELECT review_reminders_enabled AS enabled FROM users WHERE id = $1", [userId],
  );

  const topics = new Map<string, LearningTopic & { lastActivity: number }>();
  for (const invitation of invitations) {
    const latest = invitation.proposal;
    if (!reviewProposalSourceAvailable(invitation.originRequestId, invitation.discussionVersion, invitation.sources, latest)) continue;
    const topic = topics.get(invitation.originRequestId) ?? {
      originRequestId: invitation.originRequestId, topic: latest.topic, sourceLabel: latest.source.label,
      conversationId: invitation.conversationId, conversationTitle: invitation.conversationTitle, goalId: invitation.goalId,
      attempts: [], nextReviewAt: null, nextReviewInvitationId: null,
      stopped: stopped.has(invitation.originRequestId), lastActivity: 0,
    };
    // Invitations come in publication order, so the last one seen carries the current topic wording.
    topic.topic = latest.topic;
    topic.sourceLabel = latest.source.label;
    if (!invitation.questionRequestId && !invitation.cancelled && !topic.stopped) {
      topic.nextReviewAt = invitation.dueAt.toISOString();
      topic.nextReviewInvitationId = invitation.id;
    }
    for (const attempt of attempts.filter(item => item.invitationId === invitation.id)) {
      topic.attempts.push({ answeredAt: attempt.answeredAt.toISOString(), result: attempt.result, note: attempt.note });
      topic.lastActivity = Math.max(topic.lastActivity, attempt.answeredAt.getTime());
    }
    topic.lastActivity = Math.max(topic.lastActivity, invitation.dueAt.getTime());
    topics.set(invitation.originRequestId, topic);
  }
  const ordered = [...topics.values()].sort((a, b) => b.lastActivity - a.lastActivity)
    .map(({ lastActivity: _lastActivity, ...topic }) => topic);
  return { remindersEnabled: user?.enabled === true, topics: ordered };
}

// Stopping a topic cancels its pending invitation and keeps later proposals from it unscheduled. Stopping twice
// changes nothing.
export async function stopReviewTopic(db: PoolClient, userId: string, originRequestId: string) {
  const { rowCount } = await db.query(
    "SELECT 1 FROM review_invitations WHERE user_id = $1 AND origin_request_id = $2", [userId, originRequestId],
  );
  if (!rowCount) return false;
  await db.query(`
    INSERT INTO review_topic_stops (user_id, origin_request_id) VALUES ($1, $2) ON CONFLICT DO NOTHING
  `, [userId, originRequestId]);
  await db.query(`
    UPDATE review_invitations SET cancelled = true
    WHERE user_id = $1 AND origin_request_id = $2 AND question_request_id IS NULL AND NOT cancelled
  `, [userId, originRequestId]);
  return true;
}

// Shows reminders again. Each topic keeps its own schedule and stop state.
export async function resumeReviewReminders(db: PoolClient, userId: string) {
  await db.query("UPDATE users SET review_reminders_enabled = true WHERE id = $1", [userId]);
}
