import { reviewCommandSchema, type ReviewCommand } from "../../contracts/learning.js";
import type { ObjectResults } from "../../contracts/objects.js";
import { canStartConversationAt } from "../conversations/conversations.js";
import type { ObjectDefinition } from "../definition.js";
import { answerReviewInvitation, claimReviewHint, scheduleFollowup, stopReviewReminders } from "./invitations.js";
import { publishReviewQuestion } from "./question.js";
import { readLearningRecord, resumeReviewReminders, stopReviewTopic } from "./record.js";
import { undoReviewSchedule } from "./reschedule.js";

function objectOf(command: ReviewCommand) {
  if ("reviewInvitationId" in command) return command.reviewInvitationId;
  return command.operation === "stop_topic" ? command.originRequestId : null;
}

export const reviewObject: ObjectDefinition<"review", "missing" | "conflict" | "invalid_location" | "reschedule_changed"> = {
  type: "review",
  schema: reviewCommandSchema,
  invalid: "请刷新后再试。",
  refusals: {
    missing: [404, "这个复习已不可用。请刷新后再试。"],
    conflict: [409, "对话已更新，请查看最新消息。"],
    invalid_location: [404, "这个项目或目录已不可用。请选择其他位置后再试。"],
    reschedule_changed: [409, "这项复习已更新，无法撤销这次改期。"],
  },
  read: (db, userId) => readLearningRecord(db, userId),
  async execute(db, userId, command, { now }) {
    const done = (result: ObjectResults["review"]) => ({ objectId: objectOf(command), result });
    switch (command.operation) {
      case "accept":
      case "start_review": {
        const { operation, conversationId, commandId, reviewInvitationId } = command;
        const locationId = operation === "accept" ? command.locationId : undefined;
        const started = await answerReviewInvitation(db, userId, reviewInvitationId, now(), {
          operation,
          question: { conversationId, questionRequestId: commandId },
          async publishQuestion(question) {
            if (locationId && !await canStartConversationAt(db, userId, conversationId, locationId)) return "invalid_location";
            return publishReviewQuestion(db, userId, conversationId, commandId, reviewInvitationId, question, locationId);
          },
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
      case "undo_reschedule": {
        const undone = await undoReviewSchedule(db, userId, command.proposal, now());
        return typeof undone === "string" ? undone : { objectId: undone.reviewInvitationId, result: null };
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
