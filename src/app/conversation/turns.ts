import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  conversationContentSchema, type ConversationContent, type ConversationMaterialContext, type ConversationMaterialSelection,
  type ConversationTurn, type ReviewQuestionTurn, type SendConversationCommand, type UserConversationTurn,
} from "../../contracts/conversation.js";
import { readPendingReviews, readReviewInvitations, scheduleReviewInvitation, type StoredReviewInvitation } from "../../objects/reviews/invitations.js";
import { readChoiceAnswer } from "../../objects/reviews/practice-answer.js";
import { recordReviewAttempt } from "../../objects/reviews/record.js";
import { intervalForOutcome } from "../../objects/reviews/proposal.js";
import type { TurnReply } from "../../runtime/run-turn.js";
import { inTransaction } from "../../storage/transaction.js";
import { applyReviewSchedule, type ReviewScheduleTarget } from "../../objects/reviews/reschedule.js";
import { mayRequestReviewSchedule } from "../../runtime/review-schedule-intent.js";
import { enqueueExtraction } from "../../objects/memories/candidates.js";
import { canStartConversationAt, isDeletedConversation, touchConversation } from "../../objects/conversations/conversations.js";
import { enqueueSummary } from "./summaries.js";
import { materialView, namedMaterial, resolveMaterialContext, type StoredMaterialContext } from "./materials.js";
import { hasPracticeReply } from "./practice.js";

const maxAttempts = 3;
const columns = `request_id AS "requestId", message_text AS "messageText",
  reply_blocks AS "replyBlocks", question_blocks AS "questionBlocks",
  CASE WHEN status = 'pending' AND lease_until <= clock_timestamp()
       THEN CASE WHEN attempt < ${maxAttempts} THEN 'retryable' ELSE 'failed' END
       ELSE status END AS status, material_context AS "materialContext", explanation_source AS "explanationSource",
       review_invitation_id AS "reviewInvitationId", practice_choice_text AS "savedPracticeChoiceText", kind`;
const lease = "clock_timestamp() + interval '90 seconds'";

type StoredUserTurn = Omit<UserConversationTurn, "materialContext" | "explanationSource"> & {
  reviewInvitationId: string | null;
  materialContext: StoredMaterialContext | null;
  explanationSource: UserConversationTurn["explanationSource"] | null;
  savedPracticeChoiceText: string | null;
};
type StoredTurn = StoredUserTurn | (Omit<ReviewQuestionTurn, "reviewInvitationId"> & { reviewInvitationId: string | null });

function unavailableBlocks(blocks: ConversationContent): ConversationContent {
  return blocks.map(({ id }) => ({ kind: "unavailable", id }));
}

function publicTurn(row: StoredTurn, reviewAvailable = true): ConversationTurn {
  const { requestId, kind, status } = row;
  if (kind === "review_question") {
    return {
      requestId, kind, status,
      questionBlocks: reviewAvailable ? row.questionBlocks : unavailableBlocks(row.questionBlocks),
      ...(reviewAvailable && row.reviewInvitationId ? { reviewInvitationId: row.reviewInvitationId } : {}),
    };
  }
  const { messageText, replyBlocks, materialContext, explanationSource } = row;
  return {
    requestId, kind, status, messageText,
    replyBlocks: !reviewAvailable && replyBlocks ? unavailableBlocks(replyBlocks) : replyBlocks,
    ...(materialContext ? { materialContext: materialView(materialContext) } : {}),
    ...(explanationSource ? { explanationSource } : {}),
    ...(!row.reviewInvitationId && status === "complete" && replyBlocks && hasPracticeReply(replyBlocks) ? { canStartPractice: true } : {}),
    ...(row.savedPracticeChoiceText ? { practiceChoiceText: row.savedPracticeChoiceText } : {}),
  };
}

function nextPractice(review: StoredReviewInvitation | undefined) {
  return review?.manual && review.questionRequestId
    ? { practiceNext: { originRequestId: review.originRequestId, previousQuestionRequestId: review.questionRequestId } }
    : {};
}

function practiceAnswerTo(review: StoredReviewInvitation | undefined) {
  return review?.manual && review.questionRequestId ? { practiceAnswerTo: review.questionRequestId } : {}
}

