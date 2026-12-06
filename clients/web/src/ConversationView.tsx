import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { conversationTextLimit } from '../../../src/contracts/conversation'
import type { ConversationProgress, ConversationSnapshot, ConversationTurn } from '../../../src/contracts/conversation'
import { ConversationTurnMessage } from './ConversationTurnMessage'
import { PersonalMemorySection } from './PersonalMemorySection'
import { ReviewInvitationCard, type ReviewInvitationAnswer } from './ReviewInvitationCard'
import { useConversationSession, type UnsentMessage } from './useConversationSession'
import { activeDiscussion, materialBudget, materialSelectionFor } from './material-draft'
import { AttachMaterialDialog } from './AttachMaterialDialog'
import { MaterialStatus } from './MaterialComposer'
import { ProposalsContext } from './ProposalCards'
import { useConversationProposals } from './useConversationProposals'
import { useTurnTarget } from './useTurnTarget'
import { useReadMark } from './useReadMark'
import { ConversationActions } from './ConversationActions'
import { ConversationGoalPicker } from './ConversationGoalPicker'
import { icons } from './icons'
import type { WorkspacePageProps } from './workspace-pages'

function groupBySource<T extends { sourceRequestId: string | null }>(records: readonly T[]) {
  const groups = new Map<string | null, T[]>()
  for (const record of records) {
    const group = groups.get(record.sourceRequestId)
    if (group) group.push(record)
    else groups.set(record.sourceRequestId, [record])
  }
  return groups
}

const progressText: Record<ConversationProgress, string> = {
  reading_sources: '正在读取原文…', checking_citations: '正在核对引文…',
}

function ReplyStatus({ status, progress, retry, canSend }: {
  status: ConversationTurn['status']
  progress?: ConversationProgress
  retry: () => void
  canSend: boolean
}) {
  if (status === 'complete') return null
  const messages = {
    pending: progress ? progressText[progress] : '正在准备回复…',
    retryable: '这条消息已保存，回复未完成。',
    failed: '这条消息已保存，回复未完成。你可以继续发送消息。',
    stopped: '已停止回复。你可以继续发送消息。',
  }
  return <div className="turn-status" data-status={status}>
    <span>{messages[status]}</span>
    {status === 'retryable' && <button type="button" disabled={!canSend} onClick={retry}>重试回复</button>}
  </div>
}

export function ConversationView(props: WorkspacePageProps) {
  // The workspace replaces "#/" with a conversation address, so this state lasts only a moment.
  if (!props.conversationId) return <header className="conversation-header"><h1 id={props.heading.id}>{props.heading.text}</h1></header>
  return <ConversationPane {...props} conversationId={props.conversationId} />
}

// The send button, which becomes a stop button of the same shape while a reply is being written.
function SendButton({ controls, onStop }: { controls: ReturnType<typeof useConversationSession>['controls']; onStop: (requestId: string) => void }) {
  if (controls.kind === 'send') return <button type="submit" className="primary send-message" disabled={controls.disabled}
    aria-label="发送消息" title="发送消息">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
  </button>
  return <button type="button" className="primary send-message" disabled={controls.disabled}
    aria-label={controls.disabled ? '正在停止…' : '停止回复'} title="停止回复" onClick={() => onStop(controls.requestId)}>
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7.5" y="7.5" width="9" height="9" rx="1.5" /></svg>
  </button>
}

