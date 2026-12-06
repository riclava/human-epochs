import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, MouseEvent } from 'react'
import { conversationTitleLimit } from '../../../src/contracts/conversation'
import type { ConversationList, ConversationListItem } from '../../../src/contracts/conversation'
import type { LearningGoal } from '../../../src/contracts/learning-goal'
import { HttpError } from './api'
import { sendCommand, useCommandIds, type Unsent } from './objects-client'
import { conversationHref, libraryHref } from './routes'
import { ConfirmDialog, formatRecency, RowActions, useNow } from './ui'

const failures = {
  missing: '这个对话已不存在。列表已更新。',
  network: '暂时无法完成操作。请检查网络后重试。',
}

type Group = { key: string; label: string; goal: LearningGoal | null; items: ConversationListItem[] }

function groupConversations(items: ConversationListItem[], goals: LearningGoal[] | null): Group[] {
  const pinned: Group = { key: 'pinned', label: '置顶', goal: null, items: [] }
  const loose: Group = { key: 'none', label: '其他对话', goal: null, items: [] }
  const goalsById = new Map(goals?.map(goal => [goal.id, goal]))
  const byGoal = new Map<string, Group>()
  for (const item of items) {
    if (item.archived) continue
    if (item.pinned) { pinned.items.push(item); continue }
    const goal = item.goalId ? goalsById.get(item.goalId) : undefined
    if (!goal) { loose.items.push(item); continue }
    const group = byGoal.get(goal.id) ?? { key: goal.id, label: goal.title, goal, items: [] }
    group.items.push(item)
    byGoal.set(goal.id, group)
  }
  return [pinned, ...byGoal.values(), loose].filter(group => group.items.length)
}

function RowState({ item, recency }: { item: ConversationListItem; recency: string }) {
  if (item.replying) return <span className="conversation-state is-replying"><span className="sr-only">正在回复</span></span>
  if (item.unread) return <span className="conversation-state is-unread"><span className="sr-only">有新回复</span></span>
  return <time className="sr-only" dateTime={item.updatedAt}>{recency}</time>
}