function practiceFeedbackActions(review?: StoredReviewInvitation, followup?: StoredReviewInvitation) {
  return {
    ...nextPractice(review),
    ...(review?.manual && followup ? {
      practiceFollowup: { reviewInvitationId: followup.reviewInvitationId, scheduled: followup.scheduled },
    } : {}),
  };
}

export async function readTurns(db: PoolClient, userId: string, conversationId: string): Promise<ConversationTurn[]> {
  const result = await db.query<StoredTurn>(`
    SELECT ${columns} FROM conversation_turns WHERE user_id = $1 AND conversation_id = $2 ORDER BY position
  `, [userId, conversationId]);
  const ids = [...new Set(result.rows.flatMap(row => row.reviewInvitationId ? [row.reviewInvitationId] : []))];
  const reviewAnswers = result.rows.flatMap(row => row.kind === "user" && row.reviewInvitationId ? [row.requestId] : []);
  const available = new Map((await readReviewInvitations(db, userId, [...ids, ...reviewAnswers]))
    .map(review => [review.reviewInvitationId, review]));
  const used = await readMemoryUse(db, userId, result.rows.map(row => row.requestId));
  return result.rows.map(row => {
    const turn = publicTurn(row, !row.reviewInvitationId || available.has(row.reviewInvitationId));
    const review = row.reviewInvitationId ? available.get(row.reviewInvitationId) : undefined;
    if (turn.kind === "review_question") {
      const hint = review?.proposal.hint;
      const latest = result.rows.at(-1) === row;
      return {
        ...turn, ...(latest ? nextPractice(review) : {}),
        ...(review?.proposal.practice ? { practice: review.proposal.practice } : {}),
        ...(hint && review.hintClaimed ? { hint: { text: hint } } : hint && latest ? { hint: {} } : {}),
      };
    }
    const memoryIds = used.get(row.requestId);
    return { ...turn, ...practiceAnswerTo(review), ...(memoryIds ? { memoryIds } : {}),
      ...(turn.status === "complete" ? practiceFeedbackActions(review, available.get(row.requestId)) : {}) };
  });
}

async function readMemoryUse(db: PoolClient, userId: string, requestIds: string[]) {
  const { rows } = await db.query<{ requestId: string; memoryIds: string[] }>(`
    SELECT request_id AS "requestId", array_agg(memory_id ORDER BY memory_id) AS "memoryIds" FROM conversation_memory_sources
    WHERE user_id = $1 AND request_id = ANY($2::uuid[]) GROUP BY request_id
  `, [userId, requestIds]);
  return new Map(rows.map(row => [row.requestId, row.memoryIds]));
}

type Claim = { attempt: number; deadline: Date };
export type ReceiptReviewContext = { receivedAt: Date; timeZone: string; reviewScheduleTargets: ReviewScheduleTarget[] };
type Receipt =
  | { kind: "conflict"; message: string }
  | { kind: "existing"; turn: ConversationTurn; attempt: number }
  | { kind: "invalid_material" | "invalid_review" | "invalid_location" | "deleted" }
  | ({ kind: "claimed"; materialContext?: StoredMaterialContext; reviewInvitationId?: string } & Claim & ReceiptReviewContext);

