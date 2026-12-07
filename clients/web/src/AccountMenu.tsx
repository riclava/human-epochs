import { useRef, useState } from 'react'
import type { User } from '../../../src/contracts/session'
import { settingsTitles, type SettingsPanel } from './SettingsDialog'
import { ActionPopover } from './ui/overlays'
import { Button } from './ui/controls'
import { Box, Inline, Paragraph } from './ui/elements'

// The account control at the bottom of the sidebar. It opens a short list: account settings, runtime settings for
// administrators, and signing out.
export function AccountMenu({ user, collapsed, onOpenSettings, onSignOut }: {
  user: User
  // In the rail only the avatar shows, so the name moves into a tooltip.
  collapsed: boolean
  onOpenSettings: (panel: SettingsPanel, opener: HTMLElement | null) => void
  onSignOut: () => void
}) {
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const openingSettings = useRef(false)
  function openSettings(panel: SettingsPanel) {
    openingSettings.current = true
    setOpen(false)
    onOpenSettings(panel, toggle.current)
  }

  return <Box className="sidebar-account">
    <ActionPopover open={open} onOpenChange={next => {
      if (next) openingSettings.current = false
      setOpen(next)
    }} className="account-menu" side="top" align="start" finalFocus={() => !openingSettings.current}
      trigger={<Button ref={toggle} type="button" className="account-toggle"
        aria-label={`账号菜单：${user.displayName}`} title={collapsed ? user.displayName : undefined}>
        <Inline className="avatar" aria-hidden="true">{Array.from(user.displayName)[0]}</Inline>
        <Inline className="account-toggle-name">{user.displayName}</Inline>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="m8 10 4-4 4 4M8 14l4 4 4-4" /></svg>
      </Button>}>
      <Paragraph className="account-menu-name">{user.displayName}<Inline>{user.email}</Inline></Paragraph>
      <Button type="button" aria-haspopup="dialog" onClick={() => openSettings('account')}>{settingsTitles.account}</Button>
      {user.canManageAgentSettings && <Button type="button" aria-haspopup="dialog"
        onClick={() => openSettings('operations')}>{settingsTitles.operations}</Button>}
      <Button type="button" onClick={onSignOut}>退出</Button>
    </ActionPopover>
  </Box>
}
