import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, MouseEvent } from 'react'
import { conversationTitleLimit } from '../../../src/contracts/conversation'
import type { ConversationList, ConversationListItem } from '../../../src/contracts/conversation'
import { HttpError } from './api'
import { ConversationProjectTree, conversationIndent, locationButtonId } from './ConversationProjectTree'
import { sendCommand, useCommandIds, type Unsent } from './objects-client'
import { ProjectLocationDialogs, type ProjectLocationAction, type SidebarProjects } from './ProjectLocationDialogs'
import { conversationHref, libraryHref } from './routes'
import { ConfirmDialog, formatRecency, RowActions, useNow } from './ui'
import { Button, Form, Input, Label, Link } from './ui/controls'
import { Box, Heading, Inline, ListItem, Paragraph, Quote, Section, Time, UnorderedList } from './ui/elements'

const failures = {
  missing: '这个对话已不存在。列表已更新。',
  network: '暂时无法完成操作。请检查网络后重试。',
}

const noLocations = [] as const
type RowFocus = { conversationId: string; scope: string }

function RowState({ item, recency }: { item: ConversationListItem; recency: string }) {
  if (item.replying) return <Inline className="conversation-state is-replying"><Inline className="sr-only">正在回复</Inline></Inline>
  if (item.unread) return <Inline className="conversation-state is-unread"><Inline className="sr-only">有新回复</Inline></Inline>
  return <Time className="sr-only" dateTime={item.updatedAt}>{recency}</Time>
}

export interface SidebarProjectControls {
  projects: SidebarProjects
  expandedLocations: ReadonlySet<string>
  onToggleLocation: (locationId: string) => void
  onExpandLocation?: (locationId: string) => void
  onStartProjectConversation: (locationId: string) => void
  locationToFocus?: { id: string } | null
  onLocationFocused?: (request: { id: string }) => void
}

