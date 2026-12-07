import { useRef, useState } from 'react'
import type { ReviewQuestionTurn, UserConversationTurn } from '../../../src/contracts/conversation'
import { HttpError, request } from './api'
import { useCommandIds } from './objects-client'
import type { useConversationSession } from './useConversationSession'

type Session = ReturnType<typeof useConversationSession>
type PracticeSource = NonNullable<ReviewQuestionTurn['practiceNext']> | { originRequestId: string }
type PracticeView = { requestId?: string; retry?: PracticeSource; error?: string }

export function usePracticeDialog(userId: string, conversationId: string, session: Session, readingFile: boolean, onUnauthorized: () => void) {
  const [view, setView] = useState<PracticeView | null>(null)
  const [generating, setGenerating] = useState(false)
  const inFlight = useRef(false)
  const opener = useRef<HTMLElement | null>(null)
  const ids = useCommandIds()
  const turn = view?.requestId ? session.snapshot?.turns.find(turn => turn.requestId === view.requestId) : undefined
  const question = turn?.kind === 'review_question' && turn.practice ? turn : undefined
  const feedbackItem = question && session.items.find(item =>
    item.turn.kind === 'user' && item.turn.practiceAnswerTo === question.requestId)
  const feedback: UserConversationTurn | undefined = feedbackItem && feedbackItem.turn.kind === 'user'
    ? { ...feedbackItem.turn, status: feedbackItem.status } : undefined
  const latestId = session.latest?.requestId
  const answerable = !!question?.reviewInvitationId && latestId === question.requestId && !feedback
  const currentFeedback = feedback?.status === 'complete' && feedback.requestId === latestId
  const next = !view?.retry && session.snapshot?.mode === 'model'
    ? answerable ? question?.practiceNext : currentFeedback ? feedback.practiceNext : undefined
    : undefined
  const missing = !!view?.requestId && !question
  const reloadFailed = !!view?.requestId && session.loadError
  const mayRetry = !session.busy && !readingFile && !generating
  const maySend = session.canSend && mayRetry
  const error = view?.error ?? (missing && turn ? '这道练习题已不可用。'
    : reloadFailed ? '暂时无法读取题目。请重试。'
      : answerable || feedback ? session.sendError || (feedback && session.stopError) || undefined : undefined)

  function openQuestion(requestId: string, trigger: HTMLElement) {
    if (inFlight.current) return
    opener.current = trigger
    session.clearSendError()
    setView({ requestId })
  }

  async function generate(source: PracticeSource, trigger?: HTMLElement) {
    if (!mayRetry || (!session.canSend && !view?.retry) || inFlight.current) return
    if (trigger) opener.current = trigger
    session.clearSendError()
    inFlight.current = true
    setGenerating(true)
    setView(current => ({ requestId: trigger ? undefined : current?.requestId }))
    const command = ids.take(source)
    try {
      const response = await request(`/conversations/${conversationId}/practice`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
        body: JSON.stringify({ commandId: command.id, ...source }),
      })
      const { questionRequestId }: { questionRequestId: string } = await response.json()
      command.settle()
      setView(current => current && { requestId: questionRequestId })
    } catch (cause) {
      if (cause instanceof HttpError && cause.status === 401) onUnauthorized()
      else {
        const detail = cause instanceof HttpError ? await cause.response?.json().catch(() => null) : null
        setView(current => current && { ...current, retry: source,
          error: detail?.message ?? '暂时无法出题。请检查网络连接后重试。' })
      }
    } finally {
      inFlight.current = false
      setGenerating(false)
      session.refresh()
    }
  }

  function changeDraft(messageText: string) {
    if (!answerable) return
    session.saveDraft({ messageText })
    session.clearSendError()
  }

  function submit() {
    const messageText = session.draft.messageText.trim()
    if (!maySend || !answerable || !question?.reviewInvitationId || !messageText) return
    const message = {
      requestId: session.draft.requestId ?? crypto.randomUUID(), messageText,
      reviewInvitationId: question.reviewInvitationId,
      timeZone: session.draft.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    }
    session.saveDraft(message)
    void session.send(message)
  }

  function retry() {
    if (view?.retry) void generate(view.retry)
    else if (reloadFailed) session.refresh()
    else if (maySend && feedback?.status === 'retryable' && question?.reviewInvitationId) {
      void session.send({
        requestId: feedback.requestId, messageText: feedback.practiceChoiceText ?? feedback.messageText,
        reviewInvitationId: question.reviewInvitationId,
      })
    }
  }

  const stopId = session.controls.kind === 'stop' && !session.controls.disabled
    && session.controls.requestId === feedback?.requestId ? session.controls.requestId : undefined
  return {
    open: view !== null, generating, opener, question, feedback, answerable, error,
    loading: generating || (missing && !error), busy: !maySend,
    draft: answerable ? session.draft.messageText : '',
    openQuestion, start: (originRequestId: string, trigger: HTMLElement) => void generate({ originRequestId }, trigger),
    close: () => setView(null), changeDraft, submit,
    next: next ? () => void generate(next) : undefined,
    retry: mayRetry && (view?.retry || reloadFailed || feedback?.status === 'retryable') ? retry : undefined,
    stop: stopId ? () => void session.stop(stopId) : undefined,
  }
}
