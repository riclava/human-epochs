import { useCallback, useId, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import type { User } from '../../../src/contracts/session'
import { useDismiss } from './ui'

// The account control at the bottom of the sidebar. It opens a short list: account settings, runtime settings for
// administrators, and signing out.
export function AccountMenu({ user, currentHash, collapsed, onNavigate, onSignOut }: {
  user: User
  currentHash: string
  // In the rail only the avatar shows, so the name moves into a tooltip.
  collapsed: boolean
  onNavigate: (event: MouseEvent<HTMLAnchorElement>) => void
  onSignOut: () => void
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const toggle = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false)
    if (restoreFocus) toggle.current?.focus()
  }, [])
  useDismiss(open, close, [toggle, panel])
  const navigate = (event: MouseEvent<HTMLAnchorElement>) => {
    setOpen(false)
    onNavigate(event)
  }
  const link = (href: string, label: string) => <a href={href} onClick={navigate} aria-current={currentHash === href ? 'page' : undefined}>{label}</a>

  return <div className="sidebar-account">
    <div ref={panel} id={id} className="account-menu" hidden={!open}>
      <p className="account-menu-name">{user.displayName}<span>{user.email}</span></p>
      {link('#/account', '账号设置')}
      {user.canManageAgentSettings && link('#/settings', '运行设置')}
      <button type="button" onClick={onSignOut}>退出</button>
    </div>
    <button ref={toggle} type="button" className="account-toggle" aria-expanded={open} aria-controls={id}
      aria-label={`账号菜单：${user.displayName}`} title={collapsed ? user.displayName : undefined} onClick={() => setOpen(value => !value)}>
      <span className="avatar" aria-hidden="true">{Array.from(user.displayName)[0]}</span>
      <span className="account-toggle-name">{user.displayName}</span>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="m8 10 4-4 4 4M8 14l4 4 4-4" /></svg>
    </button>
  </div>
}
