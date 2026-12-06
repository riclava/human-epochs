import { useEffect, useState } from 'react'
import type { ComponentProps, ReactNode, RefObject } from 'react'
import { ConversationActions } from './ConversationActions'
import { icons } from './icons'
import { conversationHref } from './routes'

interface ConversationHeaderProps {
  headingId: string
  title: string
  welcome?: boolean
  archived?: boolean
  goalTitle?: string
  mobileNavigation?: ReactNode
  actions?: ComponentProps<typeof ConversationActions>
  details?: { id: string; open: boolean; wide: boolean; toggle: RefObject<HTMLButtonElement | null>; onToggle: () => void }
}

export function ConversationHeader({ headingId, title, welcome, archived, goalTitle, mobileNavigation, actions, details }: ConversationHeaderProps) {
  const [copyStatus, setCopyStatus] = useState('')
  useEffect(() => {
    if (!copyStatus) return
    const timeout = setTimeout(() => setCopyStatus(''), 3000)
    return () => clearTimeout(timeout)
  }, [copyStatus])

  async function copyLink() {
    if (!actions) return
    const { origin, pathname } = window.location
    try {
      await navigator.clipboard.writeText(origin + pathname + conversationHref(actions.conversationId))
      setCopyStatus('已复制对话链接')
    } catch {
      setCopyStatus('无法复制，请从地址栏复制链接。')
    }
  }

  return <header className={welcome ? 'conversation-header is-welcome' : 'conversation-header'}>
    {mobileNavigation}
    <div className="conversation-title">
      {!welcome && <div className="conversation-title-line">
        {!mobileNavigation && icons.folder}
        <h1 id={headingId} title={title}>{title}</h1>
      </div>}
      {(archived || goalTitle) && <div className="conversation-title-meta">
        {archived && <span className="conversation-archived">已归档</span>}
        {goalTitle && <p className="conversation-goal-label" title={goalTitle}>学习目标 · {goalTitle}</p>}
      </div>}
    </div>
    {(actions || details) && <div className="conversation-header-tools">
      {actions && <ConversationActions {...actions} onCopyLink={mobileNavigation ? () => void copyLink() : undefined} />}
      {actions?.saved && !mobileNavigation && <button type="button" className="conversation-header-button quiet"
        aria-label="复制对话链接" title="复制对话链接" onClick={() => void copyLink()}>{icons.share}</button>}
      {details && <button type="button" ref={details.toggle} className="conversation-header-button quiet" aria-label="对话详情"
        aria-expanded={details.open} aria-controls={details.id} aria-haspopup={details.wide ? undefined : 'dialog'}
        title={details.open ? '收起对话详情' : '查看对话详情'} onClick={details.onToggle}>{icons.details}</button>}
      <p className={copyStatus ? 'conversation-header-status' : 'sr-only'} role="status">{copyStatus}</p>
    </div>}
  </header>
}
