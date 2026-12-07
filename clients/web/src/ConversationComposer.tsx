import { useId, useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { conversationTextLimit } from '../../../src/contracts/conversation'
import { MaterialAttachmentMenu, type InlineAttachmentKind } from './MaterialAttachmentMenu'
import { MaterialStatus } from './MaterialComposer'
import { InlineMaterialEditor } from './InlineMaterialEditor'
import { materialBudget, materialSelectionFor, type ActiveDiscussion, type Attachment } from './material-draft'
import type { UnsentMessage, useConversationSession } from './useConversationSession'
import { Button, Form, Label, TextArea } from './ui/controls'
import { Box, Inline, Paragraph } from './ui/elements'
import './conversation-composer.css'

type Session = ReturnType<typeof useConversationSession>
type Editor = { kind: InlineAttachmentKind | 'rename'; opener: HTMLButtonElement }

export function ConversationComposer({ session, userId, field, attachmentToggle, discussion, reviewInvitationId, readingFile, startingPractice, onReadingChange, onSend, onUnauthorized }: {
  session: Session
  userId: string
  field: RefObject<HTMLTextAreaElement | null>
  attachmentToggle?: RefObject<HTMLButtonElement | null>
  discussion: ActiveDiscussion | null
  reviewInvitationId?: string
  readingFile: boolean
  startingPractice: boolean
  onReadingChange: (reading: boolean) => void
  onSend: (message: UnsentMessage) => void
  onUnauthorized: () => void
}) {
  const { activeId, busy, canSend, controls, draft, hasHistory, saveDraft, sendError, snapshot, stopError } = session
  const [invalid, setInvalid] = useState(false)
  const [editor, setEditor] = useState<Editor | null>(null)
  const activeEditor = useRef<Editor | null>(null)
  const focusOnClose = useRef<HTMLElement | null>(null)
  const editorId = useId()
  const waiting = !snapshot && !session.loadError ? '正在读取对话…'
    : controls.kind === 'stop' && controls.disabled ? '正在停止回复…'
      : busy ? '正在回复…' : ''
  const replyingToMaterial = draft.leaveDiscussion ? null : discussion
  const budget = materialBudget(replyingToMaterial)
  const attached = draft.requestId ? undefined : draft.attachment
  const renaming = editor?.kind === 'rename'
  const prompt = reviewInvitationId ? '写下你的答案…' : draft.attachment || replyingToMaterial ? '问问这份材料…'
    : hasHistory ? '继续对话…' : '问个问题…'
  const error = invalid ? '写下一条消息再发送。' : sendError

  useLayoutEffect(() => {
    if (editor || !focusOnClose.current) return
    const target = focusOnClose.current
    focusOnClose.current = null
    const fallback = field.current
    const next = target.isConnected && !target.matches(':disabled') ? target : fallback
    next?.focus()
  }, [editor, field])

  function openEditor(kind: Editor['kind'], opener: HTMLButtonElement) {
    if (activeEditor.current || readingFile || busy || startingPractice || reviewInvitationId) return
    const next = { kind, opener }
    activeEditor.current = next
    setEditor(next)
    // An unfinished material must not be bypassed by sending, retrying, or accepting an invitation.
    onReadingChange(true)
  }

  function closeEditor(target: HTMLElement | null = activeEditor.current?.opener ?? null) {
    if (!activeEditor.current) return
    activeEditor.current = null
    focusOnClose.current = target
    setEditor(null)
    onReadingChange(false)
  }

  function attach(attachment: Attachment) {
    saveDraft(current => ({ ...current, requestId: undefined, attachment }))
    if (activeEditor.current) closeEditor(field.current)
    else requestAnimationFrame(() => field.current?.focus())
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSend || readingFile || startingPractice || activeEditor.current) return
    const messageText = draft.messageText.trim()
    if (!messageText) {
      setInvalid(true)
      field.current?.focus()
      return
    }
    // Resend an unconfirmed message with its original request ID and selection.
    const reviewId = draft.requestId ? draft.reviewInvitationId : reviewInvitationId
    const materialSelection = draft.requestId ? draft.materialSelection
      : reviewId ? undefined : materialSelectionFor(discussion, draft.attachment, !!draft.leaveDiscussion)
    const goalId = hasHistory ? undefined : draft.goalId
    const locationId = hasHistory ? undefined : draft.locationId
    const message = { requestId: draft.requestId ?? crypto.randomUUID(), messageText, reviewInvitationId: reviewId, materialSelection,
      timeZone: draft.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...(goalId ? { goalId } : {}), ...(locationId ? { locationId } : {}) }
    saveDraft({ ...draft, ...message })
    onSend(message)
  }

  return <>
    {stopError && <Paragraph role="alert" className="form-error composer-error">{stopError}</Paragraph>}
    {error && <Paragraph id="conversation-send-error" role="alert" className="form-error composer-error">{error}</Paragraph>}
    <Box className="conversation-composer" onKeyDown={event => {
      if (event.key !== 'Escape' || !editor) return
      event.preventDefault()
      event.stopPropagation()
      closeEditor()
    }}>
      {editor && <InlineMaterialEditor id={editorId} kind={editor.kind} userId={userId} room={budget.text}
        inDiscussion={replyingToMaterial?.sourceIds ?? []} name={attached?.label} onCancel={() => closeEditor()}
        onUnauthorized={onUnauthorized} onAttach={attachment => { if (activeEditor.current === editor) attach(attachment) }}
        onRename={label => {
          if (activeEditor.current !== editor) return
          saveDraft(current => current.attachment && 'text' in current.attachment
            ? { ...current, requestId: undefined, attachment: { ...current.attachment, label } } : current)
          closeEditor(field.current)
        }} />}
      <Form onSubmit={submit}>
        <MaterialStatus attachment={attached} discussion={reviewInvitationId ? null : discussion} renameId={renaming ? editorId : undefined}
          leaveDiscussion={!!draft.leaveDiscussion} disabled={!!activeId || readingFile}
          onRename={opener => openEditor('rename', opener)}
          onRemove={() => { saveDraft({ ...draft, requestId: undefined, attachment: undefined }); field.current?.focus() }}
          onLeave={() => { saveDraft({ ...draft, requestId: undefined, leaveDiscussion: true }); field.current?.focus() }}
          onContinue={() => { saveDraft({ ...draft, requestId: undefined, leaveDiscussion: undefined }); field.current?.focus() }} />
        <Label htmlFor="conversation-message" className="sr-only">对话消息</Label>
        <TextArea ref={field} id="conversation-message" rows={1} maxLength={conversationTextLimit}
          value={activeId && draft.requestId === activeId ? '' : draft.messageText}
          placeholder={prompt} aria-invalid={invalid || undefined}
          aria-describedby={error ? 'conversation-send-error' : 'conversation-send-help'}
          readOnly={!!activeId} onChange={event => {
            saveDraft({ messageText: event.target.value, attachment: draft.attachment, leaveDiscussion: draft.leaveDiscussion,
              goalId: draft.goalId, locationId: draft.locationId })
            session.clearSendError()
            setInvalid(false)
          }} onKeyDown={event => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
              window.matchMedia('(pointer: coarse)').matches) return
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }} />
        <Box className="conversation-composer-tools">
          <MaterialAttachmentMenu userId={userId} onUnauthorized={onUnauthorized} triggerRef={attachmentToggle}
            budget={budget} disabled={busy || startingPractice || !!reviewInvitationId} inlineId={editor && !renaming ? editorId : undefined}
            editingName={renaming} onOpenEditor={openEditor} onCloseEditor={() => closeEditor()}
            inDiscussion={replyingToMaterial?.sourceIds ?? []} onReadingChange={onReadingChange}
            onAttach={attach} />
          <Inline className="composer-note" role="status">
            {waiting || (snapshot?.mode === 'guided' ? '本地引导' : '')}
            {editor && <Inline className="sr-only">完成材料编辑后即可发送</Inline>}
          </Inline>
          <SendButton controls={controls} disabled={readingFile || startingPractice} onStop={requestId => {
            field.current?.focus()
            void session.stop(requestId)
          }} />
        </Box>
        <Inline id="conversation-send-help" className="keyboard-hint sr-only">Enter 发送，Shift + Enter 换行</Inline>
      </Form>
    </Box>
  </>
}

function SendButton({ controls, disabled, onStop }: { controls: Session['controls']; disabled: boolean; onStop: (requestId: string) => void }) {
  if (controls.kind === 'send') return <Button type="submit" className="primary send-message" disabled={controls.disabled || disabled}
    aria-label="发送消息" title="发送消息">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
  </Button>
  return <Button type="button" className="primary send-message" disabled={controls.disabled}
    aria-label={controls.disabled ? '正在停止…' : '停止回复'} title="停止回复" onClick={() => onStop(controls.requestId)}>
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7.5" y="7.5" width="9" height="9" rx="1.5" /></svg>
  </Button>
}
