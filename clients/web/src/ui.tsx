import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'

// Closes an open popover on Escape, returning focus to its button, and on a press outside it. Escape is caught before
// it reaches anything else, so closing a popover inside the open navigation does not close the navigation too.
export function useDismiss(open: boolean, close: (restoreFocus: boolean) => void, inside: RefObject<HTMLElement | null>[]) {
  const regions = useRef(inside)
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      close(true)
    }
    const onPointer = (event: PointerEvent) => {
      if (!regions.current.some(ref => ref.current?.contains(event.target as Node))) close(false)
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPointer, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPointer, true)
    }
  }, [open, close])
}

export const moreIcon = <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <circle cx="6" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="18" cy="12" r="1.5" />
</svg>

// A "⋯" button that shows the actions for one row. The actions are ordinary buttons and links that follow the button,
// so Tab reaches them. Choosing one closes the list; actions that open a dialog or a form pass `false` so focus can
// move there instead of back to the button.
export function RowActions({ label, children }: { label: string; children: (close: (restoreFocus?: boolean) => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const toggle = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false)
    if (restoreFocus) toggle.current?.focus()
  }, [])
  useDismiss(open, close, [toggle, panel])
  return <div className="row-actions">
    <button ref={toggle} type="button" className="row-actions-toggle quiet" aria-label={label} aria-expanded={open} aria-controls={id}
      onClick={() => setOpen(value => !value)}>{moreIcon}</button>
    <div ref={panel} id={id} className="row-actions-panel" hidden={!open}>{children((restoreFocus = true) => close(restoreFocus))}</div>
  </div>
}

// Asks before an action that cannot be undone. The title names the action and the object, the body says what is lost,
// and the confirming button repeats the action. Closing returns focus through `onClose`.
export function ConfirmDialog({ open, title, children, confirmLabel, busyLabel, busy, error, onConfirm, onClose }: {
  open: boolean
  title: string
  children: ReactNode
  confirmLabel: string
  busyLabel: string
  busy: boolean
  error?: string
  onConfirm: () => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) element.showModal()
    if (!open && element.open) element.close()
  }, [open])
  return <dialog ref={dialog} className="memory-dialog" aria-labelledby={id}
    onCancel={event => { if (busy) event.preventDefault() }} onClose={onClose}>
    <h2 id={id}>{title}</h2>
    {children}
    {error && <p role="alert" className="form-error">{error}</p>}
    <div className="memory-actions">
      <button type="button" autoFocus disabled={busy} onClick={() => dialog.current?.close()}>取消</button>
      <button type="button" className="danger" disabled={busy} onClick={onConfirm}>{busy ? busyLabel : confirmLabel}</button>
    </div>
  </dialog>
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
