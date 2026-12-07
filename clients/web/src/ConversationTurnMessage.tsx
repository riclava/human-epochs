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
import { GoalProgressCard, GoalProposalCard, ReviewScheduleCard } from './ProposalCards'
import { previewReplyText } from './reply-preview'
import { SourceSite } from './SourceSite'
import { Button, Details, Link, Summary } from './ui/controls'
import { Box, Figure, FigureCaption, Heading, Inline, ListItem, Paragraph, Quote, Strong, UnorderedList } from './ui/elements'

const markdownComponents: Components = {
  h1: ({ children }) => <Heading level={2}>{children}</Heading>,
  h2: ({ children }) => <Heading level={3}>{children}</Heading>,
  h3: ({ children }) => <Heading level={4}>{children}</Heading>,
  h4: ({ children }) => <Heading level={5}>{children}</Heading>,
  h5: ({ children }) => <Heading level={6}>{children}</Heading>,
  img: ({ alt }) => alt ?? '',
  a: ({ href, title, children }) => href ? <Link href={href} title={title}>{children}</Link> : <>{children}</>,
}

function webLink(url: string) {
  if (!/^https?:\/\//i.test(url)) return undefined
  return URL.parse(url)?.href
}

const ReplyMarkdown = memo(function ReplyMarkdown({ text, streaming }: { text: string; streaming: boolean }) {
  return <Box className="reply-markdown" aria-busy={streaming || undefined}>
    <Markdown skipHtml components={markdownComponents} urlTransform={webLink}>{text}</Markdown>
  </Box>
})

// A turn shows the opening of each source it read; a long source says how much of it is shown.
function SourceQuotes({ sources }: { sources: MaterialSourceView[] }) {
  return <>{sources.map(source => source.deleted
    ? <Paragraph className="source-quote source-deleted" key={source.id}>这份材料已删除。</Paragraph>
    : <Figure className="source-quote" key={source.id}>
    <FigureCaption>{source.label}{source.sourceUrl && <> · <SourceSite url={source.sourceUrl} /></>}{source.truncated && <Inline>（共 {source.length.toLocaleString('zh-CN')} 字，这里只显示开头）</Inline>}</FigureCaption>
    <Quote>{source.preview}{source.truncated && '…'}</Quote>
  </Figure>)}</>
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
  return <Box className="reply-actions">
    {text && <Button type="button" className="quiet reply-copy" aria-label="复制回复" title="复制回复" onClick={() => {
      // The clipboard is missing outside secure origins, such as a plain-HTTP address on a local network.
      const writing = navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error('No clipboard'))
      writing.then(() => setCopied('done'), () => setCopied('failed'))
    }}>{copied === 'done' ? icons.check : icons.copy}</Button>}
    {text && <Inline role="status" className={copied === 'failed' ? 'reply-copy-failed' : copied ? undefined : 'sr-only'}>
      {copied === 'done' ? '已复制' : copied === 'failed' ? '无法复制，请选中文字后手动复制。' : ''}
    </Inline>}
    {source && <Inline>{source}</Inline>}
    {learning}
  </Box>
}

export function ConversationTurnMessage({ turn, status, preview, memory, learning, hint, practiceChoices, usedMemories = [], targeted = false }: {
  turn: ConversationTurn; status?: ReactNode; preview?: string; memory?: ReactNode; learning?: ReactNode; hint?: ReactNode; practiceChoices?: ReactNode
  // The turn the address names, such as a search result; it is marked and can take focus.
  targeted?: boolean
  // Memories this reply was given that the user can still see. Forgotten ones are gone from the snapshot.
  usedMemories?: PersonalMemory[]
}) {
  const explanationSource = turn.kind === 'user' ? turn.explanationSource : undefined
  const source = explanationSource && { model: '在线解释', course: '课程导读', excerpt: '原文摘录' }[explanationSource]
  const blocks = turn.kind === 'user' ? turn.replyBlocks : turn.questionBlocks
  const fillBlank = turn.kind === 'review_question' && turn.practice?.type === 'fill_blank'
  const choices = turn.kind === 'review_question' && turn.practice && 'options' in turn.practice ? turn.practice.options : undefined
  const text = blocks && replyText(blocks)
  const copiedText = text && choices ? [text, ...choices.map(choice => '- ' + choice)].join('\n') : text
  const unavailableMessage = turn.kind === 'review_question' ? '这道复习题已不可用。' : '这部分回复已失效。'
  return <Box className={targeted ? 'conversation-turn is-target' : 'conversation-turn'} id={'turn-' + turn.requestId}
    tabIndex={-1} aria-current={targeted ? 'location' : undefined}>
    {turn.kind === 'user' && <Box className="user-message">
      <Box className="user-bubble"><Strong className="sr-only">你</Strong><Paragraph>{turn.messageText}</Paragraph></Box>
      {(turn.materialContext || memory) && <Box className="user-message-tools">
        {turn.materialContext && <Details className="turn-sources"><Summary>查看当轮材料</Summary>
          <SourceQuotes sources={turn.materialContext.sources} /></Details>}
        {memory}
      </Box>}
    </Box>}
    <Box className="agent-message">
      <Strong className="sr-only">Throughline</Strong>
      {blocks ? <ConversationContentBlocks blocks={blocks} requestId={turn.requestId} fillBlank={fillBlank} unavailableMessage={unavailableMessage} />
        : preview ? <ReplyMarkdown text={previewReplyText(preview)} streaming /> : status}
      {practiceChoices}
      {hint}
      {blocks && usedMemories.length > 0 && <Details className="used-memories">
        <Summary>参考了 {usedMemories.length} 条记忆</Summary>
        <UnorderedList>{usedMemories.map(record => <ListItem key={record.id}>{record.body}</ListItem>)}</UnorderedList>
      </Details>}
      {blocks && <ReplyActions text={copiedText} source={source} learning={learning} />}
    </Box>
  </Box>
}

export function ConversationContentBlocks({ blocks, requestId, fillBlank, unavailableMessage = '这部分回复已失效。' }: {
  blocks: ConversationContent; requestId: string; fillBlank?: boolean; unavailableMessage?: string
}) {
  return blocks.map(block => {
    if (block.kind === 'unavailable') return <Paragraph key={block.id}>{unavailableMessage}</Paragraph>
    if (block.kind === 'goal_proposal') return <GoalProposalCard key={block.id} block={block} requestId={requestId} />
    if (block.kind === 'goal_progress_proposal') return <GoalProgressCard key={block.id} block={block} />
    if (block.kind === 'review_schedule') return <ReviewScheduleCard key={block.id} block={block} requestId={requestId} />
    return <Box key={block.id}>
      {block.kind === 'text' && <ReplyMarkdown text={fillBlank ? block.text.replaceAll('____', '\\_\\_\\_\\_') : block.text} streaming={false} />}
      {block.kind === 'event_log' && <EventLog block={block} />}
      {block.kind === 'diagram' && <Diagram block={block} />}
      <Citations citations={block.kind === 'excerpt' ? [block.source] : block.citations} />
    </Box>
  })
}

function Citations({ citations }: { citations?: ConversationCitation[] }) {
  if (!citations?.length) return null
  return <Box role="group" aria-label="引文">{citations.map(citation =>
    <Figure className="source-quote" key={citation.sourceId + ':' + citation.quote}>
      <FigureCaption>{citation.label}</FigureCaption><Quote>{citation.quote}</Quote>
    </Figure>
  )}</Box>
}
