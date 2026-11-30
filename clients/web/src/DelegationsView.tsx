import { useState } from 'react'
import type { FormEvent } from 'react'
import {
  delegationActionLabels, memoryKindLabels, type Delegation, type DelegationCommand, type DelegationExecution, type DelegationState,
} from '../../../src/contracts/delegation'
import { DelegationGrantForm, PeriodFields, readPeriod } from './DelegationGrantForm'
import { useDelegations } from './delegations-client'
import { useLearningGoals } from './learning-goals-client'
import { conversationTurnHref } from './routes'
import type { WorkspacePageProps } from './workspace-pages'

const stateLabels: Record<DelegationState, string> = { active: '有效', expired: '已到期', used_up: '次数已用完', revoked: '已撤销' }
const day = (iso: string) => new Date(iso).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })
const moment = (iso: string) => new Date(iso).toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const daysLeft = (iso: string) => Math.max(1, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000))

function objectOf(delegation: Delegation) {
  if (delegation.goal) return `目标「${delegation.goal.title}」`
  if (delegation.memoryKinds) return delegation.memoryKinds.map(kind => memoryKindLabels[kind]).join('、')
  if (delegation.email) return `发到 ${delegation.email}`
  return '你的复习'
}

// A record in the user's words, from what its object shows now.
function describe({ action, target, result }: DelegationExecution) {
  switch (action) {
    case 'goal_progress': return target ? `把「${target}」的进展更新为：${result}` : '更新过一个已删除目标的进展'
    case 'save_memory': return target ? `保存了记忆：${target}` : '保存过一条记忆（已忘记）'
    case 'reschedule_review': return target ? `把复习「${target}」改到 ${result ? day(result) : ''}` : '调整过一次复习时间（这道复习已不在）'
    case 'email_review_reminder': return target ? `发邮件提醒复习「${target}」` : '发过一封复习提醒邮件'
  }
}

function DelegationItem({ delegation, run, onDone }: {
  delegation: Delegation; run: (command: DelegationCommand) => Promise<string | null>; onDone: (message: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const label = delegationActionLabels[delegation.action]
  const headingId = 'delegation-' + delegation.id

  async function act(command: DelegationCommand, message: string) {
    setBusy(true)
    setError('')
    const problem = await run(command)
    setBusy(false)
    if (problem) { setError(problem); return false }
    onDone(message)
    return true
  }
  async function renew(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const period = readPeriod(new FormData(event.currentTarget))
    if (await act({ operation: 'update', commandId: crypto.randomUUID(), id: delegation.id, expectedRevision: delegation.revision, ...period },
      `已修改「${label}」的期限和次数。`)) setEditing(false)
  }

  return <li className="goal-item" aria-labelledby={headingId}>
    <h3 id={headingId}>{label}</h3>
    <p>{objectOf(delegation)}</p>
    <p className="goal-field">{stateLabels[delegation.state]} · {delegation.state === 'revoked' ? '' : `${day(delegation.expiresAt)} 到期 · `}
      已用 {delegation.uses} / {delegation.maxUses} 次</p>
    {editing ? <form className="goal-form" onSubmit={event => void renew(event)}>
      <PeriodFields prefix={headingId} days={daysLeft(delegation.expiresAt)} maxUses={delegation.maxUses} minUses={Math.max(1, delegation.uses)} />
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="goal-actions">
        <button type="submit" className="primary" disabled={busy}>{busy ? '正在保存…' : '保存'}</button>
        <button type="button" onClick={() => { setEditing(false); setError('') }}>取消</button>
      </div>
    </form> : delegation.state !== 'revoked' && <>
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="goal-actions">
        <button type="button" onClick={() => setEditing(true)} aria-label={`修改 ${label} 的期限和次数`}>修改期限和次数</button>
        <button type="button" disabled={busy} aria-label={`撤销授权：${label}`}
          onClick={() => void act({ operation: 'revoke', commandId: crypto.randomUUID(), id: delegation.id }, `已撤销「${label}」。之后 Agent 会重新逐项询问。`)}>
          撤销授权</button>
      </div>
    </>}
  </li>
}

function ExecutionItem({ execution, run, onDone }: {
  execution: DelegationExecution; run: (command: DelegationCommand) => Promise<string | null>; onDone: (message: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const text = describe(execution)
  async function undo() {
    setBusy(true)
    setError('')
    const problem = await run({ operation: 'undo', commandId: crypto.randomUUID(), action: execution.action, operationId: execution.operationId })
    setBusy(false)
    if (problem) setError(problem)
    else onDone('已撤销这次代办。')
  }
  return <li>
    <p><span className="goal-field">{moment(execution.executedAt)}</span>{text}
      {execution.undoneAt && <span className="goal-badge">已撤销</span>}</p>
    <div className="goal-actions">
      {execution.conversationId && execution.requestId && <a href={conversationTurnHref(execution.conversationId, execution.requestId)}>查看对话</a>}
      {execution.undoable && <button type="button" disabled={busy} onClick={() => void undo()} aria-label={`撤销这次代办：${text}`}>
        {busy ? '正在撤销…' : '撤销这次代办'}</button>}
    </div>
    {error && <p role="alert" className="form-error">{error}</p>}
  </li>
}

export function DelegationsView({ userId, onUnauthorized, heading }: WorkspacePageProps) {
  const { view, loadError, reload, run } = useDelegations(userId, onUnauthorized)
  const { goals } = useLearningGoals(userId, onUnauthorized)
  const [status, setStatus] = useState('')

  return <div className="settings-content">
    <header className="settings-heading">
      <h1 id={heading.id} tabIndex={-1}>{heading.text}</h1>
      <p>允许 Agent 不用每次询问、直接去做的事。每项授权只在期限和次数内有效，每次执行前都会再核对一遍；做过的事记在下面，能撤销的可以撤销。</p>
    </header>
    <p role="status" className="sr-only">{status}</p>
    {loadError && <div className="notice notice-error">
      <p role="alert">暂时无法读取代办授权。请检查网络连接后重试。</p>
      <button type="button" onClick={() => void reload()}>重新读取</button>
    </div>}
    {view && <>
      <section className="goal-group" aria-labelledby="delegations-current">
        <h2 id="delegations-current">授权</h2>
        {view.delegations.length ? <ul className="goal-list">{view.delegations.map(delegation =>
          <DelegationItem key={delegation.id} delegation={delegation} run={run} onDone={setStatus} />)}</ul>
          : <p className="learning-empty">还没有代办授权。在对话里说「以后这类事你直接做」，Agent 会提议授权；也可以在下面自己添加。</p>}
      </section>
      <section className="goal-group" aria-labelledby="delegations-new">
        <h2 id="delegations-new">添加授权</h2>
        <DelegationGrantForm view={view} goals={goals} run={run} />
      </section>
      <section className="goal-group" aria-labelledby="delegations-records">
        <h2 id="delegations-records">代办记录</h2>
        {view.executions.length ? <ul className="goal-list delegation-records">{view.executions.map(execution =>
          <ExecutionItem key={execution.action + execution.operationId} execution={execution} run={run} onDone={setStatus} />)}</ul>
          : <p className="learning-empty">Agent 还没有按授权做过事。</p>}
      </section>
    </>}
  </div>
}
