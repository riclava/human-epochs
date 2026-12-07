import { useCallback, useEffect, useState } from 'react'
import type { TodayGoal, TodayPending, TodayView as Today } from '../../../src/contracts/today'
import { HttpError, request } from './api'
import { startConversationDraft } from './conversation-draft'
import { StartReviewButton } from './LearningActions'
import { conversationHref, conversationTurnHref, libraryHref } from './routes'
import type { WorkspacePageProps } from './workspace-pages'
import { Button, Link } from './ui/controls'
import { Box, Header, Heading, Inline, ListItem, Paragraph, Section, UnorderedList } from './ui/elements'
import './today.css'

const resultText = { recalled: '独立答出', partial: '部分答出', forgotten: '没想起来' }
const pendingLabel: Record<TodayPending['kind'], string> = { goal_proposal: '目标提议', goal_progress: '进展提议', memory_candidate: '记忆提议' }
const continueIcon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"
  strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>

function GoalRow({ goal, userId }: { goal: TodayGoal; userId: string }) {
  const facts = [goal.dueReviews > 0 && `${goal.dueReviews} 个复习已到期`, goal.latestResult && `最近一次复习：${resultText[goal.latestResult]}`].filter(Boolean)
  // A goal without conversations starts a new one that belongs to it from the first message.
  function startNew() {
    const conversationId = crypto.randomUUID()
    startConversationDraft(userId, conversationId, { goalId: goal.id })
    window.location.hash = conversationHref(conversationId)
  }
  return <ListItem className="today-row">
    <Box className="today-row-main">
      <Heading level={3} className="today-title">{goal.title}</Heading>
      <Paragraph className={goal.progress ? 'today-progress' : 'today-meta'}>{goal.progress || '还没有写下进展。'}</Paragraph>
      {facts.length > 0 && <Paragraph className="today-meta">{facts.join(' · ')}</Paragraph>}
    </Box>
    {goal.conversationId
      ? <Link className="button-link" href={conversationHref(goal.conversationId)} aria-label={`接着学：${goal.title}`}>接着学</Link>
      : <Button type="button" onClick={startNew} aria-label={`开始学：${goal.title}`}>开始学</Button>}
  </ListItem>
}

export function TodayView({ userId, onUnauthorized, heading }: WorkspacePageProps) {
  const [today, setToday] = useState<Today | null>(null)
  const [loadError, setLoadError] = useState(false)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await request('/today', { headers: { 'X-User-Id': userId }, signal })
      setToday(await response.json() as Today)
      setLoadError(false)
    } catch (error) {
      if (signal?.aborted) return
      if (error instanceof HttpError && error.status === 401) onUnauthorized()
      else setLoadError(true)
    }
  }, [userId, onUnauthorized])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  return <Box className="page-content today-page">
    <Header className="page-heading">
      <Heading level={1} id={heading.id} tabIndex={-1}>{heading.text}</Heading>
    </Header>
    {loadError && <Box className="notice notice-error">
      <Paragraph role="alert">暂时无法读取今天的安排。请检查网络连接后重试。</Paragraph>
      <Button type="button" onClick={() => void load()}>重新读取</Button>
    </Box>}
    {!loadError && !today && <Paragraph role="status" className="empty-state">正在读取今天的安排…</Paragraph>}
    {today && <>
      {today.review && <Section className="today-section today-review" aria-labelledby="today-review">
        <Heading level={2} id="today-review">复习到期</Heading>
        <Box className="today-row">
          <Box className="today-row-main">
            <Paragraph className="today-title">{today.review.topic}</Paragraph>
            <Paragraph className="today-meta">{today.review.sourceLabel} · {today.review.conversationTitle}</Paragraph>
          </Box>
          <StartReviewButton userId={userId} onUnauthorized={onUnauthorized} conversationId={today.review.conversationId}
            reviewInvitationId={today.review.reviewInvitationId} topic={today.review.topic} primary />
        </Box>
      </Section>}
      <Section className="today-section" aria-labelledby="today-goals">
        <Heading level={2} id="today-goals">进行中的目标</Heading>
        {today.goals.length
          ? <UnorderedList className="today-list">{today.goals.map(goal => <GoalRow key={goal.id} goal={goal} userId={userId} />)}</UnorderedList>
          : <Paragraph className="today-empty">还没有进行中的目标。<Link href={libraryHref('goals')}>添加学习目标</Link></Paragraph>}
      </Section>
      {today.pending.length > 0 && <Section className="today-section" aria-labelledby="today-pending">
        <Heading level={2} id="today-pending">待确认</Heading>
        <UnorderedList className="today-list">{today.pending.map(item => <ListItem key={item.kind + item.requestId}>
          <Link className="today-item-link" href={conversationTurnHref(item.conversationId, item.requestId)}>
            <Inline className="today-item-copy"><Inline className="today-item-title">{item.text}</Inline>
              <Inline className="today-meta">{pendingLabel[item.kind]}</Inline></Inline>{continueIcon}
          </Link>
        </ListItem>)}</UnorderedList>
      </Section>}
    </>}
  </Box>
}
