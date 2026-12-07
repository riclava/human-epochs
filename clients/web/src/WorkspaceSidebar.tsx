import { useRef, useState, useSyncExternalStore } from 'react'
import type { MouseEvent, ReactNode, RefObject } from 'react'
import type { ConversationList, ConversationListItem } from '../../../src/contracts/conversation'
import type { User } from '../../../src/contracts/session'
import { AccountMenu } from './AccountMenu'
import { ConversationListPanel, type SidebarProjectControls } from './ConversationListPanel'
import { icons } from './icons'
import { libraryHref, libraryRoute } from './routes'
import type { SettingsPanel } from './SettingsDialog'
import { ariaShortcut, shortcutLabel, shortcuts } from './shortcuts'
import { Modal } from './ui/overlays'
import { Button, Link } from './ui/controls'
import { Aside, Box, Header, Inline, Nav } from './ui/elements'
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
  navigationToggle: RefObject<HTMLButtonElement | null>
  collapseToggle: RefObject<HTMLButtonElement | null>
  conversations: { items: ConversationListItem[]; loaded: boolean; error: boolean; replace: (list: ConversationList) => void; refresh: () => void }
  conversationLocations: SidebarProjectControls
  conversationId: string | null
  onMoveConversation: (item: ConversationListItem, onMoved?: () => void, fallback?: HTMLElement | null) => void
  onToggleCollapsed: () => void
  onNavigationOpen: (open: boolean) => void
  onNavigate: (event: MouseEvent<HTMLAnchorElement>) => void
  onStartConversation: () => void
  onSearch: () => void
  onOpenSettings: (panel: SettingsPanel, opener: HTMLElement | null) => void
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
  return <Button type="button" className={iconOnly ? 'sidebar-icon quiet' : 'workspace-link new-conversation'} onClick={onClick}
    aria-label={iconOnly ? '新对话' : undefined} aria-keyshortcuts={ariaShortcut(shortcut)} title={`新对话（${shortcutLabel(shortcut)}）`}>
    {icons.newConversation}
    {!iconOnly && <Inline className="workspace-link-label">新对话</Inline>}
  </Button>
}

function WorkspaceHome({ home, brand, onNavigate }: Pick<SidebarProps, 'home' | 'brand' | 'onNavigate'>) {
  return <Link className="sidebar-home" href={home.href} onClick={onNavigate} aria-label={'Throughline ' + home.title}>{brand}</Link>
}

function SearchButton({ onSearch }: Pick<SidebarProps, 'onSearch'>) {
  return <Button type="button" className="sidebar-icon quiet" onClick={event => {
    event.currentTarget.focus()
    onSearch()
  }} aria-label="搜索对话" aria-haspopup="dialog"
    aria-keyshortcuts={ariaShortcut(shortcuts.commandMenu)} title={`搜索对话（${shortcutLabel(shortcuts.commandMenu)}）`}>{icons.search}</Button>
}

function ConversationHistory({ user, conversations, conversationLocations, conversationId, onNavigate, onUnauthorized, onMoveConversation,
  unreadOnly = false }: Pick<SidebarProps, 'user' | 'conversations' | 'conversationLocations' | 'conversationId' | 'onNavigate' | 'onUnauthorized' |
  'onMoveConversation'> & { unreadOnly?: boolean }) {
  return <ConversationListPanel userId={user.id} items={conversations.items} loaded={conversations.loaded}
    error={conversations.error} currentId={conversationId} unreadOnly={unreadOnly} onReplace={conversations.replace}
    onRefresh={conversations.refresh} onNavigate={onNavigate} onUnauthorized={onUnauthorized} onMoveConversation={onMoveConversation}
    {...conversationLocations} />
}

function VerificationNotice({ user, onOpenSettings }: Pick<SidebarProps, 'user' | 'onOpenSettings'>) {
  return user.emailVerified === false
    ? <Button type="button" className="quiet sidebar-notice" aria-haspopup="dialog" onClick={event => {
      onOpenSettings('account', event.currentTarget)
    }}>邮箱还没有确认</Button>
    : null
}

function DrawerContent({ user, current, navigation, conversations, conversationLocations, conversationId,
  onNavigate, onStartConversation, onSearch, onOpenSettings, onSignOut, onUnauthorized, onMoveConversation }: SidebarProps) {
  return <Box className="sidebar-content" id="workspace-navigation">
    <Nav aria-label="主导航" className="sidebar-nav">
      <Box className="sidebar-actions">
        <StartConversationButton onClick={onStartConversation} />
        <SearchButton onSearch={onSearch} />
      </Box>
      <ConversationHistory {...{ user, conversations, conversationLocations, conversationId, onNavigate, onUnauthorized, onMoveConversation }} />
      <Box className="sidebar-destinations">
        {navigation.map(page => <Link key={page.href} className="workspace-link" href={page.href}
          aria-current={page.href === current.href ? 'page' : undefined} onClick={onNavigate}>
          {page.icon}<Inline className="workspace-link-label">{page.title}</Inline>
        </Link>)}
      </Box>
    </Nav>
    <Box className="sidebar-footer">
      <VerificationNotice {...{ user, onOpenSettings }} />
      <AccountMenu user={user} collapsed={false} onOpenSettings={onOpenSettings} onSignOut={onSignOut} />
    </Box>
  </Box>
}

