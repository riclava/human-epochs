import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import type { Library, ObjectType, ObjectViews } from '../../../src/contracts/objects'
import { HttpError, request } from './api'
import { icons } from './icons'
import { LibraryConversations } from './LibraryConversations'
import { LibraryGoals } from './LibraryGoals'
import { libraryItems } from './library-items'
import { LibraryMaterials } from './LibraryMaterials'
import { LibraryMemories } from './LibraryMemories'
import { LibraryReviews } from './LibraryReviews'
import { libraryHref, libraryRoute, librarySections, type LibrarySection } from './routes'
import { useHash } from './use-hash'
import type { WorkspacePageProps } from './workspace-pages'
import { Button, Input, Label, Link, NativeOption, NativeSelect } from './ui/controls'
import { Box, Header, Heading, Inline, ListItem, Nav, Paragraph, UnorderedList } from './ui/elements'

// What one section of the library gets: its object's view, already read with the rest of the library, a way to tell
// the library about newer views, the search words and the page heading to return focus to.
export interface LibrarySectionProps<T extends ObjectType> {
  userId: string
  onUnauthorized: () => void
  initial: ObjectViews[T]
  onChange: (view: ObjectViews[T]) => void
  query: string
  headingRef: RefObject<HTMLHeadingElement | null>
}

type Shared = Omit<LibrarySectionProps<ObjectType>, 'initial' | 'onChange'>
type Replace = <T extends ObjectType>(type: T, view: ObjectViews[T]) => void
type Section = { label: string; description?: string; render: (shared: Shared, library: Library, replace: Replace) => ReactNode }

const sections: Record<LibrarySection, Section> = {
  conversations: {
    label: '对话',
    render: (shared, library, replace) => <LibraryConversations {...shared} initial={library.conversation} goals={library.goal.goals}
      onChange={view => replace('conversation', view)} />,
  },
  materials: {
    label: '材料',
    render: (shared, library, replace) => <LibraryMaterials {...shared} initial={library.material} onChange={view => replace('material', view)} />,
  },
  memories: {
    label: '记忆', description: 'Agent 只会在学习辅导中参考你允许使用的记忆。',
    render: (shared, library, replace) => <LibraryMemories {...shared} initial={library.memory} onChange={view => replace('memory', view)} />,
  },
  goals: {
    label: '学习目标', description: '使用在线模型时，Agent 会参考进行中的目标。',
    render: (shared, library, replace) => <LibraryGoals {...shared} initial={library.goal} onChange={view => replace('goal', view)} />,
  },
  reviews: {
    label: '复习',
    render: (shared, library, replace) => <LibraryReviews {...shared} initial={library.review} goals={library.goal.goals}
      onChange={view => replace('review', view)} />,
  },
}

export const librarySectionLabel = (section: LibrarySection) => sections[section].label

const libraryCategories = [{ id: 'all' as const, label: '全部', href: libraryHref() }, ...librarySections.map(id => ({
  id, label: librarySectionLabel(id), href: libraryHref(id),
}))]

function LibraryCategories({ section }: { section: LibrarySection | 'all' }) {
  return <>
    <Nav className="library-types" aria-label="资料类型">
      {libraryCategories.map(({ id, href, label }) => <Link key={id} href={href} aria-current={section === id ? 'page' : undefined}>{label}</Link>)}
    </Nav>
    <Label className="library-category-picker">
      <Inline className="sr-only">资料类型</Inline>
      <NativeSelect value={section} onChange={event => {
        const category = libraryCategories.find(({ id }) => id === event.currentTarget.value)
        if (category) window.location.hash = category.href
      }}>
        {libraryCategories.map(({ id, label }) => <NativeOption key={id} value={id}>{id === 'all' ? '全部资料' : label}</NativeOption>)}
      </NativeSelect>
    </Label>
  </>
}

function LibrarySearch({ label, query, onChange }: { label: string; query: string; onChange: (query: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return <Box className="library-search" role="search">
    {icons.search}
    <Input ref={input} type="search" aria-label={label} value={query} placeholder={label}
      onChange={event => onChange(event.target.value)} />
    {query && <Button type="button" className="quiet" aria-label="清空搜索" onClick={() => {
      onChange('')
      input.current?.focus()
    }}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <path d="m6 6 12 12M18 6 6 18" />
    </svg></Button>}
  </Box>
}

export function LibraryView({ userId, onUnauthorized, heading, onConversationsChanged }: WorkspacePageProps) {
  const section = libraryRoute(useHash()) ?? 'all'
  const [library, setLibrary] = useState<Library | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [query, setQuery] = useState('')
  const headingRef = useRef<HTMLHeadingElement>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await request('/library', { headers: { 'X-User-Id': userId }, signal })
      setLibrary(await response.json() as Library)
      setLoadError(false)
    } catch (error) {
      if (signal?.aborted) return
      if (error instanceof HttpError && error.status === 401) onUnauthorized()
      else setLoadError(true)
    }
  }, [userId, onUnauthorized])
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  // The sidebar lists conversations too, so it reads them again when the library changes one.
  const replace = useCallback<Replace>((type, view) => {
    setLibrary(current => current && { ...current, [type]: view })
    if (type === 'conversation') onConversationsChanged()
  }, [onConversationsChanged])
  const current = section === 'all' ? null : sections[section]
  const filter = query.trim()

  return <Box className="page-content library">
    <Header className="page-heading library-heading">
      <Heading level={1} id={heading.id} ref={headingRef} tabIndex={-1}>{current?.label ?? heading.text}</Heading>
    </Header>
    <Box className="library-toolbar">
      <LibraryCategories section={section} />
      <LibrarySearch label={current ? `搜索${current.label}` : '搜索资料库'} query={query} onChange={setQuery} />
    </Box>
    <Box className="library-section">
      {current?.description && <Paragraph className="library-note">{current.description}</Paragraph>}
      {loadError && <Box className="notice notice-error">
        <Paragraph role="alert">无法读取资料库。请检查网络连接后重试。</Paragraph>
        <Button type="button" onClick={() => void load()}>重新读取</Button>
      </Box>}
      {!loadError && !library && <Paragraph role="status" className="empty-state">正在读取资料库…</Paragraph>}
      {library && (current
        ? <Box key={section}>{current.render({ userId, onUnauthorized, query: filter, headingRef }, library, replace)}</Box>
        : <LibraryOverview library={library} query={filter} />)}
    </Box>
  </Box>
}

// Everything at once, the most recent first, each linking to where it can be opened or changed.
function LibraryOverview({ library, query }: { library: Library; query: string }) {
  const items = libraryItems(library, query)
  if (!items.length) return query
    ? <Paragraph className="empty-state">没有找到「{query}」。换个说法，或者清空搜索看看全部内容。</Paragraph>
    : <Box className="empty-state"><Paragraph className="empty-state-title">还没有保存的资料</Paragraph>
      <Paragraph>开始对话后，你的对话记录和添加的材料会出现在这里。</Paragraph>
      <Link className="button-link primary-link" href="#/">开始一段对话</Link></Box>
  return <UnorderedList className="object-list" aria-label="全部资料">{items.slice(0, 100).map(item => <ListItem key={item.section + item.id}>
    <Link className="library-overview-row" href={item.href}>
      <Inline className="object-title">{item.title}</Inline>
      <Inline className="library-overview-type">{sections[item.section].label}</Inline>
      {item.detail && <Inline className="object-detail">{item.detail}</Inline>}
    </Link>
  </ListItem>)}</UnorderedList>
}
