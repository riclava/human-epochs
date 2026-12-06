import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { MouseEvent, ReactNode, RefObject } from 'react'
import type { ConversationList, ConversationListItem } from '../../../src/contracts/conversation'
import type { LearningGoal } from '../../../src/contracts/learning-goal'
import type { User } from '../../../src/contracts/session'
import { AccountMenu } from './AccountMenu'
import { ConversationListPanel } from './ConversationListPanel'
import { icons } from './icons'
import { libraryHref, libraryRoute } from './routes'
import { ariaShortcut, shortcutLabel, shortcuts } from './shortcuts'
import './workspace-sidebar.css'

interface Destination { href: `#/${string}`; title: string; icon?: ReactNode }

interface SidebarProps {
  user: User
  brand: ReactNode
  hash: string
  home: Destination
  current: Destination
  navigation: Destination[]
  collapsed: boolean
  navigationOpen: boolean
  collapseToggle: RefObject<HTMLButtonElement | null>
  conversations: { items: ConversationListItem[]; loaded: boolean; error: boolean; replace: (list: ConversationList) => void; refresh: () => void }
  goals: LearningGoal[] | null
  conversationId: string | null
  onToggleCollapsed: () => void
  onNavigationOpen: (open: boolean) => void
  onNavigate: (event: MouseEvent<HTMLAnchorElement>) => void
  onStartConversation: () => void
  onSearch: () => void
  onSignOut: () => void
  onUnauthorized: () => void
}

const narrowWorkspace = '(max-width: 45em)'
const workspaceDrawerId = 'workspace-drawer'
const subscribeViewport = (onChange: () => void) => {
  const query = window.matchMedia(narrowWorkspace)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}
const narrowViewport = () => window.matchMedia(narrowWorkspace).matches
export function useNarrowWorkspace() {
  return useSyncExternalStore(subscribeViewport, narrowViewport)
}
const closeIcon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
  <path d="m6 6 12 12M18 6 6 18" />
</svg>
const homeIcon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"
  strokeLinejoin="round" aria-hidden="true">
  <path d="m3.5 10 7.2-6.2a2 2 0 0 1 2.6 0l7.2 6.2V18a2 2 0 0 1-2 2H15v-4a3 3 0 0 0-6 0v4H5.5a2 2 0 0 1-2-2Z" />
</svg>
const filterIcon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
  <path d="M4.5 6.5h15m-12 5h9m-6 5h3" />
</svg>
const goalIcon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"
  strokeLinejoin="round" aria-hidden="true">
  <path d="M5 20V5m0 0c2-2 4-2 7 0s5 2 7 0v10c-2 2-4 2-7 0s-5-2-7 0" />
</svg>
const reviewIcon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"
  strokeLinejoin="round" aria-hidden="true">
  <rect x="4" y="5" width="16" height="15" rx="2" /><path d="M8 3v4m8-4v4m-7 7 2 2 4-4" />
</svg>
const studyDestinations = [
  { href: libraryHref('goals'), title: '学习目标', icon: goalIcon, section: 'goals' },
  { href: libraryHref('reviews'), title: '复习', icon: reviewIcon, section: 'reviews' },
] as const

function StartConversationButton({ iconOnly, onClick }: { iconOnly?: boolean; onClick: () => void }) {
  const shortcut = shortcuts.newConversation
  return <button type="button" className={iconOnly ? 'sidebar-icon quiet' : 'workspace-link new-conversation'} onClick={onClick}
    aria-label={iconOnly ? '新对话' : undefined} aria-keyshortcuts={ariaShortcut(shortcut)} title={`新对话（${shortcutLabel(shortcut)}）`}>
    {icons.newConversation}
    {!iconOnly && <span className="workspace-link-label">新对话</span>}
  </button>
}

function WorkspaceHome({ home, brand, onNavigate }: Pick<SidebarProps, 'home' | 'brand' | 'onNavigate'>) {
  return <a className="sidebar-home" href={home.href} onClick={onNavigate} aria-label={'Human Epochs ' + home.title}>{brand}</a>
}

