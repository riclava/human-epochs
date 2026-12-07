import { useEffect, useRef, useState } from 'react'
import { materialTextLimit } from '../../../src/contracts/conversation'
import { startConversationDraft } from './conversation-draft'
import { attachmentLabel, type Attachment } from './material-draft'
import { conversationHref, shareRoute } from './routes'
import { useHash } from './use-hash'
import { firstWebAddress, readWebPage, siteName, WebPageReadError } from './web-page-client'
import type { WorkspacePageProps } from './workspace-pages'
import { Button, Link } from './ui/controls'
import { Box, Description, DescriptionList, Header, Heading, Inline, Paragraph, SmallText, Strong, Term } from './ui/elements'

const count = (value: number) => value.toLocaleString('zh-CN')

// What arrived from another app: the page to read, if any, and the text that came with it apart from that address.
function sharedSources(hash: string) {
  const shared = shareRoute(hash) ?? { title: '', text: '', url: '' }
  const url = shared.url || firstWebAddress(shared.text) || ''
  const text = (url ? shared.text.replace(url, '') : shared.text).trim()
  // Many apps put the page title in the text as well; that is not worth attaching on its own.
  return { title: shared.title.trim(), url, text: text === shared.title.trim() ? '' : text }
}

// Content shared from another app goes into the draft of a new conversation, where the user writes the question.
// A shared page is read into the library; shared text without a page is attached as pasted text.
export function SharePage({ userId, onUnauthorized, heading }: WorkspacePageProps) {
  const { title, url, text } = sharedSources(useHash())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const reading = useRef<AbortController | null>(null)
  const errorRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => () => reading.current?.abort(), [])
  useEffect(() => { if (error) errorRef.current?.focus() }, [error])

  function open(attachment: Attachment) {
    const conversationId = crypto.randomUUID()
    if (!startConversationDraft(userId, conversationId, { attachment })) {
      setError('浏览器不允许保存草稿，无法带入。可以在对话里用「添加材料」添加。')
      return
    }
    window.location.replace(conversationHref(conversationId))
  }

  async function bringPage() {
    if (busy) return
    const controller = new AbortController()
    reading.current = controller
    setBusy(true)
    setError('')
    try {
      const material = await readWebPage(userId, url, controller.signal)
      open({ materialId: material.id, label: material.label, length: material.length })
    } catch (cause) {
      if (controller.signal.aborted) return
      if (cause instanceof WebPageReadError && cause.unauthorized) return onUnauthorized()
      setError(cause instanceof Error ? cause.message : '暂时无法读取网页。')
    } finally {
      if (reading.current === controller) reading.current = null
      setBusy(false)
    }
  }

  function bringText() {
    if (text.length > materialTextLimit) {
      setError(`文字有 ${count(text.length)} 字，超过单份原文的上限 ${count(materialTextLimit)} 字。请只分享需要讨论的部分。`)
      return
    }
    open({ label: attachmentLabel(text, title), text })
  }

  return <Box className="settings-content share-page">
    <Header className="settings-heading">
      <Heading level={1} id={heading.id} tabIndex={-1}>带入对话</Heading>
      <Paragraph>分享来的内容会作为原文放进一段新对话，你写好问题后再发送。</Paragraph>
    </Header>
    {!url && !text ? <Paragraph className="learning-empty">没有收到可以带入的网页或文字。请在其他应用里重新分享，或直接开始对话。</Paragraph>
      : <DescriptionList className="share-items">
        {url && <><Term>网页</Term><Description>{title && <Strong>{title}</Strong>}<Inline>{siteName(url)}</Inline><SmallText>{url}</SmallText></Description></>}
        {text && <><Term>文字</Term><Description><Paragraph>{text.length > 280 ? text.slice(0, 280) + '…' : text}</Paragraph><SmallText>{count(text.length)} 字</SmallText></Description></>}
      </DescriptionList>}
    <Paragraph className="share-status" role="status">{busy ? '正在读取网页，最多需要 15 秒…' : ''}</Paragraph>
    {error && <Paragraph ref={errorRef} tabIndex={-1} role="alert" className="form-error">{error}</Paragraph>}
    <Box className="memory-actions">
      {url && <Button type="button" className="primary" disabled={busy} onClick={() => void bringPage()}>
        {busy ? '正在读取…' : '读取网页，带入新对话'}</Button>}
      {text && <Button type="button" className={url ? undefined : 'primary'} disabled={busy} onClick={bringText}>
        {url ? '只带入文字' : '带入新对话'}</Button>}
      <Link className="button-link" href="#/">不带入，去对话</Link>
    </Box>
  </Box>
}
