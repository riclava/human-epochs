import { useEffect, useState } from 'react'
import type { ComponentProps, ReactNode, RefObject } from 'react'
import { ConversationActions } from './ConversationActions'
import { icons } from './icons'
import { conversationHref } from './routes'
import { Button } from './ui/controls'
import { Box, Header, Heading, Inline, Paragraph } from './ui/elements'

interface ConversationHeaderProps {
  headingId: string
  title: string
  welcome?: boolean
  archived?: boolean
  goalTitle?: string
  project?: { path: string; onShowLocation: () => void }
  mobileNavigation?: ReactNode
  actions?: ComponentProps<typeof ConversationActions>
  details?: { id: string; open: boolean; wide: boolean; toggle: RefObject<HTMLButtonElement | null>; onToggle: () => void }
}

export function ConversationHeader({ headingId, title, welcome, archived, goalTitle, project, mobileNavigation, actions, details }: ConversationHeaderProps) {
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

  return <Header className={welcome ? 'conversation-header is-welcome' : 'conversation-header'}>
    {mobileNavigation}
    <Box className="conversation-title">
      {!welcome && <Box className="conversation-title-line">
        {!mobileNavigation && icons.folder}
        <Heading level={1} id={headingId} title={title}>{title}</Heading>
      </Box>}
      {(archived || goalTitle || project) && <Box className="conversation-title-meta">
        {archived && <Inline className="conversation-archived">已归档</Inline>}
        {project && <Button type="button" className="quiet conversation-project-label"
          title={`在对话列表中查看 ${project.path}`} onClick={project.onShowLocation}><Inline>{project.path}</Inline></Button>}
        {goalTitle && <Paragraph className="conversation-goal-label" title={goalTitle}>学习目标 · {goalTitle}</Paragraph>}
      </Box>}
    </Box>
    {(actions || details) && <Box className="conversation-header-tools">
      {actions && <ConversationActions {...actions} onCopyLink={mobileNavigation ? () => void copyLink() : undefined} />}
      {actions?.saved && !mobileNavigation && <Button type="button" className="conversation-header-button quiet"
        aria-label="复制对话链接" title="复制对话链接" onClick={() => void copyLink()}>{icons.share}</Button>}
      {details && <Button type="button" ref={details.toggle} className="conversation-header-button quiet" aria-label="对话详情"
        aria-expanded={details.open} aria-controls={details.id} aria-haspopup={details.wide ? undefined : 'dialog'}
        title={details.open ? '收起对话详情' : '查看对话详情'} onClick={details.onToggle}>{icons.details}</Button>}
      <Paragraph className={copyStatus ? 'conversation-header-status' : 'sr-only'} role="status">{copyStatus}</Paragraph>
    </Box>}
  </Header>
}