type MobileNavigationProps = Pick<SidebarProps, 'navigationOpen' | 'navigationToggle' | 'onNavigationOpen' | 'onStartConversation'>

function DrawerButton({ navigationOpen, navigationToggle, onNavigationOpen }: Omit<MobileNavigationProps, 'onStartConversation'>) {
  return <Button ref={navigationToggle} type="button" className="sidebar-icon quiet" aria-expanded={navigationOpen}
    aria-controls={navigationOpen ? workspaceDrawerId : undefined}
    aria-label="展开导航" aria-haspopup="dialog" aria-keyshortcuts={ariaShortcut(shortcuts.sidebar)} onClick={event => {
      event.currentTarget.focus()
      onNavigationOpen(true)
    }}>{icons.sidebar}</Button>
}

export function MobileWorkspaceControls(props: MobileNavigationProps) {
  return <Box className="workspace-mobile-controls">
    <DrawerButton {...props} />
    <StartConversationButton iconOnly onClick={props.onStartConversation} />
  </Box>
}

export function MobileWorkspaceHeader(props: MobileNavigationProps & Pick<SidebarProps, 'home' | 'brand' | 'onNavigate'>) {
  return <Header className="workspace-mobile-header">
    <DrawerButton {...props} />
    <WorkspaceHome {...props} />
    <StartConversationButton iconOnly onClick={props.onStartConversation} />
  </Header>
}

export function MobileWorkspaceDrawer(props: SidebarProps) {
  const { navigationOpen, onNavigationOpen } = props
  const closeButton = useRef<HTMLButtonElement>(null)

  return <Modal open={navigationOpen} onOpenChange={onNavigationOpen} id={workspaceDrawerId} className="workspace-drawer"
    aria-label="工作区导航" initialFocus={closeButton} dismissOnOutside>
    <Box className="sidebar">
      <Box className="sidebar-brand">
        <WorkspaceHome {...props} />
        <Button ref={closeButton} type="button" className="sidebar-icon quiet" aria-label="收起导航"
          onClick={() => onNavigationOpen(false)}>{closeIcon}</Button>
      </Box>
      <DrawerContent {...props} />
    </Box>
  </Modal>
}

function WorkspaceRail({ user, current, home, hash, navigation, collapsed, onNavigate, onSearch, onStartConversation,
  onOpenSettings, onSignOut }: SidebarProps) {
  const section = libraryRoute(hash)
  const activeSection = studyDestinations.find(page => page.section === section)
  return <Box className="workspace-rail">
    <Link className="workspace-rail-link" href={home.href} aria-label="对话首页" title="对话首页" onClick={onNavigate}
      aria-current={current.href === home.href ? 'page' : undefined}>{homeIcon}</Link>
    {navigation.map(page => <Link key={page.href} className="workspace-rail-link" href={page.href} aria-label={page.title}
      title={page.title} aria-current={!activeSection && page.href === current.href ? 'page' : undefined}
      onClick={onNavigate}>{page.icon}</Link>)}
    {collapsed && <>
      <StartConversationButton iconOnly onClick={onStartConversation} />
      <SearchButton onSearch={onSearch} />
    </>}
    <Box className="workspace-rail-study">
      {studyDestinations.map(page => <Link key={page.href} className="workspace-rail-link" href={page.href} aria-label={page.title}
        title={page.title} aria-current={page === activeSection ? 'page' : undefined} onClick={onNavigate}>{page.icon}</Link>)}
    </Box>
    <Box className="workspace-rail-account">
      <AccountMenu user={user} collapsed onOpenSettings={onOpenSettings} onSignOut={onSignOut} />
    </Box>
  </Box>
}

export function WorkspaceSidebar(props: SidebarProps) {
  const { collapsed, collapseToggle, onToggleCollapsed, onStartConversation, onSearch } = props
  const [unreadOnly, setUnreadOnly] = useState(false)
  const collapseLabel = collapsed ? '展开侧栏' : '收起侧栏'
  return <Aside className="sidebar workspace-sidebar" aria-label="工作区侧栏">
    <Nav className="workspace-sidebar-nav" aria-label="主导航">
      <Box className="workspace-sidebar-toolbar">
        <Button ref={collapseToggle} type="button" className="sidebar-icon sidebar-toggle quiet" aria-expanded={!collapsed} aria-controls="workspace-navigation"
          aria-label={collapseLabel} aria-keyshortcuts={ariaShortcut(shortcuts.sidebar)} title={`${collapseLabel}（${shortcutLabel(shortcuts.sidebar)}）`}
          onClick={onToggleCollapsed}>{icons.sidebar}</Button>
      </Box>
      <WorkspaceRail {...props} />
      <Box className="workspace-history" id="workspace-navigation" hidden={collapsed}>
        <Box className="workspace-history-header">
          <WorkspaceHome {...props} />
          <Button type="button" className="sidebar-icon quiet" aria-label="只显示有新回复的对话" title="只显示有新回复的对话"
            aria-pressed={unreadOnly} onClick={() => setUnreadOnly(value => !value)}>{filterIcon}</Button>
          <SearchButton onSearch={onSearch} />
        </Box>
        <StartConversationButton onClick={onStartConversation} />
        <ConversationHistory {...props} unreadOnly={unreadOnly} />
        <VerificationNotice {...props} />
      </Box>
    </Nav>
  </Aside>
}
