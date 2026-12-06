import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { DocumentReadError, pagesText, readDocument, type DocumentText } from './document-text'
import { icons } from './icons'
import { PdfAttachmentForm, TextAttachmentForm } from './MaterialAttachmentForms'
import { SavedMaterialChooser } from './MaterialAttachmentSources'
import { attachmentLabel, type Attachment } from './material-draft'
import { useDismiss } from './ui'
import './material-attachment.css'

const acceptedFiles = '.txt,.md,.markdown,.pdf,.docx,text/plain,text/markdown,application/pdf,'
  + 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

const readErrors: Record<DocumentReadError['reason'], string> = {
  too_large: '文件超过 20 MB。请选择较小的文件。',
  unsupported: '请选择 .txt、.md、.pdf 或 .docx 文件。',
  legacy_word: '请将旧版 Word 文件另存为 .docx，再重新选择。',
  no_text: '文件里没有可读取的文字。请换一个文件，或粘贴原文。',
  unreadable: '无法读取文件。请确认文件可正常打开，再重新选择。',
}

export type InlineAttachmentKind = 'text' | 'page'
type Pane = { kind: 'saved' } | { kind: 'file'; document: DocumentText }
type FileStatus = { progress: string } | { error: string }

const paneTitle = (pane: Pane) => pane.kind === 'file'
  ? pane.document.kind === 'pdf' ? '选择 PDF 页码' : '调整文件原文'
  : '选择已保存材料'

function placeMaterialPanel(trigger: HTMLElement, panel: HTMLElement) {
  const viewport = window.visualViewport
  const top = viewport?.offsetTop ?? 0
  const left = viewport?.offsetLeft ?? 0
  const width = viewport?.width ?? window.innerWidth
  const height = viewport?.height ?? window.innerHeight
  const gutter = 8
  const anchor = trigger.getBoundingClientRect()
  const above = anchor.top - top - 2 * gutter
  const below = top + height - anchor.bottom - 2 * gutter

  panel.style.maxInlineSize = `${Math.max(0, width - 2 * gutter)}px`
  const opensBelow = below >= panel.scrollHeight || (above < panel.scrollHeight && below > above)

  panel.style.maxBlockSize = `${Math.max(0, opensBelow ? below : above)}px`
  panel.style.left = `${Math.max(left + gutter, Math.min(anchor.left, left + width - panel.offsetWidth - gutter))}px`
  panel.style.top = opensBelow ? `${anchor.bottom + gutter}px` : 'auto'
  panel.style.bottom = opensBelow ? 'auto' : `${window.innerHeight - anchor.top + gutter}px`
}

