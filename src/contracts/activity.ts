import { z } from "zod";
import { CourseContentSchema } from "./course-content.js";

const text = z.string().refine(value => value.trim().length > 0, "Expected non-blank text");
const id = z.uuid().toLowerCase();
const revision = z.int().positive().max(2147483647);

export const ActivityViewSchema = z.strictObject({
  activityId: id,
  revision,
  ...CourseContentSchema.shape,
  courseVersion: text,
  allowedActions: z.tuple([z.literal("view"), z.literal("requestHint").optional()]),
  claimedHints: z.array(text),
});

export type ActivityView = z.infer<typeof ActivityViewSchema>;

export const activityCommandSchema = z.discriminatedUnion("operation", [
  // Claims the next hint. The revision is the one the user saw, so two devices cannot claim the same hint twice.
  z.strictObject({ operation: z.literal("request_hint"), commandId: id, activityId: id, expectedRevision: revision }),
  // Starts the practice that follows a finished material discussion, or returns the one already started from it.
  z.strictObject({ operation: z.literal("start"), commandId: id, requestId: id }),
]);
export type ActivityCommand = z.infer<typeof activityCommandSchema>;
export type RequestHintCommand = Extract<ActivityCommand, { operation: "request_hint" }>;

// An activity as the library lists it.
export interface ActivitySummary {
  activityId: string;
  title: string;
  revision: number;
  hintsClaimed: number;
  hintsTotal: number;
  // The material discussion it started from, for a link back. Null when it did not start from one, or that
  // conversation was deleted.
  discussion: { conversationId: string; requestId: string } | null;
}

export interface ActivityList {
  activities: ActivitySummary[];
}

export interface ActivityConversationTurn {
  requestId: string;
  expectedRevision: number;
  messageText: string;
  intent: "message" | "hint";
  replyText: string | null;
  status: "pending" | "complete" | "conflict";
}
