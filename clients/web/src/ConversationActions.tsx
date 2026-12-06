import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { conversationTitleLimit, type ConversationList } from '../../../src/contracts/conversation'
import { useObject, type Unsent } from './objects-client'
import { ConfirmDialog, RowActions } from './ui'

const missing = '这个对话已不存在。列表已更新。'

// A single header entry for managing this conversation and opening its related settings.
export function ConversationActions({ userId, conversationId, title, saved, pinned, archived, onGoal, onMemory,
  onUnauthorized, onListChanged, onRefresh, onCopyLink }: {
  userId: string
  conversationId: string
  title: string
  saved: boolean
  pinned: boolean
  archived: boolean
  onGoal?: () => void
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
  const renameDialog = useRef<HTMLDialogElement>(null)
  const deleted = useRef(false)
  const focusActions = () => actions.current?.querySelector('button')?.focus()

  useEffect(() => {
    const dialog = renameDialog.current
    if (open !== 'rename' || !dialog || dialog.open) return
    dialog.showModal()
    // The current title is selected, so typing replaces it.
    const field = dialog.querySelector('input')
    field?.focus()
    field?.select()
  }, [open])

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
    renameDialog.current?.close()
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

  return <div className="conversation-actions" ref={actions}>
    <p className="sr-only" role="status">{status}</p>
    {failure && !open && <p role="alert" className="form-error">{failure}</p>}
    <RowActions label="这个对话的操作">{close => <>
      {saved && <><button type="button" onClick={() => {
        close()
        void change({ operation: 'pin', conversationId, pinned: !pinned }, pinned ? '已取消置顶。' : '已置顶对话。')
      }}>{pinned ? '取消置顶' : '置顶'}</button>
      {onCopyLink && <button type="button" onClick={() => { close(); onCopyLink() }}>复制对话链接</button>}
      <button type="button" onClick={() => { close(false); setFailure(''); setOpen('rename') }}>重命名</button>
      {onGoal && <button type="button" aria-haspopup="dialog" onClick={() => { close(); onGoal() }}>归入学习目标</button>}
      <button type="button" onClick={() => {
        close()
        void change({ operation: 'archive', conversationId, archived: !archived },
          archived ? '已取消归档，对话回到侧栏。' : '已归档对话，可以在资料库的「对话」里找到它。')
      }}>{archived ? '取消归档' : '归档'}</button></>}
      <button type="button" aria-haspopup="dialog" onClick={() => { close(); onMemory() }}>记忆设置</button>
      {saved && <button type="button" className="danger" onClick={() => { close(false); setFailure(''); setOpen('delete') }}>删除</button>}
    </>}</RowActions>
    <dialog ref={renameDialog} className="memory-dialog rename-dialog" aria-labelledby={id + '-title'}
      onCancel={event => { if (busy) event.preventDefault() }} onClose={() => { setOpen(null); setFailure(''); focusActions() }}>
      {open === 'rename' && <form onSubmit={event => void rename(event)} aria-busy={busy}>
        <h2 id={id + '-title'}>重命名对话</h2>
        <label htmlFor={id + '-input'}>对话标题</label>
        <input id={id + '-input'} name="title" defaultValue={title} maxLength={conversationTitleLimit} required readOnly={busy}
          aria-invalid={failure ? true : undefined} aria-describedby={failure ? id + '-error' : undefined} />
        {failure && <p id={id + '-error'} role="alert" className="form-error">{failure}</p>}
        <div className="memory-actions">
          <button type="button" disabled={busy} onClick={() => renameDialog.current?.close()}>取消</button>
          <button type="submit" className="primary" disabled={busy}>{busy ? '正在保存…' : '保存'}</button>
        </div>
      </form>}
    </dialog>
    <ConfirmDialog open={open === 'delete'} title="删除这个对话？" confirmLabel="删除对话" busyLabel="正在删除…" busy={busy}
      error={open === 'delete' ? failure : ''} onConfirm={() => void remove()} onClose={() => {
        setOpen(null)
        setFailure('')
        if (!deleted.current) focusActions()
        deleted.current = false
      }}>
      <p>对话里的消息和回复会被删除，无法恢复。从这个对话保存的记忆会保留。</p>
      <blockquote className="source-quote">{title}</blockquote>
    </ConfirmDialog>
  </div>
}
