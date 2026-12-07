import { useLayoutEffect, useRef } from 'react'
import { RenameMaterialForm, TextAttachmentForm } from './MaterialAttachmentForms'
import { WebPageAttachmentForm } from './MaterialAttachmentSources'
import { icons } from './icons'
import type { Attachment } from './material-draft'
import { Button, Label } from './ui/controls'
import { Header, Section } from './ui/elements'

const editors = {
  text: { title: '粘贴原文', field: '原文' },
  page: { title: '添加网页', field: '网页地址' },
  rename: { title: '重命名材料', field: '材料名称' },
}

export function InlineMaterialEditor({ id, kind, name, userId, room, inDiscussion, onAttach, onRename, onCancel, onUnauthorized }: {
  id: string
  kind: keyof typeof editors
  name?: string
  userId: string
  room: number
  inDiscussion: string[]
  onAttach: (attachment: Attachment) => void
  onRename: (label: string) => void
  onCancel: () => void
  onUnauthorized: () => void
}) {
  const panel = useRef<HTMLElement>(null)
  const { title, field } = editors[kind]
  const fieldId = id + '-field'

  useLayoutEffect(() => {
    panel.current?.querySelector<HTMLElement>('[data-material-focus]')?.focus()
  }, [kind])

  return <Section ref={panel} id={id} className="material-inline-editor" aria-label={title}>
    <Header>
      <Label htmlFor={fieldId}>{field}</Label>
      <Button type="button" className="quiet material-close" aria-label={`关闭${kind === 'rename' ? '重命名' : title}`}
        onClick={onCancel}>{icons.materialClose}</Button>
    </Header>
    {kind === 'text' && <TextAttachmentForm fieldId={fieldId} room={room} onAttach={onAttach} />}
    {kind === 'page' && <WebPageAttachmentForm fieldId={fieldId} userId={userId} room={room} inDiscussion={inDiscussion}
      onAttach={onAttach} onUnauthorized={onUnauthorized} />}
    {kind === 'rename' && <RenameMaterialForm fieldId={fieldId} name={name ?? ''} onRename={onRename} />}
  </Section>
}
