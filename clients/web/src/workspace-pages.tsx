import { useHash } from './use-hash'
import type { ComponentType, ReactNode } from 'react'
import type { ConversationList, ConversationListItem } from '../../../src/contracts/conversation'
import type { ProjectLocation } from '../../../src/contracts/project'
import { ConversationView } from './ConversationView'
import { icons } from './icons'
import { TodayView } from './TodayView'
import { LibraryView } from './LibraryView'
import { ConversationSearchView } from './ConversationSearchView'
import { SharePage } from './SharePage'
import { conversationRoute, libraryRoute, searchRoute, shareRoute } from './routes'

export { conversationHref, conversationRoute } from './routes'
export { useHash } from './use-hash'

export interface WorkspacePageProps {
  userId: string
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
  startingLocationId?: string
  projectLocations: readonly ProjectLocation[]
  onConversationLocationRead: (conversationId: string, locationId: string | null) => void
  onShowLocation: (locationId: string) => void
  onChooseLocation: (locationId: string | null, move: (locationId: string | null) => Promise<string | null>) => void
  onMoveConversation: (item: Pick<ConversationListItem, 'conversationId' | 'locationId'>, onMoved?: () => void) => void
  // The conversation header hosts the narrow workspace controls beside its title.
  mobileNavigation?: ReactNode
}

interface WorkspacePage {
  href: `#/${string}`
  title: string
  paneClassName: string
  // Pages in the sidebar's main navigation carry an icon.
  icon?: ReactNode
  View: ComponentType<WorkspacePageProps>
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
  href: '#/share',
  title: '带入对话',
  paneClassName: 'page-pane',
  View: SharePage,
  matches: hash => shareRoute(hash) !== null,
}]

export function useWorkspacePages() {
  const hash = useHash()
  const current = pages.find(page => page.matches ? page.matches(hash) : page.href === hash) ?? conversation
  return {
    hash, current, navigation, home: conversation,
    conversationId: current === conversation ? conversationRoute(hash) : null,
  }
}
