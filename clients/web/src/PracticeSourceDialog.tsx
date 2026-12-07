import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { conversationTextLimit, materialTextLimit, type ConversationTurn } from '../../../src/contracts/conversation'
import { TextAttachmentForm } from './MaterialAttachmentForms'
import { SavedMaterialChooser } from './MaterialAttachmentSources'
import { materialSelectionFor, type Attachment } from './material-draft'
import type { UnsentMessage } from './useConversationSession'
import { Button, Label } from './ui/controls'
import { Box, Paragraph } from './ui/elements'
import { DialogHeading, Modal } from './ui/overlays'
import './material-attachment.css'

type SourceChoice = { kind: 'choose' | 'paste' | 'saved' } | { kind: 'selected'; attachment: Attachment; requestId: string }

export function PracticeSourceDialog({ question, userId, turns, activeRequestId, disabled, error, onClose, onRecovered, onSend, onUnauthorized }: {
  question: string
  userId: string
  turns?: readonly ConversationTurn[]
  activeRequestId?: string
  disabled: boolean
  error: string
  onClose: () => void
  onRecovered: () => void
  onSend: (message: UnsentMessage) => void
  onUnauthorized: () => void
}) {
  const id = useId()
  const paste = useRef<HTMLButtonElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const confirm = useRef<HTMLButtonElement>(null)
  const [choice, setChoice] = useState<SourceChoice>({ kind: 'choose' })
  const [submitted, setSubmitted] = useState(false)
  const questionCharacters = Array.from(question)
  const questionPreview = questionCharacters.length > 140 ? questionCharacters.slice(0, 140).join('') + '…' : question
  const selection = choice.kind === 'selected' ? choice : undefined
  const sending = !!selection && activeRequestId === selection.requestId
  const problem = submitted && !sending ? error : ''
  const recovered = !!selection && !!turns?.some(turn => turn.requestId === selection.requestId)

  useEffect(() => { if (recovered) onRecovered() }, [recovered, onRecovered])
  useLayoutEffect(() => { if (problem) confirm.current?.focus() }, [problem])

  useLayoutEffect(() => {
    const target = choice.kind === 'selected' ? confirm.current : choice.kind === 'choose' ? paste.current
      : body.current?.querySelector<HTMLElement>('[data-material-focus], [data-source-focus]')
    target?.focus()
  }, [choice.kind])

  function select(attachment: Attachment) {
    setChoice({ kind: 'selected', attachment, requestId: crypto.randomUUID() })
  }

  function submit() {
    if (!selection || disabled) return
    const prompt = `我想围绕这个问题练一题。请先根据所选原文讲解，并给出可以核对的引文。\n\n原问题：${question}`
    setSubmitted(true)
    onSend({
      requestId: selection.requestId,
      messageText: prompt.length <= conversationTextLimit ? prompt : question,
      materialSelection: { ...materialSelectionFor(null, selection.attachment, false), preparePractice: true },
    })
  }

  return <Modal open onOpenChange={open => { if (!open) onClose() }} busy={sending} initialFocus={paste} finalFocus={false}
    className="ui-dialog material-attachment-dialog" aria-labelledby={id + '-title'} aria-describedby={id + '-help'}>
    <DialogHeading id={id + '-title'} title="为练习选择原文" onClose={onClose} busy={sending} />
    <Box ref={body} className="ui-dialog-body ui-dialog-fields">
      <Paragraph id={id + '-help'}>先用原文核对这个问题，再从带引文的回复开始练习。</Paragraph>
      <Paragraph className="ui-dialog-note">{questionPreview}</Paragraph>
      {choice.kind === 'choose' && <>
        <Button ref={paste} type="button" onClick={() => setChoice({ kind: 'paste' })}>粘贴原文</Button>
        <Button type="button" onClick={() => setChoice({ kind: 'saved' })}>选择已保存材料</Button>
      </>}
      {choice.kind === 'paste' && <>
        <Label htmlFor={id + '-source'}>原文</Label>
        <TextAttachmentForm fieldId={id + '-source'} room={materialTextLimit} onAttach={select} actionLabel="选用这段原文" />
      </>}
      {choice.kind === 'saved' && <>
        <Paragraph tabIndex={-1} data-source-focus>选择与问题相关的材料。</Paragraph>
        <SavedMaterialChooser userId={userId} room={materialTextLimit} inDiscussion={[]}
          onUnauthorized={onUnauthorized} onAttach={select} />
      </>}
      {selection && <Paragraph className="ui-dialog-note">{selection.attachment.label}</Paragraph>}
      {problem && <Paragraph role="alert" className="form-error">{problem}</Paragraph>}
      {sending && <Paragraph role="status">正在发送原文…</Paragraph>}
    </Box>
    <Box className="ui-dialog-actions">
      <Button type="button" disabled={sending} onClick={onClose}>取消</Button>
      {choice.kind !== 'choose' && <Button type="button" disabled={sending} onClick={() => {
        setSubmitted(false)
        setChoice({ kind: 'choose' })
      }}>{selection ? '更换原文' : '返回选择'}</Button>}
      {selection && <Button ref={confirm} type="button" className="primary" disabled={disabled} onClick={submit}>核对原文</Button>}
    </Box>
  </Modal>
}
