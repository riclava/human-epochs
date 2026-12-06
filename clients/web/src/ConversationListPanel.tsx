import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, MouseEvent } from 'react'
import { conversationTitleLimit } from '../../../src/contracts/conversation'
import type { ConversationList, ConversationListItem } from '../../../src/contracts/conversation'
import type { LearningGoal } from '../../../src/contracts/learning-goal'
import { HttpError } from './api'
import { sendCommand, useCommandIds, type Unsent } from './objects-client'
import { conversationHref } from './routes'
import { ConfirmDialog, formatRecency, RowActions, useNow } from './ui'

const failures = {
  missing: '这个对话已不存在。列表已更新。',
  network: '暂时无法完成操作。请检查网络后重试。',
}

type Group = { key: string; goal: LearningGoal | null; items: ConversationListItem[] }

// Conversations under each learning goal, the most recently used goal first, then the conversations under none. A
// list without any goal stays one flat group.
export function groupConversations(items: ConversationListItem[], goals: LearningGoal[] | null): Group[] {
  const byGoal = new Map<string, ConversationListItem[]>()
  const loose: ConversationListItem[] = []
  for (const item of items) {
    const goal = item.goalId && goals?.find(candidate => candidate.id === item.goalId)
    if (!goal) { loose.push(item); continue }
    byGoal.set(goal.id, [...byGoal.get(goal.id) ?? [], item])
  }
  const grouped = [...byGoal].map(([id, owned]) => ({ key: id, goal: goals!.find(goal => goal.id === id)!, items: owned }))
  return loose.length ? [...grouped, { key: 'none', goal: null, items: loose }] : grouped
}

export function ConversationListPanel({ userId, items, goals, loaded, error, currentId, onReplace, onRefresh, onNavigate, onUnauthorized }: {
  userId: string
  items: ConversationListItem[]
  goals: LearningGoal[] | null
  loaded: boolean
  error: boolean
  currentId: string | null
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
  // The actions button replaces the rename form only after a render, so focus returns to it here.
  const focusAfterRename = useRef<string | null>(null)
  useEffect(() => {
    if (renaming || !focusAfterRename.current) return
    document.getElementById(id + '-actions-' + focusAfterRename.current)?.querySelector('button')?.focus()
    focusAfterRename.current = null
  }, [renaming, id])

  // A retried command reuses its ID, so a lost response cannot rename or delete twice.
  async function run(command: Unsent<'conversation'>) {
    if (saving) return false
    const taken = commandIds.take(command)
    setSaving(true)
    setFailure('')
    try {
      const { view } = await sendCommand('conversation', userId, { ...command, commandId: taken.id })
      taken.settle()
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
    focusAfterRename.current = item.conversationId
    if (!title || title === item.title) { setRenaming(null); return }
    if (await run({ operation: 'rename', conversationId: item.conversationId, title })) {
      setRenaming(null)
      setStatus('已重命名对话。')
    }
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
  const groups = groupConversations(items, goals)
  const showGroups = groups.some(group => group.goal)

  function row(item: ConversationListItem) {
    if (renaming === item.conversationId) return <li key={item.conversationId}>
      <form className="conversation-rename" onSubmit={event => void rename(event, item)} aria-busy={saving}>
        <label className="sr-only" htmlFor={id + '-title-' + item.conversationId}>对话标题</label>
        <input id={id + '-title-' + item.conversationId} name="title" defaultValue={item.title} maxLength={conversationTitleLimit}
          required autoFocus readOnly={saving} onKeyDown={event => {
            if (event.key !== 'Escape') return
            event.stopPropagation()
            focusAfterRename.current = item.conversationId
            setRenaming(null)
          }} />
        <button type="submit" className="primary" disabled={saving}>{saving ? '正在保存…' : '保存'}</button>
        <button type="button" disabled={saving} onClick={() => { focusAfterRename.current = item.conversationId; setRenaming(null) }}>取消</button>
      </form>
    </li>
    // The whole row opens the conversation. With a mouse, its time gives way to "⋯" on hover or focus.
    return <li key={item.conversationId}>
      <div className="conversation-item" id={id + '-actions-' + item.conversationId}>
        <a href={conversationHref(item.conversationId)} onClick={onNavigate}
          aria-current={item.conversationId === currentId ? 'page' : undefined} title={item.title}><span>{item.title}</span></a>
        <time className="conversation-time" dateTime={item.updatedAt}>{formatRecency(item.updatedAt, now)}</time>
        <RowActions label={item.title + ' 的操作'}>{close => <>
          <button type="button" onClick={() => { close(false); setFailure(''); setRenaming(item.conversationId) }}>重命名</button>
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
    {loaded && !error && !items.length && <p className="conversation-list-empty">发出第一条消息后，对话会出现在这里。</p>}
    {items.length > 0 && <div className="conversation-groups">
      {showGroups ? groups.map(group => {
        const open = !collapsed.has(group.key)
        const label = group.goal?.title ?? '其他对话'
        return <div key={group.key} className="conversation-group">
          <button type="button" className="conversation-group-toggle" aria-expanded={open} aria-controls={id + '-group-' + group.key}
            onClick={() => toggleGroup(group.key)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
              <path d={open ? 'm7 10 5 5 5-5' : 'm10 7 5 5-5 5'} /></svg>
            <span>{label}</span>
            {group.goal && group.goal.status !== 'active' && <small>{group.goal.status === 'paused' ? '已暂停' : '已完成'}</small>}
          </button>
          <ul id={id + '-group-' + group.key} hidden={!open} aria-label={label}>{group.items.map(row)}</ul>
        </div>
      }) : <ul>{items.map(row)}</ul>}
    </div>}
    <ConfirmDialog open={!!deleting} title="删除这个对话？" confirmLabel="删除对话" busyLabel="正在删除…" busy={saving}
      error={deleting ? failure : ''} onConfirm={() => void remove()}
      onClose={() => {
        const target = deleting
        setDeleting(null)
        setFailure('')
        // The deleted row is gone, so focus moves to the list heading; otherwise back to the row's actions.
        if (removed.current) heading.current?.focus()
        else if (target) document.getElementById(id + '-actions-' + target.conversationId)?.querySelector('button')?.focus()
        removed.current = false
      }}>
      <p>对话里的消息和回复会被删除，无法恢复。从这个对话保存的记忆会保留。</p>
      {deleting && <blockquote className="source-quote">{deleting.title}</blockquote>}
    </ConfirmDialog>
  </section>
}
