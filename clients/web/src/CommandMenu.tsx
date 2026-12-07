import { useId, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactNode, RefObject } from 'react'
import type { ConversationListItem } from '../../../src/contracts/conversation'
import type { LearningGoal } from '../../../src/contracts/learning-goal'
import type { ProjectLocation } from '../../../src/contracts/project'
import { icons } from './icons'
import { projectPath } from './project-path'
import { conversationHref, searchHref } from './routes'
import { shortcutLabel, type Shortcut } from './shortcuts'
import { formatRecency, matchesQuery, useNow } from './ui'
import { Modal } from './ui/overlays'
import { Button, Input, Label, Link } from './ui/controls'
import { Box, Heading, Inline, KeyboardKey, ListItem, Paragraph, Section, UnorderedList } from './ui/elements'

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
} & ({ href: string } | { run: () => void; opensDialog?: boolean })

type Choose = (event: MouseEvent<HTMLAnchorElement | HTMLButtonElement>, entry: Command) => void

const recentCount = 6
const matchLimit = 20

// Opened with ⌘K or from "搜索对话": open a conversation by its title, go to a page or run an action, or hand the
// words to the search of messages and replies. Results are ordinary links and buttons, so Tab and Enter work as
// anywhere else; the arrow keys only move focus between them and back to the field.
export function CommandMenu({ onClose, conversations, goals, projectLocations, commands, onNavigate, opener }: {
  onClose: () => void
  conversations: ConversationListItem[]
  goals: LearningGoal[] | null
  projectLocations: readonly ProjectLocation[]
  commands: Command[]
  onNavigate: (event: MouseEvent<HTMLAnchorElement>) => void
  opener: RefObject<HTMLElement | null>
}) {
  const field = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef(true)
  const [query, setQuery] = useState('')
  const id = useId()
  const now = useNow()

  const words = query.trim()
  const goalTitles = new Map(goals?.map(goal => [goal.id, goal.title]))
  // Archived conversations are left out of the recent ones but can still be found by their title.
  const found = words ? conversations.filter(item => matchesQuery(words, item.title, item.goalId && goalTitles.get(item.goalId)))
    : conversations.filter(item => !item.archived)
  // Conversations are listed with their location, goal and how recently they were used.
  const conversationEntries: Command[] = found.slice(0, words ? matchLimit : recentCount).map(item => ({
    id: item.conversationId, label: item.title, icon: icons.conversation, href: conversationHref(item.conversationId),
    detail: [item.archived && '已归档', projectPath(projectLocations, item.locationId).map(location => location.name).join(' / '),
      item.goalId && goalTitles.get(item.goalId), formatRecency(item.updatedAt, now)].filter(Boolean).join(' · '),
  }))
  const commandEntries = commands.filter(command => words ? matchesQuery(words, command.label, command.keywords) : command.suggested)
  const groups: { label: string; entries: Command[] }[] = words
    ? [{ label: '对话', entries: conversationEntries }, { label: '操作', entries: [...commandEntries,
      { id: 'search-content', label: `在对话内容中搜索「${words}」`, icon: icons.search, href: searchHref(words) }] }]
    : [{ label: '操作', entries: commandEntries }, { label: '最近的对话', entries: conversationEntries }]
  const first = groups.find(group => group.entries.length)?.entries[0]

  const items = () => [...results.current?.querySelectorAll<HTMLElement>('[data-command]') ?? []]
  const choose: Choose = (event, entry) => {
    if ('run' in entry) {
      restoreFocus.current = !entry.opensDialog
      onClose()
      entry.run()
      return
    }
    restoreFocus.current = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
    onNavigate(event as MouseEvent<HTMLAnchorElement>)
    onClose()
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

  return <Modal open onOpenChange={next => { if (!next) onClose() }} className="command-menu" aria-label="搜索对话"
    dismissOnOutside initialFocus={field}
    finalFocus={() => restoreFocus.current && opener.current?.isConnected ? opener.current : false}>
      <Box className="command-field">
        {icons.search}
        <Label htmlFor={id + '-query'} className="sr-only">搜索对话和页面</Label>
        <Input ref={field} id={id + '-query'} type="search" value={query} placeholder="比如：星图、资料库" autoComplete="off"
          aria-describedby={id + '-help'} onChange={event => setQuery(event.target.value)} onKeyDown={onFieldKey} />
      </Box>
      <Box className="command-results" ref={results} onKeyDown={onResultsKey}>
        <Paragraph role="status" className={words && !conversationEntries.length ? 'command-empty' : 'sr-only'}>
          {!words ? '' : conversationEntries.length ? `标题含「${words}」的对话有 ${conversationEntries.length} 个。` : `没有标题含「${words}」的对话。`}
        </Paragraph>
        {groups.map(group => group.entries.length > 0 && <Section key={group.label} aria-labelledby={id + group.label}>
          <Heading level={2} id={id + group.label}>{group.label}</Heading>
          <UnorderedList>{group.entries.map(entry => <ListItem key={entry.id}><CommandEntry entry={entry} isDefault={entry === first} onChoose={choose} /></ListItem>)}</UnorderedList>
        </Section>)}
      </Box>
      <Paragraph id={id + '-help'} className="command-help">↑ ↓ 选择 · Enter 打开 · Esc 关闭</Paragraph>
  </Modal>
}

function CommandEntry({ entry, isDefault, onChoose }: { entry: Command; isDefault: boolean; onChoose: Choose }) {
  const content = <>
    <Inline className="command-icon">{entry.icon}</Inline>
    <Inline className="command-label">{entry.label}</Inline>
    {entry.detail && <Inline className="command-detail">{entry.detail}</Inline>}
    {entry.shortcut && <KeyboardKey className="shortcut" aria-hidden="true">{shortcutLabel(entry.shortcut)}</KeyboardKey>}
  </>
  // Enter in the field opens the first result, so it is marked while the field has focus.
  const marked = isDefault ? '' : undefined
  return 'href' in entry
    ? <Link href={entry.href} data-command="" data-default={marked} onClick={event => onChoose(event, entry)}>{content}</Link>
    : <Button type="button" data-command="" data-default={marked} aria-haspopup={entry.opensDialog ? 'dialog' : undefined}
        onClick={event => onChoose(event, entry)}>{content}</Button>
}
