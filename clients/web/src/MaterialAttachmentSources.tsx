import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { MaterialItem } from '../../../src/contracts/material'
import { HttpError } from './api'
import { icons } from './icons'
import type { Attachment } from './material-draft'
import { readObject } from './objects-client'
import { formatCount, matchesQuery } from './ui'
import { readWebPage, siteName, WebPageReadError } from './web-page-client'
import { Button, Form, Input, Label } from './ui/controls'
import { Box, Inline, ListItem, Paragraph, SmallText, Strong, UnorderedList } from './ui/elements'

type SourceProps = {
  userId: string
  room: number
  inDiscussion: string[]
  onAttach: (attachment: Attachment) => void
  onUnauthorized: () => void
}

const attachmentOf = (item: MaterialItem): Attachment => ({ materialId: item.id, label: item.label, length: item.length })
const alreadyInDiscussion = (item: MaterialItem, sources: string[]) => sources.includes('material:' + item.id)

export function WebPageAttachmentForm({ fieldId, userId, room, inDiscussion, onAttach, onUnauthorized }: SourceProps & { fieldId: string }) {
  const errorId = fieldId + '-error'
  const reading = useRef<AbortController | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => () => reading.current?.abort(), [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    event.stopPropagation()
    if (reading.current) return
    const url = String(new FormData(event.currentTarget).get('url')).trim()
    if (!url) { setError('输入网页地址后即可读取。'); field.current?.focus(); return }
    const controller = new AbortController()
    reading.current = controller
    setBusy(true)
    setError('')
    try {
      const material = await readWebPage(userId, url, controller.signal)
      if (controller.signal.aborted) return
      if (alreadyInDiscussion(material, inDiscussion)) setError('这份网页已在当前讨论中。')
      else if (material.length > room) {
        setError(`已保存到资料库。网页有 ${formatCount(material.length)} 字，这段讨论还能添加 ${formatCount(room)} 字。`)
      } else onAttach(attachmentOf(material))
    } catch (cause) {
      if (controller.signal.aborted) return
      if (cause instanceof WebPageReadError && cause.unauthorized) onUnauthorized()
      else setError(cause instanceof Error ? cause.message : '暂时无法读取网页。请重试。')
      field.current?.focus()
    } finally {
      if (reading.current === controller) reading.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <Form className="material-attachment-form" onSubmit={event => void submit(event)} noValidate>
    <Box className="material-field-action">
      <Input ref={field} id={fieldId} name="url" type="url" autoComplete="url" placeholder="https://example.com/article" data-material-focus
        required readOnly={busy} aria-invalid={!!error || undefined} aria-describedby={error ? errorId : undefined}
        onChange={() => setError('')} />
      <Button type="submit" className="primary" disabled={busy}>{busy ? '正在读取…' : '读取并添加'}</Button>
    </Box>
    {busy && <Paragraph className="material-help" role="status">正在读取网页…</Paragraph>}
    {error && <Paragraph id={errorId} role="alert" className="form-error">{error}</Paragraph>}
  </Form>
}

export function SavedMaterialChooser({ userId, room, inDiscussion, onAttach, onUnauthorized }: SourceProps) {
  const id = useId()
  const [query, setQuery] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [materials, setMaterials] = useState<MaterialItem[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const library = await readObject('material', userId, controller.signal)
        if (!controller.signal.aborted) setMaterials(library.materials)
      } catch (cause) {
        if (controller.signal.aborted) return
        if (cause instanceof HttpError && cause.status === 401) onUnauthorized()
        else setFailed(true)
      }
    }
    void load()
    return () => controller.abort()
  }, [attempt, userId, onUnauthorized])

  if (failed) return <Box className="material-attachment-form">
    <Paragraph role="alert" className="form-error">暂时无法读取已保存材料。</Paragraph>
    <Button type="button" onClick={() => { setFailed(false); setAttempt(current => current + 1) }}>重新读取材料</Button>
  </Box>
  if (!materials) return <Paragraph role="status" className="material-help">正在读取已保存材料…</Paragraph>
  if (!materials.length) return <Paragraph className="material-help">讨论过的原文会保存在这里。</Paragraph>

  const shown = materials.filter(item => matchesQuery(query, item.label, item.sourceUrl))
  return <Box className="material-attachment-form">
    <Label htmlFor={id + '-query'}>搜索材料</Label>
    <Input type="search" id={id + '-query'} value={query} onChange={event => setQuery(event.currentTarget.value)} />
    {shown.length ? <UnorderedList className="material-source-list">{shown.map(item => {
      const reason = alreadyInDiscussion(item, inDiscussion) ? '已在讨论中' : item.length > room ? '超出剩余字数' : ''
      return <ListItem key={item.id}>
        <Button type="button" disabled={!!reason} aria-label={reason ? `${item.label} · ${reason}` : `选用 ${item.label}`}
          onClick={() => onAttach(attachmentOf(item))}>
          {item.sourceUrl ? icons.materialLink : icons.materialFile}
          <Inline><Strong>{item.label}</Strong><SmallText>{formatCount(item.length)} 字{item.sourceUrl && ` · ${siteName(item.sourceUrl)}`}</SmallText></Inline>
          {reason && <SmallText>{reason}</SmallText>}
        </Button>
      </ListItem>
    })}</UnorderedList> : <Paragraph role="status" className="material-help">没有找到相关材料。试试其他名称。</Paragraph>}
  </Box>
}