export function receiveTurn(pool: Pool, userId: string, command: SendConversationCommand, receivedAt = new Date()): Promise<Receipt> {
  const { conversationId, requestId, messageText, materialSelection, reviewInvitationId, goalId, locationId, timeZone = "UTC" } = command;
  return inTransaction(pool, async db => {
    // Serialize receipts for this user. The lock ends before model generation.
    await db.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
    const params = [userId, requestId];
    const existing = (await db.query<StoredTurn & ReceiptReviewContext & { matches: boolean; attempt: number; conversationId: string }>(`
      SELECT ${columns}, attempt, received_at AS "receivedAt", time_zone AS "timeZone", review_schedule_targets AS "reviewScheduleTargets",
        conversation_id AS "conversationId", ($3::jsonb IS NULL OR material_selection = $3::jsonb) AS matches
      FROM conversation_turns WHERE user_id = $1 AND request_id = $2 FOR UPDATE
    `, [...params, materialSelection ?? null])).rows[0];

    if (existing) {
      if (existing.kind !== "user" || existing.conversationId !== conversationId || (existing.savedPracticeChoiceText ?? existing.messageText) !== messageText
        || !existing.matches || (reviewInvitationId && reviewInvitationId !== existing.reviewInvitationId)) {
        return { kind: "conflict", message: "这条消息已保存，修改内容后请作为新消息发送。" };
      }
      if (existing.status !== "retryable") {
        return { kind: "existing", turn: await publicUserTurn(db, userId, existing), attempt: existing.attempt };
      }
      const retry = await db.query<Claim>(`
        UPDATE conversation_turns SET status = 'pending', lease_until = ${lease}, attempt = attempt + 1
        WHERE user_id = $1 AND request_id = $2 RETURNING attempt, lease_until AS deadline
      `, params);
      return { kind: "claimed", ...retry.rows[0]!, materialContext: existing.materialContext ?? undefined,
        reviewInvitationId: existing.reviewInvitationId ?? undefined, receivedAt: existing.receivedAt, timeZone: existing.timeZone,
        reviewScheduleTargets: existing.reviewScheduleTargets };
    }

    if (await isDeletedConversation(db, userId, conversationId)) return { kind: "deleted" };
    if (locationId && !await canStartConversationAt(db, userId, conversationId, locationId)) return { kind: "invalid_location" };
    // Each conversation has at most one reply in progress. Other conversations of the same user are independent.
    const open = (await db.query<StoredTurn>(`
      SELECT ${columns} FROM conversation_turns
      WHERE user_id = $1 AND conversation_id = $2 AND status IN ('pending', 'retryable') FOR UPDATE
    `, [userId, conversationId])).rows[0];
    if (open?.status === "pending") {
      return { kind: "conflict", message: "上一条消息正在回复。请稍后再发送。" };
    }

    const selection = materialSelection ?? (reviewInvitationId ? undefined : namedMaterial(messageText));
    const materialContext = selection ? await resolveMaterialContext(db, userId, conversationId, requestId, selection) : null;
    if (selection && !materialContext) return { kind: "invalid_material" };
    const review = reviewInvitationId ? await reviewToAnswer(db, userId, conversationId, reviewInvitationId) : undefined;
    if (reviewInvitationId && !review) return { kind: "invalid_review" };
    const practice = review?.proposal.practice;
    const choice = practice && "options" in practice ? readChoiceAnswer(practice, messageText) : undefined;
    if (practice && "options" in practice && !choice) {
      return { kind: "conflict", message: "请为这道练习题选择有效答案。" };
    }
    if (open) {
      // Close the previous retry before advancing the conversation.
      await db.query(`
        UPDATE conversation_turns SET status = 'failed', lease_until = NULL WHERE user_id = $1 AND request_id = $2
      `, [userId, open.requestId]);
    }
    await touchConversation(db, userId, conversationId, messageText, goalId, locationId);
    // A retry keeps the initial targets and their revisions, even if a different review is now waiting.
    const pending = !selection && !reviewInvitationId && mayRequestReviewSchedule(messageText) ? await readPendingReviews(db, userId) : [];
    const reviewScheduleTargets = pending.map(({ reviewInvitationId, scheduleRevision }) => ({ reviewInvitationId, scheduleRevision }));
    const inserted = await db.query<Claim>(`
      INSERT INTO conversation_turns (user_id, conversation_id, request_id, message_text, status, lease_until, material_selection, material_context,
        review_invitation_id, received_at, time_zone, review_schedule_targets, practice_choice_text)
      VALUES ($1, $7, $2, $3, 'pending', ${lease}, $4, $5, $6, $8, $9, $10, $11)
      RETURNING attempt, lease_until AS deadline
    `, [...params, choice?.text ?? messageText, selection ?? null, materialContext, reviewInvitationId ?? null, conversationId,
      receivedAt, timeZone, JSON.stringify(reviewScheduleTargets), choice ? messageText : null]);
    return { kind: "claimed", ...inserted.rows[0]!, materialContext: materialContext ?? undefined,
      reviewInvitationId, receivedAt, timeZone, reviewScheduleTargets };
  });
}

