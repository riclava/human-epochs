import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { LearningGoal } from '../../../src/contracts/learning-goal'
import { HttpError } from './api'
import { sendCommand, useCommandIds } from './objects-client'

const statusSuffix = { active: '', paused: '（已暂停）', done: '（已完成）' }

export function ConversationGoalPicker({ userId, conversationId, goalId, goals, onChanged, onClose, onUnauthorized }: {
  userId: string
  conversationId: string
  goalId: string | null
  goals: readonly LearningGoal[]
  onChanged: () => void
  onClose: () => void
  onUnauthorized: () => void
}) {
  const [selected, setSelected] = useState(goalId ?? '')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const id = useId()
  const commandIds = useCommandIds()
  const dialog = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLSelectElement>(null)

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element || element.open) return
    element.showModal()
    field.current?.focus()
  }, [])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || selected === (goalId ?? '')) return
    setBusy(true)
    setFailure('')
    const command = { operation: 'set_goal', conversationId, goalId: selected || null } as const
    const taken = commandIds.take(command)
    try {
      await sendCommand('conversation', userId, { ...command, commandId: taken.id })
      taken.settle()
      onChanged()
      dialog.current?.close()
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) onUnauthorized()
      else setFailure('未能保存学习目标。请检查网络连接后重试。')
    } finally {
      setBusy(false)
    }
  }

  return <dialog ref={dialog} className="memory-dialog conversation-goal-dialog" aria-labelledby={id + '-title'}
    onClose={onClose} onCancel={event => { if (busy) event.preventDefault() }}>
    <form onSubmit={event => void save(event)} aria-busy={busy}>
      <h2 id={id + '-title'}>归入学习目标</h2>
      <label htmlFor={id + '-goal'}>学习目标</label>
      <select ref={field} id={id + '-goal'} value={selected} disabled={busy}
        onChange={event => { setSelected(event.target.value); setFailure('') }} aria-describedby={failure ? id + '-error' : undefined}>
        <option value="">不归入目标</option>
        {goalId && !goals.some(goal => goal.id === goalId) && <option value={goalId}>当前目标</option>}
        {goals.map(goal => <option key={goal.id} value={goal.id}>{goal.title}{statusSuffix[goal.status]}</option>)}
      </select>
      {failure && <p id={id + '-error'} role="alert" className="form-error">{failure}</p>}
      <div className="memory-actions">
        <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>取消</button>
        <button type="submit" className="primary" disabled={busy || selected === (goalId ?? '')}>{busy ? '正在保存…' : '保存'}</button>
      </div>
    </form>
  </dialog>
}
