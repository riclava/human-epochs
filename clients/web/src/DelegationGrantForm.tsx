import { useId, useState } from 'react'
import type { FormEvent } from 'react'
import {
  delegableMemoryKinds, delegationActionLabels, delegationActions, delegationLimits, memoryKindLabels,
  type DelegableMemoryKind, type DelegationAction, type DelegationCommand, type DelegationGrant, type DelegationView,
} from '../../../src/contracts/delegation'
import type { LearningGoal } from '../../../src/contracts/learning-goal'

const objectHelp: Record<DelegationAction, string> = {
  goal_progress: '你在归入这个目标的对话里学会新东西时，Agent 直接写进「目前进展」。',
  save_memory: 'Agent 从你的消息里提出的记忆，属于勾选的种类时直接保存。推断出来的内容总要你自己确认。',
  reschedule_review: '你在对话里说想提前或推后复习时，Agent 直接改期。',
  email_review_reminder: '复习到期时，给你的邮箱发一封提醒。',
}

// Days and uses, shared by granting and renewing.
export function PeriodFields({ prefix, days, maxUses, minUses = 1 }: { prefix: string; days: number; maxUses: number; minUses?: number }) {
  return <>
    <label htmlFor={prefix + '-days'}>有效天数（从现在起，最多 {delegationLimits.days} 天）</label>
    <input id={prefix + '-days'} name="days" type="number" inputMode="numeric" required min={1} max={delegationLimits.days} defaultValue={days} />
    <label htmlFor={prefix + '-uses'}>最多次数（最多 {delegationLimits.uses} 次）</label>
    <input id={prefix + '-uses'} name="maxUses" type="number" inputMode="numeric" required min={minUses} max={delegationLimits.uses} defaultValue={maxUses} />
  </>
}

export const readPeriod = (form: FormData) => ({ days: Number(form.get('days')), maxUses: Number(form.get('maxUses')) })

// A new grant: the action, what it may touch, and for how long and how often.
export function DelegationGrantForm({ view, goals, run }: {
  view: DelegationView
  goals: LearningGoal[] | null
  run: (command: DelegationCommand) => Promise<string | null>
}) {
  const id = useId()
  const [action, setAction] = useState<DelegationAction>('goal_progress')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const activeGoals = goals?.filter(goal => goal.status === 'active') ?? []
  const mailBlocked = action === 'email_review_reminder' && !(view.emailAvailable && view.confirmedEmail)
  const noGoal = action === 'goal_progress' && !activeGoals.length

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const formElement = event.currentTarget
    const form = new FormData(formElement)
    const period = readPeriod(form)
    const kinds = form.getAll('memoryKinds').map(String) as DelegableMemoryKind[]
    if (action === 'save_memory' && !kinds.length) { setError('请至少勾选一种可以直接保存的记忆。'); return }
    const grant: DelegationGrant = action === 'goal_progress' ? { action, goalId: String(form.get('goalId')), ...period }
      : action === 'save_memory' ? { action, memoryKinds: kinds, ...period } : { action, ...period }
    setBusy(true)
    setError('')
    setDone('')
    const problem = await run({ operation: 'grant', commandId: crypto.randomUUID(), grant })
    setBusy(false)
    if (problem) { setError(problem); return }
    setDone(`已授权：${delegationActionLabels[action]}。`)
    formElement.reset()
    setAction('goal_progress')
  }

  return <form className="goal-form" onSubmit={event => void submit(event)} aria-describedby={id + '-help'}>
    <label htmlFor={id + '-action'}>允许 Agent 直接去做</label>
    <select id={id + '-action'} name="action" value={action} onChange={event => { setAction(event.target.value as DelegationAction); setError('') }}>
      {delegationActions.map(item => <option key={item} value={item}>{delegationActionLabels[item]}</option>)}
    </select>
    <p id={id + '-help'} className="goal-field">{objectHelp[action]}</p>
    {action === 'goal_progress' && (noGoal ? <p className="goal-field">还没有进行中的学习目标。先在「学习目标」里添加一个。</p> : <>
      <label htmlFor={id + '-goal'}>哪个目标</label>
      <select id={id + '-goal'} name="goalId">{activeGoals.map(goal => <option key={goal.id} value={goal.id}>{goal.title}</option>)}</select>
    </>)}
    {action === 'save_memory' && <fieldset className="delegation-kinds">
      <legend>可以直接保存的记忆</legend>
      {delegableMemoryKinds.map(kind => <label key={kind}><input type="checkbox" name="memoryKinds" value={kind} defaultChecked={kind === 'statement'} />
        {memoryKindLabels[kind]}</label>)}
    </fieldset>}
    {action === 'email_review_reminder' && <p className="goal-field">{mailBlocked
      ? <>邮件提醒需要先确认邮箱。<a href="#/account">去账号设置</a></> : `提醒发到 ${view.confirmedEmail}。之后改了邮箱，这项授权就不再生效。`}</p>}
    <PeriodFields prefix={id} days={30} maxUses={10} />
    {error && <p role="alert" className="form-error">{error}</p>}
    <p role="status" className="goal-field">{done}</p>
    <div className="goal-actions">
      <button type="submit" className="primary" disabled={busy || mailBlocked || noGoal}>{busy ? '正在授权…' : '授权'}</button>
    </div>
  </form>
}
