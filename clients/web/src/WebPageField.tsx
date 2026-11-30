import { useEffect, useId, useRef, useState } from 'react'
import type { MaterialItem } from '../../../src/contracts/material'
import { readWebPage, siteName, WebPageReadError } from './web-page-client'

// Names the site a material was read from and opens the page in a new tab.
export function SourceSite({ url }: { url: string }) {
  return <a className="source-site" href={url} target="_blank" rel="noopener noreferrer" aria-label={`打开原网页（${siteName(url)}）`}>
    {siteName(url)}</a>
}

// A web address the server reads into the library. It sits inside another form, so Enter reads the page instead of
// submitting that form. Progress goes to the surrounding form's status, so the dialog keeps one live region.
export function WebPageField({ userId, disabled, onRead, onStatus, onUnauthorized }: {
  userId: string
  disabled: boolean
  onRead: (material: MaterialItem) => void
  onStatus: (text: string) => void
  onUnauthorized: () => void
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const reading = useRef<AbortController | null>(null)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => () => reading.current?.abort(), [])

  async function read() {
    const address = url.trim()
    if (busy) return
    if (!address) { setError('请输入网页地址。'); input.current?.focus(); return }
    const controller = new AbortController()
    reading.current = controller
    setBusy(true)
    setError('')
    onStatus('正在读取网页，最多需要 15 秒…')
    try {
      const material = await readWebPage(userId, address, controller.signal)
      setUrl('')
      onStatus('')
      onRead(material)
    } catch (cause) {
      if (controller.signal.aborted) return
      onStatus('')
      if (cause instanceof WebPageReadError && cause.unauthorized) return onUnauthorized()
      setError(cause instanceof Error ? cause.message : '暂时无法读取网页。')
      input.current?.focus()
    } finally {
      if (reading.current === controller) reading.current = null
      setBusy(false)
    }
  }

  return <div className="web-page-field">
    <label htmlFor={id + '-url'}>从网页读取</label>
    <div className="web-page-row">
      <input ref={input} id={id + '-url'} type="url" inputMode="url" autoComplete="url" placeholder="https://" value={url}
        disabled={disabled} readOnly={busy} aria-invalid={!!error || undefined} aria-describedby={error ? id + '-error' : undefined}
        onChange={event => { setUrl(event.target.value); setError('') }}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void read() } }} />
      <button type="button" disabled={disabled || busy} onClick={() => void read()}>{busy ? '正在读取…' : '读取网页'}</button>
    </div>
    {error && <p id={id + '-error'} role="alert" className="form-error">{error}</p>}
  </div>
}