export function ConversationListPanel({ userId, items, goals, loaded, error, currentId, unreadOnly, onReplace, onRefresh, onNavigate, onUnauthorized }: {
  userId: string
  items: ConversationListItem[]
  goals: LearningGoal[] | null
  loaded: boolean
  error: boolean
  currentId: string | null
  unreadOnly: boolean
  onReplace: (list: ConversationList) => void
  onRefresh: () => void
  onNavigate: (event: MouseEvent<HTMLAnchorElement>) => void
  onUnauthorized: () => void
}) {
  const id = useId()
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [renaming, setRenaming] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<ConversationListItem | null>(null)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')
  const [status, setStatus] = useState('')
  const commandIds = useCommandIds()
  const now = useNow()
  const heading = useRef<HTMLHeadingElement>(null)
  const removed = useRef(false)
  const actionsOf = (conversationId: string) => document.getElementById(id + '-actions-' + conversationId)?.querySelector('button')
  // A row's actions button is replaced after renaming and moves to another group after pinning, so focus returns to
  // it after the render that shows it.
  const focusRow = useRef<string | null>(null)
  useEffect(() => {
    if (renaming || !focusRow.current) return
    const button = actionsOf(focusRow.current)
    if (!button) return
    button.focus()
    focusRow.current = null
  })

  // A retried command reuses its ID, so a lost response cannot act twice. A row named in `focusAfter` gets focus back
  // once the answer has put it in place.
  async function run(command: Unsent<'conversation'>, focusAfter?: string) {
    if (saving) return false
    const taken = commandIds.take(command)
    setSaving(true)
    setFailure('')
    try {
      const { view } = await sendCommand('conversation', userId, { ...command, commandId: taken.id })
      taken.settle()
      if (focusAfter) focusRow.current = focusAfter
      if (command.operation === 'pin' && !command.pinned) {
        const goalId = view.conversations.find(item => item.conversationId === command.conversationId)?.goalId
        if (goalId) setCollapsed(current => {
          if (!current.has(goalId)) return current
          const next = new Set(current)
          next.delete(goalId)
          return next
        })
      }
      onReplace(view)
      return true
    } catch (cause) {
      if (cause instanceof HttpError && cause.status === 401) onUnauthorized()
      else if (cause instanceof HttpError && (cause.status === 404 || cause.status === 409)) {
        taken.settle()
        setFailure(failures.missing)
        onRefresh()
      } else setFailure(failures.network)
      return false
    } finally {
      setSaving(false)
    }
  }

  async function rename(event: FormEvent<HTMLFormElement>, item: ConversationListItem) {
    event.preventDefault()
    const title = String(new FormData(event.currentTarget).get('title')).trim()
    focusRow.current = item.conversationId
    if (!title || title === item.title) { setRenaming(null); return }
    if (await run({ operation: 'rename', conversationId: item.conversationId, title })) {
      setRenaming(null)
      setStatus('已重命名对话。')
    }
  }

  async function change(item: ConversationListItem, command: Unsent<'conversation'>, done: string) {
    const leavesList = unreadOnly && command.operation === 'mark_read'
    if (!await run(command, leavesList ? undefined : item.conversationId)) return
    setStatus(done)
    if (leavesList) heading.current?.focus()
  }

  // The archived row leaves the sidebar, so focus moves to the list heading. The conversation stays open if it was.
  async function archive(item: ConversationListItem) {
    if (!await run({ operation: 'archive', conversationId: item.conversationId, archived: true })) return
    setStatus(`已归档「${item.title}」，可以在资料库的「对话」里找到它。`)
    heading.current?.focus()
  }

  async function remove() {
    if (!deleting) return
    const target = deleting
    if (!await run({ operation: 'delete', conversationId: target.conversationId })) return
    removed.current = true
    setDeleting(null)
    setStatus('已删除对话。')
    // Leaving a deleted conversation opens the most recent remaining one.
    if (target.conversationId === currentId) window.location.hash = '#/'
  }

  const toggleGroup = (key: string) => setCollapsed(current => {
    const next = new Set(current)
    if (!next.delete(key)) next.add(key)
    return next
  })
  const groups = groupConversations(unreadOnly ? items.filter(item => item.unread) : items, goals)
  const showGroups = groups.some(group => group.key !== 'none')
  const shown = groups.flatMap(group => group.items)

  function row(item: ConversationListItem) {
    const { conversationId } = item
    if (renaming === conversationId) return <li key={conversationId}>
      <form className="conversation-rename" onSubmit={event => void rename(event, item)} aria-busy={saving}>
        <label className="sr-only" htmlFor={id + '-title-' + conversationId}>对话标题</label>
        <input id={id + '-title-' + conversationId} name="title" defaultValue={item.title} maxLength={conversationTitleLimit}
          required autoFocus readOnly={saving} onKeyDown={event => {
            if (event.key !== 'Escape') return
            event.stopPropagation()
            focusRow.current = conversationId
            setRenaming(null)
          }} />
        <button type="submit" className="primary" disabled={saving}>{saving ? '正在保存…' : '保存'}</button>
        <button type="button" disabled={saving} onClick={() => { focusRow.current = conversationId; setRenaming(null) }}>取消</button>
      </form>
    </li>
    const recency = formatRecency(item.updatedAt, now)
    return <li key={conversationId}>
      <div className="conversation-item" id={id + '-actions-' + conversationId}>
        <a href={conversationHref(conversationId)} onClick={onNavigate}
          aria-current={conversationId === currentId ? 'page' : undefined} title={`${item.title} · ${recency}`}><span>{item.title}</span></a>
        <RowState item={item} recency={recency} />
        <RowActions label={item.title + ' 的操作'}>{close => <>
          <button type="button" onClick={() => {
            close()
            void change(item, { operation: 'pin', conversationId, pinned: !item.pinned }, item.pinned ? '已取消置顶。' : '已置顶对话。')
          }}>{item.pinned ? '取消置顶' : '置顶'}</button>
          <button type="button" onClick={() => { close(false); setFailure(''); setRenaming(conversationId) }}>重命名</button>
          <button type="button" onClick={() => {
            close()
            void change(item, item.unread ? { operation: 'mark_read', conversationId } : { operation: 'mark_unread', conversationId },
              item.unread ? '已标为已读。' : '已标为未读。')
          }}>{item.unread ? '标为已读' : '标为未读'}</button>
          <button type="button" onClick={() => { close(false); void archive(item) }}>归档</button>
          <button type="button" className="danger" onClick={() => { close(false); setFailure(''); setDeleting(item) }}>删除</button>
        </>}</RowActions>
      </div>
    </li>
  }

  return <section className="conversation-list" aria-labelledby={id + '-heading'}>
    <h2 id={id + '-heading'} ref={heading} tabIndex={-1}>最近的对话</h2>
    <p className="sr-only" role="status">{status}</p>
    {failure && !deleting && <p className="form-error conversation-list-failure" role="alert">{failure}</p>}
    {error && <div className="conversation-list-error">
      <p role="alert">暂时无法读取对话列表。</p>
      <button type="button" onClick={onRefresh}>重新读取</button>
    </div>}
    {loaded && !error && !shown.length && unreadOnly && <p className="conversation-list-empty">没有对话收到新回复。</p>}
    {loaded && !error && !items.length && !unreadOnly && <p className="conversation-list-empty">发出消息后，对话会出现在这里。</p>}
    {loaded && !error && items.length > 0 && !shown.length && !unreadOnly && <p className="conversation-list-empty">
      对话都已归档，可以在<a href={libraryHref('conversations')} onClick={onNavigate}>资料库</a>里找到。</p>}
    {shown.length > 0 && <div className="conversation-groups">
      {showGroups ? groups.map(group => {
        const open = !group.goal || !collapsed.has(group.key)
        return <div key={group.key} className={group.goal ? 'conversation-group is-goal' : 'conversation-group'}>
          {group.goal ? <button type="button" className="conversation-group-toggle" aria-expanded={open} aria-controls={id + '-group-' + group.key}
            onClick={() => toggleGroup(group.key)}>
            <svg className="conversation-group-folder" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={open
                ? 'M3.5 18.5v-12a2 2 0 0 1 2-2H10l2 2h6.5a2 2 0 0 1 2 2V10m-17 8.5 2.2-7a2 2 0 0 1 1.9-1.5H21l-2.4 7a2 2 0 0 1-1.9 1.5Z'
                : 'M3.5 16.5v-10a2 2 0 0 1 2-2H10l2 2h6.5a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z'} />
            </svg>
            <span>{group.label}</span>
            {group.goal.status !== 'active' && <small>{group.goal.status === 'paused' ? '已暂停' : '已完成'}</small>}
          </button> : <h3 className="conversation-group-label">{group.label}</h3>}
          <ul id={id + '-group-' + group.key} hidden={!open} aria-label={group.label}>{group.items.map(row)}</ul>
        </div>
      }) : <ul>{shown.map(row)}</ul>}
    </div>}
    <ConfirmDialog open={!!deleting} title="删除这个对话？" confirmLabel="删除对话" busyLabel="正在删除…" busy={saving}
      error={deleting ? failure : ''} onConfirm={() => void remove()}
      onClose={() => {
        const target = deleting
        setDeleting(null)
        setFailure('')
        // The deleted row is gone, so focus moves to the list heading; otherwise back to the row's actions.
        if (removed.current) heading.current?.focus()
        else if (target) actionsOf(target.conversationId)?.focus()
        removed.current = false
      }}>
      <p>对话里的消息和回复会被删除，无法恢复。从这个对话保存的记忆会保留。</p>
      {deleting && <blockquote className="source-quote">{deleting.title}</blockquote>}
    </ConfirmDialog>
  </section>
}
