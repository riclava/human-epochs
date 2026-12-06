import { useRef, useState } from 'react'
import type { MaterialItem } from '../../../src/contracts/material'
import { startConversationDraft } from './conversation-draft'
import type { LibrarySectionProps } from './LibraryView'
import { useObject } from './objects-client'
import { conversationHref } from './routes'
import { ConfirmDialog, formatCount, formatDay, matchesQuery, RowActions } from './ui'
import { SourceSite } from './WebPageField'

export function LibraryMaterials({ userId, onUnauthorized, initial, onChange, query, headingRef }: LibrarySectionProps<'material'>) {
  const { view, loadError, reload: load, send } = useObject('material', userId, onUnauthorized, { initial, onChange })
  const materials = view?.materials ?? null
  const [deleting, setDeleting] = useState<MaterialItem | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [status, setStatus] = useState('')
  const deleted = useRef(false)
  const returnFocus = useRef<HTMLElement | null>(null)

  async function remove() {
    if (!deleting || busy) return
    setBusy(true)
    setFailure('')
    const outcome = await send({ operation: 'delete', materialId: deleting.id })
    setBusy(false)
    if (outcome.ok) {
      setStatus(`已删除「${deleting.label}」。`)
      deleted.current = true
      setDeleting(null)
    } else if (outcome.reason === 'missing') setFailure('这份材料已不存在。列表已刷新。')
    else if (outcome.reason !== 'signed_out') setFailure(outcome.problem)
  }

  // A new conversation opens with the material already chosen; the question is still the user's to write.
  function discuss(item: MaterialItem) {
    const conversationId = crypto.randomUUID()
    startConversationDraft(userId, conversationId, { attachment: { materialId: item.id, label: item.label, length: item.length } })
    window.location.hash = conversationHref(conversationId)
  }

  const shown = materials?.filter(item => matchesQuery(query, item.label, item.sourceUrl)) ?? []
  return <div className="material-library-page">
    <p role="status" className="sr-only">{status}</p>
    {loadError && <div className="notice notice-error">
      <p role="alert">暂时无法读取材料。请检查网络连接后重试。</p>
      <button type="button" onClick={() => void load()}>重新读取</button>
    </div>}
    {materials && !materials.length && <div className="empty-state"><p className="empty-state-title">还没有保存过材料</p>
      <p>在对话里通过「附加原文」粘贴文字、读取文件或网页后，它会出现在这里，之后可以在任何对话里直接选用。</p></div>}
    {materials && materials.length > 0 && !shown.length && <p className="empty-state">没有找到「{query}」相关的材料。</p>}
    {shown.length > 0 && <ul className="object-list material-items">
      {shown.map(item => <li key={item.id} className="object-row">
        <div className="object-main">
          <h2 className="object-title">{item.label}</h2>
          <p className="object-detail">{formatCount(item.length)} 字 · {item.sourceUrl && item.fetchedAt
            ? <>{formatDay(item.fetchedAt)} 读取自 <SourceSite url={item.sourceUrl} /></> : <>{formatDay(item.createdAt)} 保存</>} · {item.conversations
            ? `用于 ${item.conversations} 个对话` : '还没有在对话里使用'}</p>
        </div>
        <RowActions label={item.label + ' 的操作'}>{close => <>
          <button type="button" onClick={() => { close(false); discuss(item) }} aria-label={`在新对话中讨论 ${item.label}`}>在新对话中讨论</button>
          <button type="button" className="danger" aria-label={`删除 ${item.label}`} onClick={event => {
            returnFocus.current = event.currentTarget.closest('.row-actions')?.querySelector<HTMLElement>('.row-actions-toggle') ?? null
            close(false)
            setFailure('')
            setDeleting(item)
          }}>删除</button>
        </>}</RowActions>
      </li>)}
    </ul>}
    <ConfirmDialog open={!!deleting} title="删除这份材料？" confirmLabel="删除材料" busyLabel="正在删除…" busy={busy} error={failure}
      onConfirm={() => void remove()} onClose={() => {
        setDeleting(null)
        // The deleted item's actions are gone, so focus returns to the page heading.
        if (deleted.current) headingRef.current?.focus()
        else returnFocus.current?.focus()
        deleted.current = false
      }}>
      {deleting && <p>「{deleting.label}」的全文会被删除，无法恢复。读过它的对话里，相关回复和以它为依据的复习也会一并清除；对话本身和你发出的消息会保留。</p>}
    </ConfirmDialog>
  </div>
}