export function ConversationListPanel({ userId, items, loaded, error, currentId, unreadOnly, onReplace, onRefresh, onNavigate, onUnauthorized,
  onMoveConversation, projects, expandedLocations, onToggleLocation, onExpandLocation, onStartProjectConversation, locationToFocus,
  onLocationFocused }: {
  userId: string
  items: ConversationListItem[]
  loaded: boolean
  error: boolean
  currentId: string | null
  unreadOnly: boolean
  onReplace: (list: ConversationList) => void
  onRefresh: () => void
  onNavigate: (event: MouseEvent<HTMLAnchorElement>) => void
  onUnauthorized: () => void
  onMoveConversation: (item: ConversationListItem, onMoved?: () => void, moveFocusFallback?: HTMLElement | null) => void
} & SidebarProjectControls) {
  const id = useId()
  const [renaming, setRenaming] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<{ item: ConversationListItem; focus: RowFocus } | null>(null)
  const [projectAction, setProjectAction] = useState<{ action: ProjectLocationAction; opener: HTMLElement | null } | null>(null)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')
  const [status, setStatus] = useState('')
  const commandIds = useCommandIds()
  const now = useNow()
  const list = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const removed = useRef(false)
  const locations = projects.view?.locations ?? noLocations
  const rowId = ({ conversationId, scope }: RowFocus) => `${id}-actions-${scope}-${conversationId}`
  const locationButton = (locationId: string | null) => locationId ? document.getElementById(locationButtonId(id, locationId)) : null
  const actionsOf = (focus: RowFocus) => document.getElementById(rowId(focus))?.querySelector('button')
    ?? list.current?.querySelector<HTMLButtonElement>(`[data-conversation-action="${focus.conversationId}"] button`)
  // A row's actions button is replaced after renaming and moves to another group after pinning, so focus returns to
  // it after the render that shows it.
  const focusRow = useRef<RowFocus | null>(null)
  useEffect(() => {
    if (renaming || !focusRow.current) return
    const { scope } = focusRow.current
    const target = actionsOf(focusRow.current) ?? locationButton(scope) ?? heading.current
    target?.focus()
    focusRow.current = null
  })

  useEffect(() => {
    if (!locationToFocus) return
    const frame = requestAnimationFrame(() => {
      const button = document.getElementById(locationButtonId(id, locationToFocus.id))
      if (!button?.getClientRects().length) return
      button.focus()
      if (document.activeElement === button) onLocationFocused?.(locationToFocus)
    })
    return () => cancelAnimationFrame(frame)
  }, [id, locationToFocus, onLocationFocused, expandedLocations, locations])

  // A retried command reuses its ID, so a lost response cannot act twice. A row named in `focusAfter` gets focus back
  // once the answer has put it in place.
  async function run(command: Unsent<'conversation'>, focusAfter?: RowFocus) {
    if (saving) return false
    const taken = commandIds.take(command)
    setSaving(true)
    setFailure('')
    try {
      const { view } = await sendCommand('conversation', userId, { ...command, commandId: taken.id })
      taken.settle()
      if (focusAfter) focusRow.current = focusAfter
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

  async function rename(event: FormEvent<HTMLFormElement>, item: ConversationListItem, focus: RowFocus) {
    event.preventDefault()
    const title = String(new FormData(event.currentTarget).get('title')).trim()
    focusRow.current = focus
    if (!title || title === item.title) { setRenaming(null); return }
    if (await run({ operation: 'rename', conversationId: item.conversationId, title })) {
      setRenaming(null)
      setStatus('已重命名对话。')
    }
  }

  async function change(focus: RowFocus, command: Unsent<'conversation'>, done: string) {
    const leavesList = unreadOnly && command.operation === 'mark_read'
    if (!await run(command, leavesList ? undefined : focus)) return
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
    const target = deleting.item
    if (!await run({ operation: 'delete', conversationId: target.conversationId })) return
    removed.current = true
    setDeleting(null)
    setStatus('已删除对话。')
    // Leaving a deleted conversation opens the most recent remaining one.
    if (target.conversationId === currentId) window.location.hash = '#/'
  }

  function openProjectAction(action: ProjectLocationAction) {
    const active = document.activeElement
    setProjectAction({ action, opener: active instanceof HTMLElement ? active : null })
  }

  function projectChanged(action: ProjectLocationAction, message: string) {
    setStatus(message)
    if (action.kind === 'create' && action.parentId) onExpandLocation?.(action.parentId)
    if (action.kind === 'delete') onRefresh()
  }

  const shown = items.filter(item => !item.archived && (!unreadOnly || item.unread))
  const pinned = shown.filter(item => item.pinned)
  const unfiled = shown.filter(item => !item.pinned && item.locationId === null)

  function row(item: ConversationListItem, scope: string, depth = 0) {
    const { conversationId } = item
    const focus = { conversationId, scope }
    const key = rowId(focus)
    const fallback = () => locationButton(scope) ?? heading.current
    if (renaming === key) return <ListItem key={conversationId}>
      <Form className="conversation-rename" style={conversationIndent(depth)} onSubmit={event => void rename(event, item, focus)} aria-busy={saving}>
        <Label className="sr-only" htmlFor={key + '-title'}>对话标题</Label>
        <Input id={key + '-title'} name="title" defaultValue={item.title} maxLength={conversationTitleLimit}
          required autoFocus readOnly={saving} onKeyDown={event => {
            if (event.key !== 'Escape') return
            event.stopPropagation()
            focusRow.current = focus
            setRenaming(null)
          }} />
        <Button type="submit" className="primary" disabled={saving}>{saving ? '正在保存…' : '保存'}</Button>
        <Button type="button" disabled={saving} onClick={() => { focusRow.current = focus; setRenaming(null) }}>取消</Button>
      </Form>
    </ListItem>
    const recency = formatRecency(item.updatedAt, now)
    return <ListItem key={conversationId} ref={element => {
      if (!element) return
      return () => {
        if (!element.contains(document.activeElement)) return
        requestAnimationFrame(() => {
          if (!element.isConnected && document.activeElement === document.body) fallback()?.focus()
        })
      }
    }}>
      <Box className="conversation-item" id={key} style={conversationIndent(depth)} data-conversation-action={conversationId}>
        <Link href={conversationHref(conversationId)} onClick={onNavigate}
          aria-current={conversationId === currentId ? 'page' : undefined} title={`${item.title} · ${recency}`}><Inline>{item.title}</Inline></Link>
        <RowState item={item} recency={recency} />
        <RowActions label={item.title + ' 的操作'}>{close => <>
          <Button type="button" onClick={() => {
            close()
            void change(focus, { operation: 'pin', conversationId, pinned: !item.pinned }, item.pinned ? '已取消置顶。' : '已置顶对话。')
          }}>{item.pinned ? '取消置顶' : '置顶'}</Button>
          <Button type="button" onClick={() => { close(false); setFailure(''); setRenaming(key) }}>重命名</Button>
          <Button type="button" aria-haspopup="dialog" onClick={() => { close(); onMoveConversation(item, undefined, fallback()) }}>移动对话</Button>
          <Button type="button" onClick={() => {
            close()
            void change(focus, item.unread ? { operation: 'mark_read', conversationId } : { operation: 'mark_unread', conversationId },
              item.unread ? '已标为已读。' : '已标为未读。')
          }}>{item.unread ? '标为已读' : '标为未读'}</Button>
          <Button type="button" onClick={() => { close(false); void archive(item) }}>归档</Button>
          <Button type="button" className="danger" onClick={() => { close(false); setFailure(''); setDeleting({ item, focus }) }}>删除</Button>
        </>}</RowActions>
      </Box>
    </ListItem>
  }

  return <Section className="conversation-list" ref={list} aria-labelledby={id + '-heading'}>
    <Box className="conversation-list-heading">
      <Heading level={2} id={id + '-heading'} ref={heading} tabIndex={-1}>最近的对话</Heading>
      <Button type="button" className="quiet conversation-new-project" aria-haspopup="dialog"
        onClick={event => { event.currentTarget.focus(); openProjectAction({ kind: 'create', parentId: null }) }}>新建项目</Button>
    </Box>
    <Paragraph className="sr-only" role="status">{status}</Paragraph>
    {failure && !deleting && <Paragraph className="form-error conversation-list-failure" role="alert">{failure}</Paragraph>}
    {error && <Box className="conversation-list-error">
      <Paragraph role="alert">暂时无法读取对话列表。</Paragraph>
      <Button type="button" onClick={onRefresh}>重新读取</Button>
    </Box>}
    {projects.loadError && <Box className="conversation-list-error">
      <Paragraph role="alert">暂时无法读取项目和目录。</Paragraph>
      <Button type="button" onClick={() => void projects.reload()}>重试</Button>
    </Box>}
    {loaded && !error && !locations.length && !shown.length && unreadOnly && <Paragraph className="conversation-list-empty">没有对话收到新回复。</Paragraph>}
    {loaded && !error && !locations.length && !items.length && !unreadOnly && <Paragraph className="conversation-list-empty">发出消息后，对话会出现在这里。</Paragraph>}
    {loaded && !error && !locations.length && items.length > 0 && !shown.length && !unreadOnly && <Paragraph className="conversation-list-empty">
      对话都已归档，可以在<Link href={libraryHref('conversations')} onClick={onNavigate}>资料库</Link>里找到。</Paragraph>}
    {(shown.length > 0 || locations.length > 0) && <Box className="conversation-groups">
      {pinned.length > 0 && <Box className="conversation-group">
        <Heading level={3} className="conversation-group-label">置顶</Heading>
        <UnorderedList aria-label="置顶">{pinned.map(item => row(item, 'pinned'))}</UnorderedList>
      </Box>}
      {(locations.length > 0 || unfiled.length > 0) && <Box className="conversation-group">
        {pinned.length > 0 && <Heading level={3} className="conversation-group-label">其他对话</Heading>}
        <UnorderedList aria-label={pinned.length ? '其他对话' : undefined}>
          <ConversationProjectTree listId={id} userId={userId} locations={locations} expandedLocations={expandedLocations} recent={items}
            unreadOnly={unreadOnly} onToggleLocation={onToggleLocation} onStartProjectConversation={onStartProjectConversation}
            onLocationAction={openProjectAction} onMissingLocation={projects.reload} onUnauthorized={onUnauthorized} renderConversation={row} />
          {unfiled.map(item => row(item, 'recent'))}
        </UnorderedList>
      </Box>}
    </Box>}
    <ConfirmDialog open={!!deleting} title="删除这个对话？" confirmLabel="删除对话" busyLabel="正在删除…" busy={saving}
      error={deleting ? failure : ''} onConfirm={() => void remove()}
      onClose={() => {
        const target = deleting
        setDeleting(null)
        setFailure('')
        // The deleted row is gone, so focus moves to the list heading; otherwise back to the row's actions.
        if (removed.current) heading.current?.focus()
        else if (target) actionsOf(target.focus)?.focus()
        removed.current = false
      }}>
      <Paragraph>对话里的消息和回复会被删除，无法恢复。从这个对话保存的记忆会保留。</Paragraph>
      {deleting && <Quote className="source-quote">{deleting.item.title}</Quote>}
    </ConfirmDialog>
    {projectAction && <ProjectLocationDialogs {...projectAction} projects={projects} onSaved={projectChanged}
      onClose={() => setProjectAction(null)} focusFallback={parentId => locationButton(parentId) ?? heading.current} />}
  </Section>
}
