import type { PoolClient } from "pg";
import { reviewCommandSchema, type ReviewCommand } from "../../contracts/learning.js";
import type { ObjectResults } from "../../contracts/objects.js";
import type { ObjectDefinition } from "../definition.js";
import { readProposal } from "../proposals.js";
import { answerReviewInvitation, claimReviewHint, moveReviewInvitation, scheduleFollowup, stopReviewReminders } from "./invitations.js";
import { publishReviewQuestion } from "./question.js";
import { readLearningRecord, resumeReviewReminders, stopReviewTopic } from "./record.js";

type RescheduleCommand = Extract<ReviewCommand, { operation: "reschedule" }>;

// A reschedule the user confirmed from a proposal in their own reply. The result names the proposal, so every device
// marks it as done.
async function reschedule(db: PoolClient, userId: string, command: RescheduleCommand, now: Date) {
  const { reviewInvitationId, afterDays, proposal } = command;
  const block = await readProposal(db, userId, "review_schedule_proposal", proposal);
  if (!block || block.reviewInvitationId !== reviewInvitationId || block.afterDays !== afterDays) return "missing";
  if (!await moveReviewInvitation(db, userId, reviewInvitationId, new Date(now.getTime() + afterDays * 86_400_000))) return "missing";
  return { proposalBlockId: proposal.blockId };
}

function objectOf(command: ReviewCommand) {
  if ("reviewInvitationId" in command) return command.reviewInvitationId;
  return command.operation === "stop_topic" ? command.originRequestId : null;
}

export const reviewObject: ObjectDefinition<"review", "missing" | "conflict"> = {
  type: "review",
  schema: reviewCommandSchema,
  invalid: "请刷新后再试。",
  refusals: {
    missing: [404, "这个复习已不可用。请刷新后再试。"],
    conflict: [409, "对话已更新，请查看最新消息。"],
  },
  read: (db, userId) => readLearningRecord(db, userId),
  async execute(db, userId, command, { now }) {
    const done = (result: ObjectResults["review"]) => ({ objectId: objectOf(command), result });
    switch (command.operation) {
      case "accept":
      case "start_review": {
        const { operation, conversationId, commandId, reviewInvitationId } = command;
        const started = await answerReviewInvitation(db, userId, reviewInvitationId, now(), {
          operation,
          question: { conversationId, questionRequestId: commandId },
          publishQuestion: question => publishReviewQuestion(db, userId, conversationId, commandId, reviewInvitationId, question),
        });
        return typeof started === "string" ? started : done(started);
      }
      case "later": {
        const answered = await answerReviewInvitation(db, userId, command.reviewInvitationId, now(), { operation: "later" });
        return typeof answered === "string" ? answered : done(answered);
      }
      case "request_hint":
        return await claimReviewHint(db, userId, command.reviewInvitationId, now()) ? done(null) : "missing";
      case "schedule_followup":
        return await scheduleFollowup(db, userId, command.reviewInvitationId) ? done(null) : "missing";
      case "reschedule": {
        const moved = await reschedule(db, userId, command, now());
        return typeof moved === "string" ? moved : done(moved);
      }
      case "stop_topic":
        return await stopReviewTopic(db, userId, command.originRequestId) ? done(null) : "missing";
      case "stop_reminders":
        await stopReviewReminders(db, userId);
        return done(null);
      case "resume_reminders":
        await resumeReviewReminders(db, userId);
        return done(null);
    }
  },
};
