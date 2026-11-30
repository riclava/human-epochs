import { z } from 'zod'

// What the Agent may do for the user without asking each time. Each grant names one action, its object, a period and a
// number of uses; every execution checks the grant again.
export const delegationActions = ['goal_progress', 'save_memory', 'reschedule_review', 'email_review_reminder'] as const
export type DelegationAction = typeof delegationActions[number]
// Inferences need the user's own confirmation, so only stated facts and wishes can be saved under a grant.
export const delegableMemoryKinds = ['statement', 'wish'] as const
export type DelegableMemoryKind = typeof delegableMemoryKinds[number]

export const delegationLimits = { days: 90, uses: 100, active: 20 } as const

const id = z.uuid().toLowerCase()
const period = {
  days: z.int().min(1).max(delegationLimits.days),
  maxUses: z.int().min(1).max(delegationLimits.uses),
}
// The object comes with the action: a goal for progress, memory kinds for saving; the others need none. The address
// for mail is the account's confirmed address at the time of granting.
export const delegationGrantSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('goal_progress'), goalId: id, ...period }),
  z.strictObject({ action: z.literal('save_memory'), memoryKinds: z.array(z.enum(delegableMemoryKinds)).min(1).max(2), ...period }),
  z.strictObject({ action: z.literal('reschedule_review'), ...period }),
  z.strictObject({ action: z.literal('email_review_reminder'), ...period }),
])
export type DelegationGrant = z.infer<typeof delegationGrantSchema>

export const delegationCommandSchema = z.discriminatedUnion('operation', [
  z.strictObject({
    operation: z.literal('grant'), commandId: id, grant: delegationGrantSchema,
    // The Agent proposal this grant was accepted from.
    proposal: z.strictObject({ requestId: id, blockId: id }).optional(),
  }),
  // A new period counts from now; the number of uses cannot fall below what was already used.
  z.strictObject({ operation: z.literal('update'), commandId: id, id, expectedRevision: z.int().positive().max(2147483647), ...period }),
  z.strictObject({ operation: z.literal('revoke'), commandId: id, id }),
  z.strictObject({ operation: z.literal('undo'), commandId: id, action: z.enum(delegationActions), operationId: id }),
])
export type DelegationCommand = z.infer<typeof delegationCommandSchema>

export type DelegationState = 'active' | 'expired' | 'used_up' | 'revoked'

export interface Delegation {
  id: string
  revision: number
  action: DelegationAction
  // The object, with the goal's current title so a renamed goal reads right.
  goal: { id: string; title: string } | null
  memoryKinds: DelegableMemoryKind[] | null
  email: string | null
  expiresAt: string
  maxUses: number
  uses: number
  state: DelegationState
  proposalBlockId: string | null
  createdAt: string
}

// One thing done under a grant, described from the object's current state.
export interface DelegationExecution {
  action: DelegationAction
  operationId: string
  delegationId: string
  executedAt: string
  undoneAt: string | null
  // What it acted on as it reads now: the goal's title, the memory or the review's topic. Null once that is gone.
  target: string | null
  // What it set: the new progress, or the review's new due time (ISO). Null for the other actions.
  result: string | null
  // It can still be undone: not undone yet, and the object still shows what the grant did.
  undoable: boolean
  // The conversation it happened in, for a link back.
  conversationId: string | null
  requestId: string | null
}

export interface DelegationView {
  delegations: Delegation[]
  executions: DelegationExecution[]
  // Mail reminders need a mail service and a confirmed address.
  emailAvailable: boolean
  confirmedEmail: string | null
}

export const delegationActionLabels: Record<DelegationAction, string> = {
  goal_progress: '更新目标进展',
  save_memory: '保存记忆提议',
  reschedule_review: '调整复习时间',
  email_review_reminder: '复习到期时发邮件提醒',
}
export const memoryKindLabels: Record<DelegableMemoryKind, string> = { statement: '你说过的事实', wish: '你的愿望' }

// A grant the Agent proposes in a reply. The server fills in the goal from the conversation; the user decides.
export const delegationProposalLimits = { reason: 120 } as const
