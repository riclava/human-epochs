import { useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { conversationTitleLimit, type ConversationList } from '../../../src/contracts/conversation'
import { useObject, type Unsent } from './objects-client'
import { ConfirmDialog, RowActions } from './ui'
import { DialogHeading, Modal } from './ui/overlays'
import { Button, Form, Input, Label } from './ui/controls'
import { Box, Paragraph, Quote } from './ui/elements'

const missing = '这个对话已不存在。列表已更新。'

// A single header entry for managing this conversation and opening its related settings.
export function ConversationActions({ userId, conversationId, title, saved, pinned, archived, onGoal, onMove, onMemory,
  onUnauthorized, onListChanged, onRefresh, onCopyLink }: {
  userId: string
  conversationId: string
  title: string
  saved: boolean
  pinned: boolean
  archived: boolean
  onGoal?: () => void
  onMove: () => void
  onMemory: () => void
  onUnauthorized: () => void
  onListChanged: (list: ConversationList) => void
  onRefresh: () => void
  onCopyLink?: () => void
}) {
  const { send } = useObject('conversation', userId, onUnauthorized, { lazy: true, onChange: onListChanged })
  const [open, setOpen] = useState<'rename' | 'delete' | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [status, setStatus] = useState('')
  const id = useId()
  const actions = useRef<HTMLDivElement>(null)
  const renameField = useRef<HTMLInputElement>(null)
  const deleted = useRef(false)
  const actionButton = () => actions.current?.querySelector('button') ?? null

  function cancelRename() {
    setOpen(null)
    setFailure('')
  }

  function selectTitle() {
    renameField.current?.select()
    return renameField.current
  }

  async function run(command: Unsent<'conversation'>) {
    setBusy(true)
    setFailure('')
    const outcome = await send(command)
    setBusy(false)
    if (outcome.ok) return true
    if (outcome.reason === 'missing') {
      setFailure(missing)
      onRefresh()
    } else if (outcome.reason !== 'signed_out') setFailure(outcome.problem)
    return false
  }

  async function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = String(new FormData(event.currentTarget).get('title')).trim()
    if (next !== title && !await run({ operation: 'rename', conversationId, title: next })) return
    if (next !== title) setStatus('已重命名对话。')
    cancelRename()
  }

  async function remove() {
    if (!await run({ operation: 'delete', conversationId })) return
    deleted.current = true
    setOpen(null)
    // The workspace opens the most recent remaining conversation, as it does after a delete from the sidebar.
    window.location.hash = '#/'
  }

  // Pinning and archiving keep the conversation open, so the menu's button keeps focus.
  async function change(command: Unsent<'conversation'>, done: string) {
    if (await run(command)) setStatus(done)
  }

  return <Box className="conversation-actions" ref={actions}>
    <Paragraph className="sr-only" role="status">{status}</Paragraph>
    {failure && !open && <Paragraph role="alert" className="form-error">{failure}</Paragraph>}
    <RowActions label="这个对话的操作">{close => <>
      {saved && <><Button type="button" onClick={() => {
        close()
        void change({ operation: 'pin', conversationId, pinned: !pinned }, pinned ? '已取消置顶。' : '已置顶对话。')
      }}>{pinned ? '取消置顶' : '置顶'}</Button>
      {onCopyLink && <Button type="button" onClick={() => { close(); onCopyLink() }}>复制对话链接</Button>}
      <Button type="button" onClick={() => { close(false); setFailure(''); setOpen('rename') }}>重命名</Button>
      <Button type="button" aria-haspopup="dialog" onClick={() => { close(); onMove() }}>移动对话</Button>
      {onGoal && <Button type="button" aria-haspopup="dialog" onClick={() => { close(); onGoal() }}>归入学习目标</Button>}
      <Button type="button" onClick={() => {
        close()
        void change({ operation: 'archive', conversationId, archived: !archived },
          archived ? '已取消归档，对话回到侧栏。' : '已归档对话，可以在资料库的「对话」里找到它。')
      }}>{archived ? '取消归档' : '归档'}</Button></>}
      <Button type="button" aria-haspopup="dialog" onClick={() => { close(); onMemory() }}>记忆设置</Button>
      {saved && <Button type="button" className="danger" onClick={() => { close(false); setFailure(''); setOpen('delete') }}>删除</Button>}
    </>}</RowActions>
    <Modal open={open === 'rename'} onOpenChange={next => { if (!next) cancelRename() }} busy={busy}
      className="ui-dialog" aria-labelledby={id + '-title'} initialFocus={selectTitle} finalFocus={actionButton}>
      <DialogHeading id={id + '-title'} title="重命名对话" />
      <Form className="ui-dialog-form" onSubmit={event => void rename(event)} aria-busy={busy}>
        <Box className="ui-dialog-body ui-dialog-fields">
          <Label htmlFor={id + '-input'}>对话标题</Label>
          <Input ref={renameField} id={id + '-input'} name="title" defaultValue={title} maxLength={conversationTitleLimit} required readOnly={busy}
            aria-invalid={failure ? true : undefined} aria-describedby={failure ? id + '-error' : undefined} />
          {failure && <Paragraph id={id + '-error'} role="alert" className="form-error">{failure}</Paragraph>}
        </Box>
        <Box className="ui-dialog-actions">
          <Button type="button" disabled={busy} onClick={cancelRename}>取消</Button>
          <Button type="submit" className="primary" disabled={busy}>{busy ? '正在保存…' : '保存'}</Button>
        </Box>
      </Form>
    </Modal>
    <ConfirmDialog open={open === 'delete'} title="删除这个对话？" confirmLabel="删除对话" busyLabel="正在删除…" busy={busy}
      error={open === 'delete' ? failure : ''} onConfirm={() => void remove()} onClose={() => {
        setOpen(null)
        setFailure('')
        if (!deleted.current) actionButton()?.focus()
        deleted.current = false
      }}>
      <Paragraph>对话里的消息和回复会被删除，无法恢复。从这个对话保存的记忆会保留。</Paragraph>
      <Quote className="source-quote">{title}</Quote>
    </ConfirmDialog>
  </Box>
}
