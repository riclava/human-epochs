import { useId, useLayoutEffect, useRef, useState } from 'react'
import { HttpError } from './api'
import { sendCommand, useCommandIds, type Unsent } from './objects-client'
import { conversationTurnHref } from './routes'
import { Button } from './ui/controls'
import { Box, Inline, Paragraph, Strong } from './ui/elements'

interface SessionAction {
  userId: string
  onUnauthorized: () => void
}

interface ActionButtonProps<Result> {
  label: string
  accessibleLabel?: string
  pendingLabel: string
  failureMessage: string
  className?: string
  disabled?: boolean
  onUnauthorized: () => void
  run: () => Promise<Result>
  onSuccess: (result: Result) => void
}

function ActionButton<Result>({ label, accessibleLabel, pendingLabel, failureMessage, className, disabled, onUnauthorized, run,
  onSuccess }: ActionButtonProps<Result>) {
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState('')
  const inFlight = useRef(false)
  const errorId = useId()

  async function apply(button: HTMLButtonElement) {
    if (disabled || inFlight.current) return
    inFlight.current = true
    setPending(true)
    setFailure('')
    try {
      const result = await run()
      if (button.isConnected) onSuccess(result)
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) onUnauthorized()
      else if (button.isConnected) {
        const detail = error instanceof HttpError ? await error.response?.json().catch(() => null) : null
        setFailure(detail?.message ?? failureMessage)
      }
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  return <Box className="learning-action">
    <Button type="button" className={className} aria-label={accessibleLabel}
      aria-disabled={disabled || pending || undefined} aria-describedby={failure ? errorId : undefined}
      onClick={event => void apply(event.currentTarget)}>{pending ? pendingLabel : label}</Button>
    <Inline className="sr-only" role="status">{pending ? pendingLabel : ''}</Inline>
    {failure && <Paragraph id={errorId} className="form-error" role="alert">{failure}</Paragraph>}
  </Box>
}

type ReviewCommand = Extract<Unsent<'review'>, { operation: 'start_review' | 'request_hint' | 'schedule_followup' }>

function ReviewActionButton({ userId, command, ...button }: SessionAction & { command: ReviewCommand } &
  Omit<ActionButtonProps<Awaited<ReturnType<typeof sendCommand<'review'>>>['result']>, 'run'>) {
  const ids = useCommandIds()
  return <ActionButton {...button} run={async () => {
    const taken = ids.take(command)
    const response = await sendCommand('review', userId, { ...command, commandId: taken.id })
    taken.settle()
    return response.result
  }} />
}

export function StartReviewButton({ conversationId, reviewInvitationId, topic, primary, ...session }: SessionAction & {
  conversationId: string; reviewInvitationId: string; topic: string; primary?: boolean
}) {
  return <ReviewActionButton {...session} command={{ operation: 'start_review', conversationId, reviewInvitationId }}
    label="开始复习" accessibleLabel={`开始复习：${topic}`} pendingLabel="正在打开复习…" failureMessage="暂时无法打开复习。请重试。"
    className={primary ? 'primary' : undefined} onSuccess={result => {
      if (result && 'questionRequestId' in result) window.location.hash = conversationTurnHref(result.conversationId, result.questionRequestId)
    }} />
}

function useRevealedAction(revealed: boolean, onChange: () => void) {
  const region = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef(false)
  useLayoutEffect(() => {
    if (!revealed || !restoreFocus.current) return
    restoreFocus.current = false
    if (document.activeElement === document.body) region.current?.querySelector<HTMLElement>('[tabindex="-1"]')?.focus()
  }, [revealed])
  const refresh = () => {
    restoreFocus.current = !!region.current?.contains(document.activeElement)
    onChange()
  }
  return { region, refresh }
}

export function PracticeHint({ reviewInvitationId, text, disabled, onChange, ...session }: SessionAction & {
  reviewInvitationId?: string; text?: string; disabled?: boolean; onChange: () => void
}) {
  const { region, refresh } = useRevealedAction(!!text, onChange)
  if (!text && !reviewInvitationId) return null
  return <Box ref={region} className="practice-hint-action">
    {text ? <Paragraph className="practice-hint" tabIndex={-1}><Strong>提示</Strong>{text}</Paragraph>
      : reviewInvitationId && <ReviewActionButton {...session} command={{ operation: 'request_hint', reviewInvitationId }} label="查看提示"
        pendingLabel="正在读取提示…" failureMessage="暂时无法读取提示。请重试。" className="quiet" disabled={disabled} onSuccess={refresh} />}
  </Box>
}

export function SchedulePracticeButton({ reviewInvitationId, scheduled, onChange, ...session }: SessionAction & {
  reviewInvitationId: string; scheduled: boolean; onChange: () => void
}) {
  const { region, refresh } = useRevealedAction(scheduled, onChange)
  return <Box ref={region}>
    {scheduled ? <Inline tabIndex={-1}>已安排下次复习</Inline>
      : <ReviewActionButton {...session} command={{ operation: 'schedule_followup', reviewInvitationId }} label="安排下次复习"
        pendingLabel="正在安排复习…" failureMessage="暂时无法安排下次复习。请重试。" className="quiet" onSuccess={refresh} />}
  </Box>
}