function SearchButton({ onSearch }: Pick<SidebarProps, 'onSearch'>) {
  return <button type="button" className="sidebar-icon quiet" onClick={onSearch} aria-label="搜索对话" aria-haspopup="dialog"
    aria-keyshortcuts={ariaShortcut(shortcuts.commandMenu)} title={`搜索对话（${shortcutLabel(shortcuts.commandMenu)}）`}>{icons.search}</button>
}

function ConversationHistory({ user, conversations, goals, conversationId, onNavigate, onUnauthorized, unreadOnly = false }:
  Pick<SidebarProps, 'user' | 'conversations' | 'goals' | 'conversationId' | 'onNavigate' | 'onUnauthorized'> & { unreadOnly?: boolean }) {
  return <ConversationListPanel userId={user.id} items={conversations.items} goals={goals} loaded={conversations.loaded}
    error={conversations.error} currentId={conversationId} unreadOnly={unreadOnly} onReplace={conversations.replace}
    onRefresh={conversations.refresh} onNavigate={onNavigate} onUnauthorized={onUnauthorized} />
}

function VerificationNotice({ user, onNavigate }: Pick<SidebarProps, 'user' | 'onNavigate'>) {
  return user.emailVerified === false
    ? <a className="sidebar-notice" href="#/account" onClick={onNavigate}>邮箱还没有确认</a>
    : null
}

function DrawerContent({ user, hash, current, navigation, conversations, goals, conversationId,
  onNavigate, onStartConversation, onSearch, onSignOut, onUnauthorized }: SidebarProps) {
  return <div className="sidebar-content" id="workspace-navigation">
    <nav aria-label="主导航" className="sidebar-nav">
      <div className="sidebar-actions">
        <StartConversationButton onClick={onStartConversation} />
        <SearchButton onSearch={onSearch} />
      </div>
      <ConversationHistory {...{ user, conversations, goals, conversationId, onNavigate, onUnauthorized }} />
      <div className="sidebar-destinations">
        {navigation.map(page => <a key={page.href} className="workspace-link" href={page.href}
          aria-current={page.href === current.href ? 'page' : undefined} onClick={onNavigate}>
          {page.icon}<span className="workspace-link-label">{page.title}</span>
        </a>)}
      </div>
    </nav>
    <div className="sidebar-footer">
      <VerificationNotice {...{ user, onNavigate }} />
      <AccountMenu user={user} currentHash={hash} collapsed={false} onNavigate={onNavigate} onSignOut={onSignOut} />
    </div>
  </div>
}

type MobileNavigationProps = Pick<SidebarProps, 'navigationOpen' | 'onNavigationOpen' | 'onStartConversation'>

function DrawerButton({ navigationOpen, onNavigationOpen }: Omit<MobileNavigationProps, 'onStartConversation'>) {
  return <button type="button" className="sidebar-icon quiet" aria-expanded={navigationOpen} aria-controls={workspaceDrawerId}
    aria-label="展开导航" aria-haspopup="dialog" aria-keyshortcuts={ariaShortcut(shortcuts.sidebar)} onClick={event => {
      event.currentTarget.focus()
      onNavigationOpen(true)
    }}>{icons.sidebar}</button>
}

export function MobileWorkspaceControls(props: MobileNavigationProps) {
  return <div className="workspace-mobile-controls">
    <DrawerButton {...props} />
    <StartConversationButton iconOnly onClick={props.onStartConversation} />
  </div>
}

export function MobileWorkspaceHeader(props: MobileNavigationProps & Pick<SidebarProps, 'home' | 'brand' | 'onNavigate'>) {
  return <header className="workspace-mobile-header">
    <DrawerButton {...props} />
    <WorkspaceHome {...props} />
    <StartConversationButton iconOnly onClick={props.onStartConversation} />
  </header>
}