// A review answer belongs right after its question in the same conversation.
async function reviewToAnswer(db: PoolClient, userId: string, conversationId: string, reviewInvitationId: string) {
  const { rows: [latest] } = await db.query<{ request_id: string }>(`
    SELECT request_id FROM conversation_turns WHERE user_id = $1 AND conversation_id = $2 ORDER BY position DESC LIMIT 1
  `, [userId, conversationId]);
  const [review] = await readReviewInvitations(db, userId, [reviewInvitationId]);
  return latest && review?.questionRequestId === latest.request_id ? review : undefined;
}

async function publicUserTurn(db: Pool | PoolClient, userId: string, row: StoredUserTurn) {
  const reviews = row.reviewInvitationId ? await readReviewInvitations(db, userId, [row.reviewInvitationId, row.requestId]) : [];
  const review = reviews.find(item => item.reviewInvitationId === row.reviewInvitationId);
  return { ...publicTurn(row, !row.reviewInvitationId || !!review), ...practiceAnswerTo(review),
    ...(row.status === "complete" ? practiceFeedbackActions(review, reviews.find(item => item.reviewInvitationId === row.requestId)) : {}) };
}

export interface TurnMemory {
  memoryRevision: number;
  guarded: boolean;
  memoryIds: string[];
  summarySourceRequestIds: string[];
}

async function currentTurn(db: Pool | PoolClient, userId: string, requestId: string) {
  const result = await db.query<StoredTurn>(`
    SELECT ${columns} FROM conversation_turns WHERE user_id = $1 AND request_id = $2
  `, [userId, requestId]);
  const row = result.rows[0];
  if (!row) return null;
  return row.kind === "user" ? publicUserTurn(db, userId, row) : publicTurn(row,
    !!row.reviewInvitationId && (await readReviewInvitations(db, userId, [row.reviewInvitationId])).length > 0);
}

export async function stopActiveTurn(pool: Pool, userId: string, requestId: string) {
  const stopped = await pool.query<StoredTurn & { attempt: number }>(`
    UPDATE conversation_turns SET status = 'stopped', lease_until = NULL
    WHERE user_id = $1 AND request_id = $2 AND status = 'pending' AND lease_until > clock_timestamp()
    RETURNING ${columns}, attempt
  `, [userId, requestId]);
  const row = stopped.rows[0];
  if (row) return { turn: row.kind === "user" ? await publicUserTurn(pool, userId, row) : publicTurn(row), stoppedAttempt: row.attempt };
  return { turn: await currentTurn(pool, userId, requestId) };
}

export async function isActiveAttempt(pool: Pool, userId: string, requestId: string, attempt: number) {
  const result = await pool.query(`
    SELECT 1 FROM conversation_turns WHERE user_id = $1 AND request_id = $2 AND attempt = $3
    AND status = 'pending' AND lease_until > clock_timestamp()
  `, [userId, requestId, attempt]);
  return result.rowCount === 1;
}

export interface PublishOptions {
  memory?: TurnMemory;
  reviewInvitationId?: string;
  now?: () => Date;
  // Memory suggestions need an online model, so guided replies do not queue extraction work.
  extractMemories?: boolean;
}

