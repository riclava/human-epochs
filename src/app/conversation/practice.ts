import type { Pool, PoolClient } from "pg";
import { conversationContentText, type ConversationContent, type StartPractice } from "../../contracts/conversation.js";
import { readCommandReceipt, runCommand } from "../../objects/commands.js";
import { memoryApplies } from "../../objects/memories/relevance.js";
import { readReviewInvitations, reviewConversationEvidenceAvailable } from "../../objects/reviews/invitations.js";
import type { ReviewProposal } from "../../objects/reviews/proposal.js";
import { publishReviewQuestion } from "../../objects/reviews/question.js";
import type { ObserveRun } from "../../runtime/diagnostics.js";
import { practiceEvidenceText, repeatsPracticeQuestion, type PracticeEvidence } from "../../runtime/practice.js";
import { createTurnRunner } from "../../runtime/run-turn.js";
import { inTransaction } from "../../storage/transaction.js";
import type { createAgentSettingsService } from "../agent-settings.js";

function practiceReplyText(blocks: ConversationContent | null) {
  if (!blocks || blocks.some(block => block.kind === "unavailable")) return "";
  const learningBlocks = blocks.filter(block =>
    block.kind === "text" || block.kind === "excerpt" || block.kind === "event_log" || block.kind === "diagram");
  const reply = conversationContentText(learningBlocks)?.trim() ?? "";
  const quotes = new Set(learningBlocks.flatMap(block =>
    "citations" in block ? (block.citations ?? []).map(citation => citation.quote) : []));
  return [reply, ...Array.from(quotes).filter(quote => !reply.includes(quote))].filter(Boolean).join("\n\n");
}

export function hasPracticeReply(blocks: ConversationContent | null) {
  return !!practiceReplyText(blocks);
}

interface PublishedTurn {
  requestId: string;
  conversationId: string;
  question: string;
  blocks: ConversationContent;
  authorized: boolean;
  memoryScope: { body: string; topic: string }[];
}

async function publishedTurns(db: Pool | PoolClient, userId: string, conversationId: string | null, requestIds?: string[]) {
  const { rows } = await db.query<PublishedTurn>(`
    SELECT t.request_id AS "requestId", t.conversation_id AS "conversationId", t.message_text AS question, t.reply_blocks AS blocks,
      NOT EXISTS (
        SELECT 1 FROM conversation_memory_sources s JOIN personal_memories m ON m.user_id = s.user_id AND m.id = s.memory_id
        WHERE s.user_id = t.user_id AND s.request_id = t.request_id
          AND (m.body IS NULL OR NOT m.authorized_for_tutoring OR m.expires_at <= clock_timestamp())
      ) AS authorized,
      ARRAY(
        SELECT jsonb_build_object('topic', m.topic, 'body', m.body) FROM conversation_memory_sources s
        JOIN personal_memories m ON m.user_id = s.user_id AND m.id = s.memory_id
        WHERE s.user_id = t.user_id AND s.request_id = t.request_id AND m.body IS NOT NULL AND m.topic <> ''
      ) AS "memoryScope"
    FROM conversation_turns t
    WHERE t.user_id = $1 AND ($2::uuid IS NULL OR t.conversation_id = $2) AND t.kind = 'user' AND t.status = 'complete'
      AND t.review_invitation_id IS NULL AND ($3::uuid[] IS NULL OR t.request_id = ANY($3))
    ORDER BY t.position
  `, [userId, conversationId, requestIds ?? null]);
  return rows;
}

function publicEvidence(turn: PublishedTurn, question: string): PracticeEvidence["origin"] | undefined {
  if (!turn.authorized || !turn.memoryScope.every(memory => memoryApplies(question, memory))) return;
  const reply = practiceReplyText(turn.blocks);
  if (reply) return { requestId: turn.requestId, question: turn.question, reply };
}

async function readOrigin(db: Pool | PoolClient, userId: string, conversationId: string, originRequestId: string) {
  const [turn] = await publishedTurns(db, userId, conversationId, [originRequestId]);
  return turn && publicEvidence(turn, turn.question);
}

