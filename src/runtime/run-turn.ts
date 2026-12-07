import type { ConversationContentDraft, ConversationMode, ConversationProgress, UserConversationTurn } from "../contracts/conversation.js";
import type { ReviewOutcome, ReviewProposal } from "../objects/reviews/proposal.js";
import type { ReviewScheduleTarget } from "../objects/reviews/reschedule.js";
import { defaultAgentSettings, type AgentSettings } from "../contracts/agent-settings.js";
import type { ObserveRun } from "./diagnostics.js";
import { settleProposals, splitConversationReply, type ProposalContext } from "./conversation-blocks.js";
import { guideConversation } from "./local-guidance.js";
import { discussMaterial, type MaterialPublication } from "./material-discussion.js";
import { ModelFailure, type CallModel, type MaterialPrompt, type ReplyDelta, type ConversationMessage, type ModelClient } from "./model.js";
import { limitModelHistory } from "./model-history.js";
import { runModelLoop } from "./model-loop.js";
import { conversationPrompt, memoryDataNote } from "./prompts.js";
import { generatePractice, type PracticeEvidence } from "./practice.js";
import { givePracticeFeedback, type PracticeFeedbackInput } from "./practice-feedback.js";
import { resolveReviewSchedule, type ReviewScheduleContext } from "./review-schedule.js";

export type TurnContext =
  | { kind: "conversation"; history: ConversationMessage[]; memory?: string; proposals?: ProposalContext; reviewSchedule?: ReviewScheduleContext }
  | ({ kind: "practice" } & PracticeFeedbackInput)
  | { kind: "material"; prompt: MaterialPrompt; publication?: MaterialPublication; currentGoalId?: string };

export interface TurnReply {
  replyBlocks: ConversationContentDraft[];
  explanationSource?: UserConversationTurn["explanationSource"];
  review?: ReviewProposal;
  reviewOutcome?: ReviewOutcome;
  practiceFeedback?: true;
  reviewScheduleTarget?: ReviewScheduleTarget;
}

type TurnResult =
  | { kind: "complete"; output: TurnReply }
  | { kind: "failed"; reason: "deadline" | "generation" | "empty_reply" | "stopped" };

interface RunOptions {
  onTextDelta?: ReplyDelta;
  onProgress?: (progress: ConversationProgress) => void;
  observe?: ObserveRun;
  signal?: AbortSignal;
}

function modelCaller(
  model: ModelClient, expiresAt: number, settings: Readonly<AgentSettings>, now: () => number, options: RunOptions,
): CallModel {
  let calls = 0;
  return async input => {
    const remaining = expiresAt - now();
    options.signal?.throwIfAborted();
    if (remaining <= 0) throw new Error("Turn deadline reached");
    const timeout = AbortSignal.timeout(Math.min(remaining, settings.modelTimeoutSeconds * 1_000));
    const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
    const call = ++calls;
    const start = performance.now();
    try {
      const result = await model({ ...input, signal, maxOutputTokens: settings.maxOutputTokens,
        onTextDelta: options.onTextDelta && (text => {
          if (signal.aborted || now() >= expiresAt) return;
          const delta = text.replaceAll("\u0000", "");
          if (delta) options.onTextDelta?.(delta);
        }),
      });
      signal.throwIfAborted();
      if (now() >= expiresAt) throw new Error("Turn deadline reached");
      options.observe?.({ event: "model", call, elapsedMs: Math.round(performance.now() - start), outcome: result.kind, usage: result.usage });
      return result;
    } catch (error) {
      const failure = error instanceof ModelFailure ? error : undefined;
      const outcome = options.signal?.aborted ? "stopped" : now() >= expiresAt ? "deadline"
        : timeout.aborted ? "timeout" : failure?.reason ?? "request_failed";
      options.observe?.({ event: "model", call, elapsedMs: Math.round(performance.now() - start), outcome,
        httpStatus: failure?.status, usage: failure?.usage });
      throw error;
    }
  };
}

