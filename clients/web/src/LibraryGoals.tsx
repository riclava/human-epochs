import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { activeLearningGoalLimit, goalNoteLimit, goalTitleLimit, type LearningGoal } from '../../../src/contracts/learning-goal'
import type { LibrarySectionProps } from './LibraryView'
import { useObject, type Unsent } from './objects-client'
import { conversationHref, conversationTurnHref } from './routes'
import { ConfirmDialog, formatDay, matchesQuery, RowActions } from './ui'
import { DialogHeading, Modal } from './ui/overlays'
import { Button, Form, Input, Label, Link, TextArea } from './ui/controls'
import { Box, Heading, Inline, ListItem, Paragraph, Section, Time, UnorderedList } from './ui/elements'

type Status = LearningGoal['status']
type Fields = Pick<LearningGoal, 'title' | 'motivation' | 'progress'>

const groups: { status: Status; title: string; empty?: string }[] = [
  { status: 'active', title: '进行中', empty: '还没有进行中的目标。' },
  { status: 'paused', title: '已暂停' },
  { status: 'done', title: '已完成' },
]
const statusActions: Record<Status, { status: Status; label: string; done: string }[]> = {
  active: [{ status: 'done', label: '标记完成', done: '已完成' }, { status: 'paused', label: '暂停', done: '已暂停' }],
  paused: [{ status: 'active', label: '继续', done: '已移到进行中' }, { status: 'done', label: '标记完成', done: '已完成' }],
  done: [{ status: 'active', label: '重新开始', done: '已移到进行中' }],
}

const read = (event: FormEvent<HTMLFormElement>): Fields => {
  const form = new FormData(event.currentTarget)
  const text = (name: string) => String(form.get(name) ?? '').trim()
  return { title: text('title'), motivation: text('motivation'), progress: text('progress') }
}

// The title, why and progress fields, shared by adding and editing a goal.
function GoalFields({ prefix, goal, error }: { prefix: string; goal?: Fields; error?: string }) {
  const errorId = error ? prefix + '-error' : undefined
  return <>
    <Label htmlFor={prefix + '-title'}>想学会什么</Label>
    <Input id={prefix + '-title'} name="title" required maxLength={goalTitleLimit} defaultValue={goal?.title}
      placeholder="看懂天气图" aria-invalid={!!error || undefined} aria-describedby={errorId} />
    <Label htmlFor={prefix + '-motivation'}>为什么想学（可选）</Label>
    <TextArea id={prefix + '-motivation'} name="motivation" rows={2} maxLength={goalNoteLimit} defaultValue={goal?.motivation} />
    <Label htmlFor={prefix + '-progress'}>目前学到哪里（可选）</Label>
    <TextArea id={prefix + '-progress'} name="progress" rows={2} maxLength={goalNoteLimit} defaultValue={goal?.progress} />
    {error && <Paragraph id={errorId} role="alert" className="form-error">{error}</Paragraph>}
  </>
}

const resultText = { recalled: '独立答出', partial: '部分答出', forgotten: '没想起来' }

// What has happened under the goal and where to continue: its recent conversations, with due reviews marked.
function GoalActivity({ goal }: { goal: LearningGoal }) {
  const { activity } = goal
  const assessment = activity.latestIndependentAnswer
  if (!activity.conversationCount) return <Paragraph className="object-detail">还没有对话归入这个目标。在对话标题旁的「学习目标」里选择它即可归入。</Paragraph>
  const facts = [`${activity.conversationCount} 个对话`, activity.reviewTopics && `${activity.reviewTopics} 个复习主题`,
    activity.dueReviews && `${activity.dueReviews} 个复习已到期`, activity.latestResult && `最近一次复习：${resultText[activity.latestResult]}`]
  return <Box className="goal-activity">
    <Paragraph className="object-detail">{facts.filter(Boolean).join(' · ')}</Paragraph>
    {assessment && <>
      <Paragraph className="object-detail">最近独立答出 · {assessment.topic} · {assessment.sourceLabel} · <Time dateTime={assessment.answeredAt}>{formatDay(assessment.answeredAt)}</Time></Paragraph>
      <Paragraph className="object-detail">{assessment.note} <Link href={conversationTurnHref(assessment.conversationId, assessment.requestId)}
        aria-label={`查看作答：${assessment.topic}`}>查看作答</Link></Paragraph>
    </>}
    <UnorderedList aria-label={`${goal.title} 的最近对话`}>{activity.conversations.map(item => <ListItem key={item.id}>
      <Link href={conversationHref(item.id)}>{item.title}</Link>{item.reviewDue && <Inline className="object-tag">有复习到期</Inline>}
    </ListItem>)}</UnorderedList>
  </Box>
}

