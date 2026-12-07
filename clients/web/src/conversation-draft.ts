import { useCallback, useRef, useState } from 'react'
import { z } from 'zod'
import { conversationMaterialSelectionSchema } from '../../../src/contracts/conversation'

const DraftSchema = z.strictObject({
  messageText: z.string(), requestId: z.uuid().optional(), reviewInvitationId: z.uuid().optional(),
  materialSelection: conversationMaterialSelectionSchema.optional(),
  timeZone: z.string().optional(),
  // Not sent yet: a source to attach to the next message, and whether that message leaves the current discussion.
  attachment: z.union([
    z.strictObject({ label: z.string(), text: z.string() }),
    z.strictObject({ materialId: z.uuid(), label: z.string(), length: z.int() }),
  ]).optional(),
  leaveDiscussion: z.boolean().optional(),
  // The learning goal a new conversation starts under, chosen before its first message.
  goalId: z.uuid().optional(),
  locationId: z.uuid().optional(),
})
type Draft = z.infer<typeof DraftSchema>

const draftKey = (userId: string, conversationId: string) => 'throughline:conversation-draft:' + userId + ':' + conversationId

// Prepares a new conversation before it opens: under a goal, as "接着学" on the Today page does, or with a source to
// discuss, as content shared from another app is. Says whether the draft was saved.
export function startConversationDraft(userId: string, conversationId: string, draft: Pick<Draft, 'goalId' | 'attachment' | 'locationId'>) {
  try {
    sessionStorage.setItem(draftKey(userId, conversationId), JSON.stringify({ messageText: '', ...draft }))
    return true
  } catch {
    return false
  }
}

export function useConversationDraft(userId: string, conversationId: string, kind: 'message' | 'answer' = 'message', locationId?: string) {
  const key = draftKey(userId, conversationId) + (kind === 'answer' ? ':answer' : '')
  const [draft, setDraft] = useState<Draft>(() => {
    try {
      const saved = DraftSchema.safeParse(JSON.parse(sessionStorage.getItem(key) ?? 'null'))
      if (saved.success) return saved.data
    } catch { /* Private browsing may prevent storage access. */ }
    return { messageText: '', locationId }
  })
  const currentDraft = useRef(draft)
  const saveDraft = useCallback((next: Draft | ((current: Draft) => Draft)) => {
    const value = typeof next === 'function' ? next(currentDraft.current) : next
    currentDraft.current = value
    setDraft(value)
    try {
      if (value.messageText || value.attachment || value.leaveDiscussion || value.goalId || value.locationId) sessionStorage.setItem(key, JSON.stringify(value))
      else sessionStorage.removeItem(key)
    } catch { /* Editing and sending still work without browser storage. */ }
  }, [key])
  return { draft, currentDraft, saveDraft }
}
