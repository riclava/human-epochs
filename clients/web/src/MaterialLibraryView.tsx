import { useEffect, useRef, useState } from 'react'
import type { MaterialItem } from '../../../src/contracts/material'
import { useObject } from './objects-client'
import type { WorkspacePageProps } from './workspace-pages'
import { SourceSite } from './WebPageField'

const count = (value: number) => value.toLocaleString('zh-CN')
const day = (iso: string) => new Date(iso).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })

export function MaterialLibraryView({ userId, onUnauthorized, heading }: WorkspacePageProps) {
  const { view, loadError, reload: load, send } = useObject('material', userId, onUnauthorized)
  const library = view?.materials ?? null
  const [deleting, setDeleting] = useState<MaterialItem | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [status, setStatus] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => { if (deleting) dialog.current?.showModal() }, [deleting])

  async function remove() {
    if (!deleting || busy) return
    setBusy(true)
    setFailure('')
    const outcome = await send({ operation: 'delete', materialId: deleting.id })
    setBusy(false)
    if (outcome.ok) {
      setStatus(`已删除「${deleting.label}」。`)
      dialog.current?.close()
      // The deleted item's button is gone, so focus returns to the page heading.
      headingRef.current?.focus()
    } else if (outcome.reason === 'missing') setFailure('这份材料已不存在。列表已刷新。')
    else if (outcome.reason !== 'signed_out') setFailure(outcome.problem)
  }

  return <div className="settings-content material-library-page">
    <header className="settings-heading">
      <h1 id={heading.id} ref={headingRef} tabIndex={-1}>{heading.text}</h1>
      <p>你附加过的原文和读取过的网页都保存在这里，可以在任何对话里通过「附加原文」直接选用。</p>
    </header>
    <p role="status" className="sr-only">{status}</p>
    {loadError && <div className="notice notice-error">
      <p role="alert">暂时无法读取材料。请检查网络连接后重试。</p>
      <button type="button" onClick={() => void load()}>重新读取</button>
    </div>}
    {library && !library.length && <p className="learning-empty">还没有保存过材料。在对话里附加原文后，它会出现在这里。</p>}
    {library && library.length > 0 && <ul className="material-items">
      {library.map(item => <li key={item.id}>
        <div>
          <h2>{item.label}</h2>
          <p>{count(item.length)} 字 · {item.sourceUrl && item.fetchedAt
            ? <>{day(item.fetchedAt)} 读取自 <SourceSite url={item.sourceUrl} /></> : <>{day(item.createdAt)} 保存</>} · {item.conversations
            ? `用于 ${item.conversations} 个对话` : '还没有在对话里使用'}</p>
        </div>
        <button type="button" onClick={() => { setFailure(''); setDeleting(item) }} aria-label={`删除 ${item.label}`}>删除</button>
      </li>)}
    </ul>}
    <dialog ref={dialog} className="memory-dialog" aria-labelledby="material-delete-title"
      onCancel={event => { if (busy) event.preventDefault() }} onClose={() => setDeleting(null)}>
      <h2 id="material-delete-title">删除这份材料？</h2>
      {deleting && <p>「{deleting.label}」的全文会被删除，无法恢复。读过它的对话里，相关回复和以它为依据的复习也会一并清除；对话本身和你发出的消息会保留。</p>}
      {failure && <p role="alert" className="form-error">{failure}</p>}
      <div className="memory-actions">
        <button type="button" autoFocus disabled={busy} onClick={() => dialog.current?.close()}>取消</button>
        <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>{busy ? '正在删除…' : '删除材料'}</button>
      </div>
    </dialog>
  </div>
}