function GoalItem({ goal, busy, run, onDelete, onMoved }: {
  goal: LearningGoal; busy: boolean; run: (command: Unsent<'goal'>) => Promise<string | null>
  // Names the actions button, so cancelling the confirmation returns focus there.
  onDelete: (goal: LearningGoal, actions: HTMLElement | null) => void
  // A status change moves the goal to another group, so focus goes somewhere that stays.
  onMoved: (message: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const item = useRef<HTMLLIElement>(null)
  const update = (fields: Fields, status: Status) =>
    run({ operation: 'update', id: goal.id, expectedRevision: goal.revision,
      title: fields.title, motivation: fields.motivation, progress: fields.progress, status })
  const focusActions = () => requestAnimationFrame(() => item.current?.querySelector<HTMLButtonElement>('.row-actions-toggle')?.focus())

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const problem = await update(read(event), goal.status)
    setError(problem ?? '')
    if (!problem) {
      setEditing(false)
      focusActions()
    }
  }

  const prefix = 'goal-' + goal.id
  if (editing) return <ListItem className="goal-item object-row is-editing" ref={item}>
    <Form className="goal-form" onSubmit={event => void save(event)} aria-label={`修改目标 ${goal.title}`}>
      <GoalFields prefix={prefix} goal={goal} error={error} />
      <Box className="form-actions">
        <Button type="submit" className="primary" disabled={busy}>保存</Button>
        <Button type="button" disabled={busy} onClick={() => { setEditing(false); setError(''); focusActions() }}>取消</Button>
      </Box>
    </Form>
  </ListItem>
  return <ListItem className="goal-item object-row" ref={item}>
    <Box className="object-main">
      <Heading level={3} className="object-title">{goal.title}</Heading>
      {goal.motivation && <Paragraph className="object-field"><Inline className="goal-field">为什么想学</Inline>{goal.motivation}</Paragraph>}
      {goal.progress && <Paragraph className="object-field"><Inline className="goal-field">目前进展</Inline>{goal.progress}</Paragraph>}
      <GoalActivity goal={goal} />
      {error && <Paragraph role="alert" className="form-error">{error}</Paragraph>}
    </Box>
    <RowActions label={goal.title + ' 的操作'}>{close => <>
      <Button type="button" disabled={busy} onClick={() => {
        close(false)
        setEditing(true)
        requestAnimationFrame(() => item.current?.querySelector('input')?.focus())
      }} aria-label={`修改：${goal.title}`}>修改</Button>
      {statusActions[goal.status].map(action => <Button key={action.status} type="button" disabled={busy} aria-label={`${action.label}：${goal.title}`}
        onClick={() => {
          close(false)
          void update(goal, action.status).then(problem => {
            setError(problem ?? '')
            if (problem) focusActions()
            else onMoved(`「${goal.title}」${action.done}。`)
          })
        }}>{action.label}</Button>)}
      <Button type="button" className="danger" disabled={busy} onClick={() => { close(false); onDelete(goal, item.current?.querySelector<HTMLElement>('.row-actions-toggle') ?? null) }} aria-label={`删除：${goal.title}`}>删除</Button>
    </>}</RowActions>
  </ListItem>
}

export function LibraryGoals({ userId, onUnauthorized, initial, onChange, query, headingRef }: LibrarySectionProps<'goal'>) {
  const { view, loadError, reload, run } = useObject('goal', userId, onUnauthorized, { initial, onChange })
  const goals = view?.goals ?? null
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState('')
  const [deleting, setDeleting] = useState<LearningGoal | null>(null)
  const [deleteError, setDeleteError] = useState('')
  const [announcement, setAnnouncement] = useState('')
  const addButton = useRef<HTMLButtonElement>(null)
  const deleted = useRef(false)
  const returnFocus = useRef<HTMLElement | null>(null)

  const guarded = async (command: Unsent<'goal'>) => {
    setBusy(true)
    try {
      return await run(command)
    } finally {
      setBusy(false)
    }
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const problem = await guarded({ operation: 'create', ...read(event), status: 'active' })
    setAddError(problem ?? '')
    if (!problem) {
      setAnnouncement('已添加学习目标。')
      setAdding(false)
    }
  }

  function openAdd() {
    setAddError('')
    setAdding(true)
  }

  async function remove() {
    if (!deleting) return
    const problem = await guarded({ operation: 'delete', id: deleting.id, expectedRevision: deleting.revision })
    setDeleteError(problem ?? '')
    if (problem) return
    setAnnouncement(`已删除「${deleting.title}」。`)
    deleted.current = true
    setDeleting(null)
  }

  function moved(message: string) {
    setAnnouncement(message)
    headingRef.current?.focus()
  }

  const active = goals?.filter(goal => goal.status === 'active').length ?? 0
  const shown = goals?.filter(goal => matchesQuery(query, goal.title, goal.motivation, goal.progress)) ?? []
  return <Box className="goals-page">
    <Paragraph role="status" className="sr-only">{announcement}</Paragraph>
    {loadError && <Box className="notice notice-error">
      <Paragraph role="alert">暂时无法读取学习目标。请检查网络连接后重试。</Paragraph>
      <Button type="button" onClick={() => void reload()}>重新读取</Button>
    </Box>}
    {goals && <>
      {groups.map(group => {
        const isActive = group.status === 'active'
        const items = shown.filter(goal => goal.status === group.status)
        if (!items.length && !isActive) return null
        return <Section key={group.status} className="object-group" aria-labelledby={'goals-' + group.status}>
          <Box className="library-list-heading">
            <Heading level={2} id={'goals-' + group.status}>{group.title}{isActive && `（${active}/${activeLearningGoalLimit}）`}</Heading>
            {isActive && <Button ref={addButton} type="button" disabled={busy} onClick={openAdd}>添加目标</Button>}
          </Box>
          {items.length ? <UnorderedList className="object-list goal-list">{items.map(goal =>
            <GoalItem key={goal.id} goal={goal} busy={busy} run={guarded} onMoved={moved}
              onDelete={(target, actions) => { setDeleteError(''); returnFocus.current = actions; setDeleting(target) }} />)}</UnorderedList>
            : !query && <Paragraph className="empty-state">{group.empty}</Paragraph>}
          {isActive && query && !shown.length && <Paragraph className="empty-state">没有找到「{query}」相关的学习目标。</Paragraph>}
        </Section>
      })}
      <Modal open={adding} onOpenChange={setAdding} busy={busy} finalFocus={addButton}
        className="ui-dialog ui-dialog-wide" aria-labelledby="goal-add-title">
        <DialogHeading id="goal-add-title" title="添加目标" />
        <Form className="ui-dialog-form" onSubmit={event => void add(event)}>
          <Box className="ui-dialog-body ui-dialog-fields">
            <GoalFields prefix="goal-new" error={addError} />
          </Box>
          <Box className="ui-dialog-actions">
            <Button type="button" disabled={busy} onClick={() => setAdding(false)}>取消</Button>
            <Button type="submit" className="primary" disabled={busy}>{busy ? '正在添加…' : '添加目标'}</Button>
          </Box>
        </Form>
      </Modal>
    </>}
    <ConfirmDialog open={!!deleting} title="删除这个目标？" confirmLabel="删除目标" busyLabel="正在删除…" busy={busy} error={deleteError}
      onConfirm={() => void remove()} onClose={() => {
        setDeleting(null)
        if (deleted.current) headingRef.current?.focus()
        else returnFocus.current?.focus()
        deleted.current = false
      }}>
      {deleting && <Paragraph>「{deleting.title}」和它的说明会被删除，Agent 之后不会再参考它。对话内容不受影响。</Paragraph>}
    </ConfirmDialog>
  </Box>
}
