import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from './ui/controls'
import { Box } from './ui/elements'
import { ActionPopover } from './ui/overlays'

export { ConfirmDialog } from './ui/overlays'

const moreIcon = <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <circle cx="6" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="18" cy="12" r="1.5" />
</svg>

// These links and actions stay in normal Tab order. Actions moving to a dialog or form
// pass false and let the next interaction place focus.
export function RowActions({ label, children }: { label: string; children: (close: (restoreFocus?: boolean) => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const handoff = useRef(false)

  function close(restoreFocus = true) {
    handoff.current = true
    setOpen(false)
    if (restoreFocus) toggle.current?.focus()
  }

  return <Box className="row-actions">
    <ActionPopover open={open} onOpenChange={next => {
      if (next) handoff.current = false
      setOpen(next)
    }} className="row-actions-panel" finalFocus={() => !handoff.current}
      trigger={<Button ref={toggle} type="button" className="row-actions-toggle quiet" aria-label={label}>{moreIcon}</Button>}>
      {children(close)}
    </ActionPopover>
  </Box>
}

// Whether a piece of text matches a library search. Every word must appear, ignoring case.
export function matchesQuery(query: string, ...texts: (string | null | undefined)[]) {
  const words = query.trim().toLowerCase().split(/\s+/u).filter(Boolean)
  if (!words.length) return true
  const haystack = texts.filter(Boolean).join('\n').toLowerCase()
  return words.every(word => haystack.includes(word))
}

export const formatDay = (iso: string) => new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(iso))
export const formatCount = (value: number) => new Intl.NumberFormat('zh-CN').format(value)

const relative = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' })
const thisYear = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' })
const otherYear = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric' })
const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0)

// How long ago something was used, short enough for a list row: "5分钟前", "昨天", "3天前", then the date.
export function formatRecency(iso: string, now: number) {
  const time = Date.parse(iso)
  const minutes = Math.floor((now - time) / 60_000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return relative.format(-minutes, 'minute')
  if (minutes < 24 * 60) return relative.format(-Math.floor(minutes / 60), 'hour')
  const days = Math.round((startOfDay(now) - startOfDay(time)) / 86_400_000)
  if (days < 7) return relative.format(-days, 'day')
  return new Date(time).getFullYear() === new Date(now).getFullYear() ? thisYear.format(time) : otherYear.format(time)
}

// Whether the page is on screen; a page in a background tab or a locked phone is not.
export function usePageVisible() {
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])
  return visible
}

// The current time, renewed every minute so relative times such as "刚刚" do not go stale on an open page.
export function useNow() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  return now
}
