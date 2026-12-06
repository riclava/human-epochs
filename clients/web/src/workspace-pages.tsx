import { useHash } from './use-hash'
import type { ComponentType, ReactNode } from 'react'
import type { User } from '../../../src/contracts/session'
import { AccountView } from './AccountView'
import { ActivityPage } from './ActivityPage'
import { AgentSettings } from './AgentSettings'
import { ConversationView } from './ConversationView'
import { TodayView } from './TodayView'
import { LibraryView } from './LibraryView'
import { ConversationSearchView } from './ConversationSearchView'
import { SharePage } from './SharePage'
import { activityRoute, conversationRoute, libraryRoute, searchRoute, shareRoute } from './routes'

export { conversationHref, conversationRoute } from './routes'
export { useHash } from './use-hash'

export interface WorkspacePageProps {
  userId: string
  user: User
  // Asks for the session again after the account changed, so the sidebar shows the new name.
  onAccountChanged: () => void
  onAccountDeleted: () => void
  onUnauthorized: () => void
  heading: { id: string; text: string }
  // The conversation in the address, or null while the workspace is choosing one.
  conversationId: string | null
  onConversationsChanged: () => void
  // The title from the conversation list, which updates first after a rename.
  conversationTitle?: string
}

interface WorkspacePage {
  href: `#/${string}`
  title: string
  paneClassName: string
  // Pages in the sidebar's main navigation carry an icon; the others are reached from elsewhere.
  icon?: ReactNode
  View: ComponentType<WorkspacePageProps>
  canOpen?: (user: User) => boolean
  matches?: (hash: string) => boolean
}

const icon = (paths: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
  strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>

const conversation: WorkspacePage = {
  href: '#/',
  title: '对话',
  paneClassName: 'conversation-pane',
  View: ConversationView,
  matches: hash => hash === '' || hash === '#/' || conversationRoute(hash) !== null,
}

const search: WorkspacePage = {
  href: '#/search',
  title: '搜索对话',
  paneClassName: 'page-pane',
  icon: icon(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>),
  View: ConversationSearchView,
  matches: hash => searchRoute(hash) !== null,
}

const today: WorkspacePage = {
  href: '#/today',
  title: '今天',
  paneClassName: 'page-pane',
  icon: icon(<><circle cx="12" cy="12" r="3.5" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" /></>),
  View: TodayView,
}

const library: WorkspacePage = {
  href: '#/library',
  title: '资料库',
  paneClassName: 'page-pane',
  icon: icon(<><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h3A1.5 1.5 0 0 1 10 5.5v13A1.5 1.5 0 0 1 8.5 20h-3A1.5 1.5 0 0 1 4 18.5z" />
    <path d="m13.2 6.3 2.9-.8a1.5 1.5 0 0 1 1.8 1l3 11a1.5 1.5 0 0 1-1 1.9l-2.9.8a1.5 1.5 0 0 1-1.8-1.1l-3-11a1.5 1.5 0 0 1 1-1.8Z" /><path d="M4 8h6M4 16h6" /></>),
  View: LibraryView,
  matches: hash => libraryRoute(hash) !== null,
}

// Listed in the sidebar in this order, after "新对话".
const navigation = [search, today, library]

const pages: readonly WorkspacePage[] = [...navigation, conversation, {
  href: '#/activities',
  title: '活动',
  paneClassName: 'page-pane',
  View: ActivityPage,
  matches: hash => activityRoute(hash) !== null,
}, {
  href: '#/settings',
  title: '运行设置',
  paneClassName: 'page-pane',
  View: AgentSettings,
  canOpen: user => user.canManageAgentSettings,
}, {
  href: '#/share',
  title: '带入对话',
  paneClassName: 'page-pane',
  View: SharePage,
  matches: hash => shareRoute(hash) !== null,
}, {
  href: '#/account',
  title: '账号设置',
  paneClassName: 'page-pane',
  View: AccountView,
}]

export function useWorkspacePages(user: User) {
  const hash = useHash()
  const available = pages.filter(page => page.canOpen?.(user) ?? true)
  const current = available.find(page => page.matches ? page.matches(hash) : page.href === hash) ?? conversation
  return {
    hash, current, navigation: navigation.filter(page => available.includes(page)), home: conversation,
    conversationId: current === conversation ? conversationRoute(hash) : null,
  }
}
