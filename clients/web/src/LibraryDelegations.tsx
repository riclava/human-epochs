import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { delegationActionLabels, memoryKindLabels, type Delegation, type DelegationExecution } from '../../../src/contracts/delegation'
import type { LearningGoal } from '../../../src/contracts/learning-goal'
import { DelegationGrantForm, PeriodFields, readPeriod } from './DelegationGrantForm'
import { delegationStateLabels } from './library-items'
import type { LibrarySectionProps } from './LibraryView'
import { useObject, type Unsent } from './objects-client'
import { conversationTurnHref } from './routes'
import { matchesQuery, RowActions } from './ui'

const day = (iso: string) => new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' }).format(new Date(iso))
const moment = (iso: string) => new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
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

type Run = (command: Unsent<'delegation'>) => Promise<string | null>

function DelegationItem({ delegation, run, onDone }: { delegation: Delegation; run: Run; onDone: (message: string) => void }) {
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const item = useRef<HTMLLIElement>(null)
  const label = delegationActionLabels[delegation.action]
  const headingId = 'delegation-' + delegation.id
  const focusActions = () => requestAnimationFrame(() => item.current?.querySelector<HTMLButtonElement>('.row-actions-toggle')?.focus())

  async function act(command: Unsent<'delegation'>, message: string) {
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
    if (await act({ operation: 'update', id: delegation.id, expectedRevision: delegation.revision, ...period },
      `已修改「${label}」的期限和次数。`)) {
      setEditing(false)
      focusActions()
    }
  }

  return <li className="goal-item object-row" aria-labelledby={headingId} ref={item}>
    <div className="object-main">
      <h3 id={headingId} className="object-title">{label}</h3>
      <p className="object-detail">{objectOf(delegation)}</p>
      <p className="object-detail"><span className="object-tag">{delegationStateLabels[delegation.state]}</span>
        {delegation.state === 'revoked' ? '' : `${day(delegation.expiresAt)} 到期 · `}已用 {delegation.uses} / {delegation.maxUses} 次</p>
      {editing && <form className="goal-form" onSubmit={event => void renew(event)}>
        <PeriodFields prefix={headingId} days={daysLeft(delegation.expiresAt)} maxUses={delegation.maxUses} minUses={Math.max(1, delegation.uses)} />
        {error && <p role="alert" className="form-error">{error}</p>}
        <div className="form-actions">
          <button type="submit" className="primary" disabled={busy}>{busy ? '正在保存…' : '保存'}</button>
          <button type="button" onClick={() => { setEditing(false); setError(''); focusActions() }}>取消</button>
        </div>
      </form>}
      {!editing && error && <p role="alert" className="form-error">{error}</p>}
    </div>
    {delegation.state !== 'revoked' && !editing && <RowActions label={label + ' 的操作'}>{close => <>
      <button type="button" onClick={() => { close(false); setEditing(true) }} aria-label={`修改 ${label} 的期限和次数`}>修改期限和次数</button>
      <button type="button" className="danger" disabled={busy} aria-label={`撤销授权：${label}`}
        onClick={() => { close(); void act({ operation: 'revoke', id: delegation.id }, `已撤销「${label}」。之后 Agent 会重新逐项询问。`) }}>
        撤销授权</button>
    </>}</RowActions>}
  </li>
}

function ExecutionItem({ execution, run, onDone }: { execution: DelegationExecution; run: Run; onDone: (message: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const text = describe(execution)
  async function undo() {
    setBusy(true)
    setError('')
    const problem = await run({ operation: 'undo', action: execution.action, operationId: execution.operationId })
    setBusy(false)
    if (problem) setError(problem)
    else onDone('已撤销这次代办。')
  }
  return <li className="object-row">
    <div className="object-main">
      <p className="object-title-text">{text}{execution.undoneAt && <span className="object-tag">已撤销</span>}</p>
      <p className="object-detail">{moment(execution.executedAt)}
        {execution.conversationId && execution.requestId && <> · <a href={conversationTurnHref(execution.conversationId, execution.requestId)}>查看对话</a></>}</p>
      {error && <p role="alert" className="form-error">{error}</p>}
    </div>
    {execution.undoable && <button type="button" className="row-button" disabled={busy} onClick={() => void undo()}
      aria-label={`撤销这次代办：${text}`}>{busy ? '正在撤销…' : '撤销'}</button>}
  </li>
}

export function LibraryDelegations({ userId, onUnauthorized, initial, onChange, query, goals }: LibrarySectionProps<'delegation'> & {
  goals: LearningGoal[]
}) {
  const { view, loadError, reload, run } = useObject('delegation', userId, onUnauthorized, { initial, onChange })
  const [status, setStatus] = useState('')
  const delegations = view?.delegations.filter(item =>
    matchesQuery(query, delegationActionLabels[item.action], item.goal?.title, item.email)) ?? []

  return <div>
    <p role="status" className="sr-only">{status}</p>
    {loadError && <div className="notice notice-error">
      <p role="alert">暂时无法读取代办授权。请检查网络连接后重试。</p>
      <button type="button" onClick={() => void reload()}>重新读取</button>
    </div>}
    {view && <>
      <section className="object-group" aria-labelledby="delegations-current">
        <h2 id="delegations-current">授权</h2>
        {delegations.length ? <ul className="object-list goal-list">{delegations.map(delegation =>
          <DelegationItem key={delegation.id} delegation={delegation} run={run} onDone={setStatus} />)}</ul>
          : <p className="empty-state">{query ? `没有找到「${query}」相关的授权。`
            : '还没有代办授权。在对话里说「以后这类事你直接做」，Agent 会提议授权；也可以在下面自己添加。'}</p>}
      </section>
      <section className="object-group" aria-labelledby="delegations-new">
        <h2 id="delegations-new">添加授权</h2>
        <DelegationGrantForm view={view} goals={goals} run={run} />
      </section>
      <section className="object-group" aria-labelledby="delegations-records">
        <h2 id="delegations-records">代办记录</h2>
        {view.executions.length ? <ul className="object-list delegation-records">{view.executions.map(execution =>
          <ExecutionItem key={execution.action + execution.operationId} execution={execution} run={run} onDone={setStatus} />)}</ul>
          : <p className="empty-state">Agent 还没有按授权做过事。</p>}
      </section>
    </>}
  </div>
}