function ConversationPane({ userId, onUnauthorized, heading, conversationId, onConversationsChanged, onConversationsReplaced, listing,
  focusComposer }: WorkspacePageProps & { conversationId: string }) {
  const conversation = useConversationSession(userId, conversationId, onUnauthorized)
  const { snapshot, draft, latest, items, busy, canSend, activeId, controls, hasHistory, loadError, sendError, stopError } = conversation
  useReadMark({ userId, conversationId, snapshot, onUnauthorized, onListChanged: onConversationsReplaced })
  // The sidebar shows titles and recency, which change when this conversation gains a turn.
  const turnCount = snapshot?.turns.length ?? 0
  const { proposals, learningGoals } = useConversationProposals({ userId, snapshot, turnCount, onUnauthorized, refresh: conversation.refresh })
  useEffect(() => { if (turnCount) onConversationsChanged() }, [turnCount, onConversationsChanged])
  const [reviewStatus, setReviewStatus] = useState('')
  const [dismissedReviewInvitation, setDismissedReviewInvitation] = useState<string>()
  const [invalid, setInvalid] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const scrollPane = useRef<HTMLElement>(null)
  const followLatest = useRef(true)
  // Runs after the workspace has moved focus to the page, so the field keeps it.
  useEffect(() => { if (focusComposer) field.current?.focus() }, [focusComposer])

  const reviewInvitation = !loadError && snapshot?.reviewInvitation?.reviewInvitationId !== dismissedReviewInvitation
    ? snapshot?.reviewInvitation : undefined
  const activeReviewInvitationId = latest?.kind === 'review_question' ? latest.reviewInvitationId : undefined
  const memoriesBySource = useMemo(() => groupBySource(snapshot?.memories ?? []), [snapshot?.memories])
  const candidatesBySource = useMemo(() => groupBySource(snapshot?.candidates ?? []), [snapshot?.candidates])
  const discussion = useMemo(() => activeDiscussion(snapshot?.turns ?? []), [snapshot?.turns])
  const memoriesById = useMemo(() => new Map((snapshot?.memories ?? []).map(record => [record.id, record])), [snapshot?.memories])
  const memoryActions = { userId, onUnauthorized, onSaved: conversation.memorySaved, onReload: conversation.refresh }

  useLayoutEffect(() => {
    const pane = scrollPane.current
    if (pane && followLatest.current) pane.scrollTop = pane.scrollHeight
  }, [latest?.requestId, latest?.status, activeId, conversation.scrollPreview, reviewInvitation?.reviewInvitationId])

  const targetTurn = useTurnTarget(!!snapshot, followLatest)
  const startingGoal = draft.goalId ? learningGoals.goals?.find(goal => goal.id === draft.goalId) : undefined

  function send(message: UnsentMessage) {
    if (!canSend) return
    setReviewStatus('')
    if (reviewInvitation) setDismissedReviewInvitation(reviewInvitation.reviewInvitationId)
    followLatest.current = true
    field.current?.focus()
    void conversation.send(message)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSend) return
    const messageText = draft.messageText.trim()
    if (!messageText) {
      setInvalid(true)
      field.current?.focus()
      return
    }
    // A message that was saved but not confirmed is sent again exactly as before.
    const reviewInvitationId = draft.requestId ? draft.reviewInvitationId : activeReviewInvitationId
    const materialSelection = draft.requestId ? draft.materialSelection
      : reviewInvitationId ? undefined : materialSelectionFor(discussion, draft.attachment, !!draft.leaveDiscussion)
    const goalId = hasHistory ? undefined : draft.goalId
    const message = { requestId: draft.requestId ?? crypto.randomUUID(), messageText, reviewInvitationId, materialSelection, ...(goalId ? { goalId } : {}) }
    conversation.saveDraft({ ...draft, ...message })
    send(message)
  }

  function finishReview(action: ReviewInvitationAnswer, restoreFocus: boolean) {
    if (action === 'accept') followLatest.current = true
    conversation.refresh()
    setReviewStatus(action === 'later' ? '一天后再提醒你。' : action === 'stop' ? '已停止主动复习提醒。' : '')
    if (restoreFocus) field.current?.focus()
  }

  function startMaterial(starter: NonNullable<ConversationSnapshot['starter']>) {
    if (!canSend) return
    const message = { requestId: crypto.randomUUID(), messageText: starter.question, materialSelection: { discussionVersion: starter.discussionVersion } }
    conversation.saveDraft(message)
    send(message)
  }

  if (conversation.deleted) return <>
    <header className="conversation-header"><h1 id={heading.id}>对话已删除</h1></header>
    <div className="conversation-body"><div className="conversation-column conversation-deleted notice">
      <p role="status">这个对话已删除，消息和回复都已清除。</p>
      <a href="#/">打开最近的对话</a>
    </div></div>
  </>

  const title = snapshot ? listing?.title ?? snapshot.title ?? '新对话' : heading.text
  // Saved memories and the suggestion setting sit above the conversation, or under the composer of an empty one.
  const conversationMemories = snapshot && <PersonalMemorySection {...memoryActions} memories={memoriesBySource.get(null) ?? []}
    suggestionsEnabled={snapshot.suggestionsEnabled} />
  const waiting = !snapshot && !loadError ? '正在读取对话…' : controls.kind === 'stop' && controls.disabled ? '正在停止回复…'
    : busy ? '这条消息结束后可以继续发送。' : null

  return (
    <ProposalsContext.Provider value={proposals}>
      <header className="conversation-header">
        <div className="conversation-title">
          <h1 id={heading.id}>{title}</h1>
          {listing?.archived && <span className="conversation-archived">已归档</span>}
          {snapshot?.title && <ConversationGoalPicker userId={userId} conversationId={snapshot.conversationId} goalId={snapshot.goalId}
            onUnauthorized={onUnauthorized} onChanged={() => { conversation.refresh(); onConversationsChanged(); void learningGoals.reload() }} />}
        </div>
        {snapshot?.title && <ConversationActions userId={userId} conversationId={snapshot.conversationId} title={title}
          pinned={!!listing?.pinned} archived={!!listing?.archived}
          onUnauthorized={onUnauthorized} onListChanged={onConversationsReplaced} onRefresh={onConversationsChanged} />}
      </header>
      <div className={hasHistory ? 'conversation-body has-history' : 'conversation-body'}>
        <section className="conversation-reading" ref={scrollPane} tabIndex={hasHistory ? 0 : undefined}
          aria-label="对话内容" onScroll={event => {
            const pane = event.currentTarget
            followLatest.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 40
          }}>
          <div className="conversation-column">
            {!hasHistory && (
              <div className="conversation-welcome">
                <h2>从一个问题开始</h2>
                <p>{snapshot?.mode === 'guided' ? '说说你想弄懂什么，一起理清目标和第一步。' : '可以直接提问，也可以贴一段原文来讨论。'}</p>
                {startingGoal && <p className="conversation-goal-note">这段对话会归入学习目标「{startingGoal.title}」。</p>}
              </div>
            )}
            {hasHistory && conversationMemories}
            <div className="conversation-log" role="log" aria-label="对话记录" aria-relevant="additions text">
              {items.map(({ turn, status, preview, progress }) => <ConversationTurnMessage key={turn.requestId} turn={turn} targeted={turn.requestId === targetTurn}
                usedMemories={turn.kind === 'user' ? (turn.memoryIds ?? []).flatMap(id => memoriesById.get(id) ?? []) : []}
                memory={turn.status === 'complete' && turn.kind === 'user' && <PersonalMemorySection {...memoryActions}
                  source={turn} memories={memoriesBySource.get(turn.requestId) ?? []}
                  candidates={candidatesBySource.get(turn.requestId) ?? []} />}
                preview={preview} status={turn.kind === 'user' && <ReplyStatus status={status} progress={progress} canSend={canSend}
                  retry={() => send({ requestId: turn.requestId, messageText: turn.messageText })} />} />)}
            </div>
          </div>
        </section>
        <div className="conversation-compose-wrap conversation-column">
          {loadError && <div className="notice notice-error">
            <p role="alert">暂时无法读取对话。请检查网络连接后重试。</p>
            <button type="button" onClick={conversation.refresh}>重新读取对话</button>
          </div>}
          {reviewInvitation && <ReviewInvitationCard key={reviewInvitation.reviewInvitationId} invitation={reviewInvitation} userId={userId}
            conversationId={conversationId} disabled={busy}
            onUnauthorized={onUnauthorized} onResult={finishReview} onStale={restoreFocus => {
              setDismissedReviewInvitation(reviewInvitation.reviewInvitationId)
              setReviewStatus('复习邀请已更新。')
              conversation.refresh()
              if (restoreFocus) field.current?.focus()
            }} />}
          <p className="review-status" role="status">{reviewStatus}</p>
          <form className="conversation-composer" onSubmit={submit}>
            <MaterialStatus attachment={draft.requestId ? undefined : draft.attachment} discussion={activeReviewInvitationId ? null : discussion}
              leaveDiscussion={!!draft.leaveDiscussion} disabled={!!activeId}
              onRemove={() => { conversation.saveDraft({ ...draft, requestId: undefined, attachment: undefined }); field.current?.focus() }}
              onLeave={() => { conversation.saveDraft({ ...draft, requestId: undefined, leaveDiscussion: true }); field.current?.focus() }}
              onContinue={() => { conversation.saveDraft({ ...draft, requestId: undefined, leaveDiscussion: undefined }); field.current?.focus() }} />
            <label htmlFor="conversation-message" className="sr-only">对话消息</label>
            <textarea ref={field} id="conversation-message" rows={2} maxLength={conversationTextLimit}
              value={activeId && draft.requestId === activeId ? '' : draft.messageText}
              placeholder={activeReviewInvitationId ? '说说你的答案…' : draft.attachment ? '问问这段原文…'
                : discussion && !draft.leaveDiscussion ? '接着问问这份材料…' : hasHistory ? '继续聊聊你的想法…' : '比如，我想学会看懂一张星图'}
              aria-invalid={invalid || undefined} aria-describedby={sendError || invalid ? 'conversation-send-error' : 'conversation-send-help'}
              readOnly={!!activeId} onChange={event => {
                conversation.saveDraft({ messageText: event.target.value, attachment: draft.attachment, leaveDiscussion: draft.leaveDiscussion, goalId: draft.goalId })
                conversation.clearSendError()
                setInvalid(false)
              }} onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                  event.preventDefault()
                  event.currentTarget.form?.requestSubmit()
                }
              }} />
            <div className="conversation-toolbar">
              <AttachMaterialDialog userId={userId} onUnauthorized={onUnauthorized} budget={materialBudget(draft.leaveDiscussion ? null : discussion)} disabled={busy || !!activeReviewInvitationId}
                inDiscussion={draft.leaveDiscussion ? [] : discussion?.sourceIds ?? []}
                onAttach={attachment => { conversation.saveDraft({ ...draft, requestId: undefined, attachment }); field.current?.focus() }} />
              {/* Like the model name in Codex, the reply mode sits in the composer; what the field waits for takes its place. */}
              <span className="composer-status">
                <span id="conversation-send-help">{waiting ?? <span className="keyboard-hint sr-only">Enter 发送，Shift + Enter 换行</span>}</span>
                {!waiting && snapshot && <span className="conversation-mode">{snapshot.mode === 'guided' ? '本地引导' : '在线模型'}</span>}
              </span>
              <SendButton controls={controls} onStop={requestId => {
                field.current?.focus()
                void conversation.stop(requestId)
              }} />
            </div>
          </form>
          {stopError && <p role="alert" className="form-error">{stopError}</p>}
          {(sendError || invalid) && <p id="conversation-send-error" role="alert" className="form-error">{invalid ? '写下一条消息再发送。' : sendError}</p>}
          {!hasHistory && snapshot?.starter && !draft.messageText && <div className="conversation-suggestions">
            <button className="suggestion-chip" type="button" disabled={!canSend} onClick={() => startMaterial(snapshot.starter!)}>
              {icons.book}聊聊《{snapshot.starter.title}》</button>
          </div>}
          {!hasHistory && conversationMemories}
        </div>
      </div>
    </ProposalsContext.Provider>
  )
}
