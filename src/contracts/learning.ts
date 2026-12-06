import { z } from 'zod'

export type ReviewResult = 'recalled' | 'partial' | 'forgotten'

export interface ReviewAttemptView {
  answeredAt: string
  result: ReviewResult
  note: string
}

// One reviewed discussion: what it is about, every answer so far, and when it comes back.
export interface LearningTopic {
  originRequestId: string
  topic: string
  sourceLabel: string
  conversationId: string
  conversationTitle: string | null
  // The learning goal of the conversation the topic came from.
  goalId: string | null
  attempts: ReviewAttemptView[]
  nextReviewAt: string | null
  nextReviewInvitationId: string | null
  stopped: boolean
}

export interface LearningRecord {
  remindersEnabled: boolean
  topics: LearningTopic[]
}

const id = z.uuid().toLowerCase()
export const reviewCommandSchema = z.discriminatedUnion('operation', [
  // Publishes the due review's question in the conversation the user accepted it from.
  z.strictObject({ operation: z.literal('accept'), commandId: id, reviewInvitationId: id, conversationId: id }),
  z.strictObject({ operation: z.literal('start_review'), commandId: id, reviewInvitationId: id, conversationId: id }),
  z.strictObject({ operation: z.literal('request_hint'), commandId: id, reviewInvitationId: id }),
  z.strictObject({ operation: z.literal('schedule_followup'), commandId: id, reviewInvitationId: id }),
  // Asks again in a day.
  z.strictObject({ operation: z.literal('later'), commandId: id, reviewInvitationId: id }),
  // Moves a waiting review, as an Agent proposal in the user's own reply suggested.
  z.strictObject({
    operation: z.literal('reschedule'), commandId: id, reviewInvitationId: id, afterDays: z.int().min(1).max(30),
    proposal: z.strictObject({ requestId: id, blockId: id }),
  }),
  // Cancels the topic's waiting review and keeps later proposals from it unscheduled.
  z.strictObject({ operation: z.literal('stop_topic'), commandId: id, originRequestId: id }),
  // Turns review reminders off or on for every topic that is not stopped.
  z.strictObject({ operation: z.literal('stop_reminders'), commandId: id }),
  z.strictObject({ operation: z.literal('resume_reminders'), commandId: id }),
])
export type ReviewCommand = z.infer<typeof reviewCommandSchema>