export async function loadPracticeEvidenceText(
  db: PoolClient, userId: string, originRequestId: string, requestIds: string[], historyBytes: number,
) {
  const turns = await publishedTurns(db, userId, null, requestIds);
  const anchor = turns.find(turn => turn.requestId === originRequestId);
  const origin = anchor && publicEvidence(anchor, anchor.question);
  if (!origin || turns.length !== requestIds.length) return;
  const history = turns.flatMap(turn => {
    const evidence = turn.requestId !== originRequestId && turn.conversationId === anchor.conversationId
      && publicEvidence(turn, origin.question);
    return evidence ? [evidence] : [];
  });
  if (history.length !== turns.length - 1) return;
  return practiceEvidenceText({ origin, history, previousQuestions: [] }, historyBytes);
}

async function previousQuestions(db: Pool | PoolClient, userId: string, conversationId: string) {
  const { rows } = await db.query<{ id: string }>(`
    SELECT r.id FROM review_invitations r
    JOIN conversation_turns t ON t.user_id = r.user_id AND t.request_id = r.question_request_id
    WHERE r.user_id = $1 AND t.conversation_id = $2
    ORDER BY t.position
  `, [userId, conversationId]);
  const available = new Map((await readReviewInvitations(db, userId, rows.map(row => row.id)))
    .map(review => [review.reviewInvitationId, review.proposal]));
  return rows.flatMap(({ id }) => {
    const item = available.get(id);
    return item ? [{ question: item.question, knowledgePoint: item.knowledgePoint, practiceDedupe: item.practiceDedupe }] : [];
  });
}

function readEvidence(pool: Pool, userId: string, conversationId: string, originRequestId: string) {
  return inTransaction(pool, async db => {
    await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    const turns = await publishedTurns(db, userId, conversationId);
    const anchor = turns.find(turn => turn.requestId === originRequestId);
    const origin = anchor && publicEvidence(anchor, anchor.question);
    if (!origin) return;
    const history = turns.flatMap(turn => {
      const evidence = turn.requestId !== originRequestId && publicEvidence(turn, origin.question);
      return evidence ? [evidence] : [];
    });
    return { origin, history, previousQuestions: await previousQuestions(db, userId, conversationId) };
  });
}

type StartResult = { questionRequestId: string };
type Refusal = "missing" | "conflict" | "unavailable";
type PracticePosition = { kind: "ready"; skipQuestionRequestId?: string }
  | { kind: "existing"; objectId: string; result: StartResult } | "conflict";

async function practicePosition(db: Pool | PoolClient, userId: string, conversationId: string, input: StartPractice): Promise<PracticePosition> {
  const { originRequestId, previousQuestionRequestId } = input;
  if (previousQuestionRequestId) {
    const successor = await readSuccessor(db, userId, conversationId, originRequestId, previousQuestionRequestId);
    if (successor) return successor;
  }
  const { rows: [latest] } = await db.query<{
    kind: string; invitationId: string | null; busy: boolean; complete: boolean;
  }>(`
    SELECT t.kind, t.review_invitation_id AS "invitationId",
      (t.status = 'pending' AND t.lease_until > clock_timestamp()) AS busy,
      (t.status = 'complete') AS complete
    FROM conversation_turns t WHERE t.user_id = $1 AND t.conversation_id = $2 ORDER BY t.position DESC LIMIT 1
  `, [userId, conversationId]);
  if (latest?.busy) return "conflict";
  const [current] = latest?.invitationId ? await readReviewInvitations(db, userId, [latest.invitationId]) : [];
  const sameOrigin = current?.manual && current.originRequestId === originRequestId;
  if (previousQuestionRequestId) {
    if (!sameOrigin || current.questionRequestId !== previousQuestionRequestId) return "conflict";
    if (latest?.kind === "review_question") return { kind: "ready", skipQuestionRequestId: previousQuestionRequestId };
    return latest?.complete ? { kind: "ready" } : "conflict";
  }
  if (latest?.kind === "review_question" && current) {
    return sameOrigin && current.questionRequestId
      ? { kind: "existing", objectId: current.reviewInvitationId, result: { questionRequestId: current.questionRequestId } }
      : "conflict";
  }
  return { kind: "ready" };
}

