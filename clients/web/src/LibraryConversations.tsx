import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { conversationTitleLimit, type ConversationListItem } from '../../../src/contracts/conversation'
import type { LearningGoal } from '../../../src/contracts/learning-goal'
import type { LibrarySectionProps } from './LibraryView'
import { useObject, type Unsent } from './objects-client'
import { conversationHref } from './routes'
import { ConfirmDialog, formatDay, matchesQuery, RowActions } from './ui'
import { Button, Form, Input, Label, Link, NativeOption, NativeSelect } from './ui/controls'
import { Box, ListItem, Paragraph, Quote, UnorderedList } from './ui/elements'

type Editing = { conversationId: string; field: 'title' | 'goal' }

export function LibraryConversations({ userId, onUnauthorized, initial, onChange, query, headingRef, goals }: LibrarySectionProps<'conversation'> & {
  goals: LearningGoal[]
}) {
  const { view, loadError, reload, send } = useObject('conversation', userId, onUnauthorized, { initial, onChange })
  const [editing, setEditing] = useState<Editing | null>(null)
  const [deleting, setDeleting] = useState<ConversationListItem | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [status, setStatus] = useState('')
  const list = useRef<HTMLUListElement>(null)
  const deleted = useRef(false)
  const goalTitles = new Map(goals.map(goal => [goal.id, goal.title]))
  const focusActions = (conversationId: string) => requestAnimationFrame(() =>
    list.current?.querySelector<HTMLButtonElement>(`[data-conversation="${conversationId}"] .row-actions-toggle`)?.focus())

  async function run(command: Unsent<'conversation'>, done: string) {
    setBusy(true)
    setFailure('')
    const outcome = await send(command)
    setBusy(false)
    if (outcome.ok) { setStatus(done); return true }
    if (outcome.reason !== 'signed_out') setFailure(outcome.reason === 'missing' ? '这个对话已不存在。列表已更新。' : outcome.problem)
    return false
  }

  async function save(event: FormEvent<HTMLFormElement>, item: ConversationListItem) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const done = editing?.field === 'title'
      ? await run({ operation: 'rename', conversationId: item.conversationId, title: String(form.get('title')).trim() }, '已重命名对话。')
      : await run({ operation: 'set_goal', conversationId: item.conversationId, goalId: String(form.get('goal')) || null }, '已更新对话的学习目标。')
    if (!done) return
    setEditing(null)
    focusActions(item.conversationId)
  }

  async function remove() {
    if (!deleting) return
    if (!await run({ operation: 'delete', conversationId: deleting.conversationId }, `已删除「${deleting.title}」。`)) return
    deleted.current = true
    setDeleting(null)
  }

  const shown = view?.conversations.filter(item => matchesQuery(query, item.title, item.goalId && goalTitles.get(item.goalId))) ?? []
  return <Box>
    <Paragraph role="status" className="sr-only">{status}</Paragraph>
    {failure && !deleting && <Paragraph role="alert" className="form-error">{failure}</Paragraph>}
    {loadError && <Box className="notice notice-error">
      <Paragraph role="alert">暂时无法读取对话。请检查网络连接后重试。</Paragraph>
      <Button type="button" onClick={() => void reload()}>重新读取</Button>
    </Box>}
    {view && !view.conversations.length && <Box className="empty-state"><Paragraph className="empty-state-title">还没有对话</Paragraph>
      <Paragraph>发出第一条消息后，对话会出现在这里。</Paragraph><Link className="button-link primary-link" href="#/">开始一段对话</Link></Box>}
    {view && view.conversations.length > 0 && !shown.length && <Paragraph className="empty-state">没有找到「{query}」相关的对话。</Paragraph>}
    {shown.length > 0 && <UnorderedList className="object-list" ref={list}>{shown.map(item => {
      const current = editing?.conversationId === item.conversationId ? editing.field : null
      return <ListItem key={item.conversationId} className="object-row" data-conversation={item.conversationId}>
        <Box className="object-main">
          <Link className="object-title" href={conversationHref(item.conversationId)}>{item.title}</Link>
          <Paragraph className="object-detail">{[item.archived && '已归档', item.pinned && '已置顶', item.goalId && goalTitles.get(item.goalId),
            `最近使用 ${formatDay(item.updatedAt)}`].filter(Boolean).join(' · ')}</Paragraph>
          {current && <Form className="inline-form" onSubmit={event => void save(event, item)} aria-busy={busy}>
            {current === 'title' ? <>
              <Label htmlFor={'rename-' + item.conversationId}>对话标题</Label>
              <Input id={'rename-' + item.conversationId} name="title" defaultValue={item.title} maxLength={conversationTitleLimit} required autoFocus />
            </> : <>
              <Label htmlFor={'goal-' + item.conversationId}>归入学习目标</Label>
              <NativeSelect id={'goal-' + item.conversationId} name="goal" defaultValue={item.goalId ?? ''} autoFocus>
                <NativeOption value="">不归入目标</NativeOption>
                {goals.map(goal => <NativeOption key={goal.id} value={goal.id}>{goal.title}</NativeOption>)}
              </NativeSelect>
            </>}
            <Box className="form-actions">
              <Button type="submit" className="primary" disabled={busy}>{busy ? '正在保存…' : '保存'}</Button>
              <Button type="button" disabled={busy} onClick={() => { setEditing(null); focusActions(item.conversationId) }}>取消</Button>
            </Box>
          </Form>}
        </Box>
        {!current && <RowActions label={item.title + ' 的操作'}>{close => <>
          <Link href={conversationHref(item.conversationId)} onClick={() => close(false)}>打开</Link>
          {!item.archived && <Button type="button" onClick={() => {
            close()
            void run({ operation: 'pin', conversationId: item.conversationId, pinned: !item.pinned }, item.pinned ? '已取消置顶。' : '已置顶对话。')
          }}>{item.pinned ? '取消置顶' : '置顶'}</Button>}
          <Button type="button" onClick={() => { close(false); setFailure(''); setEditing({ conversationId: item.conversationId, field: 'title' }) }}>重命名</Button>
          {goals.length > 0 && <Button type="button" onClick={() => { close(false); setFailure(''); setEditing({ conversationId: item.conversationId, field: 'goal' }) }}>
            归入学习目标</Button>}
          <Button type="button" onClick={() => {
            close()
            void run({ operation: 'archive', conversationId: item.conversationId, archived: !item.archived },
              item.archived ? `已取消归档「${item.title}」，它回到了侧栏。` : `已归档「${item.title}」。`)
          }}>{item.archived ? '取消归档' : '归档'}</Button>
          <Button type="button" className="danger" onClick={() => { close(false); setFailure(''); setDeleting(item) }}>删除</Button>
        </>}</RowActions>}
      </ListItem>
    })}</UnorderedList>}
    <ConfirmDialog open={!!deleting} title="删除这个对话？" confirmLabel="删除对话" busyLabel="正在删除…" busy={busy}
      error={deleting ? failure : ''} onConfirm={() => void remove()} onClose={() => {
        const target = deleting
        setDeleting(null)
        if (deleted.current) headingRef.current?.focus()
        else if (target) focusActions(target.conversationId)
        deleted.current = false
      }}>
      <Paragraph>对话里的消息和回复会被删除，无法恢复。从这个对话保存的记忆会保留。</Paragraph>
      {deleting && <Quote className="source-quote">{deleting.title}</Quote>}
    </ConfirmDialog>
  </Box>
}
