import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { MouseEvent, RefObject } from 'react'
import { conversationContentText } from '../../../src/contracts/conversation'
import type { ConversationSnapshot, ConversationTurn, ReviewQuestionTurn } from '../../../src/contracts/conversation'
import { icons } from './icons'
import { conversationTurnHref, libraryHref } from './routes'
import { DialogHeading, Modal } from './ui/overlays'
import { Button, Link } from './ui/controls'
import { Aside, Box, Heading, Inline, ListItem, Paragraph, Section, SmallText, UnorderedList } from './ui/elements'
import './conversation-details.css'

interface DetailsProps {
  id: string
  open: boolean
  wide: boolean
  snapshot: ConversationSnapshot | null | undefined
  goalTitle?: string
  onClose: () => void
  onAddMaterials?: () => void
  onOpenPractice: (requestId: string, opener: HTMLElement) => void
  toggle: RefObject<HTMLButtonElement | null>
}

const wideDetails = '(min-width: 80em) and (height > 28em)'
export const isWideConversationDetails = () => window.matchMedia(wideDetails).matches
const subscribeViewport = (onChange: () => void) => {
  const query = window.matchMedia(wideDetails)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

export function useWideConversationDetails() {
  return useSyncExternalStore(subscribeViewport, isWideConversationDetails)
}

export function ConversationDetails(props: DetailsProps) {
  if (!props.wide) return <DetailsDialog {...props} />
  return props.open && <Aside id={props.id} className="conversation-details-slot" aria-label="对话详情">
    <Box className="conversation-details-card">
      <Heading level={2} className="sr-only">对话详情</Heading>
      <DetailsContent {...props} />
    </Box>
  </Aside>
}

function DetailsDialog({ id, open, toggle, onClose, onAddMaterials, onOpenPractice, snapshot, goalTitle }: DetailsProps) {
  const closeButton = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(true)
  const headingId = id + '-heading'
  useLayoutEffect(() => {
    if (open) returnFocus.current = true
  }, [open])

  function dismiss(restoreFocus: boolean) {
    returnFocus.current = restoreFocus
    onClose()
  }

  return <Modal open={open} onOpenChange={next => { if (!next) dismiss(true) }} id={id} aria-labelledby={headingId}
    className="ui-dialog conversation-details-dialog" dismissOnOutside initialFocus={closeButton}
    finalFocus={() => returnFocus.current ? toggle.current : false}>
    <DialogHeading id={headingId} title="对话详情" closeRef={closeButton} onClose={() => dismiss(true)} />
    {open && <Box className="ui-dialog-body conversation-details-dialog-body">
      <DetailsContent snapshot={snapshot} goalTitle={goalTitle} onSelect={() => dismiss(false)} onOpenPractice={(requestId, opener) => {
        dismiss(false)
        onOpenPractice(requestId, opener)
      }} onAddMaterials={onAddMaterials && (() => {
        dismiss(false)
        onAddMaterials()
      })} />
    </Box>}
  </Modal>
}

function summarizeTurns(turns: readonly ConversationTurn[]) {
  const sources = new Map<string, { label: string; requestId: string; isWeb: boolean }>()
  const deleted = new Set<string>()
  let latestQuestion: ReviewQuestionTurn | undefined
  let followupRequestId: string | undefined
  for (const turn of turns) {
    if (turn.kind === 'review_question') {
      if (turn.reviewInvitationId) latestQuestion = turn
      continue
    }
    if (turn.practiceFollowup?.scheduled) followupRequestId = turn.requestId
    for (const source of turn.materialContext?.sources ?? []) {
      if (source.deleted) {
        deleted.add(source.id)
        sources.delete(source.id)
      } else if (!sources.has(source.id) && !deleted.has(source.id)) {
        sources.set(source.id, { label: source.label, requestId: turn.requestId, isWeb: !!source.sourceUrl })
      }
    }
  }
  return { sources: Array.from(sources, ([id, source]) => ({ id, ...source })).reverse(), latestQuestion, followupRequestId }
}

type DetailsContentProps = Pick<DetailsProps, 'snapshot' | 'goalTitle' | 'onAddMaterials' | 'onOpenPractice'> & { onSelect?: () => void }

function DetailsContent({ snapshot, goalTitle, onSelect, onAddMaterials, onOpenPractice }: DetailsContentProps) {
  if (!snapshot) return null
  const { turns, conversationId, reviewInvitation } = snapshot
  const { sources, latestQuestion, followupRequestId } = summarizeTurns(turns)
  const needsAnswer = latestQuestion === turns.at(-1)
  function navigate(event: MouseEvent<HTMLAnchorElement>, requestId?: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    onSelect?.()
    if (!requestId || event.currentTarget.hash !== window.location.hash) return
    requestAnimationFrame(() => {
      const target = document.getElementById('turn-' + requestId)
      target?.scrollIntoView({ block: 'center' })
      target?.focus({ preventScroll: true })
    })
  }

  return <>
    <Section className="conversation-details-section">
      <Heading level={3}>学习目标</Heading>
      <Link className="conversation-details-entry" href={libraryHref('goals')} onClick={navigate}>
        {icons.bookmark}<Inline title={goalTitle}>{goalTitle ?? '查看学习目标'}</Inline>
      </Link>
    </Section>
    <Section className="conversation-details-section">
      <Heading level={3}>练习与复习</Heading>
      {latestQuestion?.practice ? <Button type="button" className="quiet conversation-details-entry" aria-haspopup="dialog"
        onClick={event => onOpenPractice(latestQuestion.requestId, event.currentTarget)}>
        {icons.book}<Inline title={conversationContentText(latestQuestion.questionBlocks) ?? undefined}>{needsAnswer ? '继续练习' : '查看上次练习'}</Inline>
      </Button> : latestQuestion && <Link className="conversation-details-entry" href={conversationTurnHref(conversationId, latestQuestion.requestId)}
        onClick={event => navigate(event, latestQuestion.requestId)}>
        {icons.book}<Inline title={conversationContentText(latestQuestion.questionBlocks) ?? undefined}>{needsAnswer ? '继续作答' : '查看上次练习'}</Inline>
      </Link>}
      {reviewInvitation ? <Link className="conversation-details-entry" href="#/today" onClick={navigate}>
        {icons.today}<Inline title={reviewInvitation.topic}>{reviewInvitation.topic}</Inline><SmallText>待复习</SmallText>
      </Link> : followupRequestId && <Link className="conversation-details-entry" href={conversationTurnHref(conversationId, followupRequestId)}
        onClick={event => navigate(event, followupRequestId)}>{icons.check}<Inline>已安排下次复习</Inline></Link>}
      {!latestQuestion && !reviewInvitation && !followupRequestId && <Paragraph className="conversation-details-empty">本对话还没有练习</Paragraph>}
    </Section>
    <Section className="conversation-details-section">
      <Box className="conversation-details-section-heading">
        <Heading level={3}>材料</Heading>
        {onAddMaterials && <Button type="button" className="quiet conversation-details-icon" aria-label="添加对话材料" title="添加对话材料"
          onClick={onAddMaterials}>{icons.materialAdd}</Button>}
      </Box>
      {sources.length > 0 && <UnorderedList className="conversation-details-sources">
        {sources.map(source => <ListItem key={source.id}>
          <Link className="conversation-details-entry" href={conversationTurnHref(conversationId, source.requestId)}
            onClick={event => navigate(event, source.requestId)}>
            {source.isWeb ? icons.materialLink : icons.materialFile}<Inline title={source.label}>{source.label}</Inline>
          </Link>
        </ListItem>)}
      </UnorderedList>}
      {sources.length === 0 && <Paragraph className="conversation-details-empty">本对话还没有材料</Paragraph>}
      <Link className="conversation-details-entry conversation-details-library" href={libraryHref('materials')} onClick={navigate}>
        {icons.library}<Inline>全部材料</Inline>
      </Link>
    </Section>
  </>
}