export function MaterialAttachmentMenu({ userId, budget, inDiscussion, disabled, inlineId, editingName, triggerRef, onOpenEditor, onCloseEditor,
  onAttach, onReadingChange, onUnauthorized }: {
  userId: string
  budget: { text: number; sources: number }
  inDiscussion: string[]
  disabled: boolean
  inlineId?: string
  editingName: boolean
  triggerRef?: RefObject<HTMLButtonElement | null>
  onOpenEditor: (kind: InlineAttachmentKind, opener: HTMLButtonElement) => void
  onCloseEditor: () => void
  onAttach: (attachment: Attachment) => void
  onReadingChange: (reading: boolean) => void
  onUnauthorized: () => void
}) {
  const id = useId()
  const [menuOpen, setMenuOpen] = useState(false)
  const [pane, setPane] = useState<Pane | null>(null)
  const [fileStatus, setFileStatus] = useState<FileStatus | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const localOpener = useRef<HTMLButtonElement>(null)
  const opener = triggerRef ?? localOpener
  const menu = useRef<HTMLDivElement>(null)
  const statusPanel = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const reading = useRef<AbortController | null>(null)
  const room = Math.max(0, budget.text)
  const full = budget.sources <= 0 || room === 0
  const working = fileStatus !== null && 'progress' in fileStatus
  const fileError = fileStatus && 'error' in fileStatus ? fileStatus.error : ''
  const current = useRef({ room, full, disabled, onAttach })

  useLayoutEffect(() => { current.current = { room, full, disabled, onAttach } }, [room, full, disabled, onAttach])
  useEffect(() => () => reading.current?.abort(), [])

  const closeMenu = useCallback((restoreFocus: boolean) => {
    setMenuOpen(false)
    if (restoreFocus) opener.current?.focus()
  }, [opener])
  useDismiss(menuOpen, closeMenu, [opener, menu])
  useLayoutEffect(() => {
    const trigger = opener.current
    const panel = menuOpen ? menu.current : statusPanel.current
    if (!trigger || !panel) return
    const place = () => placeMaterialPanel(trigger, panel)
    place()
    const update = new AbortController()
    const { signal } = update
    window.addEventListener('resize', place, { signal })
    window.addEventListener('scroll', place, { capture: true, signal })
    window.visualViewport?.addEventListener('resize', place, { signal })
    window.visualViewport?.addEventListener('scroll', place, { signal })
    return () => update.abort()
  }, [menuOpen, working, fileError, inlineId, editingName, opener])
  useLayoutEffect(() => {
    if (menuOpen) menu.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
  }, [menuOpen])

  useLayoutEffect(() => {
    const element = dialog.current
    if (!pane || !element || element.open) return
    element.returnValue = ''
    element.showModal()
    element.querySelector<HTMLElement>('[data-material-focus]')?.focus({ preventScroll: true })
  }, [pane])

  function openEditor(kind: InlineAttachmentKind) {
    closeMenu(false)
    if (opener.current) onOpenEditor(kind, opener.current)
  }

  function pickFile() {
    closeMenu(true)
    setFileStatus(null)
    fileInput.current?.click()
  }

  function attach(attachment: Attachment) {
    if (!dialog.current?.open || full || disabled) return
    dialog.current.close('attached')
    onAttach(attachment)
  }

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file || full || disabled || inlineId || editingName || reading.current) return
    closeMenu(false)
    const controller = new AbortController()
    reading.current = controller
    onReadingChange(true)
    setFileStatus({ progress: '正在读取文件…' })
    try {
      const document = await readDocument(file, {
        signal: controller.signal,
        onProgress: (done, total) => {
          if (!controller.signal.aborted) setFileStatus({ progress: `正在读取 PDF（${done} / ${total} 页）…` })
        },
      })
      if (controller.signal.aborted) return
      const latest = current.current
      if (latest.disabled || latest.full) {
        setFileStatus({ error: '现在无法添加材料。请稍后重新选择文件。' })
        return
      }

      setFileStatus(null)
      if (document.kind === 'pdf' && document.pages.length > 1) {
        setPane({ kind: 'file', document })
        return
      }
      const text = document.kind === 'text' ? document.text.trim() : pagesText(document.pages, 1, 1)
      if (!text) throw new DocumentReadError('no_text')
      if (text.length > latest.room) {
        setPane({ kind: 'file', document })
      } else {
        latest.onAttach({ label: attachmentLabel(text, document.name), text })
      }
    } catch (cause) {
      if (!controller.signal.aborted) setFileStatus({ error: readErrors[cause instanceof DocumentReadError ? cause.reason : 'unreadable'] })
    } finally {
      if (reading.current === controller) {
        reading.current = null
        onReadingChange(false)
      }
    }
  }

  function cancelFile() {
    reading.current?.abort()
    reading.current = null
    onReadingChange(false)
    setFileStatus(null)
    opener.current?.focus({ preventScroll: true })
  }

  return <div className="material-attachment" onBlur={event => {
    if (menuOpen && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) closeMenu(false)
  }}>
    <button ref={opener} type="button" className="attach-material icon-button" disabled={disabled || editingName} aria-disabled={working || undefined}
      aria-label="添加材料" title="添加材料" aria-expanded={menuOpen || !!inlineId} aria-controls={inlineId ?? id + '-menu'} onClick={() => {
        if (working) return
        if (inlineId) { onCloseEditor(); return }
        setFileStatus(null)
        setMenuOpen(open => !open)
      }}>{icons.materialAdd}</button>
    <input ref={fileInput} type="file" aria-label="上传材料文件" accept={acceptedFiles} hidden
      onChange={event => void readFile(event)} />
    <div className="material-menu" id={id + '-menu'} ref={menu} hidden={!menuOpen}>
      {full ? <p role="status">这段讨论的材料已达上限。结束讨论后可以添加新材料。</p> : <ul>
          <li><button type="button" onClick={pickFile}>{icons.materialFile}上传文件</button></li>
          <li><button type="button" onClick={() => openEditor('text')}>{icons.materialPaste}粘贴原文</button></li>
          <li><button type="button" onClick={() => openEditor('page')}>{icons.materialLink}添加网页</button></li>
          <li><button type="button" onClick={() => { closeMenu(false); setPane({ kind: 'saved' }) }}>{icons.library}选择已保存材料</button></li>
        </ul>}
    </div>
    {!menuOpen && !inlineId && !editingName && fileStatus && <div className="material-file-status" ref={statusPanel}>
      {working && <><p role="status">{fileStatus.progress}</p><button type="button" onClick={cancelFile}>取消读取</button></>}
      {fileError && <><p role="alert">{fileError}</p><button type="button" disabled={disabled || full} onClick={pickFile}>重新选择文件</button>
        <button type="button" className="quiet" onClick={cancelFile}>关闭</button></>}
    </div>}
    {createPortal(<dialog ref={dialog} className="material-attachment-dialog" aria-labelledby={id + '-title'} onClose={() => {
      setPane(null)
      if (dialog.current?.returnValue !== 'attached') opener.current?.focus({ preventScroll: true })
    }}>
      {pane && <>
        <header className="material-dialog-heading">
          <h2 id={id + '-title'}>{paneTitle(pane)}</h2>
          <button type="button" className="quiet material-close" aria-label="关闭材料窗口" title="关闭"
            onClick={() => dialog.current?.close()}>{icons.materialClose}</button>
        </header>
        {pane.kind === 'saved' && <SavedMaterialChooser userId={userId} room={room} inDiscussion={inDiscussion}
          onUnauthorized={onUnauthorized} onAttach={attach} />}
        {pane.kind === 'file' && (pane.document.kind === 'pdf'
          ? <PdfAttachmentForm document={pane.document} room={room} onAttach={attach} />
          : <TextAttachmentForm initialText={pane.document.text} initialLabel={pane.document.name} room={room} onAttach={attach} />)}
      </>}
    </dialog>, document.body)}
  </div>
}
