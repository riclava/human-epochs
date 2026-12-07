import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import type { User } from '../../../src/contracts/session'
import { AccountView } from './AccountView'
import { AgentSettings } from './AgentSettings'
import { CommandMenu, type Command } from './CommandMenu'
import { startConversationDraft } from './conversation-draft'
import { icons } from './icons'
import { librarySectionLabel } from './LibraryView'
import { useObject } from './objects-client'
import { ProjectMoveDialog } from './ProjectMoveDialog'
import { useReminderRenewal } from './ReviewReminders'
import { libraryHref, librarySections, searchHref } from './routes'
import { settingsTitles, type SettingsPanel } from './SettingsDialog'
import { shortcuts, useShortcuts } from './shortcuts'
import { useConversationList } from './useConversationList'
import { useConversationLocations } from './useConversationLocations'
import { conversationHref, useWorkspacePages } from './workspace-pages'
import { MobileWorkspaceControls, MobileWorkspaceDrawer, MobileWorkspaceHeader, useNarrowWorkspace, WorkspaceSidebar } from './WorkspaceSidebar'
import { Box, Main, PageTitle, Paragraph } from './ui/elements'

const sidebarKey = 'throughline:sidebar'
const emptyLocations = [] as const

type MoveToLocation = (locationId: string | null) => Promise<string | null>
type LocationChoice = { locationId: string | null; move: MoveToLocation; opener: HTMLElement | null; fallback?: HTMLElement | null }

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
  const narrow = useNarrowWorkspace()
  const [collapsed, setCollapsed] = useCollapsedSidebar()
  const [menuOpen, setMenuOpen] = useState(false)
  const [settingsPanel, setSettingsPanel] = useState<SettingsPanel | null>(null)
  const [locationChoice, setLocationChoice] = useState<LocationChoice | null>(null)
  const [locationStatus, setLocationStatus] = useState('')
  const { hash, current, navigation, home, conversationId } = useWorkspacePages()
  const conversations = useConversationList(user.id, onUnauthorized)
  const projects = useObject('project', user.id, onUnauthorized)
  const projectLocations = projects.view?.locations ?? emptyLocations
  const listing = conversations.items.find(item => item.conversationId === conversationId)
  const locations = useConversationLocations(projectLocations, conversationId, listing?.locationId)
  const conversationCommands = useObject('conversation', user.id, onUnauthorized, { lazy: true, onChange: conversations.replace })
  const goals = useObject('goal', user.id, onUnauthorized)
  useReminderRenewal(user.id)
  const { href, title, paneClassName, View } = current
  const heading = { id: 'workspace-heading', text: title }
  const location = conversationId ? conversationHref(conversationId) : href
  const previousLocation = useRef(location)
  const main = useRef<HTMLElement>(null)
  const collapseToggle = useRef<HTMLButtonElement>(null)
  const navigationToggle = useRef<HTMLButtonElement>(null)
  const commandOpener = useRef<HTMLElement | null>(null)
  const settingsOpener = useRef<HTMLElement | null>(null)
  const composerFocus = useRef<string | null>(null)
  const draftLocation = useRef<{ conversationId: string; locationId: string } | null>(null)

  useLayoutEffect(() => {
    if (narrow || !navigationOpen) return
    setNavigationOpen(false)
    collapseToggle.current?.focus()
  }, [narrow, navigationOpen])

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
  const { reload: reloadProjects } = projects
  useEffect(() => {
    if (visited.current === hash) return
    visited.current = hash
    refreshConversations()
    void reloadGoals()
  }, [hash, refreshConversations, reloadGoals])

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') void reloadProjects() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [reloadProjects])

  useEffect(() => {
    if (current !== home || conversationId || !conversations.loaded) return
    const recent = conversations.items.find(item => !item.archived)
    window.location.replace(conversationHref(recent?.conversationId ?? crypto.randomUUID()))
  }, [current, home, conversationId, conversations.loaded, conversations.items])

  function onNavigationClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    setNavigationOpen(false)
    if (event.currentTarget.hash === window.location.hash) requestAnimationFrame(() => main.current?.focus())
  }

  function startConversation(initialLocation?: string) {
    setNavigationOpen(false)
    const id = crypto.randomUUID()
    if (initialLocation) {
      locations.expandLocation(initialLocation)
      if (!startConversationDraft(user.id, id, { locationId: initialLocation })) {
        draftLocation.current = { conversationId: id, locationId: initialLocation }
      }
    }
    // With a mouse or a keyboard the new conversation is ready to type into; touch screens keep their keyboard closed.
    if (window.matchMedia('(pointer: fine)').matches) composerFocus.current = id
    window.location.hash = conversationHref(id)
  }

  const startUnfiledConversation = () => startConversation()

  function showLocation(locationId: string) {
    locations.requestLocationFocus(locationId)
    if (narrow) setNavigationOpen(true)
    else setCollapsed(false)
  }

  function chooseLocation(currentLocation: string | null, move: MoveToLocation, fallback?: HTMLElement | null) {
    const active = document.activeElement
    const opener = narrow && navigationOpen ? navigationToggle.current : active instanceof HTMLElement ? active : null
    setNavigationOpen(false)
    setLocationStatus('')
    setLocationChoice({ locationId: currentLocation, move, opener, fallback })
    void reloadProjects()
  }

  function locationReturnFocus() {
    const { opener, fallback } = locationChoice ?? {}
    return [opener, fallback].find(element => element?.isConnected && element.getClientRects().length) ?? main.current
  }

  function moveConversation(item: { conversationId: string; locationId: string | null }, onMoved?: () => void, fallback?: HTMLElement | null) {
    chooseLocation(item.locationId, async destination => {
      const outcome = await conversationCommands.send({ operation: 'set_location', conversationId: item.conversationId, locationId: destination })
      if (!outcome.ok) {
        refreshConversations()
        void reloadProjects()
        return outcome.problem
      }
      if (destination) locations.expandLocation(destination)
      onMoved?.()
      setLocationStatus(destination ? '已移动对话。' : '已将对话移出项目。')
      return null
    }, fallback)
  }

  function toggleSidebar() {
    if (narrow) {
      setNavigationOpen(open => !open)
      return
    }
    // The rail hides the conversation list, so focus inside it moves to the button that brings the list back.
    const active = document.activeElement
    if (!collapsed && active?.closest('#workspace-navigation')) collapseToggle.current?.focus()
    setCollapsed(!collapsed)
  }

  function openCommandMenu() {
    const active = document.activeElement
    commandOpener.current = active instanceof HTMLElement && active !== document.body ? active : null
    setMenuOpen(true)
  }

  function openSettings(panel: SettingsPanel, opener: HTMLElement | null) {
    if (panel === 'operations' && !user.canManageAgentSettings) return
    settingsOpener.current = narrow && navigationOpen ? navigationToggle.current : opener
    setMenuOpen(false)
    setNavigationOpen(false)
    setSettingsPanel(panel)
  }

  function settingsReturnFocus() {
    const opener = settingsOpener.current
    return opener?.isConnected && opener.getClientRects().length ? opener : main.current
  }
  const closeSettings = () => setSettingsPanel(null)

  useShortcuts(name => {
    if (name === 'commandMenu') {
      if (menuOpen) setMenuOpen(false)
      else openCommandMenu()
      return
    }
    setMenuOpen(false)
    if (name === 'newConversation') startConversation()
    else toggleSidebar()
  })

  const commands: Command[] = [
    { id: 'new', label: '新对话', icon: icons.newConversation, shortcut: shortcuts.newConversation, suggested: true, run: startUnfiledConversation },
    { id: 'search', label: '搜索对话内容', keywords: '消息 回复 全文', icon: icons.search, href: searchHref(), suggested: true },
    { id: 'today', label: '今天', keywords: '复习 目标 待确认', icon: icons.today, href: '#/today', suggested: true },
    { id: 'library', label: '资料库', icon: icons.library, href: libraryHref(), suggested: true },
    ...librarySections.map(section => ({ id: 'library-' + section, label: librarySectionLabel(section), detail: '资料库', icon: icons.library,
      href: libraryHref(section) })),
    { id: 'account', label: settingsTitles.account, keywords: '名字 密码 邮箱 提醒 下载数据', icon: icons.account,
      opensDialog: true, run: () => openSettings('account', commandOpener.current) },
    ...user.canManageAgentSettings ? [{ id: 'settings', label: settingsTitles.operations, keywords: '模型 运行', icon: icons.settings,
      opensDialog: true, run: () => openSettings('operations', commandOpener.current) }] : [],
    ...narrow ? [] : [{ id: 'sidebar', label: collapsed ? '展开侧栏' : '收起侧栏', icon: icons.sidebar,
      shortcut: shortcuts.sidebar, run: toggleSidebar }],
  ]

  const mobileControls = { navigationOpen, navigationToggle, onNavigationOpen: setNavigationOpen, onStartConversation: startUnfiledConversation }
  const sidebarProps = {
    ...mobileControls, user, brand, hash, home, current, navigation, collapsed, collapseToggle, conversations,
    conversationLocations: {
      projects, expandedLocations: locations.expandedLocations, onToggleLocation: locations.toggleLocation,
      onExpandLocation: locations.expandLocation, onStartProjectConversation: startConversation,
      locationToFocus: locations.locationToFocus, onLocationFocused: locations.finishLocationFocus,
    },
    conversationId, onToggleCollapsed: toggleSidebar, onMoveConversation: moveConversation,
    onNavigate: onNavigationClick, onSearch: openCommandMenu, onOpenSettings: openSettings, onSignOut, onUnauthorized,
  }
  const conversationHeader = narrow && current === home

  return (
    <Box className={collapsed ? 'workspace has-rail' : 'workspace'}>
      <PageTitle>{title + ' · Throughline'}</PageTitle>
      {narrow ? <>
        {!conversationHeader && <MobileWorkspaceHeader {...sidebarProps} />}
        <MobileWorkspaceDrawer {...sidebarProps} />
      </> : <WorkspaceSidebar {...sidebarProps} />}
      <Main ref={main} id="main" tabIndex={-1} className={paneClassName} aria-labelledby={heading.id}>
        <View key={conversationId ?? href} heading={heading} userId={user.id} onUnauthorized={onUnauthorized}
          conversationId={conversationId} onConversationsChanged={conversations.refresh} onConversationsReplaced={conversations.replace}
          listing={listing}
          focusComposer={!!conversationId && composerFocus.current === conversationId}
          startingLocationId={draftLocation.current?.conversationId === conversationId ? draftLocation.current.locationId : undefined}
          projectLocations={projectLocations} onMoveConversation={moveConversation} onChooseLocation={chooseLocation}
          onConversationLocationRead={locations.readActiveLocation} onShowLocation={showLocation}
          mobileNavigation={conversationHeader ? <MobileWorkspaceControls {...mobileControls} /> : undefined} />
      </Main>
      {menuOpen && <CommandMenu onClose={() => setMenuOpen(false)} conversations={conversations.items} goals={goals.view?.goals ?? null}
        projectLocations={projectLocations} commands={commands} onNavigate={onNavigationClick} opener={commandOpener} />}
      <Paragraph className="sr-only" role="status">{locationStatus}</Paragraph>
      {locationChoice && <ProjectMoveDialog locations={projectLocations} locationId={locationChoice.locationId}
        loading={!projects.view && !projects.loadError} loadError={projects.loadError} onReload={reloadProjects}
        onMove={locationChoice.move} onClose={() => setLocationChoice(null)} returnFocus={locationReturnFocus} />}
      {settingsPanel === 'account' && <AccountView user={user} onUnauthorized={onUnauthorized} onAccountChanged={onAccountChanged}
        onAccountDeleted={onAccountDeleted} onClose={closeSettings} returnFocus={settingsReturnFocus} />}
      {settingsPanel === 'operations' && user.canManageAgentSettings && <AgentSettings userId={user.id}
        onUnauthorized={onUnauthorized} onClose={closeSettings} returnFocus={settingsReturnFocus} />}
    </Box>
  )
}
