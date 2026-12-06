import { useCallback, useEffect, useState } from 'react'
import type { TodayGoal, TodayPending, TodayView as Today } from '../../../src/contracts/today'
import { HttpError, request } from './api'
import { startConversationDraft } from './conversation-draft'
import { StartReviewButton } from './LearningActions'
import { conversationHref, conversationTurnHref, libraryHref } from './routes'
import type { WorkspacePageProps } from './workspace-pages'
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
  return <li className="today-row">
    <div className="today-row-main">
      <h3 className="today-title">{goal.title}</h3>
      <p className={goal.progress ? 'today-progress' : 'today-meta'}>{goal.progress || '还没有写下进展。'}</p>
      {facts.length > 0 && <p className="today-meta">{facts.join(' · ')}</p>}
    </div>
    {goal.conversationId
      ? <a className="button-link" href={conversationHref(goal.conversationId)} aria-label={`接着学：${goal.title}`}>接着学</a>
      : <button type="button" onClick={startNew} aria-label={`开始学：${goal.title}`}>开始学</button>}
  </li>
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

  return <div className="page-content today-page">
    <header className="page-heading">
      <h1 id={heading.id} tabIndex={-1}>{heading.text}</h1>
    </header>
    {loadError && <div className="notice notice-error">
      <p role="alert">暂时无法读取今天的安排。请检查网络连接后重试。</p>
      <button type="button" onClick={() => void load()}>重新读取</button>
    </div>}
    {!loadError && !today && <p role="status" className="empty-state">正在读取今天的安排…</p>}
    {today && <>
      {today.review && <section className="today-section today-review" aria-labelledby="today-review">
        <h2 id="today-review">复习到期</h2>
        <div className="today-row">
          <div className="today-row-main">
            <p className="today-title">{today.review.topic}</p>
            <p className="today-meta">{today.review.sourceLabel} · {today.review.conversationTitle}</p>
          </div>
          <StartReviewButton userId={userId} onUnauthorized={onUnauthorized} conversationId={today.review.conversationId}
            reviewInvitationId={today.review.reviewInvitationId} topic={today.review.topic} primary />
        </div>
      </section>}
      <section className="today-section" aria-labelledby="today-goals">
        <h2 id="today-goals">进行中的目标</h2>
        {today.goals.length
          ? <ul className="today-list">{today.goals.map(goal => <GoalRow key={goal.id} goal={goal} userId={userId} />)}</ul>
          : <p className="today-empty">还没有进行中的目标。<a href={libraryHref('goals')}>添加学习目标</a></p>}
      </section>
      {today.pending.length > 0 && <section className="today-section" aria-labelledby="today-pending">
        <h2 id="today-pending">待确认</h2>
        <ul className="today-list">{today.pending.map(item => <li key={item.kind + item.requestId}>
          <a className="today-item-link" href={conversationTurnHref(item.conversationId, item.requestId)}>
            <span className="today-item-copy"><span className="today-item-title">{item.text}</span>
              <span className="today-meta">{pendingLabel[item.kind]}</span></span>{continueIcon}
          </a>
        </li>)}</ul>
      </section>}
    </>}
  </div>
}
