import { useEffect, useMemo } from 'react'
import type { ConversationSnapshot } from '../../../src/contracts/conversation'
import { useObject } from './objects-client'
import type { Proposals } from './ProposalCards'

// Everything the proposal cards of one conversation act with. Goals and grants are read again after each new turn,
// because a reply may have changed them under a grant.
export function useConversationProposals({ userId, snapshot, turnCount, onUnauthorized, refresh }: {
  userId: string
  snapshot: ConversationSnapshot | null
  turnCount: number
  onUnauthorized: () => void
  refresh: () => void
}) {
  const goals = useObject('goal', userId, onUnauthorized)
  const delegations = useObject('delegation', userId, onUnauthorized)
  const reviews = useObject('review', userId, onUnauthorized, { lazy: true })
  const { reload: reloadGoals } = goals
  const { reload: reloadDelegations } = delegations
  useEffect(() => {
    if (!turnCount) return
    void reloadGoals()
    void reloadDelegations()
  }, [turnCount, reloadGoals, reloadDelegations])

  const outcomes = snapshot?.proposalOutcomes
  const proposals = useMemo<Proposals>(() => ({
    goals: goals.view?.goals ?? null,
    // Accepting a proposal may put this conversation under the new goal, so the heading reads the goal again.
    run: async command => {
      const problem = await goals.run(command)
      if (!problem && command.operation === 'create' && command.proposal) refresh()
      return problem
    },
    delegations: delegations.view,
    runDelegation: delegations.run,
    outcomes: outcomes ?? {},
    // The snapshot marks the proposal as done once the reschedule is saved.
    reschedule: async (block, requestId) => {
      const outcome = await reviews.send({
        operation: 'reschedule', reviewInvitationId: block.reviewInvitationId, afterDays: block.afterDays,
        proposal: { requestId, blockId: block.id },
      })
      if (outcome.ok) {
        refresh()
        return null
      }
      return outcome.reason === 'missing' ? '这道复习已经答过或不可用了，不能再改期。' : outcome.problem
    },
  }), [goals.view, goals.run, delegations.view, delegations.run, reviews.send, outcomes, refresh])

  return { proposals, learningGoals: { goals: goals.view?.goals ?? null, reload: goals.reload } }
}
