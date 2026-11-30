import { createContext, useContext, useRef, useState } from 'react'
import type {
  ConversationSnapshot, DelegationProposalBlock, GoalProgressBlock, GoalProposalBlock, ReviewScheduleBlock,
} from '../../../src/contracts/conversation'
import {
  delegationActionLabels, memoryKindLabels, type DelegationCommand, type DelegationGrant, type DelegationView,
} from '../../../src/contracts/delegation'
import type { LearningGoal, LearningGoalCommand } from '../../../src/contracts/learning-goal'

// What proposal cards in a conversation act with: the user's goals and grants, and what became of each proposal.
export interface Proposals {
  goals: LearningGoal[] | null
  run: (command: LearningGoalCommand) => Promise<string | null>
  delegations: DelegationView | null
  runDelegation: (command: DelegationCommand) => Promise<string | null>
  outcomes: ConversationSnapshot['proposalOutcomes']
  // Confirms a reschedule proposal; the command ID stays the same across retries of one card.
  reschedule: (block: ReviewScheduleBlock, requestId: string, commandId: string) => Promise<string | null>
}

export const ProposalsContext = createContext<Proposals | null>(null)

// One confirmation per card. A retry after a failure reuses the command ID, so the server applies it at most once.
function useConfirm() {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const commandId = useRef(crypto.randomUUID())
  async function confirm(action: (commandId: string) => Promise<string | null>) {
    if (busy) return
    setBusy(true)
    setFailure('')
    const problem = await action(commandId.current)
    setBusy(false)
    if (problem) setFailure(problem)
  }
  return { busy, failure, confirm }
}

function Actions({ headingId, label, busyLabel, disabled, busy, failure, onConfirm }: {
  headingId: string; label: string; busyLabel: string; disabled: boolean; busy: boolean; failure: string; onConfirm: () => void
}) {
  return <div className="goal-proposal-actions">
    <button type="button" onClick={onConfirm} disabled={disabled || busy} aria-describedby={failure ? headingId + '-error' : undefined}>
      {busy ? busyLabel : label}</button>
    {failure && <p id={headingId + '-error'} role="alert" className="form-error">{failure}</p>}
  </div>
}

// An Agent proposal in a reply. Accepting it creates the goal; every device then shows it as taken.
export function GoalProposalCard({ block, requestId }: { block: GoalProposalBlock & { id: string }; requestId: string }) {
  const proposals = useContext(ProposalsContext)
  const { busy, failure, confirm } = useConfirm()
  const taken = proposals?.goals?.find(goal => goal.proposalBlockId === block.id)
  const sameTitle = !taken && proposals?.goals?.find(goal => goal.title === block.title)
  const headingId = 'goal-proposal-' + block.id
  const accept = () => confirm(async commandId => proposals ? proposals.run({
    operation: 'create', commandId, title: block.title, motivation: block.motivation, progress: '',
    status: 'active', proposal: { requestId, blockId: block.id },
  }) : null)

  return <section className="goal-proposal" aria-labelledby={headingId}>
    <p className="goal-proposal-label">提议的学习目标</p>
    <h3 id={headingId}>{block.title}</h3>
    {block.motivation && <p>为什么想学：{block.motivation}</p>}
    {taken ? <p className="goal-proposal-state" role="status">已设为学习目标。<a href="#/goals">查看学习目标</a></p>
      : sameTitle ? <p className="goal-proposal-state">已有同名的学习目标。<a href="#/goals">查看学习目标</a></p>
      : <Actions headingId={headingId} label="设为学习目标" busyLabel="正在保存…" disabled={!proposals?.goals} busy={busy} failure={failure}
        onConfirm={() => void accept()} />}
  </section>
}

// New progress the Agent suggests for the conversation's goal. Keeping it is an ordinary update of the goal; once the
// goal's progress reads the same, every device shows it as kept. Under a grant it was written with the reply.
export function GoalProgressCard({ block }: { block: GoalProgressBlock }) {
  const proposals = useContext(ProposalsContext)
  const { busy, failure, confirm } = useConfirm()
  const goal = proposals?.goals?.find(item => item.id === block.goalId)
  const headingId = 'goal-progress-' + block.id
  const keep = () => confirm(async commandId => proposals && goal ? proposals.run({
    operation: 'update', commandId, id: goal.id, expectedRevision: goal.revision,
    title: goal.title, motivation: goal.motivation, progress: block.progress, status: goal.status,
  }) : null)

  return <section className="goal-proposal" aria-labelledby={headingId}>
    <p className="goal-proposal-label">{proposals?.outcomes[block.id] === 'delegated' ? '按代办授权更新了目标进展' : '提议更新目标进展'}</p>
    <h3 id={headingId}>{goal?.title ?? '学习目标'}</h3>
    <p>{block.progress}</p>
    {proposals?.goals && !goal ? <p className="goal-proposal-state">这个目标已删除。</p>
      : proposals?.outcomes[block.id] === 'delegated'
        ? <p className="goal-proposal-state">已直接更新，不用你确认。<a href="#/delegations">查看或撤销</a></p>
      : goal?.progress === block.progress ? <p className="goal-proposal-state" role="status">已更新为目前进展。<a href="#/goals">查看学习目标</a></p>
      : <>
        {goal?.progress && <p className="goal-proposal-state">原来的进展：{goal.progress}</p>}
        <Actions headingId={headingId} label="更新目前进展" busyLabel="正在保存…" disabled={!goal} busy={busy} failure={failure}
          onConfirm={() => void keep()} />
      </>}
  </section>
}

