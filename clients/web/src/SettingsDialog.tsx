import { useId, useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
import { DialogHeading, Modal } from './ui/overlays'
import { Box } from './ui/elements'

export const settingsTitles = {
  account: '账号设置',
  operations: '运营设置',
}

export type SettingsPanel = keyof typeof settingsTitles

export function SettingsDialog({ panel, titleRef, returnFocus, busy, onClose, children }: {
  panel: SettingsPanel
  titleRef?: RefObject<HTMLHeadingElement | null>
  returnFocus: () => HTMLElement | null
  busy: boolean
  onClose: () => void
  children: ReactNode
}) {
  const id = useId()
  const localTitle = useRef<HTMLHeadingElement>(null)
  const heading = titleRef ?? localTitle
  const title = settingsTitles[panel]

  return <Modal open onOpenChange={next => { if (!next) onClose() }} busy={busy}
    className="ui-dialog settings-dialog" data-settings-panel={panel}
    aria-labelledby={id} initialFocus={heading} finalFocus={returnFocus}>
    <DialogHeading id={id} title={title} titleRef={heading} busy={busy} onClose={onClose} />
    <Box className="ui-dialog-body settings-dialog-body">{children}</Box>
  </Modal>
}
