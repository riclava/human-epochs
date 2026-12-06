import { useContext, useId, useState } from 'react'
import { HttpError } from './api'
import { sendCommand, useCommandIds } from './objects-client'
import { ProposalsContext } from './ProposalCards'

const statusSuffix = { active: '', paused: '（已暂停）', done: '（已完成）' }

// Puts the conversation under one of the user's goals. Shown once the conversation exists.
export function ConversationGoalPicker({ userId, conversationId, goalId, onChanged, onUnauthorized }: {
  userId: string; conversationId: string; goalId: string | null; onChanged: () => void; onUnauthorized: () => void
}) {
  const proposals = useContext(ProposalsContext)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const id = useId()
  const commandIds = useCommandIds()
  const goals = proposals?.goals
  if (!goals?.length && !goalId) return null

  async function choose(next: string) {
    setBusy(true)
    setFailure('')
    const command = { operation: 'set_goal', conversationId, goalId: next || null } as const
    const taken = commandIds.take(command)
    try {
      await sendCommand('conversation', userId, { ...command, commandId: taken.id })
      taken.settle()
      onChanged()
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) onUnauthorized()
      else setFailure('没有保存。请刷新后重试。')
    } finally {
      setBusy(false)
    }
  }

  return <div className="conversation-goal">
    <label htmlFor={id} className="sr-only">学习目标</label>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="4" /><circle cx="12" cy="12" r=".8" fill="currentColor" />
    </svg>
    <select id={id} value={goalId ?? ''} disabled={busy || !goals} onChange={event => void choose(event.target.value)}
      aria-describedby={failure ? id + '-error' : undefined}>
      <option value="">不归入目标</option>
      {goals?.map(goal => <option key={goal.id} value={goal.id}>{goal.title}{statusSuffix[goal.status]}</option>)}
    </select>
    {failure && <span id={id + '-error'} role="alert" className="form-error">{failure}</span>}
  </div>
}
