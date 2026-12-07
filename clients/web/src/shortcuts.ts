import { useEffect, useRef } from 'react'

// Apple keyboards use ⌘ where other systems use Ctrl.
const apple = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/u.test(navigator.platform || navigator.userAgent)

export interface Shortcut { key: string; shift?: boolean }

// The workspace keys follow Codex wherever the browser leaves them free. ⌘N opens a browser window, so a new
// conversation uses ⌘⇧O, as ChatGPT does in the browser.
export const shortcuts = {
  commandMenu: { key: 'k' },
  newConversation: { key: 'o', shift: true },
  sidebar: { key: 'b' },
} as const satisfies Record<string, Shortcut>
export type ShortcutName = keyof typeof shortcuts

export function matchesShortcut(event: KeyboardEvent, { key, shift = false }: Shortcut) {
  const modifier = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  return modifier && !event.altKey && event.shiftKey === shift && event.key.toLowerCase() === key
}

// How a shortcut is written on screen: "⌘⇧O" on Apple keyboards, "Ctrl+Shift+O" elsewhere.
export function shortcutLabel({ key, shift }: Shortcut) {
  return apple ? `⌘${shift ? '⇧' : ''}${key.toUpperCase()}` : ['Ctrl', shift && 'Shift', key.toUpperCase()].filter(Boolean).join('+')
}

// The value for `aria-keyshortcuts`, such as "Meta+Shift+O".
export function ariaShortcut({ key, shift }: Shortcut) {
  return [apple ? 'Meta' : 'Control', shift && 'Shift', key.toUpperCase()].filter(Boolean).join('+')
}

// Runs the workspace shortcuts from anywhere in the workspace, including the command menu and navigation drawer.
// A dialog for a specific task keeps its context until that task is dismissed.
export function useShortcuts(run: (name: ShortcutName) => void) {
  const latest = useRef(run)
  latest.current = run
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return
      const name = (Object.keys(shortcuts) as ShortcutName[]).find(candidate => matchesShortcut(event, shortcuts[candidate]))
      if (!name || document.querySelector('.ui-modal[data-open]:not(.command-menu, .workspace-drawer)')) return
      event.preventDefault()
      latest.current(name)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}