export function publishTurn(
  pool: Pool, userId: string, requestId: string, attempt: number, output: TurnReply | null,
  { memory, reviewInvitationId, now = () => new Date(), extractMemories = false }: PublishOptions = {},
) {
  return inTransaction(pool, async db => {
    const result = await db.query<{ memory_revision: number }>(
      "SELECT memory_revision FROM users WHERE id = $1 FOR UPDATE", [userId],
    );
    const memoryRevision = result.rows[0]?.memory_revision;
    const invalidMemory = !!(output && memory?.guarded && (memory.memoryRevision !== memoryRevision
      || !await memoriesAreActive(db, userId, memory.memoryIds)));
    const review = reviewInvitationId ? (await readReviewInvitations(db, userId, [reviewInvitationId]))[0] : undefined;
    if (invalidMemory || (reviewInvitationId && !review)) output = null;
    const replyBlocks = output && await blocksForPublication(db, userId, output);
    const params = [userId, requestId, attempt, replyBlocks ? JSON.stringify(replyBlocks) : null, output?.explanationSource ?? null,
      !!(reviewInvitationId && !review), !!(review && output && !output.explanationSource && !output.practiceFeedback)];
    const published = await db.query<StoredUserTurn>(`
      UPDATE conversation_turns SET reply_blocks = $4, explanation_source = $5, lease_until = NULL,
        review_invitation_id = CASE WHEN $7 THEN NULL ELSE review_invitation_id END,
        published_at = CASE WHEN $4::jsonb IS NOT NULL THEN clock_timestamp() END,
        status = CASE WHEN $4::jsonb IS NOT NULL THEN 'complete'
                      WHEN $6 THEN 'failed'
                      WHEN attempt < ${maxAttempts} THEN 'retryable' ELSE 'failed' END
      WHERE user_id = $1 AND request_id = $2 AND attempt = $3
        AND status = 'pending' AND lease_until > clock_timestamp()
      RETURNING ${columns}
    `, params);
    if (published.rows[0]) {
      const publishedAt = now();
      if (replyBlocks && memory) await recordMemoryUse(db, userId, requestId, memory, memoryRevision);
      if (replyBlocks && extractMemories) await enqueueExtraction(db, userId, requestId);
      if (replyBlocks && output?.reviewScheduleTarget) await applyReviewSchedule(db, userId, requestId, replyBlocks, publishedAt, output.reviewScheduleTarget);
      // A review answer keeps the original discussion as its evidence; a new discussion offers its own sources.
      const discussion = review ?? published.rows[0].materialContext;
      if (review && output?.reviewOutcome) {
        await recordReviewAttempt(db, userId, requestId, review.reviewInvitationId, output.reviewOutcome, publishedAt);
      }
      // After an answer, the next interval follows how well the point was recalled.
      const proposal = output?.review && output.reviewOutcome
        ? { ...output.review, afterDays: intervalForOutcome(output.review.afterDays, output.reviewOutcome.result) } : output?.review;
      if (proposal && discussion) {
        await scheduleReviewInvitation(db, userId, requestId, review?.originRequestId ?? requestId, discussion, proposal, publishedAt, !review?.manual);
      }
      const turn = await publicUserTurn(db, userId, published.rows[0]);
      return { turn, outcome: invalidMemory ? "memory_invalidated" : "written" } as const;
    }

    const turn = await currentTurn(db, userId, requestId);
    if (!turn) throw new Error("Conversation receipt missing");
    return { turn, outcome: turn.status === "stopped" ? "stopped" : "stale_attempt" } as const;
  });
}

async function blocksForPublication(db: PoolClient, userId: string, output: TurnReply) {
  const target = output.reviewScheduleTarget;
  const [available] = target ? await readReviewInvitations(db, userId, [target.reviewInvitationId]) : [];
  return conversationContentSchema.parse(output.replyBlocks.map(block => ({
    ...(block.kind === "review_schedule" && !available ? { kind: "unavailable" } : block), id: randomUUID(),
  })));
}

async function memoriesAreActive(db: PoolClient, userId: string, ids: string[]) {
  if (!ids.length) return true;
  const result = await db.query(`
    SELECT id FROM personal_memories WHERE user_id = $1 AND id = ANY($2::uuid[]) AND body IS NOT NULL
    AND authorized_for_tutoring AND (expires_at IS NULL OR expires_at > clock_timestamp())
  `, [userId, ids]);
  return result.rowCount === ids.length;
}

async function recordMemoryUse(db: PoolClient, userId: string, requestId: string, memory: TurnMemory, memoryRevision: number) {
  if (memory.memoryIds.length) {
    await db.query(`
      INSERT INTO conversation_memory_sources (user_id, request_id, memory_id)
      SELECT $1, $2, unnest($3::uuid[])
    `, [userId, requestId, memory.memoryIds]);
  }
  if (memory.memoryRevision === memoryRevision && memory.summarySourceRequestIds.length) {
    await enqueueSummary(db, userId, memoryRevision, memory.summarySourceRequestIds);
  }
}
