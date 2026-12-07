import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { ProjectLocation } from '../../../src/contracts/project'
import { icons } from './icons'
import { projectPath } from './project-path'
import { DialogHeading, Modal } from './ui/overlays'
import { Button } from './ui/controls'
import { Box, Heading, Inline, ListItem, Nav, OrderedList, Paragraph, UnorderedList } from './ui/elements'
import './projects.css'

export function ProjectMoveDialog({ locations, locationId, onMove, onClose, returnFocus, loading, loadError, onReload }: {
  locations: readonly ProjectLocation[]
  locationId: string | null
  onMove: (locationId: string | null) => Promise<string | null>
  onClose: () => void
  returnFocus?: () => HTMLElement | null
  loading?: boolean
  loadError?: boolean
  onReload?: () => void | Promise<void>
}) {
  const id = useId()
  const title = useRef<HTMLHeadingElement>(null)
  const destinationHeading = useRef<HTMLHeadingElement>(null)
  const nextFocus = useRef(false)
  const [destination, setDestination] = useState(locationId)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const path = projectPath(locations, destination)
  const current = path.at(-1)
  const children = locations.filter(location => location.parentId === (current?.id ?? null))

  useLayoutEffect(() => {
    if (nextFocus.current) destinationHeading.current?.focus()
    nextFocus.current = false
  }, [destination])

  function browse(next: string | null) {
    nextFocus.current = true
    setDestination(next)
    setFailure('')
  }

  async function move(next: string | null) {
    if (busy || next === locationId) return
    setBusy(true)
    setFailure('')
    const problem = await onMove(next)
    setBusy(false)
    if (problem) setFailure(problem)
    else onClose()
  }

  return <Modal open onOpenChange={open => { if (!open) onClose() }} busy={busy} initialFocus={title} finalFocus={returnFocus}
    className="ui-dialog ui-dialog-wide project-move-dialog" aria-labelledby={id + '-title'}>
    <DialogHeading id={id + '-title'} title="移动对话" titleRef={title} />
    <Box className="ui-dialog-body project-move-locations" aria-busy={busy}>
      <Box className="ui-dialog-note project-move-context">
        {current && <Nav className="project-breadcrumbs" aria-label="目标位置">
          <OrderedList><ListItem><Button type="button" className="quiet" disabled={busy} onClick={() => browse(null)}>项目</Button></ListItem>
            {path.slice(0, -1).map(location => <ListItem key={location.id}><Inline aria-hidden="true">/</Inline>
              <Button type="button" className="quiet" disabled={busy} onClick={() => browse(location.id)}>{location.name}</Button>
            </ListItem>)}
          </OrderedList>
        </Nav>}
        <Heading level={3} ref={destinationHeading} tabIndex={-1}>{current?.name ?? '选择项目'}</Heading>
      </Box>
      {loadError && <Box className="notice notice-error">
        <Paragraph role="alert">暂时无法读取项目。</Paragraph>
        {onReload && <Button type="button" disabled={busy} onClick={() => void onReload()}>重新读取</Button>}
      </Box>}
      {loading && !loadError && <Paragraph className="project-empty" role="status">正在读取项目…</Paragraph>}
      {children.length > 0 && <UnorderedList className="project-rows">
        {children.map(location => <ListItem key={location.id}>
          <Button type="button" className="quiet project-row-link" onClick={() => browse(location.id)} disabled={busy}>
            {icons.folder}<Inline>{location.name}</Inline>{icons.arrowRight}
          </Button>
        </ListItem>)}
      </UnorderedList>}
      {!loading && !loadError && children.length === 0 && <Paragraph className="project-empty">
        {current ? '这里没有子目录。' : '还没有项目。可从对话列表新建项目。'}
      </Paragraph>}
      {failure && <Paragraph className="form-error" role="alert">{failure}</Paragraph>}
    </Box>
    <Box className="ui-dialog-actions">
      {locationId && <Button type="button" className="project-unfile quiet" disabled={busy}
        onClick={() => void move(null)}>移出项目</Button>}
      <Button type="button" disabled={busy} onClick={onClose}>取消</Button>
      {current && <Button type="button" className="primary" disabled={busy || current.id === locationId}
        onClick={() => void move(current.id)}>{current.id === locationId ? '当前位置' : '移到这里'}</Button>}
      {busy && <Paragraph className="sr-only" role="status">正在移动对话…</Paragraph>}
    </Box>
  </Modal>
}
