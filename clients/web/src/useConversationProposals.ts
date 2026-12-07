import { useEffect, useMemo } from 'react'
import type { ConversationSnapshot } from '../../../src/contracts/conversation'
import { useObject } from './objects-client'
import type { Proposals } from './ProposalCards'

export function useConversationProposals({ userId, snapshot, turnCount, onUnauthorized, refresh }: {
  userId: string
  snapshot: ConversationSnapshot | null
  turnCount: number
  onUnauthorized: () => void
  refresh: () => void
}) {
  const goals = useObject('goal', userId, onUnauthorized)
  const reviews = useObject('review', userId, onUnauthorized, { lazy: true })
  const { reload: reloadGoals } = goals
  useEffect(() => {
    if (!turnCount) return
    void reloadGoals()
  }, [turnCount, reloadGoals])

  const reviewScheduleOutcomes = snapshot?.reviewScheduleOutcomes
  const proposals = useMemo<Proposals>(() => ({
    goals: goals.view?.goals ?? null,
    // Accepting a proposal may put this conversation under the new goal, so the heading reads the goal again.
    run: async command => {
      const problem = await goals.run(command)
      if (!problem && command.operation === 'create' && command.proposal) refresh()
      return problem
    },
    reviewScheduleOutcomes: reviewScheduleOutcomes ?? {},
    undoReschedule: async (requestId, blockId) => {
      const outcome = await reviews.send({
        operation: 'undo_reschedule', proposal: { requestId, blockId },
      })
      if (outcome.ok || outcome.reason === 'reschedule_changed' || outcome.reason === 'missing') refresh()
      if (outcome.ok) return null
      return outcome.reason ? outcome.problem : '暂时无法撤销改期。请检查网络连接后重试。'
    },
  }), [goals.view, goals.run, reviews.send, reviewScheduleOutcomes, refresh])

  return { proposals, learningGoals: { goals: goals.view?.goals ?? null, reload: goals.reload } }
}
