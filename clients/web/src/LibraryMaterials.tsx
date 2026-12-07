import { useRef, useState } from 'react'
import type { MaterialItem } from '../../../src/contracts/material'
import { startConversationDraft } from './conversation-draft'
import type { LibrarySectionProps } from './LibraryView'
import { useObject } from './objects-client'
import { conversationHref } from './routes'
import { ConfirmDialog, formatCount, formatDay, matchesQuery, RowActions } from './ui'
import { SourceSite } from './SourceSite'
import { Button } from './ui/controls'
import { Box, Heading, ListItem, Paragraph, UnorderedList } from './ui/elements'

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
  return <Box className="material-library-page">
    <Paragraph role="status" className="sr-only">{status}</Paragraph>
    {loadError && <Box className="notice notice-error">
      <Paragraph role="alert">暂时无法读取材料。请检查网络连接后重试。</Paragraph>
      <Button type="button" onClick={() => void load()}>重新读取</Button>
    </Box>}
    {materials && !materials.length && <Box className="empty-state"><Paragraph className="empty-state-title">还没有保存过材料</Paragraph>
      <Paragraph>在对话里用「添加材料」讨论原文后，可以在这里找到它。</Paragraph></Box>}
    {materials && materials.length > 0 && !shown.length && <Paragraph className="empty-state">没有找到「{query}」相关的材料。</Paragraph>}
    {shown.length > 0 && <UnorderedList className="object-list material-items">
      {shown.map(item => <ListItem key={item.id} className="object-row">
        <Box className="object-main">
          <Heading level={2} className="object-title">{item.label}</Heading>
          <Paragraph className="object-detail">{formatCount(item.length)} 字 · {item.sourceUrl && item.fetchedAt
            ? <>{formatDay(item.fetchedAt)} 读取自 <SourceSite url={item.sourceUrl} /></> : <>{formatDay(item.createdAt)} 保存</>} · {item.conversations
            ? `用于 ${item.conversations} 个对话` : '还没有在对话里使用'}</Paragraph>
        </Box>
        <RowActions label={item.label + ' 的操作'}>{close => <>
          <Button type="button" onClick={() => { close(false); discuss(item) }} aria-label={`在新对话中讨论 ${item.label}`}>在新对话中讨论</Button>
          <Button type="button" className="danger" aria-label={`删除 ${item.label}`} onClick={event => {
            returnFocus.current = event.currentTarget.closest('.row-actions')?.querySelector<HTMLElement>('.row-actions-toggle') ?? null
            close(false)
            setFailure('')
            setDeleting(item)
          }}>删除</Button>
        </>}</RowActions>
      </ListItem>)}
    </UnorderedList>}
    <ConfirmDialog open={!!deleting} title="删除这份材料？" confirmLabel="删除材料" busyLabel="正在删除…" busy={busy} error={failure}
      onConfirm={() => void remove()} onClose={() => {
        setDeleting(null)
        // The deleted item's actions are gone, so focus returns to the page heading.
        if (deleted.current) headingRef.current?.focus()
        else returnFocus.current?.focus()
        deleted.current = false
      }}>
      {deleting && <Paragraph>「{deleting.label}」的全文会被删除，无法恢复。读过它的对话里，相关回复和以它为依据的复习也会一并清除；对话本身和你发出的消息会保留。</Paragraph>}
    </ConfirmDialog>
  </Box>
}
