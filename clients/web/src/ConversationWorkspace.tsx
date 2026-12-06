import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import type { User } from '../../../src/contracts/session'
import { hasTodayContent, type TodayView } from '../../../src/contracts/today'
import { request } from './api'
import { CommandMenu, type Command } from './CommandMenu'
import { icons } from './icons'
import { librarySectionLabel } from './LibraryView'
import { useObject } from './objects-client'
import { useReminderRenewal } from './ReviewReminders'
import { libraryHref, librarySections, searchHref } from './routes'
import { shortcuts, useShortcuts } from './shortcuts'
import { useConversationList } from './useConversationList'
import { conversationHref, useWorkspacePages } from './workspace-pages'
import { WorkspaceSidebar } from './WorkspaceSidebar'

const sidebarKey = 'human-epochs:sidebar'
// The narrow layout in styles.css, where the sidebar opens over the page instead of folding into a rail.
const narrowLayout = '(max-width: 45em)'

// Whether this device keeps the sidebar folded into a rail, remembered across visits like Codex does.
function useCollapsedSidebar() {
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(sidebarKey) === 'collapsed' } catch { return false }
  })
  const change = useCallback((next: boolean) => {
    setCollapsed(next)
    try {
      if (next) localStorage.setItem(sidebarKey, 'collapsed')
      else localStorage.removeItem(sidebarKey)
    } catch { /* The choice then lasts until the page reloads. */ }
  }, [])
  return [collapsed, change] as const
}

