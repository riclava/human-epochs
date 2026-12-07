import { useState } from 'react'
import type { ProjectList, ProjectLocation } from '../../../src/contracts/project'
import type { Unsent } from './objects-client'
import { ProjectLocationEditor } from './ProjectLocationEditor'
import { ConfirmDialog } from './ui'
import { Paragraph, Quote } from './ui/elements'

export interface SidebarProjects {
  view: ProjectList | null
  loadError: boolean
  reload: () => Promise<void>
  run: (command: Unsent<'project'>) => Promise<string | null>
}

export type ProjectLocationAction = { kind: 'create'; parentId: string | null }
  | { kind: 'rename' | 'delete'; location: ProjectLocation }

export function ProjectLocationDialogs({ action, projects, opener, focusFallback, onClose, onSaved }: {
  action: ProjectLocationAction
  projects: SidebarProjects
  opener: HTMLElement | null
  focusFallback: (parentId: string | null) => HTMLElement | null
  onClose: () => void
  onSaved: (action: ProjectLocationAction, status: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [complete, setComplete] = useState(false)
  const [failure, setFailure] = useState('')
  const parentId = action.kind === 'create' ? action.parentId : action.location.parentId
  const type = parentId ? '目录' : '项目'

  function restoreFocus() {
    return opener?.isConnected ? opener : focusFallback(parentId)
  }

  async function save(name: string) {
    if (action.kind === 'delete') return null
    const problem = await projects.run(action.kind === 'create'
      ? { operation: 'create', name, parentId }
      : { operation: 'rename', name, locationId: action.location.id })
    if (!problem) onSaved(action, action.kind === 'create' ? `已新建${type}「${name}」。` : `已重命名为「${name}」。`)
    return problem
  }

  async function remove() {
    if (action.kind !== 'delete' || busy) return
    setBusy(true)
    setFailure('')
    const problem = await projects.run({ operation: 'delete', locationId: action.location.id })
    setBusy(false)
    if (problem) setFailure(problem)
    else {
      setComplete(true)
      onSaved(action, `已删除${type}「${action.location.name}」。`)
    }
  }

  if (action.kind !== 'delete') return <ProjectLocationEditor title={`${action.kind === 'create' ? '新建' : '重命名'}${type}`}
    nameLabel={`${type}名称`} initialName={action.kind === 'rename' ? action.location.name : ''}
    onSave={save} onClose={onClose} returnFocus={restoreFocus} />

  return <ConfirmDialog open={!complete} title={`删除${type}？`} confirmLabel={`删除${type}`} busyLabel="正在删除…"
    busy={busy} error={failure} onConfirm={() => void remove()} onClose={() => { onClose(); restoreFocus()?.focus() }}>
    <Paragraph>{parentId ? '目录中的对话和子目录会移到上一级。' : '项目及其目录会被删除，里面的对话会移出项目。'}</Paragraph>
    <Quote className="source-quote">{action.location.name}</Quote>
  </ConfirmDialog>
}
