import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import type { Library, ObjectType, ObjectViews } from '../../../src/contracts/objects'
import { HttpError, request } from './api'
import { icons } from './icons'
import { LibraryConversations } from './LibraryConversations'
import { LibraryDelegations } from './LibraryDelegations'
import { LibraryGoals } from './LibraryGoals'
import { libraryItems } from './library-items'
import { LibraryMaterials } from './LibraryMaterials'
import { LibraryMemories } from './LibraryMemories'
import { LibraryReviews } from './LibraryReviews'
import { libraryHref, libraryRoute, librarySections, type LibrarySection } from './routes'
import { useHash } from './use-hash'
import type { WorkspacePageProps } from './workspace-pages'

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
  delegations: {
    label: '代办授权', description: 'Agent 可以在授权的期限和次数内直接执行代办。',
    render: (shared, library, replace) => <LibraryDelegations {...shared} initial={library.delegation} goals={library.goal.goals}
      onChange={view => replace('delegation', view)} />,
  },
}

export const librarySectionLabel = (section: LibrarySection) => sections[section].label

const libraryCategories = [{ id: 'all' as const, label: '全部', href: libraryHref() }, ...librarySections.map(id => ({
  id, label: librarySectionLabel(id), href: libraryHref(id),
}))]

function LibraryCategories({ section }: { section: LibrarySection | 'all' }) {
  return <>
    <nav className="library-types" aria-label="资料类型">
      {libraryCategories.map(({ id, href, label }) => <a key={id} href={href} aria-current={section === id ? 'page' : undefined}>{label}</a>)}
    </nav>
    <label className="library-category-picker">
      <span className="sr-only">资料类型</span>
      <select value={section} onChange={event => {
        const category = libraryCategories.find(({ id }) => id === event.currentTarget.value)
        if (category) window.location.hash = category.href
      }}>
        {libraryCategories.map(({ id, label }) => <option key={id} value={id}>{id === 'all' ? '全部资料' : label}</option>)}
      </select>
    </label>
  </>
}

function LibrarySearch({ label, query, onChange }: { label: string; query: string; onChange: (query: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return <div className="library-search" role="search">
    {icons.search}
    <input ref={input} type="search" aria-label={label} value={query} placeholder={label}
      onChange={event => onChange(event.target.value)} />
    {query && <button type="button" className="quiet" aria-label="清空搜索" onClick={() => {
      onChange('')
      input.current?.focus()
    }}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <path d="m6 6 12 12M18 6 6 18" />
    </svg></button>}
  </div>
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

  return <div className="page-content library">
    <header className="page-heading library-heading">
      <h1 id={heading.id} ref={headingRef} tabIndex={-1}>{current?.label ?? heading.text}</h1>
    </header>
    <div className="library-toolbar">
      <LibraryCategories section={section} />
      <LibrarySearch label={current ? `搜索${current.label}` : '搜索资料库'} query={query} onChange={setQuery} />
    </div>
    <div className="library-section">
      {current?.description && <p className="library-note">{current.description}</p>}
      {loadError && <div className="notice notice-error">
        <p role="alert">无法读取资料库。请检查网络连接后重试。</p>
        <button type="button" onClick={() => void load()}>重新读取</button>
      </div>}
      {!loadError && !library && <p role="status" className="empty-state">正在读取资料库…</p>}
      {library && (current
        ? <div key={section}>{current.render({ userId, onUnauthorized, query: filter, headingRef }, library, replace)}</div>
        : <LibraryOverview library={library} query={filter} />)}
    </div>
  </div>
}

// Everything at once, the most recent first, each linking to where it can be opened or changed.
function LibraryOverview({ library, query }: { library: Library; query: string }) {
  const items = libraryItems(library, query)
  if (!items.length) return query
    ? <p className="empty-state">没有找到「{query}」。换个说法，或者清空搜索看看全部内容。</p>
    : <div className="empty-state"><p className="empty-state-title">还没有保存的资料</p>
      <p>开始对话后，你的对话记录和添加的材料会出现在这里。</p>
      <a className="button-link primary-link" href="#/">开始一段对话</a></div>
  return <ul className="object-list" aria-label="全部资料">{items.slice(0, 100).map(item => <li key={item.section + item.id}>
    <a className="library-overview-row" href={item.href}>
      <span className="object-title">{item.title}</span>
      <span className="library-overview-type">{sections[item.section].label}</span>
      {item.detail && <span className="object-detail">{item.detail}</span>}
    </a>
  </li>)}</ul>
}
