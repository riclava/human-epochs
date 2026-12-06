import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { reviewCommandSchema, type ReviewCommand } from "../../contracts/learning.js";
import { touchConversation } from "../conversations/conversations.js";
import type { ObjectDefinition } from "../definition.js";
import { readProposal } from "../proposals.js";
import { answerReviewInvitation, moveReviewInvitation, stopReviewReminders } from "./invitations.js";
import { readLearningRecord, resumeReviewReminders, stopReviewTopic } from "./record.js";

// An invitation belongs to the user, so the question is published in whichever conversation accepted it, unless a
// reply is being written there.
async function publishReviewQuestion(
  db: PoolClient, userId: string, conversationId: string, requestId: string, reviewInvitationId: string, question: string,
) {
  const { rowCount: generating } = await db.query(`
    SELECT 1 FROM conversation_turns
    WHERE user_id = $1 AND conversation_id = $2 AND status = 'pending' AND lease_until > clock_timestamp()
  `, [userId, conversationId]);
  if (generating) return false;
  if (!await touchConversation(db, userId, conversationId, question)) return false;
  const questionBlocks = JSON.stringify([{ id: randomUUID(), kind: "text", text: question }]);
  const inserted = await db.query(`
    INSERT INTO conversation_turns (user_id, conversation_id, request_id, question_blocks, status, review_invitation_id, kind, published_at)
    VALUES ($1, $2, $3, $4, 'complete', $5, 'review_question', clock_timestamp()) ON CONFLICT (user_id, request_id) DO NOTHING
  `, [userId, conversationId, requestId, questionBlocks, reviewInvitationId]);
  if (inserted.rowCount !== 1) return false;
  await db.query(`
    UPDATE conversation_turns SET status = 'failed', lease_until = NULL
    WHERE user_id = $1 AND conversation_id = $2 AND status IN ('pending', 'retryable') AND request_id <> $3
  `, [userId, conversationId, requestId]);
  return true;
}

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
    const done = (result: { questionRequestId: string } | { proposalBlockId: string } | null) => ({ objectId: objectOf(command), result });
    switch (command.operation) {
      case "accept":
      case "later": {
        const conversationId = command.operation === "accept" ? command.conversationId : null;
        const answered = await answerReviewInvitation(db, userId, command, now(), async question => !!conversationId
          && await publishReviewQuestion(db, userId, conversationId, command.commandId, command.reviewInvitationId, question));
        return typeof answered === "string" ? answered : done(answered);
      }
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
