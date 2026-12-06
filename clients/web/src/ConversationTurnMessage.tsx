import { memo, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import Markdown from 'react-markdown'
import type { Components } from 'react-markdown'
import { conversationContentText } from '../../../src/contracts/conversation'
import type { ConversationCitation, ConversationContent, ConversationTurn, MaterialSourceView } from '../../../src/contracts/conversation'
import type { PersonalMemory } from '../../../src/contracts/personal-memory'
import { Diagram } from './Diagram'
import { EventLog } from './EventLog'
import { icons } from './icons'
import { DelegationProposalCard, GoalProgressCard, GoalProposalCard, ReviewScheduleCard } from './ProposalCards'
import { previewReplyText } from './reply-preview'
import { SourceSite } from './SourceSite'

const markdownComponents: Components = {
  h1: ({ children }) => <h2>{children}</h2>,
  h2: ({ children }) => <h3>{children}</h3>,
  h3: ({ children }) => <h4>{children}</h4>,
  h4: ({ children }) => <h5>{children}</h5>,
  h5: ({ children }) => <h6>{children}</h6>,
  img: ({ alt }) => alt ?? '',
  a: ({ href, title, children }) => href ? <a href={href} title={title}>{children}</a> : <>{children}</>,
}

function webLink(url: string) {
  if (!/^https?:\/\//i.test(url)) return undefined
  return URL.parse(url)?.href
}

const ReplyMarkdown = memo(function ReplyMarkdown({ text, streaming }: { text: string; streaming: boolean }) {
  return <div className="reply-markdown" aria-busy={streaming || undefined}>
    <Markdown skipHtml components={markdownComponents} urlTransform={webLink}>{text}</Markdown>
  </div>
})

// A turn shows the opening of each source it read; a long source says how much of it is shown.
function SourceQuotes({ sources }: { sources: MaterialSourceView[] }) {
  return <>{sources.map(source => source.deleted
    ? <p className="source-quote source-deleted" key={source.id}>这份材料已删除。</p>
    : <figure className="source-quote" key={source.id}>
    <figcaption>{source.label}{source.sourceUrl && <> · <SourceSite url={source.sourceUrl} /></>}{source.truncated && <span>（共 {source.length.toLocaleString('zh-CN')} 字，这里只显示开头）</span>}</figcaption>
    <blockquote>{source.preview}{source.truncated && '…'}</blockquote>
  </figure>)}</>
}

// What "复制" puts on the clipboard: the reply as text, without the proposals, which only make sense as buttons.
const copiedKinds = new Set(['text', 'excerpt', 'event_log', 'diagram'])
const replyText = (blocks: ConversationContent) => conversationContentText(blocks.filter(block => copiedKinds.has(block.kind)))

function ReplyActions({ text, source, learning }: { text: string | null; source?: string; learning?: ReactNode }) {
  const [copied, setCopied] = useState<'done' | 'failed' | null>(null)
  useEffect(() => {
    if (copied !== 'done') return
    const timer = setTimeout(() => setCopied(null), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  if (!text && !source && !learning) return null
  return <div className="reply-actions">
    {text && <button type="button" className="quiet reply-copy" aria-label="复制回复" title="复制回复" onClick={() => {
      // The clipboard is missing outside secure origins, such as a plain-HTTP address on a local network.
      const writing = navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error('No clipboard'))
      writing.then(() => setCopied('done'), () => setCopied('failed'))
    }}>{copied === 'done' ? icons.check : icons.copy}</button>}
    {text && <span role="status" className={copied === 'failed' ? 'reply-copy-failed' : copied ? undefined : 'sr-only'}>
      {copied === 'done' ? '已复制' : copied === 'failed' ? '无法复制，请选中文字后手动复制。' : ''}
    </span>}
    {source && <span>{source}</span>}
    {learning}
  </div>
}

export function ConversationTurnMessage({ turn, status, preview, memory, learning, hint, usedMemories = [], targeted = false }: {
  turn: ConversationTurn; status?: ReactNode; preview?: string; memory?: ReactNode; learning?: ReactNode; hint?: ReactNode
  // The turn the address names, such as a search result; it is marked and can take focus.
  targeted?: boolean
  // Memories this reply was given that the user can still see. Forgotten ones are gone from the snapshot.
  usedMemories?: PersonalMemory[]
}) {
  const explanationSource = turn.kind === 'user' ? turn.explanationSource : undefined
  const source = explanationSource && { model: '在线解释', course: '课程导读', excerpt: '原文摘录' }[explanationSource]
  const blocks = turn.kind === 'user' ? turn.replyBlocks : turn.questionBlocks
  const unavailableMessage = turn.kind === 'review_question' ? '这道复习题已不可用。' : '这部分回复已失效。'
  return <div className={targeted ? 'conversation-turn is-target' : 'conversation-turn'} id={'turn-' + turn.requestId}
    tabIndex={targeted ? -1 : undefined} aria-current={targeted ? 'location' : undefined}>
    {turn.kind === 'user' && <div className="user-message">
      <div className="user-bubble"><strong className="sr-only">你</strong><p>{turn.messageText}</p></div>
      {(turn.materialContext || memory) && <div className="user-message-tools">
        {turn.materialContext && <details className="turn-sources"><summary>查看当轮材料</summary>
          <SourceQuotes sources={turn.materialContext.sources} /></details>}
        {memory}
      </div>}
    </div>}
    <div className="agent-message">
      <strong className="sr-only">Human Epochs</strong>
      {blocks ? blocks.map(block => {
        if (block.kind === 'unavailable') return <p key={block.id}>{unavailableMessage}</p>
        if (block.kind === 'goal_proposal') return <GoalProposalCard key={block.id} block={block} requestId={turn.requestId} />
        if (block.kind === 'goal_progress_proposal') return <GoalProgressCard key={block.id} block={block} />
        if (block.kind === 'delegation_proposal') return <DelegationProposalCard key={block.id} block={block} requestId={turn.requestId} />
        if (block.kind === 'review_schedule_proposal') return <ReviewScheduleCard key={block.id} block={block} requestId={turn.requestId} />
        return <div key={block.id}>
          {block.kind === 'text' && <ReplyMarkdown text={block.text} streaming={false} />}
          {block.kind === 'event_log' && <EventLog block={block} />}
          {block.kind === 'diagram' && <Diagram block={block} />}
          <Citations citations={block.kind === 'excerpt' ? [block.source] : block.citations} />
        </div>
      }) : preview ? <ReplyMarkdown text={previewReplyText(preview)} streaming /> : status}
      {hint}
      {blocks && usedMemories.length > 0 && <details className="used-memories">
        <summary>参考了 {usedMemories.length} 条记忆</summary>
        <ul>{usedMemories.map(record => <li key={record.id}>{record.body}</li>)}</ul>
      </details>}
      {blocks && <ReplyActions text={replyText(blocks)} source={source} learning={learning} />}
    </div>
  </div>
}

function Citations({ citations }: { citations?: ConversationCitation[] }) {
  if (!citations?.length) return null
  return <div role="group" aria-label="引文">{citations.map(citation =>
    <figure className="source-quote" key={citation.sourceId + ':' + citation.quote}>
      <figcaption>{citation.label}</figcaption><blockquote>{citation.quote}</blockquote>
    </figure>
  )}</div>
}
