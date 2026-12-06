import { useHash } from './use-hash'
import type { ComponentType, ReactNode } from 'react'
import type { ConversationList, ConversationListItem } from '../../../src/contracts/conversation'
import type { User } from '../../../src/contracts/session'
import { AccountView } from './AccountView'
import { ActivityPage } from './ActivityPage'
import { AgentSettings } from './AgentSettings'
import { ConversationView } from './ConversationView'
import { icons } from './icons'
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
  // A command answered with the whole conversation list, which the sidebar shows at once.
  onConversationsReplaced: (list: ConversationList) => void
  // The open conversation as the list shows it. Its title, pin and archive update here first after a command.
  listing?: ConversationListItem
  // A conversation the user just started from the keyboard or with a mouse opens ready to type into.
  focusComposer?: boolean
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

const conversation: WorkspacePage = {
  href: '#/',
  title: '对话',
  paneClassName: 'conversation-pane',
  View: ConversationView,
  matches: hash => hash === '' || hash === '#/' || conversationRoute(hash) !== null,
}

const today: WorkspacePage = {
  href: '#/today',
  title: '今天',
  paneClassName: 'page-pane',
  icon: icons.today,
  View: TodayView,
}

const library: WorkspacePage = {
  href: '#/library',
  title: '资料库',
  paneClassName: 'page-pane',
  icon: icons.library,
  View: LibraryView,
  matches: hash => libraryRoute(hash) !== null,
}

// Listed in the sidebar in this order, after "新对话" and "搜索对话", which open a conversation and the command menu.
const navigation = [today, library]

const pages: readonly WorkspacePage[] = [...navigation, conversation, {
  // Reached from the command menu, which searches titles; this page searches messages and replies too.
  href: '#/search',
  title: '搜索对话',
  paneClassName: 'page-pane',
  View: ConversationSearchView,
  matches: hash => searchRoute(hash) !== null,
}, {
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
