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
import { PracticeHint, SchedulePracticeButton } from './LearningActions'
import { PracticeChoices } from './PracticeChoices'
import { PracticeDialog } from './PracticeDialog'
import { usePracticeDialog } from './usePracticeDialog'
import { icons } from './icons'
import { projectPath } from './project-path'
import type { WorkspacePageProps } from './workspace-pages'
import { Button, Link } from './ui/controls'
import { Box, Heading, Image, Inline, Paragraph, Section } from './ui/elements'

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
  return <Box className="turn-status" data-status={status}>
    <Inline>{messages[status]}</Inline>
    {status === 'retryable' && <Button type="button" disabled={!canSend} onClick={retry}>重试回复</Button>}
  </Box>
}

export function ConversationView(props: WorkspacePageProps) {
  // The workspace replaces "#/" with a conversation address, so this state lasts only a moment.
  if (!props.conversationId) return <ConversationHeader headingId={props.heading.id} title={props.heading.text}
    mobileNavigation={props.mobileNavigation} />
  return <ConversationPane {...props} conversationId={props.conversationId} />
}

function ConversationPane({ userId, onUnauthorized, heading, conversationId, onConversationsChanged, onConversationsReplaced, listing,
  focusComposer, mobileNavigation, projectLocations, startingLocationId, onChooseLocation, onMoveConversation, onShowLocation,
  onConversationLocationRead }: WorkspacePageProps & { conversationId: string }) {
  const conversation = useConversationSession(userId, conversationId, onUnauthorized, startingLocationId)
  const { snapshot, latest, items, busy, canSend, activeId, hasHistory, loadError } = conversation
  const savedLocation = snapshot?.title ? snapshot.locationId : undefined
  const locationId = listing ? listing.locationId : savedLocation ?? null
  const locationExists = !locationId || projectLocations.some(location => location.id === locationId)
  useEffect(() => {
    if (savedLocation !== undefined) onConversationLocationRead(conversationId, savedLocation)
  }, [conversationId, savedLocation, onConversationLocationRead])
  useEffect(() => {
    if (!locationExists) conversation.refresh()
  }, [locationExists, conversation.refresh])
  useReadMark({ userId, conversationId, snapshot, onUnauthorized, onListChanged: onConversationsReplaced })
  // The sidebar shows titles and recency, which change when this conversation gains a turn.
  const turnCount = snapshot?.turns.length ?? 0
  const { proposals, learningGoals } = useConversationProposals({ userId, snapshot, turnCount, onUnauthorized, refresh: conversation.refresh })
  useEffect(() => { if (turnCount) onConversationsChanged() }, [turnCount, onConversationsChanged])
  const [reviewStatus, setReviewStatus] = useState('')
  const [dismissedReviewInvitation, setDismissedReviewInvitation] = useState<string>()
  const [atLatest, setAtLatest] = useState(true)
  const [readingFile, setReadingFile] = useState(false)
  const [preference, setPreference] = useState<'goal' | 'memory' | null>(null)
  const wideDetails = useWideConversationDetails()
  const [dockedDetails, setDockedDetails] = useState<boolean | null>(null)
  const [drawerDetails, setDrawerDetails] = useState(false)
  const detailsOpen = wideDetails ? dockedDetails ?? hasHistory : drawerDetails
  const detailsId = useId()
  const detailsToggle = useRef<HTMLButtonElement>(null)
  const attachmentToggle = useRef<HTMLButtonElement>(null)
  const practice = usePracticeDialog(userId, conversationId, conversation, readingFile, onUnauthorized)
  const startingPractice = practice.generating
  const readyToSend = canSend && !readingFile && !startingPractice
  const field = useRef<HTMLTextAreaElement>(null)
  const scrollPane = useRef<HTMLElement>(null)
  const followLatest = useRef(true)
  // Runs after the workspace has moved focus to the page, so the field keeps it.
  useEffect(() => { if (focusComposer) field.current?.focus() }, [focusComposer])
  useEffect(() => { if (wideDetails) setDrawerDetails(false) }, [wideDetails])

  const activeQuestion = latest?.kind === 'review_question' && latest.reviewInvitationId ? latest : undefined
  const activeReviewInvitationId = activeQuestion?.practice ? undefined : activeQuestion?.reviewInvitationId
  const composer = activeQuestion?.practice ? { ...conversation, draft: conversation.messageDraft, saveDraft: conversation.saveMessageDraft } : conversation
  const { draft } = composer
  const practiceAnswered = new Set(items.flatMap(({ turn, status }) =>
    turn.kind === 'user' && status === 'complete' && turn.practiceAnswerTo ? [turn.practiceAnswerTo] : []))
  const currentPracticeQuestionId = activeQuestion?.requestId ?? (latest?.kind === 'user'
    && (latest.status === 'pending' || latest.status === 'retryable') ? latest.practiceAnswerTo : undefined)
  const reviewInvitation = !loadError && !activeQuestion && snapshot?.reviewInvitation?.reviewInvitationId !== dismissedReviewInvitation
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

  function practiceReturnFocus() {
    const trigger = practice.opener.current
    if (trigger?.isConnected && !trigger.matches(':disabled,[aria-disabled="true"]')) return trigger
    for (const requestId of [practice.feedback?.requestId, practice.question?.requestId]) {
      const entry = requestId && document.getElementById('practice-open-' + requestId)
      if (entry) return entry
    }
    return field.current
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
    <Box className="conversation-body"><Box className="conversation-column conversation-deleted notice">
      <Paragraph role="status">这个对话已删除，消息和回复都已清除。</Paragraph>
      <Link href="#/">打开最近的对话</Link>
    </Box></Box>
  </>

  const title = listing?.title ?? snapshot?.title ?? heading.text
  const showWelcome = !hasHistory && !listing && !snapshot?.title
  const goal = learningGoals.goals?.find(item => item.id === snapshot?.goalId)
  const canChooseGoal = !!(snapshot?.goalId || learningGoals.goals?.length)
  const locationPath = projectPath(projectLocations, showWelcome ? draft.locationId ?? null : locationId).map(location => location.name).join(' / ')

  function chooseDraftLocation() {
    onChooseLocation(draft.locationId ?? null, async destination => {
      conversation.saveDraft(current => ({ ...current, locationId: destination ?? undefined }))
      conversation.clearSendError()
      return null
    })
  }

  return (
    <ProposalsContext.Provider value={proposals}>
      <ConversationHeader headingId={heading.id} title={title} welcome={showWelcome} archived={listing?.archived}
        goalTitle={goal?.title} mobileNavigation={mobileNavigation}
        project={!showWelcome && locationId && locationPath ? { path: locationPath, onShowLocation: () => onShowLocation(locationId) } : undefined}
        actions={snapshot ? { userId, conversationId, title, saved: !!snapshot.title, pinned: !!listing?.pinned,
          archived: !!listing?.archived, onGoal: canChooseGoal ? () => setPreference('goal') : undefined,
          onMove: () => onMoveConversation({ conversationId, locationId }, conversation.refresh),
          onMemory: () => setPreference('memory'), onUnauthorized, onListChanged: onConversationsReplaced, onRefresh: onConversationsChanged } : undefined}
        details={snapshot ? { id: detailsId, open: detailsOpen, wide: wideDetails, toggle: detailsToggle, onToggle: toggleDetails } : undefined} />
      {snapshot && <PersonalMemorySection {...memoryActions} memories={memoriesBySource.get(null) ?? []}
        suggestionsEnabled={snapshot.suggestionsEnabled} settingsOpen={preference === 'memory'} onSettingsClose={() => setPreference(null)} />}
      {snapshot && preference === 'goal' && <ConversationGoalPicker userId={userId} conversationId={snapshot.conversationId}
        goalId={snapshot.goalId} goals={learningGoals.goals ?? []} onClose={() => setPreference(null)} onUnauthorized={onUnauthorized}
        onChanged={() => { conversation.refresh(); onConversationsChanged(); void learningGoals.reload() }} />}
      <Box className="conversation-stage">
        <Box className="conversation-body">
          <Section className="conversation-reading" ref={scrollPane} tabIndex={hasHistory ? 0 : undefined}
            aria-label="对话内容" onScroll={event => {
              const pane = event.currentTarget
              const nearBottom = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 40
              followLatest.current = nearBottom
              setAtLatest(nearBottom)
            }}>
            <Box className="conversation-column">
              {showWelcome && <Box className="conversation-welcome">
                <Image className="conversation-welcome-mark" src="/icon.svg" alt="" width={36} height={36} />
                <Heading level={1} id={heading.id}>{welcomeTitle}</Heading>
                {startingGoal && <Paragraph>学习目标 · {startingGoal.title}</Paragraph>}
                {draft.locationId && <Button type="button" className="quiet conversation-draft-location" aria-haspopup="dialog"
                  aria-label={locationPath ? `更改对话位置，当前位置 ${locationPath}` : undefined}
                  disabled={busy} onClick={chooseDraftLocation}>{locationPath || '选择对话位置'}</Button>}
              </Box>}
              <Box className="conversation-log" role="log" aria-label="对话记录" aria-relevant="additions text">
                {items.map(({ turn, status, preview, progress }) => <ConversationTurnMessage key={turn.requestId} turn={turn} targeted={turn.requestId === targetTurn}
                  learning={<>
                    {turn.kind === 'user' && turn.canStartPractice && snapshot?.mode === 'model' &&
                      <Button type="button" className="quiet" aria-haspopup="dialog" disabled={!readyToSend || !!activeQuestion}
                        onClick={event => practice.start(turn.requestId, event.currentTarget)}>练一题</Button>}
                    {turn.kind === 'review_question' && turn.practice && !practiceAnswered.has(turn.requestId) &&
                      <Button type="button" id={'practice-open-' + turn.requestId} className="quiet" aria-haspopup="dialog" disabled={startingPractice}
                        onClick={event => practice.openQuestion(turn.requestId, event.currentTarget)}>
                        {turn.requestId === currentPracticeQuestionId ? '继续练习' : '查看练习'}
                      </Button>}
                    {turn.kind === 'user' && turn.practiceAnswerTo &&
                      <Button type="button" id={'practice-open-' + turn.requestId} className="quiet" aria-haspopup="dialog" disabled={startingPractice}
                        onClick={event => { if (turn.practiceAnswerTo) practice.openQuestion(turn.practiceAnswerTo, event.currentTarget) }}>
                        {turn.status === 'complete' ? '查看练习' : '继续练习'}
                      </Button>}
                  </>}
                  practiceChoices={turn.kind === 'review_question' && turn.practice && 'options' in turn.practice &&
                    <PracticeChoices question={turn.practice} />}
                  hint={turn.kind === 'review_question' && !turn.practice && turn.hint && <PracticeHint {...learningSession} text={turn.hint.text}
                    reviewInvitationId={turn.reviewInvitationId === activeReviewInvitationId ? activeReviewInvitationId : undefined}
                    disabled={!readyToSend} onChange={conversation.refresh} />}
                  usedMemories={turn.kind === 'user' ? (turn.memoryIds ?? []).flatMap(id => memoriesById.get(id) ?? []) : []}
                  memory={turn.status === 'complete' && turn.kind === 'user' && <PersonalMemorySection {...memoryActions}
                    source={turn} memories={memoriesBySource.get(turn.requestId) ?? []}
                    candidates={candidatesBySource.get(turn.requestId) ?? []} />}
                  preview={preview} status={turn.kind === 'user' && !turn.practiceAnswerTo && <ReplyStatus status={status} progress={progress} canSend={readyToSend}
                    retry={() => send({ requestId: turn.requestId, messageText: turn.practiceChoiceText ?? turn.messageText })} />} />)}
              </Box>
            </Box>
          </Section>
          {hasHistory && !atLatest && !readingFile && <Box className="conversation-jump-anchor">
            <Button type="button" className="conversation-jump" aria-label="跳到最新消息" title="跳到最新消息" onClick={() => {
              const pane = scrollPane.current
              if (!pane) return
              pane.scrollTop = pane.scrollHeight
              followLatest.current = true
              setAtLatest(true)
              pane.focus({ preventScroll: true })
            }}>{icons.arrowDown}</Button>
          </Box>}
          <Box className="conversation-compose-wrap conversation-column">
            {loadError && <Box className="notice notice-error">
              <Paragraph role="alert">暂时无法读取对话。请检查网络连接后重试。</Paragraph>
              <Button type="button" onClick={conversation.refresh}>重新读取对话</Button>
            </Box>}
            {reviewInvitation && <ReviewInvitationCard key={reviewInvitation.reviewInvitationId} invitation={reviewInvitation} userId={userId}
              conversationId={conversationId} locationId={showWelcome ? draft.locationId : undefined} disabled={!readyToSend}
              onUnauthorized={onUnauthorized} onResult={finishReview} onStale={restoreFocus => {
                setDismissedReviewInvitation(reviewInvitation.reviewInvitationId)
                setReviewStatus('复习邀请已更新。')
                conversation.refresh()
                if (restoreFocus) field.current?.focus()
              }} />}
            <Paragraph className="review-status" role="status">{reviewStatus}</Paragraph>
            <ConversationComposer session={composer} userId={userId} field={field} discussion={discussion} reviewInvitationId={activeReviewInvitationId}
              attachmentToggle={attachmentToggle}
              readingFile={readingFile} startingPractice={startingPractice} onReadingChange={setReadingFile} onSend={send} onUnauthorized={onUnauthorized} />
          </Box>
        </Box>
        {snapshot && <>
          <ConversationTimeline conversationId={conversationId} turns={snapshot.turns}
            currentId={targetTurn ?? (atLatest ? latest?.requestId : undefined)} />
          <ConversationDetails id={detailsId} open={detailsOpen} wide={wideDetails} snapshot={snapshot} goalTitle={goal?.title}
            toggle={detailsToggle} onClose={() => setDrawerDetails(false)} onOpenPractice={practice.openQuestion}
            onAddMaterials={!busy && !readingFile && !startingPractice && !activeReviewInvitationId ? addMaterial : undefined} />
        </>}
      </Box>
      {practice.open && <PracticeDialog question={practice.question} feedback={practice.feedback} draft={practice.draft}
        answerable={practice.answerable} busy={practice.busy} loading={practice.loading} error={practice.error}
        onDraftChange={practice.changeDraft} onSubmit={practice.submit} onRetry={practice.retry} onStop={practice.stop}
        onNext={practice.next} onClose={practice.close} finalFocus={practiceReturnFocus}
        hint={practice.question?.hint && <PracticeHint {...learningSession} text={practice.question.hint.text}
          reviewInvitationId={practice.answerable ? practice.question.reviewInvitationId : undefined}
          disabled={practice.busy} onChange={conversation.refresh} />}
        schedule={practice.feedback?.practiceFollowup && <SchedulePracticeButton {...learningSession}
          reviewInvitationId={practice.feedback.practiceFollowup.reviewInvitationId}
          scheduled={practice.feedback.practiceFollowup.scheduled} onChange={conversation.refresh} />} />}
    </ProposalsContext.Provider>
  )
}
