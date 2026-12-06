import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import type { Library, ObjectType, ObjectViews } from '../../../src/contracts/objects'
import { HttpError, request } from './api'
import { LibraryActivities } from './LibraryActivities'
import { LibraryConversations } from './LibraryConversations'
import { LibraryDelegations } from './LibraryDelegations'
import { LibraryGoals } from './LibraryGoals'
import { libraryItems, sectionCounts } from './library-items'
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
type Section = { label: string; description: string; render: (shared: Shared, library: Library, replace: Replace) => ReactNode }

const sections: Record<LibrarySection, Section> = {
  conversations: {
    label: '对话', description: '你和 Agent 的每一段对话，归档的也在这里。可以置顶、改名、归入学习目标、归档或删除。',
    render: (shared, library, replace) => <LibraryConversations {...shared} initial={library.conversation} goals={library.goal.goals}
      onChange={view => replace('conversation', view)} />,
  },
  materials: {
    label: '材料', description: '你附加过的原文和读取过的网页。删除对话不会删除材料。',
    render: (shared, library, replace) => <LibraryMaterials {...shared} initial={library.material} onChange={view => replace('material', view)} />,
  },
  memories: {
    label: '记忆', description: '你让 Agent 记住的事，以及等你确认的记忆提议。只有允许用于学习辅导的记忆会交给 Agent。',
    render: (shared, library, replace) => <LibraryMemories {...shared} initial={library.memory} onChange={view => replace('memory', view)} />,
  },
  goals: {
    label: '学习目标', description: '想长期学会的事。使用在线模型时，进行中的目标会作为背景交给 Agent；暂停或完成后不再提供。',
    render: (shared, library, replace) => <LibraryGoals {...shared} initial={library.goal} onChange={view => replace('goal', view)} />,
  },
  reviews: {
    label: '复习', description: 'Agent 安排过的复习，每次作答的结果，以及下一次什么时候再问。',
    render: (shared, library, replace) => <LibraryReviews {...shared} initial={library.review} goals={library.goal.goals}
      onChange={view => replace('review', view)} />,
  },
  delegations: {
    label: '代办授权', description: '允许 Agent 不用每次询问、直接去做的事。每项授权只在期限和次数内有效，做过的事都有记录。',
    render: (shared, library, replace) => <LibraryDelegations {...shared} initial={library.delegation} goals={library.goal.goals}
      onChange={view => replace('delegation', view)} />,
  },
  activities: {
    label: '活动', description: '从课程讨论接着做的练习。打开一项活动可以领取提示、继续提问。',
    render: (shared, library) => <LibraryActivities {...shared} initial={library.activity} />,
  },
}

export const librarySectionLabel = (section: LibrarySection) => sections[section].label

export function LibraryView({ userId, onUnauthorized, heading, onConversationsChanged }: WorkspacePageProps) {
  const section = libraryRoute(useHash()) ?? 'all'
  const [library, setLibrary] = useState<Library | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [query, setQuery] = useState('')
  const headingRef = useRef<HTMLHeadingElement>(null)
  const types = useRef<HTMLElement>(null)
  // On narrow screens the kinds scroll sideways, so the chosen one is brought into view.
  useEffect(() => {
    types.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [section])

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
  const counts = library && sectionCounts(library)
  const current = section === 'all' ? null : sections[section]
  const title = current?.label ?? heading.text

  return <div className="page-content library">
    <header className="page-heading library-heading">
      <div>
        <h1 id={heading.id} ref={headingRef} tabIndex={-1}>{title}</h1>
        <p>{current?.description ?? '你在 Human Epochs 里保存的东西都在这里：对话、材料、记忆、学习目标、复习、代办授权和活动。'}</p>
      </div>
      <div className="library-search">
        <label className="sr-only" htmlFor="library-search">搜索资料库</label>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
        <input id="library-search" type="search" value={query} placeholder="比如：天气图" onChange={event => setQuery(event.target.value)} />
      </div>
    </header>
    <div className="library-body">
      <nav className="library-types" aria-label="资料类型" ref={types}>
        <a href={libraryHref()} aria-current={section === 'all' ? 'page' : undefined}>全部{counts && <span>{counts.all}</span>}</a>
        {librarySections.map(name => <a key={name} href={libraryHref(name)} aria-current={section === name ? 'page' : undefined}>
          {sections[name].label}{counts && <span>{counts[name]}</span>}</a>)}
      </nav>
      <div className="library-section">
        {loadError && <div className="notice notice-error">
          <p role="alert">暂时无法读取资料库。请检查网络连接后重试。</p>
          <button type="button" onClick={() => void load()}>重新读取</button>
        </div>}
        {library && (current
          ? <div key={section}>{current.render({ userId, onUnauthorized, query, headingRef }, library, replace)}</div>
          : <LibraryOverview library={library} query={query} />)}
      </div>
    </div>
  </div>
}

// Everything at once, the most recent first, each linking to where it can be opened or changed.
function LibraryOverview({ library, query }: { library: Library; query: string }) {
  const items = libraryItems(library, query)
  if (!items.length) return query
    ? <p className="empty-state">没有找到「{query}」。换个说法，或者清空搜索看看全部内容。</p>
    : <div className="empty-state"><p className="empty-state-title">资料库还是空的</p>
      <p>和 Agent 聊几句，附加原文或设下学习目标后，它们都会出现在这里。</p>
      <a className="button-link primary-link" href="#/">开始一段对话</a></div>
  return <ul className="object-list" aria-label="全部资料">{items.slice(0, 100).map(item => <li key={item.section + item.id} className="object-row">
    <span className="object-tag">{sections[item.section].label}</span>
    <div className="object-main">
      <a className="object-title" href={item.href}>{item.title}</a>
      {item.detail && <p className="object-detail">{item.detail}</p>}
    </div>
  </li>)}</ul>
}
