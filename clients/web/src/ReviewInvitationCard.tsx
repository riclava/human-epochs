import { useRef, useState } from 'react'
import type { ReviewInvitation } from '../../../src/contracts/conversation'
import { HttpError } from './api'
import { sendCommand, useCommandIds } from './objects-client'

export type ReviewInvitationAnswer = 'accept' | 'later' | 'stop'
const actionLabels: Record<ReviewInvitationAnswer, string> = { accept: '试一题', later: '稍后再答', stop: '停止复习提醒' }

export function ReviewInvitationCard({ invitation, userId, conversationId, disabled, onResult, onStale, onUnauthorized }: {
  invitation: ReviewInvitation
  userId: string
  conversationId: string
  disabled: boolean
  // The conversation reads its snapshot again, which then holds the question or no longer holds the invitation.
  onResult: (action: ReviewInvitationAnswer, restoreFocus: boolean) => void
  onStale: (restoreFocus: boolean) => void
  onUnauthorized: () => void
}) {
  const [pending, setPending] = useState<ReviewInvitationAnswer | null>(null)
  const [error, setError] = useState(false)
  const commandIds = useCommandIds()
  const region = useRef<HTMLElement>(null)

  async function apply(action: ReviewInvitationAnswer) {
    if (pending || disabled) return
    const { reviewInvitationId } = invitation
    const command = action === 'accept' ? { operation: 'accept', reviewInvitationId, conversationId } as const
      : action === 'later' ? { operation: 'later', reviewInvitationId } as const : { operation: 'stop_reminders' } as const
    const taken = commandIds.take(command)
    setPending(action)
    setError(false)
    const hasFocus = () => !!region.current?.contains(document.activeElement)
    try {
      await sendCommand('review', userId, { ...command, commandId: taken.id })
      taken.settle()
      onResult(action, hasFocus())
    } catch (cause) {
      if (cause instanceof HttpError && cause.status === 401) onUnauthorized()
      else if (cause instanceof HttpError && (cause.status === 404 || cause.status === 409)) onStale(hasFocus())
      else setError(true)
    } finally {
      setPending(null)
    }
  }

  return <section className="review-invite" aria-label="复习邀请" ref={region} aria-busy={pending !== null}>
    <p>要不要用一道题复习「{invitation.topic}」？ <span>来自{invitation.sourceLabel}{invitation.conversationTitle && <>，对话「{invitation.conversationTitle}」</>}</span></p>
    <div className="review-actions">
      {(Object.entries(actionLabels) as [ReviewInvitationAnswer, string][]).map(([action, label]) => (
        <button type="button" key={action} className={action === 'accept' ? 'primary' : undefined}
          aria-disabled={disabled || pending !== null || undefined} onClick={() => void apply(action)}>
          {pending === action ? '处理中…' : label}
        </button>
      ))}
    </div>
    {error && <p className="form-error" role="alert">暂时无法更新复习邀请。请检查网络后再试。</p>}
  </section>
}