export function MobileWorkspaceDrawer(props: SidebarProps) {
  const { navigationOpen, onNavigationOpen } = props
  const drawer = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const dialog = drawer.current
    if (!dialog) return
    if (navigationOpen && !dialog.open) {
      dialog.showModal()
      closeButton.current?.focus()
    }
    if (!navigationOpen && dialog.open) dialog.close()
  }, [navigationOpen])

  return <dialog ref={drawer} id={workspaceDrawerId} className="workspace-drawer" aria-label="工作区导航" onCancel={event => {
    event.preventDefault()
    onNavigationOpen(false)
  }} onClick={event => {
    if (event.target === event.currentTarget) onNavigationOpen(false)
  }}>
    <div className="sidebar">
      <div className="sidebar-brand">
        <WorkspaceHome {...props} />
        <button ref={closeButton} type="button" className="sidebar-icon quiet" aria-label="收起导航"
          onClick={() => onNavigationOpen(false)}>{closeIcon}</button>
      </div>
      <DrawerContent {...props} />
    </div>
  </dialog>
}

function WorkspaceRail({ user, current, home, hash, navigation, collapsed, onNavigate, onSearch, onStartConversation, onSignOut }: SidebarProps) {
  const section = libraryRoute(hash)
  const activeSection = studyDestinations.find(page => page.section === section)
  return <div className="workspace-rail">
    <a className="workspace-rail-link" href={home.href} aria-label="对话首页" title="对话首页" onClick={onNavigate}
      aria-current={current.href === home.href ? 'page' : undefined}>{homeIcon}</a>
    {navigation.map(page => <a key={page.href} className="workspace-rail-link" href={page.href} aria-label={page.title}
      title={page.title} aria-current={!activeSection && page.href === current.href ? 'page' : undefined}
      onClick={onNavigate}>{page.icon}</a>)}
    {collapsed && <>
      <StartConversationButton iconOnly onClick={onStartConversation} />
      <SearchButton onSearch={onSearch} />
    </>}
    <div className="workspace-rail-study">
      {studyDestinations.map(page => <a key={page.href} className="workspace-rail-link" href={page.href} aria-label={page.title}
        title={page.title} aria-current={page === activeSection ? 'page' : undefined} onClick={onNavigate}>{page.icon}</a>)}
    </div>
    <div className="workspace-rail-account">
      <AccountMenu user={user} currentHash={hash} collapsed onNavigate={onNavigate} onSignOut={onSignOut} />
    </div>
  </div>
}

export function WorkspaceSidebar(props: SidebarProps) {
  const { collapsed, collapseToggle, onToggleCollapsed, onStartConversation, onSearch } = props
  const [unreadOnly, setUnreadOnly] = useState(false)
  const collapseLabel = collapsed ? '展开侧栏' : '收起侧栏'
  return <aside className="sidebar workspace-sidebar" aria-label="工作区侧栏">
    <div className="workspace-sidebar-toolbar">
      <button ref={collapseToggle} type="button" className="sidebar-icon sidebar-toggle quiet" aria-expanded={!collapsed} aria-controls="workspace-navigation"
        aria-label={collapseLabel} aria-keyshortcuts={ariaShortcut(shortcuts.sidebar)} title={`${collapseLabel}（${shortcutLabel(shortcuts.sidebar)}）`}
        onClick={onToggleCollapsed}>{icons.sidebar}</button>
    </div>
    <nav className="workspace-sidebar-nav" aria-label="主导航">
      <WorkspaceRail {...props} />
      <div className="workspace-history" id="workspace-navigation" hidden={collapsed}>
        <div className="workspace-history-header">
          <WorkspaceHome {...props} />
          <button type="button" className="sidebar-icon quiet" aria-label="只显示有新回复的对话" title="只显示有新回复的对话"
            aria-pressed={unreadOnly} onClick={() => setUnreadOnly(value => !value)}>{filterIcon}</button>
          <SearchButton onSearch={onSearch} />
        </div>
        <StartConversationButton onClick={onStartConversation} />
        <ConversationHistory {...props} unreadOnly={unreadOnly} />
        <VerificationNotice {...props} />
      </div>
    </nav>
  </aside>
}
