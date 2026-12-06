import { useId, useRef, useState, type FormEvent } from 'react'
import { materialLabelLimit } from '../../../src/contracts/conversation'
import { pageRangeLabel, pagesText, pagesThatFit, type DocumentText } from './document-text'
import { attachmentLabel, type Attachment } from './material-draft'
import { formatCount } from './ui'

export function TextAttachmentForm({ fieldId, initialText = '', initialLabel = '', room, onAttach }: {
  fieldId?: string
  initialText?: string
  initialLabel?: string
  room: number
  onAttach: (attachment: Attachment) => void
}) {
  const id = useId()
  const textId = fieldId ?? id + '-text'
  const field = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(initialText)
  const [label, setLabel] = useState(initialLabel.trim().slice(0, materialLabelLimit))
  const [missing, setMissing] = useState(false)
  const [trimmed, setTrimmed] = useState(false)
  const body = text.trim()
  const tooLong = body.length > room

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    event.stopPropagation()
    if (!body || tooLong) {
      setMissing(!body)
      field.current?.focus()
    } else onAttach({ text: body, label: attachmentLabel(body, label) })
  }

  return <form className="material-attachment-form" onSubmit={submit} noValidate>
    {!fieldId && <label htmlFor={textId}>原文</label>}
    <textarea ref={field} id={textId} rows={fieldId ? 1 : 4} value={text} required data-material-focus
      aria-invalid={missing || tooLong || undefined} aria-describedby={missing || tooLong ? id + '-error' : undefined}
      onChange={event => { setText(event.target.value); setMissing(false); setTrimmed(false) }} />
    {missing && <p id={id + '-error'} role="alert" className="form-error">粘贴原文后即可添加。</p>}
    {tooLong && <div className="material-excerpt-limit">
      <p id={id + '-error'} role="alert" className="form-error">原文有 {formatCount(body.length)} 字，这段讨论还能添加 {formatCount(room)} 字。</p>
      {room > 0 && <button type="button" onClick={() => {
        setText(body.slice(0, room))
        setLabel(name => name && !name.endsWith('（节选）') ? name.slice(0, materialLabelLimit - 4) + '（节选）' : name)
        setTrimmed(true)
        field.current?.focus()
      }}>只保留前 {formatCount(room)} 字</button>}
    </div>}
    {trimmed && <p className="material-help" role="status">已保留前 {formatCount(room)} 字。</p>}
    <div className="material-text-actions">
      <details className="material-name">
        <summary>名称（可选）</summary>
        <label htmlFor={id + '-name'} className="sr-only">材料名称</label>
        <input id={id + '-name'} value={label} maxLength={materialLabelLimit} onChange={event => setLabel(event.target.value)} />
      </details>
      <button type="submit" className="primary" disabled={tooLong}>添加到对话</button>
    </div>
  </form>
}

export function RenameMaterialForm({ fieldId, name, onRename }: { fieldId: string; name: string; onRename: (label: string) => void }) {
  const errorId = fieldId + '-error'
  const field = useRef<HTMLInputElement>(null)
  const [invalid, setInvalid] = useState(false)

  return <form className="material-attachment-form" noValidate onSubmit={event => {
    event.preventDefault()
    const label = field.current?.value.trim()
    if (label) onRename(label)
    else { setInvalid(true); field.current?.focus() }
  }}>
    <div className="material-field-action">
      <input ref={field} id={fieldId} defaultValue={name} required maxLength={materialLabelLimit} data-material-focus
        aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined} onChange={() => setInvalid(false)} />
      <button className="primary" type="submit">保存名称</button>
    </div>
    {invalid && <p className="form-error" role="alert" id={errorId}>请填写材料名称。</p>}
  </form>
}

export function PdfAttachmentForm({ document, room, onAttach }: {
  document: Extract<DocumentText, { kind: 'pdf' }>
  room: number
  onAttach: (attachment: Attachment) => void
}) {
  const id = useId()
  const count = document.pages.length
  const [fromValue, setFrom] = useState('1')
  const [toValue, setTo] = useState(() => String(Math.max(1, pagesThatFit(document.pages, room))))
  const from = Number(fromValue)
  const to = Number(toValue)
  const valid = Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to >= from && to <= count
  const text = valid ? pagesText(document.pages, from, to) : ''
  const tooLong = text.length > room

  function addPages(excerpt: string, shortened = false) {
    const name = pageRangeLabel(document.name, document.pages, from, to)
    const label = shortened ? name.slice(0, materialLabelLimit - 4) + '（节选）' : name
    onAttach({ text: excerpt, label: attachmentLabel(excerpt, label) })
  }

  return <form className="material-attachment-form" onSubmit={event => {
    event.preventDefault()
    event.stopPropagation()
    if (valid && !tooLong) addPages(text)
  }}>
    <p className="material-help material-filename">{document.name}</p>
    <fieldset className="material-page-range" aria-describedby={id + '-range-help'}>
      <legend>页码范围（共 {formatCount(count)} 页）</legend>
      <label>起始页 <input type="number" required min={1} max={count} value={fromValue} data-material-focus
        aria-invalid={!valid || undefined} onChange={event => setFrom(event.currentTarget.value)} /></label>
      <label>结束页 <input type="number" required min={1} max={count} value={toValue}
        aria-invalid={!valid || undefined} onChange={event => setTo(event.currentTarget.value)} /></label>
    </fieldset>
    <div className={valid && !tooLong ? 'material-help' : 'form-error'} id={id + '-range-help'} role="status">
      {!valid ? `选择第 1–${formatCount(count)} 页，结束页须等于或晚于起始页。`
        : tooLong ? `所选页面有 ${formatCount(text.length)} 字，这段讨论还能添加 ${formatCount(room)} 字。请选择较少的页。`
          : `所选页面共 ${formatCount(text.length)} 字。`}
    </div>
    <div className="material-dialog-actions">
      {tooLong && room > 0 ? <button type="button" className="primary" onClick={() => addPages(text.slice(0, room), true)}>
        添加前 {formatCount(room)} 字</button>
        : <button type="submit" className="primary" disabled={!valid || tooLong}>添加到对话</button>}
    </div>
  </form>
}
