import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import type { User } from '../../../src/contracts/session'
import { hasTodayContent, type TodayView } from '../../../src/contracts/today'
import { AccountMenu } from './AccountMenu'
import { request } from './api'
import { ConversationListPanel } from './ConversationListPanel'
import { useObject } from './objects-client'
import { useReminderRenewal } from './ReviewReminders'
import { useConversationList } from './useConversationList'
import { conversationHref, useWorkspacePages } from './workspace-pages'

const newConversationIcon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"
  strokeLinejoin="round" aria-hidden="true"><path d="M12 20h8M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>

export function ConversationWorkspace({ user, onUnauthorized, onAccountChanged, onAccountDeleted, onSignOut, brand }: {
  user: User
  onUnauthorized: () => void
  onAccountChanged: () => void
  onAccountDeleted: () => void
  onSignOut: () => void
  brand: ReactNode
}) {
  const [navigationOpen, setNavigationOpen] = useState(false)
  const { hash, current, navigation, home, conversationId } = useWorkspacePages(user)
  const conversations = useConversationList(user.id, onUnauthorized)
  // Goals name the groups of the conversation list.
  const goals = useObject('goal', user.id, onUnauthorized)
  useReminderRenewal(user.id)
  const { href, title, paneClassName, View } = current
  const heading = { id: 'workspace-heading', text: title }
  const location = conversationId ?? href
  const previousLocation = useRef(location)
  const toggle = useRef<HTMLButtonElement>(null)
  const main = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    // Opening the chosen conversation from "#/" is not a navigation of its own, so focus stays where it was.
    if (previousLocation.current !== location && previousLocation.current !== home.href) main.current?.focus()
    previousLocation.current = location
  }, [location, home.href])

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
    const latest = () => open(conversationHref(conversations.items[0]?.conversationId ?? crypto.randomUUID()))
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
    window.location.hash = conversationHref(crypto.randomUUID())
  }

  return (
    <div className="workspace">
      <title>{title + ' · Human Epochs'}</title>
      <aside className={`sidebar${navigationOpen ? ' is-open' : ''}`} aria-label="工作区侧栏" onKeyDown={event => {
        if (event.key === 'Escape' && navigationOpen) {
          setNavigationOpen(false)
          toggle.current?.focus()
        }
      }}>
        <div className="sidebar-brand">
          <a href={home.href} onClick={onNavigationClick} aria-label={'Human Epochs ' + home.title}>{brand}</a>
          <button ref={toggle} type="button" className="navigation-toggle quiet" aria-expanded={navigationOpen}
            aria-controls="workspace-navigation" aria-label={navigationOpen ? '收起导航' : '展开导航'}
            onClick={() => setNavigationOpen(value => !value)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
              {navigationOpen ? <path d="m6 6 12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>
        </div>
        <div className="sidebar-content" id="workspace-navigation">
          <nav aria-label="主导航" className="sidebar-nav">
            <button type="button" className="workspace-link" onClick={startConversation}>{newConversationIcon}新对话</button>
            {navigation.map(page => <a key={page.href} className="workspace-link" href={page.href}
              aria-current={page === current ? 'page' : undefined} onClick={onNavigationClick}>
              {page.icon}{page.title}
            </a>)}
          </nav>
          <ConversationListPanel userId={user.id} items={conversations.items} goals={goals.view?.goals ?? null}
            loaded={conversations.loaded} error={conversations.error} currentId={conversationId}
            onReplace={conversations.replace} onRefresh={conversations.refresh} onNavigate={onNavigationClick}
            onUnauthorized={onUnauthorized} />
          {user.emailVerified === false && <a className="sidebar-notice" href="#/account" onClick={onNavigationClick}>邮箱还没有确认</a>}
          <AccountMenu user={user} currentHash={hash} onNavigate={onNavigationClick} onSignOut={onSignOut} />
        </div>
      </aside>
      <main ref={main} id="main" tabIndex={-1} className={paneClassName} aria-labelledby={heading.id}>
        <View key={conversationId ?? href} heading={heading} userId={user.id} user={user} onUnauthorized={onUnauthorized}
          onAccountChanged={onAccountChanged} onAccountDeleted={onAccountDeleted}
          conversationId={conversationId} onConversationsChanged={conversations.refresh}
          conversationTitle={conversations.items.find(item => item.conversationId === conversationId)?.title} />
      </main>
    </div>
  )
}
