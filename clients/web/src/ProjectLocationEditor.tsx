import { useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { projectNameLimit } from '../../../src/contracts/project'
import { DialogHeading, Modal } from './ui/overlays'
import { Button, Form, Input, Label } from './ui/controls'
import { Box, Paragraph } from './ui/elements'

export function ProjectLocationEditor({ title, nameLabel, initialName = '', onSave, onClose, returnFocus }: {
  title: string
  nameLabel: string
  initialName?: string
  onSave: (name: string) => Promise<string | null>
  onClose: () => void
  returnFocus?: () => HTMLElement | null
}) {
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  const selectName = useRef(true)
  const [name, setName] = useState(initialName)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = name.trim()
    if (busy || !value || value === initialName) return
    setBusy(true)
    setFailure('')
    const problem = await onSave(value)
    setBusy(false)
    if (problem) setFailure(problem)
    else onClose()
  }

  return <Modal open onOpenChange={open => { if (!open) onClose() }} busy={busy} initialFocus={field} finalFocus={returnFocus}
    className="ui-dialog" aria-labelledby={id + '-title'}>
    <DialogHeading id={id + '-title'} title={title} />
    <Form className="ui-dialog-form" onSubmit={event => void submit(event)} aria-busy={busy}>
      <Box className="ui-dialog-body ui-dialog-fields">
        <Label htmlFor={id + '-name'}>{nameLabel}</Label>
        <Input ref={field} id={id + '-name'} value={name} required maxLength={projectNameLimit} readOnly={busy}
          aria-describedby={failure ? id + '-problem' : undefined}
          onFocus={event => {
            if (selectName.current) event.currentTarget.select()
            selectName.current = false
          }}
          onChange={event => { setName(event.target.value); setFailure('') }} />
        {failure && <Paragraph id={id + '-problem'} className="form-error" role="alert">{failure}</Paragraph>}
      </Box>
      <Box className="ui-dialog-actions">
        <Button type="button" disabled={busy} onClick={onClose}>取消</Button>
        <Button type="submit" className="primary" disabled={busy || !name.trim() || name.trim() === initialName}>
          {busy ? '正在保存…' : '保存'}
        </Button>
      </Box>
    </Form>
  </Modal>
}