export function createTurnRunner(model: ModelClient | null, now = Date.now) {
  const mode: ConversationMode = model ? "model" : "guided";

  async function runTurn(
    context: TurnContext, deadline: Date, settings: Readonly<AgentSettings> = defaultAgentSettings, options: RunOptions = {},
  ): Promise<TurnResult> {
    const expiresAt = deadline.getTime();
    if (now() >= expiresAt) return { kind: "failed", reason: "deadline" };

    const callModel = model && modelCaller(model, expiresAt, settings, now, {
      ...options, onTextDelta: context.kind === "conversation" ? options.onTextDelta : undefined,
    });
    let output: TurnReply;
    try {
      options.signal?.throwIfAborted();
      switch (context.kind) {
        case "conversation": {
          const latest = context.history.at(-1);
          if (latest?.role !== "user" || !latest.content.trim()) return { kind: "failed", reason: "empty_reply" };
          const reply = callModel
            ? await runModelLoop(callModel, {
              system: context.memory ? conversationPrompt + "\n" + memoryDataNote : conversationPrompt,
              messages: context.memory
                ? [{ role: "user", content: context.memory }, ...context.history]
                : limitModelHistory(context.history, settings.historyBytes), format: "text",
            })
            : guideConversation(context.history);
          output = textReply(reply.replace(/[\u0000\uD800-\uDFFF]/gu, "").trim(), latest.content, context);
          break;
        }
        case "material": {
          const { replyBlocks, explanationSource, review, reviewOutcome, goalProgress } = await discussMaterial(context.publication, context.prompt, callModel, settings, options);
          // A recalled review answer may suggest new progress for the conversation's goal, shown after the feedback.
          const progress = goalProgress && context.currentGoalId
            ? [{ kind: "goal_progress_proposal" as const, progress: goalProgress, goalId: context.currentGoalId }] : [];
          output = { replyBlocks: [...replyBlocks, ...progress], explanationSource, ...(review ? { review } : {}), ...(reviewOutcome ? { reviewOutcome } : {}) };
          break;
        }
        case "practice": {
          const feedback = callModel && await givePracticeFeedback(context, callModel);
          if (!feedback) return { kind: "failed", reason: "empty_reply" };
          const progress = feedback.goalProgress && context.goal
            ? [{ kind: "goal_progress_proposal" as const, progress: feedback.goalProgress, goalId: context.goal.id }] : [];
          output = {
            replyBlocks: [{ kind: "text", text: feedback.feedback }, ...progress], practiceFeedback: true,
            review: feedback.review, reviewOutcome: feedback.outcome,
          };
          break;
        }
      }
      options.signal?.throwIfAborted();
    } catch {
      if (options.signal?.aborted) return { kind: "failed", reason: "stopped" };
      return { kind: "failed", reason: now() >= expiresAt ? "deadline" : "generation" };
    }

    if (now() >= expiresAt) return { kind: "failed", reason: "deadline" };
    return output.replyBlocks.length ? { kind: "complete", output } : { kind: "failed", reason: "empty_reply" };
  }

  async function preparePractice(evidence: PracticeEvidence, settings: Readonly<AgentSettings>, options: Pick<RunOptions, "observe"> = {}) {
    if (!model) return;
    return generatePractice(evidence, modelCaller(model, now() + 90_000, settings, now, options), settings);
  }

  return { mode, runTurn, preparePractice };
}

function textReply(text: string, message: string, context: Extract<TurnContext, { kind: "conversation" }>): TurnReply {
  let reviewScheduleTarget: ReviewScheduleTarget | undefined;
  const blocks = splitConversationReply(text, request => {
    const resolved = resolveReviewSchedule(request, message, context.reviewSchedule);
    if (resolved.block) {
      reviewScheduleTarget = resolved.target;
      return resolved.block;
    }
    return { kind: "text", text: reviewScheduleClarification(resolved.problem, message) };
  });
  const replyBlocks = settleProposals(blocks, context.proposals ?? { knownGoals: [] });
  return reviewScheduleTarget ? { replyBlocks, reviewScheduleTarget } : { replyBlocks };
}

function reviewScheduleClarification(problem: "no_review" | "topic" | "date" | "unclear", message: string) {
  const chinese = /\p{Script=Han}/u.test(message);
  if (problem === "no_review") return chinese ? "目前没有可改期的复习。" : "There are no pending reviews to reschedule.";
  if (problem === "topic") return chinese ? "你想调整哪项复习？请告诉我它的主题。" : "Which review would you like to reschedule?";
  if (problem === "date") return chinese ? "你想把复习改到哪一天？请告诉我具体日期或时间。" : "What date or time should I move the review to?";
  return chinese ? "请告诉我想改哪项复习，以及新的日期。" : "Which review should I move, and to what date?";
}
