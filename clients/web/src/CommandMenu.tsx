import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import type { ConversationListItem } from '../../../src/contracts/conversation'
import type { LearningGoal } from '../../../src/contracts/learning-goal'
import { icons } from './icons'
import { conversationHref, searchHref } from './routes'
import { shortcutLabel, type Shortcut } from './shortcuts'
import { formatRecency, matchesQuery, useNow } from './ui'

// Something the command menu can do: open a page, or run an action such as starting a conversation.
export type Command = {
  id: string
  label: string
  icon: ReactNode
  // Other words that find it, such as "密码" for the account settings.
  keywords?: string
  detail?: string
  shortcut?: Shortcut
  // Listed before anything is typed.
  suggested?: boolean
} & ({ href: string } | { run: () => void })

type Choose = (event: MouseEvent<HTMLAnchorElement | HTMLButtonElement>, entry: Command) => void

const recentCount = 6
const matchLimit = 20

// Opened with ⌘K or from "搜索对话": open a conversation by its title, go to a page or run an action, or hand the
// words to the search of messages and replies. Results are ordinary links and buttons, so Tab and Enter work as
// anywhere else; the arrow keys only move focus between them and back to the field.
export function CommandMenu({ open, onClose, conversations, goals, commands, onNavigate }: {
  open: boolean
  onClose: () => void
  conversations: ConversationListItem[]
  goals: LearningGoal[] | null
  commands: Command[]
  onNavigate: (event: MouseEvent<HTMLAnchorElement>) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const [query, setQuery] = useState('')
  const id = useId()
  const now = useNow()

  // Runs before paint, so the menu never shows the words of the last search.
  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setQuery('')
      element.showModal()
      field.current?.focus()
    }
    if (!open && element.open) element.close()
  }, [open])

  // Escape and the backdrop tell the workspace at once rather than on the later "close" event, so the shortcut can
  // open the menu again straight away. A chosen link waits for that event instead: unmounting it during the click
  // would cancel its navigation.
  function dismiss() {
    dialog.current?.close()
    onClose()
  }

  const words = query.trim()
  const goalTitles = new Map(goals?.map(goal => [goal.id, goal.title]))
  // Archived conversations are left out of the recent ones but can still be found by their title.
  const found = words ? conversations.filter(item => matchesQuery(words, item.title, item.goalId && goalTitles.get(item.goalId)))
    : conversations.filter(item => !item.archived)
  // Conversations are listed like the other results, as links with their goal and how recently they were used.
  const conversationEntries: Command[] = found.slice(0, words ? matchLimit : recentCount).map(item => ({
    id: item.conversationId, label: item.title, icon: icons.conversation, href: conversationHref(item.conversationId),
    detail: [item.archived && '已归档', item.goalId && goalTitles.get(item.goalId), formatRecency(item.updatedAt, now)].filter(Boolean).join(' · '),
  }))
  const commandEntries = commands.filter(command => words ? matchesQuery(words, command.label, command.keywords) : command.suggested)
  const groups: { label: string; entries: Command[] }[] = words
    ? [{ label: '对话', entries: conversationEntries }, { label: '操作', entries: [...commandEntries,
      { id: 'search-content', label: `在对话内容中搜索「${words}」`, icon: icons.search, href: searchHref(words) }] }]
    : [{ label: '操作', entries: commandEntries }, { label: '最近的对话', entries: conversationEntries }]
  const first = groups.find(group => group.entries.length)?.entries[0]

  const items = () => [...results.current?.querySelectorAll<HTMLElement>('[data-command]') ?? []]
  const choose: Choose = (event, entry) => {
    dialog.current?.close()
    if ('run' in entry) entry.run()
    else onNavigate(event as MouseEvent<HTMLAnchorElement>)
  }

  function onFieldKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      items()[0]?.focus()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      items()[0]?.click()
    }
  }

  function onResultsKey(event: KeyboardEvent<HTMLDivElement>) {
    const list = items()
    const index = list.indexOf(event.target as HTMLElement)
    if (index < 0) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = event.key === 'ArrowDown' ? list[index + 1] : index > 0 ? list[index - 1] : field.current
      next?.focus()
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // Typing while a result has focus goes on with the search.
      field.current?.focus()
    }
  }

  return <dialog ref={dialog} className="command-menu" aria-label="搜索对话" onCancel={onClose} onClick={event => {
    // A press on the backdrop lands on the dialog itself, since its content fills the box.
    if (event.target === event.currentTarget) dismiss()
  }} onClose={() => {
    // The event comes a moment after closing, so a menu opened again in between ignores it.
    if (dialog.current?.open) return
    // Browsers that do not return focus on their own get it back here, unless a chosen page has already taken it.
    const active = document.activeElement
    if (!active || active === document.body || dialog.current?.contains(active)) opener.current?.focus()
    onClose()
  }}>
    {open && <>
      <div className="command-field">
        {icons.search}
        <label htmlFor={id + '-query'} className="sr-only">搜索对话和页面</label>
        <input ref={field} id={id + '-query'} type="search" value={query} placeholder="比如：星图、资料库" autoComplete="off"
          aria-describedby={id + '-help'} onChange={event => setQuery(event.target.value)} onKeyDown={onFieldKey} />
      </div>
      <div className="command-results" ref={results} onKeyDown={onResultsKey}>
        <p role="status" className={words && !conversationEntries.length ? 'command-empty' : 'sr-only'}>
          {!words ? '' : conversationEntries.length ? `标题含「${words}」的对话有 ${conversationEntries.length} 个。` : `没有标题含「${words}」的对话。`}
        </p>
        {groups.map(group => group.entries.length > 0 && <section key={group.label} aria-labelledby={id + group.label}>
          <h2 id={id + group.label}>{group.label}</h2>
          <ul>{group.entries.map(entry => <li key={entry.id}><CommandEntry entry={entry} isDefault={entry === first} onChoose={choose} /></li>)}</ul>
        </section>)}
      </div>
      <p id={id + '-help'} className="command-help">↑ ↓ 选择 · Enter 打开 · Esc 关闭</p>
    </>}
  </dialog>
}

function CommandEntry({ entry, isDefault, onChoose }: { entry: Command; isDefault: boolean; onChoose: Choose }) {
  const content = <>
    <span className="command-icon">{entry.icon}</span>
    <span className="command-label">{entry.label}</span>
    {entry.detail && <span className="command-detail">{entry.detail}</span>}
    {entry.shortcut && <kbd className="shortcut" aria-hidden="true">{shortcutLabel(entry.shortcut)}</kbd>}
  </>
  // Enter in the field opens the first result, so it is marked while the field has focus.
  const marked = isDefault ? '' : undefined
  return 'href' in entry
    ? <a href={entry.href} data-command="" data-default={marked} onClick={event => onChoose(event, entry)}>{content}</a>
    : <button type="button" data-command="" data-default={marked} onClick={event => onChoose(event, entry)}>{content}</button>
}
