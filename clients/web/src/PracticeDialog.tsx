import { useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { conversationTextLimit } from '../../../src/contracts/conversation'
import type { PracticeQuestion, ReviewQuestionTurn, UserConversationTurn } from '../../../src/contracts/conversation'
import { ConversationContentBlocks } from './ConversationTurnMessage'
import { PracticeChoiceField, PracticeChoices } from './PracticeChoices'
import { Button, Form, Label, TextArea } from './ui/controls'
import { Box, Heading, Paragraph, Section } from './ui/elements'
import { DialogHeading, Modal } from './ui/overlays'
import './practice-dialog.css'

type PracticeDialogProps = {
  question?: ReviewQuestionTurn
  feedback?: UserConversationTurn
  draft: string
  answerable: boolean
  busy: boolean
  loading: boolean
  error?: string
  hint?: ReactNode
  schedule?: ReactNode
  onDraftChange: (text: string) => void
  onSubmit: () => void
  onRetry?: () => void
  onStop?: () => void
  onNext?: () => void
  onClose: () => void
  finalFocus?: () => HTMLElement | null
}

const questionTypes: Record<PracticeQuestion['type'], string> = {
  single_choice: '单选题', multiple_choice: '多选题', true_false: '判断题', fill_blank: '填空题', short_answer: '简答题',
}
const feedbackFailures = {
  pending: '', complete: '', retryable: '这次作答已保存，反馈未完成。', failed: '这次作答已保存，暂时无法生成反馈。', stopped: '已停止生成反馈。',
}

export function PracticeDialog({ question, feedback, draft, answerable, busy, loading, error, hint, schedule,
  onDraftChange, onSubmit, onRetry, onStop, onNext, onClose, finalFocus }: PracticeDialogProps) {
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const questionSection = useRef<HTMLElement>(null)
  const feedbackSection = useRef<HTMLElement>(null)
  const status = useRef<HTMLParagraphElement>(null)
  const errorMessage = useRef<HTMLParagraphElement>(null)
  const choice = question?.practice && 'options' in question.practice ? question.practice : undefined
  const questionId = question?.requestId
  const feedbackBlocks = feedback?.status === 'complete' ? feedback.replyBlocks : null
  const feedbackId = feedbackBlocks ? feedback?.requestId : undefined
  const previous = useRef({ questionId, feedbackId })
  const waiting = busy || loading
  const statusMessage = loading ? '正在出题…' : feedback?.status === 'pending' ? '正在生成反馈…' : ''
  const failure = error || (feedback ? feedbackFailures[feedback.status] : '')

  useLayoutEffect(() => {
    const before = previous.current
    previous.current = { questionId, feedbackId }
    if (questionId && questionId !== before.questionId) questionSection.current?.focus()
    else if (feedbackId && feedbackId !== before.feedbackId) feedbackSection.current?.focus()
    else if (!loading && failure && document.activeElement === status.current) errorMessage.current?.focus()
  }, [questionId, feedbackId, loading, failure])

  function dismiss() {
    onClose()
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) finalFocus?.()?.focus({ preventScroll: true })
    })
  }

  function start(action: () => void) {
    status.current?.focus({ preventScroll: true })
    action()
  }

  return <Modal open onOpenChange={open => { if (!open) dismiss() }} initialFocus={heading} finalFocus={finalFocus}
    className="ui-dialog practice-dialog" aria-labelledby={id + '-title'}>
    <DialogHeading id={id + '-title'} title="练习" titleRef={heading} onClose={dismiss} />
    <Form className="ui-dialog-form" onSubmit={event => {
      event.preventDefault()
      if (answerable && !waiting && draft.trim()) start(onSubmit)
    }}>
      <Box className="ui-dialog-body practice-dialog-body">
        <Paragraph ref={status} role="status" tabIndex={-1} className={statusMessage ? 'practice-dialog-status' : 'sr-only'}>
          {statusMessage}
        </Paragraph>
        {question && <>
          <Section ref={questionSection} className="practice-dialog-question" tabIndex={-1} aria-label="题目" aria-describedby={id + '-question'}>
            {question.practice && <Paragraph className="practice-dialog-type">{questionTypes[question.practice.type]}</Paragraph>}
            <Box id={id + '-question'}>
              <ConversationContentBlocks blocks={question.questionBlocks} requestId={question.requestId}
                fillBlank={question.practice?.type === 'fill_blank'} unavailableMessage="这道练习题已不可用。" />
            </Box>
            {choice && !answerable && <PracticeChoices question={choice} />}
          </Section>
          {answerable && (choice
            ? <PracticeChoiceField question={choice} descriptionId={id + '-question'} value={draft} disabled={waiting} onChange={onDraftChange} />
            : <Box className="practice-dialog-answer">
                <Label htmlFor={id + '-answer'}>你的答案</Label>
                <TextArea id={id + '-answer'} rows={3} maxLength={conversationTextLimit} value={draft} readOnly={waiting}
                  aria-describedby={id + '-question'} onChange={event => onDraftChange(event.target.value)} />
              </Box>)}
          {hint}
        </>}
        {feedback && feedbackBlocks && <Section ref={feedbackSection} className="practice-dialog-feedback" tabIndex={-1}
          aria-labelledby={id + '-feedback'}>
          <Heading id={id + '-feedback'} level={3}>作答反馈</Heading>
          <Paragraph className="practice-dialog-submitted">你的答案：{feedback.messageText}</Paragraph>
          <ConversationContentBlocks requestId={feedback.requestId} blocks={feedbackBlocks.filter(block => block.kind !== 'goal_progress_proposal')} />
          {schedule}
        </Section>}
        {failure && <Paragraph ref={errorMessage} tabIndex={-1} role="alert" className="form-error">{failure}</Paragraph>}
      </Box>
      {(onNext || onRetry || onStop || answerable) && <Box className="ui-dialog-actions">
        {onStop && <Button type="button" className="quiet" onClick={() => start(onStop)}>停止回复</Button>}
        {onNext && <Button type="button" className={feedbackBlocks && !onRetry ? 'primary' : 'quiet'} disabled={waiting}
          onClick={() => start(onNext)}>下一题</Button>}
        {onRetry && <Button type="button" className={answerable ? undefined : 'primary'} onClick={() => start(onRetry)}>重试</Button>}
        {answerable && <Button type="submit" className="primary" disabled={waiting || !draft.trim()}>提交答案</Button>}
      </Box>}
    </Form>
  </Modal>
}
