import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { MouseEvent, RefObject } from 'react'
import { conversationContentText } from '../../../src/contracts/conversation'
import type { ConversationSnapshot, ConversationTurn, ReviewQuestionTurn } from '../../../src/contracts/conversation'
import { icons } from './icons'
import { conversationTurnHref, libraryHref } from './routes'
import './conversation-details.css'

interface DetailsProps {
  id: string
  open: boolean
  wide: boolean
  snapshot: ConversationSnapshot | null | undefined
  goalTitle?: string
  onClose: () => void
  onAddMaterials?: () => void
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
  return props.open && <aside id={props.id} className="conversation-details-slot" aria-label="对话详情">
    <div className="conversation-details-card">
      <h2 className="sr-only">对话详情</h2>
      <DetailsContent {...props} />
    </div>
  </aside>
}

function DetailsDialog({ id, open, toggle, onClose, onAddMaterials, snapshot, goalTitle }: DetailsProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = id + '-heading'
  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) element.showModal()
    else if (!open && element.open) element.close()
  }, [open])

  function dismiss(restoreFocus: boolean) {
    dialog.current?.close()
    if (restoreFocus) toggle.current?.focus()
    onClose()
  }

  return <dialog ref={dialog} id={id} aria-labelledby={headingId} className="conversation-details-dialog"
    onCancel={event => { event.preventDefault(); dismiss(true) }}
    onClick={event => { if (event.target === event.currentTarget) dismiss(true) }}>
    <div className="conversation-details-card">
      <header className="conversation-details-dialog-heading">
        <h2 id={headingId}>对话详情</h2>
        <button type="button" className="quiet conversation-details-icon" autoFocus aria-label="关闭对话详情"
          onClick={() => dismiss(true)}>{icons.materialClose}</button>
      </header>
      {open && <DetailsContent snapshot={snapshot} goalTitle={goalTitle} onSelect={() => dismiss(false)} onAddMaterials={onAddMaterials && (() => {
        dismiss(false)
        onAddMaterials()
      })} />}
    </div>
  </dialog>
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

type DetailsContentProps = Pick<DetailsProps, 'snapshot' | 'goalTitle' | 'onAddMaterials'> & { onSelect?: () => void }

function DetailsContent({ snapshot, goalTitle, onSelect, onAddMaterials }: DetailsContentProps) {
  if (!snapshot) return null
  const { turns, conversationId, reviewInvitation } = snapshot
  const { sources, latestQuestion, followupRequestId } = summarizeTurns(turns)
  const needsAnswer = latestQuestion === turns.at(-1)
  function navigate(event: MouseEvent<HTMLAnchorElement>, requestId?: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    onSelect?.()
    if (!requestId || event.currentTarget.hash !== window.location.hash) return
    const target = document.getElementById('turn-' + requestId)
    target?.scrollIntoView({ block: 'center' })
    target?.focus({ preventScroll: true })
  }

  return <>
    <section className="conversation-details-section">
      <h3>学习目标</h3>
      <a className="conversation-details-entry" href={libraryHref('goals')} onClick={navigate}>
        {icons.bookmark}<span title={goalTitle}>{goalTitle ?? '查看学习目标'}</span>
      </a>
    </section>
    <section className="conversation-details-section">
      <h3>练习与复习</h3>
      {latestQuestion && <a className="conversation-details-entry" href={conversationTurnHref(conversationId, latestQuestion.requestId)}
        onClick={event => navigate(event, latestQuestion.requestId)}>
        {icons.book}<span title={conversationContentText(latestQuestion.questionBlocks) ?? undefined}>{needsAnswer ? '继续作答' : '查看上次练习'}</span>
      </a>}
      {reviewInvitation ? <a className="conversation-details-entry" href="#/today" onClick={navigate}>
        {icons.today}<span title={reviewInvitation.topic}>{reviewInvitation.topic}</span><small>待复习</small>
      </a> : followupRequestId && <a className="conversation-details-entry" href={conversationTurnHref(conversationId, followupRequestId)}
        onClick={event => navigate(event, followupRequestId)}>{icons.check}<span>已安排下次复习</span></a>}
      {!latestQuestion && !reviewInvitation && !followupRequestId && <p className="conversation-details-empty">本对话还没有练习</p>}
    </section>
    <section className="conversation-details-section">
      <div className="conversation-details-section-heading">
        <h3>材料</h3>
        {onAddMaterials && <button type="button" className="quiet conversation-details-icon" aria-label="添加对话材料" title="添加对话材料"
          onClick={onAddMaterials}>{icons.materialAdd}</button>}
      </div>
      {sources.length > 0 && <ul className="conversation-details-sources">
        {sources.map(source => <li key={source.id}>
          <a className="conversation-details-entry" href={conversationTurnHref(conversationId, source.requestId)}
            onClick={event => navigate(event, source.requestId)}>
            {source.isWeb ? icons.materialLink : icons.materialFile}<span title={source.label}>{source.label}</span>
          </a>
        </li>)}
      </ul>}
      {sources.length === 0 && <p className="conversation-details-empty">本对话还没有材料</p>}
      <a className="conversation-details-entry conversation-details-library" href={libraryHref('materials')} onClick={navigate}>
        {icons.library}<span>全部材料</span>
      </a>
    </section>
  </>
}
