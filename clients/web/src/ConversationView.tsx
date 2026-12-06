import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ConversationProgress, ConversationTurn } from '../../../src/contracts/conversation'
import { ConversationTurnMessage } from './ConversationTurnMessage'
import { PersonalMemorySection } from './PersonalMemorySection'
import { ReviewInvitationCard, type ReviewInvitationAnswer } from './ReviewInvitationCard'
import { useConversationSession, type UnsentMessage } from './useConversationSession'
import { activeDiscussion } from './material-draft'
import { ConversationComposer } from './ConversationComposer'
import { ProposalsContext } from './ProposalCards'
import { useConversationProposals } from './useConversationProposals'
import { useTurnTarget } from './useTurnTarget'
import { useReadMark } from './useReadMark'
import { ConversationHeader } from './ConversationHeader'
import { ConversationDetails, isWideConversationDetails, useWideConversationDetails } from './ConversationDetails'
import { ConversationTimeline } from './ConversationTimeline'
import { ConversationGoalPicker } from './ConversationGoalPicker'
import { PracticeHint, PracticeStartButton, SchedulePracticeButton } from './LearningActions'
import { icons } from './icons'
import { conversationTurnHref } from './routes'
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
const welcomeTitle = '你想弄懂什么？'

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
  if (!props.conversationId) return <ConversationHeader headingId={props.heading.id} title={props.heading.text}
    mobileNavigation={props.mobileNavigation} />
  return <ConversationPane {...props} conversationId={props.conversationId} />
}

