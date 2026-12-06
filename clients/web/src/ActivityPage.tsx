import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { ActivityConversationTurn, ActivityView } from '../../../src/contracts/activity'
import { conversationTextLimit } from '../../../src/contracts/conversation'
import { HttpError, request } from './api'
import { sendCommand, useCommandIds } from './objects-client'
import { activityRoute, libraryHref } from './routes'
import { useHash } from './use-hash'
import type { WorkspacePageProps } from './workspace-pages'

type Snapshot = { activity: ActivityView; turns: ActivityConversationTurn[] }
const offline = '暂时无法完成操作。请检查网络连接后重试。'

async function problemOf(error: unknown) {
  if (error instanceof HttpError && error.response) {
    const body = await error.response.json().catch(() => null) as { message?: string } | null
    if (body?.message) return body.message
  }
  return offline
}

// One activity: what to do, the material, the hints claimed so far and its own questions.
export function ActivityPage({ userId, onUnauthorized, heading }: WorkspacePageProps) {
  const activityId = activityRoute(useHash())
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [missing, setMissing] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [text, setText] = useState('')
  const commandIds = useCommandIds()
  // A message keeps its request ID until it gets an answer, so resending it after a lost answer is not a second message.
  const sending = useRef<{ text: string; requestId: string } | null>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!activityId) return
    try {
      const response = await request(`/activities/${activityId}/conversation`, { headers: { 'X-User-Id': userId }, signal })
      setSnapshot(await response.json() as Snapshot)
      setLoadError(false)
    } catch (error) {
      if (signal?.aborted) return
      if (error instanceof HttpError && error.status === 401) onUnauthorized()
      else if (error instanceof HttpError && error.status === 404) setMissing(true)
      else setLoadError(true)
    }
  }, [activityId, userId, onUnauthorized])
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  async function claimHint() {
    if (!snapshot || busy) return
    const command = { operation: 'request_hint', activityId: snapshot.activity.activityId, expectedRevision: snapshot.activity.revision } as const
    const taken = commandIds.take(command)
    setBusy(true)
    setFailure('')
    try {
      await sendCommand('activity', userId, { ...command, commandId: taken.id })
      taken.settle()
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) { onUnauthorized(); return }
      if (error instanceof HttpError) taken.settle()
      setFailure(await problemOf(error))
    } finally {
      setBusy(false)
    }
    await load()
  }

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const messageText = text.trim()
    if (!snapshot || busy || !messageText) return
    if (sending.current?.text !== messageText) sending.current = { text: messageText, requestId: crypto.randomUUID() }
    setBusy(true)
    setFailure('')
    try {
      const response = await request(`/activities/${snapshot.activity.activityId}/conversation`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
        body: JSON.stringify({ requestId: sending.current.requestId, expectedRevision: snapshot.activity.revision, messageText }),
      })
      await response.json()
      sending.current = null
      setText('')
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) { onUnauthorized(); return }
      if (error instanceof HttpError) sending.current = null
      setFailure(await problemOf(error))
    } finally {
      setBusy(false)
    }
    await load()
  }

  if (missing || !activityId) return <div className="page-content">
    <header className="page-heading"><h1 id={heading.id}>找不到这项活动</h1></header>
    <p className="empty-state">它可能已经随账号数据一起删除了。<a href={libraryHref('activities')}>查看全部活动</a></p>
  </div>
  if (!snapshot) return <div className="page-content">
    <header className="page-heading"><h1 id={heading.id}>{heading.text}</h1></header>
    {loadError ? <div className="notice notice-error">
      <p role="alert">暂时无法读取这项活动。请检查网络连接后重试。</p>
      <button type="button" onClick={() => void load()}>重新读取</button>
    </div> : <p className="empty-state" role="status">正在读取活动…</p>}
  </div>
  const { activity, turns } = snapshot
  const canClaim = activity.allowedActions.includes('requestHint')
  return <div className="page-content activity-page">
    <header className="page-heading">
      <p className="page-eyebrow"><a href={libraryHref('activities')}>活动</a></p>
      <h1 id={heading.id}>{activity.title}</h1>
      <p>{activity.goal}</p>
    </header>
    {failure && <p role="alert" className="form-error">{failure}</p>}
    <section className="object-group" aria-labelledby="activity-prompt">
      <h2 id="activity-prompt">要做什么</h2>
      <p className="activity-prompt">{activity.prompt}</p>
      {activity.materials.map(material => <figure key={material.id} className="source-quote">
        <figcaption>{material.label}</figcaption>
        <blockquote>{material.text}</blockquote>
      </figure>)}
    </section>
    <section className="object-group" aria-labelledby="activity-hints">
      <h2 id="activity-hints">提示</h2>
      {activity.claimedHints.length
        ? <ol className="activity-hints">{activity.claimedHints.map(hint => <li key={hint}>{hint}</li>)}</ol>
        : <p className="object-detail">还没有领取提示。卡住时再领，每次一条。</p>}
      {canClaim ? <button type="button" disabled={busy} onClick={() => void claimHint()}>{busy ? '正在领取…' : '领取一条提示'}</button>
        : <p className="object-detail">这项活动的提示已全部领取。</p>}
    </section>
    <section className="object-group" aria-labelledby="activity-questions">
      <h2 id="activity-questions">提问</h2>
      {turns.length > 0 && <ol className="activity-turns" aria-label="活动内问答">{turns.map(turn => <li key={turn.requestId}>
        <p className="user-bubble">{turn.messageText}</p>
        {turn.replyText && <p className={turn.status === 'conflict' ? 'form-error' : 'activity-reply'}>{turn.replyText}</p>}
      </li>)}</ol>}
      <form className="conversation-composer activity-composer" onSubmit={event => void ask(event)} aria-busy={busy}>
        <label className="sr-only" htmlFor="activity-message">活动消息</label>
        <textarea id="activity-message" value={text} maxLength={conversationTextLimit} rows={2} placeholder="比如：这道题的目标是什么？"
          aria-describedby="activity-send-help" onChange={event => setText(event.target.value)} onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }
          }} />
        <div className="conversation-toolbar">
          <span className="composer-status"><span id="activity-send-help" className="keyboard-hint sr-only">Enter 发送，Shift + Enter 换行</span></span>
          <button type="submit" className="primary send-message" disabled={busy || !text.trim()} aria-label="发送活动消息">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
          </button>
        </div>
      </form>
    </section>
  </div>
}
