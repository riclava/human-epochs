import { useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { LearningGoal } from '../../../src/contracts/learning-goal'
import { HttpError } from './api'
import { sendCommand, useCommandIds } from './objects-client'
import { DialogHeading, Modal } from './ui/overlays'
import { Button, Form, Label, NativeOption, NativeSelect } from './ui/controls'
import { Box, Paragraph } from './ui/elements'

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
  const field = useRef<HTMLSelectElement>(null)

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
      onClose()
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) onUnauthorized()
      else setFailure('未能保存学习目标。请检查网络连接后重试。')
    } finally {
      setBusy(false)
    }
  }

  return <Modal open onOpenChange={open => { if (!open) onClose() }} busy={busy} initialFocus={field}
    className="ui-dialog" aria-labelledby={id + '-title'}>
    <DialogHeading id={id + '-title'} title="归入学习目标" />
    <Form className="ui-dialog-form" onSubmit={event => void save(event)} aria-busy={busy}>
      <Box className="ui-dialog-body ui-dialog-fields">
        <Label htmlFor={id + '-goal'}>学习目标</Label>
        <NativeSelect ref={field} id={id + '-goal'} value={selected} disabled={busy}
          onChange={event => { setSelected(event.target.value); setFailure('') }} aria-describedby={failure ? id + '-error' : undefined}>
          <NativeOption value="">不归入目标</NativeOption>
          {goalId && !goals.some(goal => goal.id === goalId) && <NativeOption value={goalId}>当前目标</NativeOption>}
          {goals.map(goal => <NativeOption key={goal.id} value={goal.id}>{goal.title}{statusSuffix[goal.status]}</NativeOption>)}
        </NativeSelect>
        {failure && <Paragraph id={id + '-error'} role="alert" className="form-error">{failure}</Paragraph>}
      </Box>
      <Box className="ui-dialog-actions">
        <Button type="button" disabled={busy} onClick={onClose}>取消</Button>
        <Button type="submit" className="primary" disabled={busy || selected === (goalId ?? '')}>{busy ? '正在保存…' : '保存'}</Button>
      </Box>
    </Form>
  </Modal>
}