function ConversationPane({ userId, onUnauthorized, heading, conversationId, onConversationsChanged, onConversationsReplaced, listing,
  focusComposer, mobileNavigation }: WorkspacePageProps & { conversationId: string }) {
  const conversation = useConversationSession(userId, conversationId, onUnauthorized)
  const { snapshot, draft, latest, items, busy, canSend, activeId, hasHistory, loadError } = conversation
  useReadMark({ userId, conversationId, snapshot, onUnauthorized, onListChanged: onConversationsReplaced })
  // The sidebar shows titles and recency, which change when this conversation gains a turn.
  const turnCount = snapshot?.turns.length ?? 0
  const { proposals, learningGoals } = useConversationProposals({ userId, snapshot, turnCount, onUnauthorized, refresh: conversation.refresh })
  useEffect(() => { if (turnCount) onConversationsChanged() }, [turnCount, onConversationsChanged])
  const [reviewStatus, setReviewStatus] = useState('')
  const [dismissedReviewInvitation, setDismissedReviewInvitation] = useState<string>()
  const [atLatest, setAtLatest] = useState(true)
  const [readingFile, setReadingFile] = useState(false)
  const [startingPractice, setStartingPractice] = useState(false)
  const [preference, setPreference] = useState<'goal' | 'memory' | null>(null)
  const wideDetails = useWideConversationDetails()
  const [dockedDetails, setDockedDetails] = useState<boolean | null>(null)
  const [drawerDetails, setDrawerDetails] = useState(false)
  const detailsOpen = wideDetails ? dockedDetails ?? hasHistory : drawerDetails
  const detailsId = useId()
  const detailsToggle = useRef<HTMLButtonElement>(null)
  const attachmentToggle = useRef<HTMLButtonElement>(null)
  const readyToSend = canSend && !readingFile && !startingPractice
  const field = useRef<HTMLTextAreaElement>(null)
  const scrollPane = useRef<HTMLElement>(null)
  const followLatest = useRef(true)
  // Runs after the workspace has moved focus to the page, so the field keeps it.
  useEffect(() => { if (focusComposer) field.current?.focus() }, [focusComposer])
  useEffect(() => { if (wideDetails) setDrawerDetails(false) }, [wideDetails])

  const activeReviewInvitationId = latest?.kind === 'review_question' ? latest.reviewInvitationId : undefined
  const reviewInvitation = !loadError && !activeReviewInvitationId && snapshot?.reviewInvitation?.reviewInvitationId !== dismissedReviewInvitation
    ? snapshot?.reviewInvitation : undefined
  const memoriesBySource = useMemo(() => groupBySource(snapshot?.memories ?? []), [snapshot?.memories])
  const candidatesBySource = useMemo(() => groupBySource(snapshot?.candidates ?? []), [snapshot?.candidates])
  const discussion = useMemo(() => activeDiscussion(snapshot?.turns ?? []), [snapshot?.turns])
  const memoriesById = useMemo(() => new Map((snapshot?.memories ?? []).map(record => [record.id, record])), [snapshot?.memories])
  const memoryActions = { userId, onUnauthorized, onSaved: conversation.memorySaved, onReload: conversation.refresh }

  useLayoutEffect(() => {
    const pane = scrollPane.current
    if (pane && followLatest.current) pane.scrollTop = pane.scrollHeight
  }, [latest?.requestId, latest?.status, activeId, conversation.scrollPreview, reviewInvitation?.reviewInvitationId])

  useLayoutEffect(() => {
    const pane = scrollPane.current
    if (!pane || !hasHistory) return
    const observer = new ResizeObserver(() => {
      if (followLatest.current) pane.scrollTop = pane.scrollHeight
    })
    observer.observe(pane)
    return () => observer.disconnect()
  }, [hasHistory])

  const targetTurn = useTurnTarget(snapshot?.turns, followLatest)
  const startingGoal = draft.goalId ? learningGoals.goals?.find(goal => goal.id === draft.goalId) : undefined
  const learningSession = { userId, onUnauthorized }

  function send(message: UnsentMessage) {
    if (!readyToSend) return
    setReviewStatus('')
    if (reviewInvitation) setDismissedReviewInvitation(reviewInvitation.reviewInvitationId)
    followLatest.current = true
    setAtLatest(true)
    if (window.matchMedia('(pointer: fine)').matches) field.current?.focus()
    void conversation.send(message)
  }

  function finishReview(action: ReviewInvitationAnswer, restoreFocus: boolean) {
    if (action === 'accept') {
      followLatest.current = true
      setAtLatest(true)
    }
    conversation.refresh()
    setReviewStatus(action === 'later' ? '一天后再提醒你。' : action === 'stop' ? '已停止主动复习提醒。' : '')
    if (restoreFocus) field.current?.focus()
  }

  function openPractice(questionRequestId: string) {
    conversation.refresh()
    window.location.hash = conversationTurnHref(conversationId, questionRequestId)
  }

  function toggleDetails() {
    if (isWideConversationDetails()) setDockedDetails(open => !(open ?? hasHistory))
    else setDrawerDetails(open => !open)
  }

  function addMaterial() {
    if (!wideDetails) setDrawerDetails(false)
    requestAnimationFrame(() => {
      attachmentToggle.current?.focus()
      attachmentToggle.current?.click()
    })
  }

  if (conversation.deleted) return <>
    <ConversationHeader headingId={heading.id} title="对话已删除" mobileNavigation={mobileNavigation} />
    <div className="conversation-body"><div className="conversation-column conversation-deleted notice">
      <p role="status">这个对话已删除，消息和回复都已清除。</p>
      <a href="#/">打开最近的对话</a>
    </div></div>
  </>

  const title = listing?.title ?? snapshot?.title ?? heading.text
  const showWelcome = !hasHistory && !listing && !snapshot?.title
  const goal = learningGoals.goals?.find(item => item.id === snapshot?.goalId)
  const canChooseGoal = !!(snapshot?.goalId || learningGoals.goals?.length)
  return (
    <ProposalsContext.Provider value={proposals}>
      <ConversationHeader headingId={heading.id} title={title} welcome={showWelcome} archived={listing?.archived}
        goalTitle={goal?.title} mobileNavigation={mobileNavigation}
        actions={snapshot ? { userId, conversationId, title, saved: !!snapshot.title, pinned: !!listing?.pinned,
          archived: !!listing?.archived, onGoal: canChooseGoal ? () => setPreference('goal') : undefined,
          onMemory: () => setPreference('memory'), onUnauthorized, onListChanged: onConversationsReplaced, onRefresh: onConversationsChanged } : undefined}
        details={snapshot ? { id: detailsId, open: detailsOpen, wide: wideDetails, toggle: detailsToggle, onToggle: toggleDetails } : undefined} />
      {snapshot && <PersonalMemorySection {...memoryActions} memories={memoriesBySource.get(null) ?? []}
        suggestionsEnabled={snapshot.suggestionsEnabled} settingsOpen={preference === 'memory'} onSettingsClose={() => setPreference(null)} />}
      {snapshot && preference === 'goal' && <ConversationGoalPicker userId={userId} conversationId={snapshot.conversationId}
        goalId={snapshot.goalId} goals={learningGoals.goals ?? []} onClose={() => setPreference(null)} onUnauthorized={onUnauthorized}
        onChanged={() => { conversation.refresh(); onConversationsChanged(); void learningGoals.reload() }} />}
      <div className="conversation-stage">
        <div className="conversation-body">
          <section className="conversation-reading" ref={scrollPane} tabIndex={hasHistory ? 0 : undefined}
            aria-label="对话内容" onScroll={event => {
              const pane = event.currentTarget
              const nearBottom = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 40
              followLatest.current = nearBottom
              setAtLatest(nearBottom)
            }}>
            <div className="conversation-column">
              {showWelcome && <div className="conversation-welcome">
                <img className="conversation-welcome-mark" src="/icon.svg" alt="" width={36} height={36} />
                <h1 id={heading.id}>{welcomeTitle}</h1>
                {startingGoal && <p>学习目标 · {startingGoal.title}</p>}
              </div>}
              <div className="conversation-log" role="log" aria-label="对话记录" aria-relevant="additions text">
                {items.map(({ turn, status, preview, progress }) => <ConversationTurnMessage key={turn.requestId} turn={turn} targeted={turn.requestId === targetTurn}
                  learning={turn.kind === 'user' && ((turn.canStartPractice && snapshot?.mode !== 'guided') || turn.practiceFollowup) && <>
                    {turn.canStartPractice && snapshot?.mode !== 'guided' && <PracticeStartButton {...learningSession} conversationId={conversationId}
                      originRequestId={turn.requestId} disabled={!readyToSend || !!activeReviewInvitationId}
                      onPendingChange={setStartingPractice} onStarted={openPractice} />}
                    {turn.practiceFollowup && <SchedulePracticeButton {...learningSession} reviewInvitationId={turn.practiceFollowup.reviewInvitationId}
                      scheduled={turn.practiceFollowup.scheduled} onChange={conversation.refresh} />}
                  </>}
                  hint={turn.kind === 'review_question' && turn.hint && <PracticeHint {...learningSession} text={turn.hint.text}
                    reviewInvitationId={turn.reviewInvitationId === activeReviewInvitationId ? activeReviewInvitationId : undefined}
                    onChange={conversation.refresh} />}
                  usedMemories={turn.kind === 'user' ? (turn.memoryIds ?? []).flatMap(id => memoriesById.get(id) ?? []) : []}
                  memory={turn.status === 'complete' && turn.kind === 'user' && <PersonalMemorySection {...memoryActions}
                    source={turn} memories={memoriesBySource.get(turn.requestId) ?? []}
                    candidates={candidatesBySource.get(turn.requestId) ?? []} />}
                  preview={preview} status={turn.kind === 'user' && <ReplyStatus status={status} progress={progress} canSend={readyToSend}
                    retry={() => send({ requestId: turn.requestId, messageText: turn.messageText })} />} />)}
              </div>
            </div>
          </section>
          {hasHistory && !atLatest && !readingFile && <div className="conversation-jump-anchor">
            <button type="button" className="conversation-jump" aria-label="跳到最新消息" title="跳到最新消息" onClick={() => {
              const pane = scrollPane.current
              if (!pane) return
              pane.scrollTop = pane.scrollHeight
              followLatest.current = true
              setAtLatest(true)
              pane.focus({ preventScroll: true })
            }}>{icons.arrowDown}</button>
          </div>}
          <div className="conversation-compose-wrap conversation-column">
            {loadError && <div className="notice notice-error">
              <p role="alert">暂时无法读取对话。请检查网络连接后重试。</p>
              <button type="button" onClick={conversation.refresh}>重新读取对话</button>
            </div>}
            {reviewInvitation && <ReviewInvitationCard key={reviewInvitation.reviewInvitationId} invitation={reviewInvitation} userId={userId}
              conversationId={conversationId} disabled={!readyToSend}
              onUnauthorized={onUnauthorized} onResult={finishReview} onStale={restoreFocus => {
                setDismissedReviewInvitation(reviewInvitation.reviewInvitationId)
                setReviewStatus('复习邀请已更新。')
                conversation.refresh()
                if (restoreFocus) field.current?.focus()
              }} />}
            <p className="review-status" role="status">{reviewStatus}</p>
            <ConversationComposer session={conversation} userId={userId} field={field} discussion={discussion} reviewInvitationId={activeReviewInvitationId}
              attachmentToggle={attachmentToggle}
              readingFile={readingFile} startingPractice={startingPractice} onReadingChange={setReadingFile} onSend={send} onUnauthorized={onUnauthorized} />
          </div>
        </div>
        {snapshot && <>
          <ConversationTimeline conversationId={conversationId} turns={snapshot.turns}
            currentId={targetTurn ?? (atLatest ? latest?.requestId : undefined)} />
          <ConversationDetails id={detailsId} open={detailsOpen} wide={wideDetails} snapshot={snapshot} goalTitle={goal?.title}
            toggle={detailsToggle} onClose={() => setDrawerDetails(false)}
            onAddMaterials={!busy && !readingFile && !startingPractice && !activeReviewInvitationId ? addMaterial : undefined} />
        </>}
      </div>
    </ProposalsContext.Provider>
  )
}