export function ConversationWorkspace({ user, onUnauthorized, onAccountChanged, onAccountDeleted, onSignOut, brand }: {
  user: User
  onUnauthorized: () => void
  onAccountChanged: () => void
  onAccountDeleted: () => void
  onSignOut: () => void
  brand: ReactNode
}) {
  const [navigationOpen, setNavigationOpen] = useState(false)
  const [collapsed, setCollapsed] = useCollapsedSidebar()
  const [menuOpen, setMenuOpen] = useState(false)
  const { hash, current, navigation, home, conversationId } = useWorkspacePages(user)
  const conversations = useConversationList(user.id, onUnauthorized)
  // Goals name the groups of the conversation list.
  const goals = useObject('goal', user.id, onUnauthorized)
  useReminderRenewal(user.id)
  const { href, title, paneClassName, View } = current
  const heading = { id: 'workspace-heading', text: title }
  const location = conversationId ?? href
  const previousLocation = useRef(location)
  const main = useRef<HTMLElement>(null)
  const collapseToggle = useRef<HTMLButtonElement>(null)
  const composerFocus = useRef<string | null>(null)

  useLayoutEffect(() => {
    // Opening the chosen conversation from "#/" is not a navigation of its own, so focus stays where it was.
    if (previousLocation.current !== location && previousLocation.current !== home.href) main.current?.focus()
    previousLocation.current = location
  }, [location, home.href])
  // The new conversation has taken its focus by now; coming back to it later is an ordinary visit.
  useEffect(() => { if (composerFocus.current !== conversationId) composerFocus.current = null }, [conversationId])

  // The library and Today can start, move and delete conversations, so the list and its goals are read again on
  // every page change.
  const visited = useRef(hash)
  const { refresh: refreshConversations } = conversations
  const { reload: reloadGoals } = goals
  useEffect(() => {
    if (visited.current === hash) return
    visited.current = hash
    refreshConversations()
    void reloadGoals()
  }, [hash, refreshConversations, reloadGoals])

  // Opening the workspace without an address goes to Today when something is waiting there, and otherwise to the most
  // recent conversation, or a new one when there is none. Only the first visit is diverted: entering through any other
  // address already counts as having entered.
  const enteredWorkspace = useRef(!['', '#/'].includes(window.location.hash))
  useEffect(() => {
    if (current !== home || conversationId || !conversations.loaded) return
    const open = (target: string) => {
      enteredWorkspace.current = true
      window.location.replace(target)
    }
    const recent = conversations.items.find(item => !item.archived)
    const latest = () => open(conversationHref(recent?.conversationId ?? crypto.randomUUID()))
    if (enteredWorkspace.current) return latest()
    // Marked only once the answer arrives, so a cancelled check does not skip Today.
    const controller = new AbortController()
    request('/today', { headers: { 'X-User-Id': user.id }, signal: controller.signal })
      .then(response => response.json() as Promise<TodayView>)
      .then(view => {
        if (controller.signal.aborted) return
        if (hasTodayContent(view)) open('#/today')
        else latest()
      }, () => { if (!controller.signal.aborted) latest() })
    return () => controller.abort()
  }, [current, home, conversationId, conversations.loaded, conversations.items, user.id])

  function onNavigationClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    setNavigationOpen(false)
    if (event.currentTarget.hash === window.location.hash) main.current?.focus()
  }

  function startConversation() {
    setNavigationOpen(false)
    const id = crypto.randomUUID()
    // With a mouse or a keyboard the new conversation is ready to type into; touch screens keep their keyboard closed.
    if (window.matchMedia('(pointer: fine)').matches) composerFocus.current = id
    window.location.hash = conversationHref(id)
  }

  function toggleSidebar() {
    if (window.matchMedia(narrowLayout).matches) {
      setNavigationOpen(open => !open)
      return
    }
    // The rail hides the conversation list, so focus inside it moves to the button that brings the list back.
    const active = document.activeElement
    if (!collapsed && active?.closest('.sidebar-content') && !active.closest('.sidebar-nav, .sidebar-account')) collapseToggle.current?.focus()
    setCollapsed(!collapsed)
  }

  useShortcuts(name => {
    if (name === 'commandMenu') return setMenuOpen(open => !open)
    setMenuOpen(false)
    if (name === 'newConversation') startConversation()
    else toggleSidebar()
  })

  const commands: Command[] = [
    { id: 'new', label: '新对话', icon: icons.newConversation, shortcut: shortcuts.newConversation, suggested: true, run: startConversation },
    { id: 'search', label: '搜索对话内容', keywords: '消息 回复 全文', icon: icons.search, href: searchHref(), suggested: true },
    { id: 'today', label: '今天', keywords: '复习 目标 待确认', icon: icons.today, href: '#/today', suggested: true },
    { id: 'library', label: '资料库', icon: icons.library, href: libraryHref(), suggested: true },
    ...librarySections.map(section => ({ id: 'library-' + section, label: librarySectionLabel(section), detail: '资料库', icon: icons.library,
      href: libraryHref(section) })),
    { id: 'account', label: '账号设置', keywords: '名字 密码 邮箱 提醒 下载数据', icon: icons.account, href: '#/account' },
    ...user.canManageAgentSettings ? [{ id: 'settings', label: '运行设置', keywords: '模型', icon: icons.settings, href: '#/settings' }] : [],
    ...window.matchMedia(narrowLayout).matches ? [] : [{ id: 'sidebar', label: collapsed ? '展开侧栏' : '收起侧栏', icon: icons.sidebar,
      shortcut: shortcuts.sidebar, run: toggleSidebar }],
  ]

  return (
    <div className={collapsed ? 'workspace has-rail' : 'workspace'}>
      <title>{title + ' · Human Epochs'}</title>
      <WorkspaceSidebar user={user} brand={brand} hash={hash} home={home} current={current} navigation={navigation}
        collapsed={collapsed} navigationOpen={navigationOpen} collapseToggle={collapseToggle} conversations={conversations}
        goals={goals.view?.goals ?? null} conversationId={conversationId} onToggleCollapsed={toggleSidebar}
        onNavigationOpen={setNavigationOpen} onNavigate={onNavigationClick} onStartConversation={startConversation}
        onSearch={() => setMenuOpen(true)} onSignOut={onSignOut} onUnauthorized={onUnauthorized} />
      <main ref={main} id="main" tabIndex={-1} className={paneClassName} aria-labelledby={heading.id}>
        <View key={conversationId ?? href} heading={heading} userId={user.id} user={user} onUnauthorized={onUnauthorized}
          onAccountChanged={onAccountChanged} onAccountDeleted={onAccountDeleted}
          conversationId={conversationId} onConversationsChanged={conversations.refresh} onConversationsReplaced={conversations.replace}
          listing={conversations.items.find(item => item.conversationId === conversationId)}
          focusComposer={!!conversationId && composerFocus.current === conversationId} />
      </main>
      <CommandMenu open={menuOpen} onClose={() => setMenuOpen(false)} conversations={conversations.items} goals={goals.view?.goals ?? null}
        commands={commands} onNavigate={onNavigationClick} />
    </div>
  )
}
