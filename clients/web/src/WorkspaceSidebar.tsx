import { useRef } from 'react'
import type { MouseEvent, ReactNode, RefObject } from 'react'
import type { ConversationList, ConversationListItem } from '../../../src/contracts/conversation'
import type { LearningGoal } from '../../../src/contracts/learning-goal'
import type { User } from '../../../src/contracts/session'
import { AccountMenu } from './AccountMenu'
import { ConversationListPanel } from './ConversationListPanel'
import { icons } from './icons'
import { ariaShortcut, shortcutLabel, shortcuts, type Shortcut } from './shortcuts'

interface Destination { href: `#/${string}`; title: string; icon?: ReactNode }

// A row of the main navigation that runs an action. Collapsed to the rail it shows only its icon; the label stays as
// its name and tooltip.
function NavigationButton({ icon, label, shortcut, collapsed, onClick, opensDialog = false }: {
  icon: ReactNode; label: string; shortcut: Shortcut; collapsed: boolean; onClick: () => void; opensDialog?: boolean
}) {
  return <button type="button" className="workspace-link" onClick={onClick} aria-keyshortcuts={ariaShortcut(shortcut)}
    aria-haspopup={opensDialog ? 'dialog' : undefined} title={collapsed ? `${label}（${shortcutLabel(shortcut)}）` : undefined}>
    {icon}<span className="workspace-link-label">{label}</span>
    <kbd className="shortcut" aria-hidden="true">{shortcutLabel(shortcut)}</kbd>
  </button>
}

export function WorkspaceSidebar({ user, brand, hash, home, current, navigation, collapsed, navigationOpen, collapseToggle, conversations,
  goals, conversationId, onToggleCollapsed, onNavigationOpen, onNavigate, onStartConversation, onSearch, onSignOut, onUnauthorized }: {
  user: User
  brand: ReactNode
  hash: string
  home: Destination
  current: Destination
  navigation: Destination[]
  // Wide screens can fold the sidebar into a rail of icons; narrow ones open it over the page.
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
}) {
  const navigationToggle = useRef<HTMLButtonElement>(null)
  const collapseLabel = collapsed ? '展开侧栏' : '收起侧栏'
  return <aside className={`sidebar${navigationOpen ? ' is-open' : ''}`} aria-label="工作区侧栏" onKeyDown={event => {
    if (event.key === 'Escape' && navigationOpen) {
      onNavigationOpen(false)
      navigationToggle.current?.focus()
    }
  }}>
    <div className="sidebar-brand">
      <a className="sidebar-home" href={home.href} onClick={onNavigate} aria-label={'Human Epochs ' + home.title}>{brand}</a>
      <button ref={collapseToggle} type="button" className="sidebar-toggle quiet" aria-expanded={!collapsed} aria-controls="workspace-navigation"
        aria-label={collapseLabel} aria-keyshortcuts={ariaShortcut(shortcuts.sidebar)} title={`${collapseLabel}（${shortcutLabel(shortcuts.sidebar)}）`}
        onClick={onToggleCollapsed}>{icons.sidebar}</button>
      <button ref={navigationToggle} type="button" className="navigation-toggle quiet" aria-expanded={navigationOpen}
        aria-controls="workspace-navigation" aria-label={navigationOpen ? '收起导航' : '展开导航'} onClick={() => onNavigationOpen(!navigationOpen)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
          {navigationOpen ? <path d="m6 6 12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
      </button>
    </div>
    <div className="sidebar-content" id="workspace-navigation">
      <nav aria-label="主导航" className="sidebar-nav">
        <NavigationButton icon={icons.newConversation} label="新对话" shortcut={shortcuts.newConversation} collapsed={collapsed}
          onClick={onStartConversation} />
        <NavigationButton icon={icons.search} label="搜索对话" shortcut={shortcuts.commandMenu} collapsed={collapsed}
          onClick={onSearch} opensDialog />
        {navigation.map(page => <a key={page.href} className="workspace-link" href={page.href} title={collapsed ? page.title : undefined}
          aria-current={page.href === current.href ? 'page' : undefined} onClick={onNavigate}>
          {page.icon}<span className="workspace-link-label">{page.title}</span>
        </a>)}
      </nav>
      <ConversationListPanel userId={user.id} items={conversations.items} goals={goals} loaded={conversations.loaded}
        error={conversations.error} currentId={conversationId} onReplace={conversations.replace} onRefresh={conversations.refresh}
        onNavigate={onNavigate} onUnauthorized={onUnauthorized} />
      {user.emailVerified === false && <a className="sidebar-notice" href="#/account" onClick={onNavigate}>邮箱还没有确认</a>}
      <AccountMenu user={user} currentHash={hash} collapsed={collapsed} onNavigate={onNavigate} onSignOut={onSignOut} />
    </div>
  </aside>
}
