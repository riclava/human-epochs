import type { Pool, PoolClient } from "pg";
import type { ConversationContent, StartPractice } from "../../contracts/conversation.js";
import { readCommandReceipt, runCommand } from "../../objects/commands.js";
import { readReviewInvitations, reviewSourceAvailable, reviewSourceValid } from "../../objects/reviews/invitations.js";
import { evidencePassage, type ReviewProposal } from "../../objects/reviews/proposal.js";
import { publishReviewQuestion } from "../../objects/reviews/question.js";
import type { ObserveRun } from "../../runtime/diagnostics.js";
import type { PracticeEvidence } from "../../runtime/practice.js";
import { createTurnRunner } from "../../runtime/run-turn.js";
import type { createAgentSettingsService } from "../agent-settings.js";
import { loadMaterialSources, type StoredMaterialContext } from "./materials.js";

interface PracticeOrigin {
  question: string;
  blocks: ConversationContent;
  material: StoredMaterialContext;
}

function citations(blocks: ConversationContent, material: StoredMaterialContext) {
  if (blocks.some(block => block.kind === "unavailable")) return [];
  return blocks.flatMap(block => block.kind === "excerpt" ? [block.source] : "citations" in block ? block.citations ?? [] : [])
    .filter(citation => material.sources.some(source => source.id === citation.sourceId && !("deleted" in source)
      && reviewSourceValid(material.discussionVersion, source)));
}

export function hasPracticeEvidence(blocks: ConversationContent, material: StoredMaterialContext) {
  return citations(blocks, material).length > 0;
}

async function readOrigin(db: Pool | PoolClient, userId: string, conversationId: string, originRequestId: string) {
  const { rows: [origin] } = await db.query<PracticeOrigin>(`
    SELECT message_text AS question, reply_blocks AS blocks, material_context AS material FROM conversation_turns
    WHERE user_id = $1 AND conversation_id = $2 AND request_id = $3 AND kind = 'user' AND status = 'complete'
      AND material_context IS NOT NULL AND review_invitation_id IS NULL
  `, [userId, conversationId, originRequestId]);
  return origin && hasPracticeEvidence(origin.blocks, origin.material) ? origin : undefined;
}

async function readEvidence(db: Pool, userId: string, originRequestId: string, origin: PracticeOrigin): Promise<PracticeEvidence | undefined> {
  const [sources, { rows }] = await Promise.all([
    loadMaterialSources(db, userId, origin.material),
    db.query<{ question: string }>(`
      SELECT proposal->>'question' AS question FROM review_invitations
      WHERE user_id = $1 AND origin_request_id = $2 ORDER BY due_at DESC, id LIMIT 10
    `, [userId, originRequestId]),
  ]);
  for (const { sourceId, quote } of citations(origin.blocks, origin.material)) {
    const source = sources.find(item => item.id === sourceId && item.text.includes(quote));
    if (source) return { source: { ...source, text: evidencePassage(source.text, quote) },
      discussionQuestion: origin.question, previousQuestions: rows.map(row => row.question) };
  }
}

async function openPractice(db: Pool | PoolClient, userId: string, conversationId: string, originRequestId: string) {
  const { rows: [turn] } = await db.query<{ invitationId: string | null; kind: string }>(`
    SELECT review_invitation_id AS "invitationId", kind FROM conversation_turns
    WHERE user_id = $1 AND conversation_id = $2 ORDER BY position DESC LIMIT 1
  `, [userId, conversationId]);
  if (turn?.kind !== "review_question" || !turn.invitationId) return;
  const [practice] = await readReviewInvitations(db, userId, [turn.invitationId]);
  if (practice?.manual && practice.originRequestId === originRequestId && practice.questionRequestId) {
    return { objectId: practice.reviewInvitationId, result: { questionRequestId: practice.questionRequestId } };
  }
}

type StartResult = { questionRequestId: string };
type Refusal = "missing" | "conflict" | "unavailable";

export function createPracticeStarter(pool: Pool, settings: Pick<ReturnType<typeof createAgentSettingsService>, "execution">, now: () => Date) {
  return async function startPractice(userId: string, conversationId: string, input: StartPractice, observe?: ObserveRun) {
    const command = { ...input, conversationId, operation: "start_practice" };
    const { originRequestId, commandId } = command;
    const receipt = await readCommandReceipt<StartResult>(pool, userId, "review", command);
    if (receipt) return receipt;
    const origin = await readOrigin(pool, userId, conversationId, originRequestId);
    if (!origin) return { kind: "refused", reason: "missing" } as const;

    let proposal: ReviewProposal | undefined;
    if (!await openPractice(pool, userId, conversationId, originRequestId)) {
      const evidence = await readEvidence(pool, userId, originRequestId, origin);
      if (!evidence) return { kind: "refused", reason: "missing" } as const;
      const config = await settings.execution();
      try {
        proposal = await createTurnRunner(config.model).preparePractice(evidence, config.settings, { observe });
      } catch {
        return { kind: "refused", reason: "unavailable" } as const;
      }
      if (!proposal) return { kind: "refused", reason: "unavailable" } as const;
    }

    return runCommand<Refusal, StartResult, null>(pool, userId, "review", command, {
      execute: async db => {
        const current = await readOrigin(db, userId, conversationId, originRequestId);
        if (!current) return "missing";
        const open = await openPractice(db, userId, conversationId, originRequestId);
        if (open) return open;
        if (!proposal) return "conflict";
        const { discussionVersion, sources } = current.material;
        if (!reviewSourceAvailable(discussionVersion, sources, proposal.source)) return "missing";
        if (!await publishReviewQuestion(db, userId, conversationId, commandId, commandId, proposal.question)) return "conflict";
        await db.query(`
          UPDATE review_invitations SET cancelled = true
          WHERE user_id = $1 AND origin_request_id = $2 AND question_request_id IS NULL AND NOT cancelled
        `, [userId, originRequestId]);
        await db.query(`
          INSERT INTO review_invitations (user_id, id, origin_request_id, due_at, proposal, question_request_id, manual)
          VALUES ($1, $2, $3, $4, $5, $2, true)
        `, [userId, commandId, originRequestId, now(), proposal]);
        return { objectId: commandId, result: { questionRequestId: commandId } };
      },
      view: async () => null,
    });
  };
}
