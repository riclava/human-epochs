import { createContext, useContext, useRef, useState } from 'react'
import type {
  ConversationSnapshot, GoalProgressBlock, GoalProposalBlock, ReviewScheduleBlock,
} from '../../../src/contracts/conversation'
import type { LearningGoal } from '../../../src/contracts/learning-goal'
import type { Unsent } from './objects-client'
import { libraryHref } from './routes'
import { Button, Link } from './ui/controls'
import { Box, Heading, Paragraph, Section, Time } from './ui/elements'

export interface Proposals {
  goals: LearningGoal[] | null
  run: (command: Unsent<'goal'>) => Promise<string | null>
  reviewScheduleOutcomes: ConversationSnapshot['reviewScheduleOutcomes']
  undoReschedule: (requestId: string, blockId: string) => Promise<string | null>
}

export const ProposalsContext = createContext<Proposals | null>(null)

// One confirmation per card. The object client reuses the command ID when the same confirmation is retried, so the
// server applies it at most once.
function useConfirm() {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  async function confirm(action: () => Promise<string | null>) {
    if (busy) return
    setBusy(true)
    setFailure('')
    const problem = await action()
    setBusy(false)
    if (problem) setFailure(problem)
  }
  return { busy, failure, confirm }
}

function Actions({ headingId, label, busyLabel, disabled, busy, failure, onConfirm }: {
  headingId: string; label: string; busyLabel: string; disabled: boolean; busy: boolean; failure: string; onConfirm: () => void
}) {
  return <Box className="goal-proposal-actions">
    <Button type="button" onClick={onConfirm} disabled={disabled || busy} aria-describedby={failure ? headingId + '-error' : undefined}>
      {busy ? busyLabel : label}</Button>
    {failure && <Paragraph id={headingId + '-error'} role="alert" className="form-error">{failure}</Paragraph>}
  </Box>
}

// An Agent proposal in a reply. Accepting it creates the goal; every device then shows it as taken.
export function GoalProposalCard({ block, requestId }: { block: GoalProposalBlock & { id: string }; requestId: string }) {
  const proposals = useContext(ProposalsContext)
  const { busy, failure, confirm } = useConfirm()
  const taken = proposals?.goals?.find(goal => goal.proposalBlockId === block.id)
  const sameTitle = !taken && proposals?.goals?.find(goal => goal.title === block.title)
  const headingId = 'goal-proposal-' + block.id
  const accept = () => confirm(async () => proposals ? proposals.run({
    operation: 'create', title: block.title, motivation: block.motivation, progress: '',
    status: 'active', proposal: { requestId, blockId: block.id },
  }) : null)

  return <Section className="goal-proposal" aria-labelledby={headingId}>
    <Paragraph className="goal-proposal-label">提议的学习目标</Paragraph>
    <Heading level={3} id={headingId}>{block.title}</Heading>
    {block.motivation && <Paragraph>为什么想学：{block.motivation}</Paragraph>}
    {taken ? <Paragraph className="goal-proposal-state" role="status">已设为学习目标。<Link href={libraryHref('goals')}>查看学习目标</Link></Paragraph>
      : sameTitle ? <Paragraph className="goal-proposal-state">已有同名的学习目标。<Link href={libraryHref('goals')}>查看学习目标</Link></Paragraph>
      : <Actions headingId={headingId} label="设为学习目标" busyLabel="正在保存…" disabled={!proposals?.goals} busy={busy} failure={failure}
        onConfirm={() => void accept()} />}
  </Section>
}

// Keeping suggested progress updates the goal. Once the goal's progress reads the same, each device shows it as kept.
export function GoalProgressCard({ block }: { block: GoalProgressBlock }) {
  const proposals = useContext(ProposalsContext)
  const { busy, failure, confirm } = useConfirm()
  const goal = proposals?.goals?.find(item => item.id === block.goalId)
  const headingId = 'goal-progress-' + block.id
  const keep = () => confirm(async () => proposals && goal ? proposals.run({
    operation: 'update', id: goal.id, expectedRevision: goal.revision,
    title: goal.title, motivation: goal.motivation, progress: block.progress, status: goal.status,
  }) : null)

  return <Section className="goal-proposal" aria-labelledby={headingId}>
    <Paragraph className="goal-proposal-label">提议更新目标进展</Paragraph>
    <Heading level={3} id={headingId}>{goal?.title ?? '学习目标'}</Heading>
    <Paragraph>{block.progress}</Paragraph>
    {proposals?.goals && !goal ? <Paragraph className="goal-proposal-state">这个目标已删除。</Paragraph>
      : goal?.progress === block.progress ? <Paragraph className="goal-proposal-state" role="status">已更新为目前进展。<Link href={libraryHref('goals')}>查看学习目标</Link></Paragraph>
      : <>
        {goal?.progress && <Paragraph className="goal-proposal-state">原来的进展：{goal.progress}</Paragraph>}
        <Actions headingId={headingId} label="更新目前进展" busyLabel="正在保存…" disabled={!goal} busy={busy} failure={failure}
          onConfirm={() => void keep()} />
      </>}
  </Section>
}

const reviewDateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long', timeStyle: 'short', hourCycle: 'h23' })

export function ReviewScheduleCard({ block, requestId }: { block: ReviewScheduleBlock; requestId: string }) {
  const proposals = useContext(ProposalsContext)
  const { busy, failure, confirm } = useConfirm()
  const heading = useRef<HTMLHeadingElement>(null)
  const [undoSaved, setUndoSaved] = useState(false)
  const outcome = proposals?.reviewScheduleOutcomes[block.id]
  const headingId = 'review-schedule-' + block.id
  const moved = outcome?.status === 'moved' && !undoSaved
  const undoable = moved && outcome.undoable
  let status = '正在读取改期结果…'
  if (outcome?.status === 'unavailable') status = '未能调整复习时间。'
  if (outcome?.status === 'unchanged') status = '复习仍安排在'
  if (moved) status = '复习已改到'
  if (outcome?.status === 'undone' || undoSaved) status = '已撤销改期。'
  const dueAt = moved || outcome?.status === 'undone' || outcome?.status === 'unchanged' ? outcome.dueAt : undefined

  const undo = (button: HTMLButtonElement) => confirm(async () => {
    if (!proposals) return null
    const problem = await proposals.undoReschedule(requestId, block.id)
    if (!problem) {
      if (document.activeElement === button) heading.current?.focus()
      setUndoSaved(true)
    }
    return problem
  })

  return <Section className="goal-proposal" aria-labelledby={headingId}>
    <Heading level={3} ref={heading} id={headingId} tabIndex={-1}>{block.topic}</Heading>
    <Paragraph className="goal-proposal-state" role="status">
      {busy ? '正在撤销改期…' : status}
      {!busy && dueAt && <>{outcome?.status === 'undone' && '复习恢复到'} <Time dateTime={dueAt}>{reviewDateTime.format(new Date(dueAt))}</Time>。</>}
    </Paragraph>
    {undoable ? <Box className="review-actions">
      <Button type="button" aria-label={`撤销改期：${block.topic}`} aria-disabled={busy}
        aria-describedby={failure ? headingId + '-error' : undefined}
        onClick={event => void undo(event.currentTarget)}>撤销改期</Button>
    </Box> : moved && !failure &&
      <Paragraph className="goal-proposal-state">这次改期已不可撤销。</Paragraph>}
    {failure && <Paragraph id={headingId + '-error'} role="alert" className="form-error">{failure}</Paragraph>}
  </Section>
}
