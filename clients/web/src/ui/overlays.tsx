import { AlertDialog } from '@base-ui/react/alert-dialog'
import { Dialog } from '@base-ui/react/dialog'
import { Popover } from '@base-ui/react/popover'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactElement, ReactNode, Ref } from 'react'
import { icons } from '../icons'
import { Button } from './controls'
import { Box, Header, Heading, Paragraph } from './elements'
import './overlays.css'

let modalCount = 0

function useInertApp(open: boolean) {
  useLayoutEffect(() => {
    if (!open) return
    const root = document.getElementById('root')
    if (!root) return
    modalCount += 1
    root.inert = true
    return () => {
      modalCount -= 1
      if (modalCount === 0) root.inert = false
    }
  }, [open])
}

type ModalProps = Omit<Dialog.Popup.Props, 'className' | 'render'> & {
  className: string
  ref?: Ref<HTMLDivElement>
  open: boolean
  onOpenChange: (open: boolean) => void
  dismissOnOutside?: boolean
  busy?: boolean
}

function ModalPanel({ className, ...props }: Dialog.Popup.Props & { className: string; ref?: Ref<HTMLDivElement> }) {
  return <Dialog.Portal>
    <Dialog.Backdrop className="ui-modal-backdrop" forceRender />
    <Dialog.Viewport className="ui-modal-viewport">
      <Dialog.Popup {...props} className={`ui-modal ${className}`} />
    </Dialog.Viewport>
  </Dialog.Portal>
}

export function Modal({ open, onOpenChange, dismissOnOutside = false, busy, ...props }: ModalProps) {
  useInertApp(open)
  return <Dialog.Root open={open} disablePointerDismissal={!dismissOnOutside}
    onOpenChange={(next, details) => {
      if (!next && busy) details.cancel()
      else onOpenChange(next)
    }}>
    <ModalPanel {...props} />
  </Dialog.Root>
}

export function DialogHeading({ id, title, titleRef, onClose, closeRef, closeLabel = `关闭${title}`, busy }: {
  id: string
  title: string
  titleRef?: Ref<HTMLHeadingElement>
  onClose?: () => void
  closeRef?: Ref<HTMLButtonElement>
  closeLabel?: string
  busy?: boolean
}) {
  return <Header className="ui-dialog-heading">
    <Heading level={2} id={id} ref={titleRef} tabIndex={titleRef ? -1 : undefined}>{title}</Heading>
    {onClose && <Button ref={closeRef} type="button" className="quiet ui-dialog-close" aria-label={closeLabel} disabled={busy}
      onClick={onClose}>{icons.materialClose}</Button>}
  </Header>
}

export function ConfirmDialog({ open, title, children, confirmLabel, busyLabel, busy, error, onConfirm, onClose }: {
  open: boolean
  title: string
  children: ReactNode
  confirmLabel: string
  busyLabel: string
  busy: boolean
  error?: string
  onConfirm: () => void
  onClose: () => void
}) {
  const [dismissing, setDismissing] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  const showing = open && !dismissing
  useInertApp(showing)

  return <AlertDialog.Root open={showing}
    onOpenChange={(next, details) => {
      if (next) return
      if (busy) details.cancel()
      else setDismissing(true)
    }}
    onOpenChangeComplete={next => {
      if (next) return
      setDismissing(false)
      onClose()
    }}>
    <ModalPanel className="ui-dialog" initialFocus={cancel} finalFocus={false}>
      <Header className="ui-dialog-heading"><AlertDialog.Title>{title}</AlertDialog.Title></Header>
      <Box className="ui-dialog-body ui-dialog-fields">
        <AlertDialog.Description render={<Box className="ui-dialog-note ui-dialog-note-danger" />}>{children}</AlertDialog.Description>
        {error && <Paragraph role="alert" className="form-error">{error}</Paragraph>}
      </Box>
      <Box className="ui-dialog-actions">
        <AlertDialog.Close ref={cancel} className="quiet" disabled={busy}>取消</AlertDialog.Close>
        <Button type="button" className="ui-dialog-danger" disabled={busy} onClick={onConfirm}>{busy ? busyLabel : confirmLabel}</Button>
      </Box>
    </ModalPanel>
  </AlertDialog.Root>
}

type ActionPopoverProps = Pick<Popover.Popup.Props, 'id' | 'initialFocus' | 'finalFocus'> &
  Pick<Popover.Positioner.Props, 'side' | 'align' | 'sideOffset'> & {
    className: string
    open: boolean
    onOpenChange: NonNullable<Popover.Root.Props['onOpenChange']>
    trigger: ReactElement
    children: ReactNode
  }

export function ActionPopover({
  className, open, onOpenChange, trigger, id, initialFocus = false, finalFocus,
  side = 'bottom', align = 'end', sideOffset = 4, children,
}: ActionPopoverProps) {
  const portal = useRef<HTMLDivElement>(null)
  const generatedId = useId()
  const panelId = id ?? generatedId
  return <Popover.Root open={open} onOpenChange={onOpenChange}>
    <Popover.Trigger render={trigger} aria-haspopup={undefined} aria-controls={open ? panelId : undefined} />
    {/* Keep the popup in the originating list or landmark and out of normal layout. */}
    <Box ref={portal} className="ui-popover-container" />
    <Popover.Portal container={portal}>
      <Popover.Positioner positionMethod="fixed" side={side} align={align} sideOffset={sideOffset}
        collisionPadding={8} collisionBoundary={[]} className="ui-popover-positioner">
        <Popover.Popup id={panelId} role="group" className={className} initialFocus={initialFocus} finalFocus={finalFocus}>
          {children}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
}