async function readSuccessor(
  db: Pool | PoolClient, userId: string, conversationId: string, originRequestId: string, previousQuestionRequestId: string,
): Promise<Extract<PracticePosition, { kind: "existing" }> | undefined> {
  const { rows: [candidate] } = await db.query<{ id: string }>(`
    SELECT r.id FROM review_invitations r
    JOIN conversation_turns t ON t.user_id = r.user_id AND t.request_id = r.question_request_id
    WHERE r.user_id = $1 AND t.conversation_id = $2 AND r.origin_request_id = $3 AND r.manual
      AND r.proposal->>'previousQuestionRequestId' = $4
    ORDER BY t.position LIMIT 1
  `, [userId, conversationId, originRequestId, previousQuestionRequestId]);
  const [review] = candidate ? await readReviewInvitations(db, userId, [candidate.id]) : [];
  if (review?.questionRequestId) {
    return { kind: "existing", objectId: review.reviewInvitationId, result: { questionRequestId: review.questionRequestId } };
  }
}

export function createPracticeStarter(pool: Pool, settings: Pick<ReturnType<typeof createAgentSettingsService>, "execution">, now: () => Date) {
  return async function startPractice(userId: string, conversationId: string, input: StartPractice, observe?: ObserveRun) {
    const command = { ...input, conversationId, operation: "start_practice" };
    const { originRequestId, commandId, previousQuestionRequestId } = command;
    const receipt = await readCommandReceipt<StartResult>(pool, userId, "review", command);
    if (receipt) return receipt;
    if (!await readOrigin(pool, userId, conversationId, originRequestId)) {
      return { kind: "refused", reason: "missing" } as const;
    }
    const initialPosition = await practicePosition(pool, userId, conversationId, input);
    if (initialPosition === "conflict") return { kind: "refused", reason: initialPosition } as const;

    let proposal: ReviewProposal | undefined;
    if (initialPosition.kind === "ready") {
      const [evidence, config] = await Promise.all([readEvidence(pool, userId, conversationId, originRequestId), settings.execution()]);
      try {
        if (evidence) proposal = await createTurnRunner(config.model).preparePractice(evidence, config.settings, { observe });
      } catch {
        // Another device may have published the question while this call was running.
      }
    }

    return runCommand<Refusal, StartResult, null>(pool, userId, "review", command, {
      execute: async db => {
        const current = await readOrigin(db, userId, conversationId, originRequestId);
        if (!current) return "missing";
        const position = await practicePosition(db, userId, conversationId, input);
        if (position === "conflict") return position;
        if (position.kind === "existing") return position;
        if (!proposal) return initialPosition.kind === "ready" ? "unavailable" : "conflict";
        if (!proposal.conversationEvidence || !current.reply.includes(proposal.quote)
          || !await reviewConversationEvidenceAvailable(db, userId, conversationId, proposal.conversationEvidence)) return "missing";
        if (repeatsPracticeQuestion(proposal, await previousQuestions(db, userId, conversationId))) return "conflict";
        if (!await publishReviewQuestion(db, userId, conversationId, commandId, commandId, proposal.question,
          undefined, position.skipQuestionRequestId)) return "conflict";
        await db.query(`
          INSERT INTO review_invitations (user_id, id, origin_request_id, due_at, proposal, question_request_id, manual)
          VALUES ($1, $2, $3, $4, $5, $2, true)
        `, [userId, commandId, originRequestId, now(), {
          ...proposal, ...(previousQuestionRequestId ? { previousQuestionRequestId } : {}),
        }]);
        return { objectId: commandId, result: { questionRequestId: commandId } };
      },
      view: async () => null,
    });
  };
}
