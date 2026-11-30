import { useEffect, useMemo } from 'react'
import type { ConversationSnapshot, ReviewInvitationCommand } from '../../../src/contracts/conversation'
import { HttpError, request } from './api'
import { useDelegations } from './delegations-client'
import { useLearningGoals } from './learning-goals-client'
import type { Proposals } from './ProposalCards'

// Everything the proposal cards of one conversation act with. Goals and grants are read again after each new turn,
// because a reply may have changed them under a grant.
export function useConversationProposals({ userId, conversationId, snapshot, turnCount, onUnauthorized, acceptSnapshot, refresh }: {
  userId: string
  conversationId: string
  snapshot: ConversationSnapshot | null
  turnCount: number
  onUnauthorized: () => void
  acceptSnapshot: (snapshot: ConversationSnapshot) => void
  refresh: () => void
}) {
  const learningGoals = useLearningGoals(userId, onUnauthorized)
  const delegations = useDelegations(userId, onUnauthorized)
  const { reload: reloadGoals } = learningGoals
  const { reload: reloadDelegations } = delegations
  useEffect(() => {
    if (!turnCount) return
    void reloadGoals()
    void reloadDelegations()
  }, [turnCount, reloadGoals, reloadDelegations])

  const outcomes = snapshot?.proposalOutcomes
  const proposals = useMemo<Proposals>(() => ({
    goals: learningGoals.goals,
    // Accepting a proposal may put this conversation under the new goal, so the heading reads the goal again.
    run: async command => {
      const problem = await learningGoals.run(command)
      if (!problem && command.operation === 'create' && command.proposal) refresh()
      return problem
    },
    delegations: delegations.view,
    runDelegation: delegations.run,
    outcomes: outcomes ?? {},
    reschedule: async (block, requestId, commandId) => {
      const command: ReviewInvitationCommand = {
        conversationId, commandId, reviewInvitationId: block.reviewInvitationId, action: 'reschedule', afterDays: block.afterDays,
        proposal: { requestId, blockId: block.id },
      }
      try {
        const response = await request('/conversation/review-invitations', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Id': userId }, body: JSON.stringify(command),
        })
        acceptSnapshot(await response.json() as ConversationSnapshot)
        return null
      } catch (error) {
        if (error instanceof HttpError && error.status === 401) {
          onUnauthorized()
          return '登录状态已结束。'
        }
        if (error instanceof HttpError && error.status === 404) return '这道复习已经答过或不可用了，不能再改期。'
        return '暂时无法改期。请检查网络连接后重试。'
      }
    },
  }), [learningGoals.goals, learningGoals.run, delegations.view, delegations.run, outcomes, conversationId, userId, onUnauthorized,
    acceptSnapshot, refresh])

  return { proposals, learningGoals }
}