function grantOf(block: DelegationProposalBlock): DelegationGrant | null {
  const period = { days: block.days, maxUses: block.maxUses }
  if (block.action === 'goal_progress') return block.goalId ? { action: block.action, goalId: block.goalId, ...period } : null
  if (block.action === 'save_memory') return block.memoryKinds ? { action: block.action, memoryKinds: block.memoryKinds, ...period } : null
  return { action: block.action, ...period }
}

// A grant the Agent suggests after the user asked it to act without asking. Nothing is granted until the user accepts.
export function DelegationProposalCard({ block, requestId }: { block: DelegationProposalBlock; requestId: string }) {
  const proposals = useContext(ProposalsContext)
  const { busy, failure, confirm } = useConfirm()
  const view = proposals?.delegations
  const taken = view?.delegations.find(item => item.proposalBlockId === block.id)
  const goal = block.goalId ? proposals?.goals?.find(item => item.id === block.goalId) : undefined
  const needsEmail = block.action === 'email_review_reminder' && view && !(view.emailAvailable && view.confirmedEmail)
  const headingId = 'delegation-proposal-' + block.id
  const grant = grantOf(block)
  const accept = () => confirm(async commandId => proposals && grant
    ? proposals.runDelegation({ operation: 'grant', commandId, grant, proposal: { requestId, blockId: block.id } }) : null)

  return <section className="goal-proposal" aria-labelledby={headingId}>
    <p className="goal-proposal-label">提议代办授权</p>
    <h3 id={headingId}>{delegationActionLabels[block.action]}{goal ? `：${goal.title}` : ''}</h3>
    {block.memoryKinds && <p>可以保存：{block.memoryKinds.map(kind => memoryKindLabels[kind]).join('、')}</p>}
    <p>{block.days} 天内最多 {block.maxUses} 次{block.reason ? ` · ${block.reason}` : ''}</p>
    {taken ? <p className="goal-proposal-state" role="status">已授权。<a href="#/delegations">查看代办授权</a></p>
      : needsEmail ? <p className="goal-proposal-state">邮件提醒需要先确认邮箱。<a href="#/account">去账号设置</a></p>
      : <>
        <p className="goal-proposal-state">授权后，Agent 会在期限和次数内直接去做，不再每次询问。做过的事都记在「代办授权」里，可以撤销。</p>
        <Actions headingId={headingId} label="授权" busyLabel="正在授权…" disabled={!view || !grant} busy={busy} failure={failure}
          onConfirm={() => void accept()} />
      </>}
  </section>
}

// Moving the waiting review, as the user asked. Under a grant it moved with the reply.
export function ReviewScheduleCard({ block, requestId }: { block: ReviewScheduleBlock; requestId: string }) {
  const proposals = useContext(ProposalsContext)
  const { busy, failure, confirm } = useConfirm()
  const outcome = proposals?.outcomes[block.id]
  const headingId = 'review-schedule-' + block.id
  const move = () => confirm(async commandId => proposals ? proposals.reschedule(block, requestId, commandId) : null)

  return <section className="goal-proposal" aria-labelledby={headingId}>
    <p className="goal-proposal-label">{outcome === 'delegated' ? '按代办授权调整了复习时间' : '提议调整复习时间'}</p>
    <h3 id={headingId}>{block.topic}</h3>
    <p>改到 {block.afterDays} 天后</p>
    {outcome === 'delegated' ? <p className="goal-proposal-state">已直接改期，不用你确认。<a href="#/delegations">查看或撤销</a></p>
      : outcome === 'accepted' ? <p className="goal-proposal-state" role="status">已改期。<a href="#/learning">查看学习记录</a></p>
      : <Actions headingId={headingId} label="改期" busyLabel="正在改期…" disabled={!proposals} busy={busy} failure={failure}
        onConfirm={() => void move()} />}
  </section>
}
