import { useEffect, useMemo, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { ConversationList, ConversationListItem } from '../../../src/contracts/conversation'
import type { ProjectLocation } from '../../../src/contracts/project'
import { HttpError, request } from './api'
import { icons } from './icons'
import type { ProjectLocationAction } from './ProjectLocationDialogs'
import { RowActions } from './ui'
import { Button } from './ui/controls'
import { Box, Inline, ListItem, Paragraph, UnorderedList } from './ui/elements'

const expandIcon = <svg className="conversation-location-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor"
  strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 4 4 4-4 4" /></svg>

export function locationButtonId(listId: string, locationId: string) {
  return `${listId}-location-${locationId}`
}

export function conversationIndent(depth: number): CSSProperties {
  return { '--conversation-depth': depth } as CSSProperties
}

interface TreeProps {
  userId: string
  listId: string
  locations: readonly ProjectLocation[]
  expandedLocations: ReadonlySet<string>
  recent: readonly ConversationListItem[]
  unreadOnly: boolean
  onToggleLocation: (locationId: string) => void
  onStartProjectConversation: (locationId: string) => void
  onLocationAction: (action: ProjectLocationAction) => void
  onMissingLocation: () => Promise<void>
  onUnauthorized: () => void
  renderConversation: (item: ConversationListItem, scope: string, depth: number) => ReactNode
}

type Tree = Omit<TreeProps, 'locations'> & {
  childrenByParent: ReadonlyMap<string | null, ProjectLocation[]>
  recentById: ReadonlyMap<string, ConversationListItem>
  recentByLocation: ReadonlyMap<string, ConversationListItem[]>
}

export function ConversationProjectTree({ locations, ...props }: TreeProps) {
  const childrenByParent = useMemo(() => {
    const children = new Map<string | null, ProjectLocation[]>()
    for (const location of locations) {
      const siblings = children.get(location.parentId)
      if (siblings) siblings.push(location)
      else children.set(location.parentId, [location])
    }
    return children
  }, [locations])
  const { recentById, recentByLocation } = useMemo(() => {
    const byId = new Map<string, ConversationListItem>()
    const byLocation = new Map<string, ConversationListItem[]>()
    for (const item of props.recent) {
      byId.set(item.conversationId, item)
      if (!item.locationId) continue
      const itemsHere = byLocation.get(item.locationId)
      if (itemsHere) itemsHere.push(item)
      else byLocation.set(item.locationId, [item])
    }
    return { recentById: byId, recentByLocation: byLocation }
  }, [props.recent])
  const tree = { ...props, childrenByParent, recentById, recentByLocation }
  return (childrenByParent.get(null) ?? []).map(location => <ProjectBranch key={location.id} location={location} depth={0} tree={tree} />)
}

function ProjectBranch({ location, depth, tree }: { location: ProjectLocation; depth: number; tree: Tree }) {
  const { id, name, parentId } = location
  const open = tree.expandedLocations.has(id)
  const buttonId = locationButtonId(tree.listId, id)
  const branchId = buttonId + '-children'
  return <ListItem>
    <Box className="conversation-location-row" style={conversationIndent(depth)}>
      <Button type="button" id={buttonId} className="quiet conversation-location-trigger" title={name}
        aria-expanded={open} aria-controls={open ? branchId : undefined} onClick={() => tree.onToggleLocation(id)}>
        {expandIcon}{icons.folder}<Inline>{name}</Inline>
      </Button>
      <RowActions label={`${name} 的操作`}>{close => <>
        <Button type="button" onClick={() => { close(); tree.onStartProjectConversation(id) }}>在此新建对话</Button>
        <Button type="button" aria-haspopup="dialog" onClick={() => { close(); tree.onLocationAction({ kind: 'create', parentId: id }) }}>新建目录</Button>
        <Button type="button" aria-haspopup="dialog" onClick={() => { close(); tree.onLocationAction({ kind: 'rename', location }) }}>重命名</Button>
        <Button type="button" className="danger" aria-haspopup="dialog" onClick={() => { close(); tree.onLocationAction({ kind: 'delete', location }) }}>
          {parentId ? '删除目录' : '删除项目'}
        </Button>
      </>}</RowActions>
    </Box>
    {open && <ProjectBranchContents id={branchId} labelId={buttonId} locationId={id} depth={depth + 1} tree={tree} />}
  </ListItem>
}

type FolderRead = { revision: Tree['recent']; items: ConversationListItem[] }

function cachedFolderItems(folder: FolderRead | null, locationId: string, tree: Tree) {
  if (folder?.revision === tree.recent) return folder.items
  const latest = tree.recentByLocation.get(locationId) ?? []
  if (!folder) return latest
  // During refresh newer recent rows take precedence where present. Older rows are only available in the folder read.
  return [...latest, ...folder.items.filter(item => !tree.recentById.has(item.conversationId))]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.conversationId.localeCompare(right.conversationId))
}

function ProjectBranchContents({ id, labelId, locationId, depth, tree }: {
  id: string; labelId: string; locationId: string; depth: number; tree: Tree
}) {
  const { recent, userId, onUnauthorized, onMissingLocation } = tree
  const [folder, setFolder] = useState<FolderRead | null>(null)
  const [readError, setReadError] = useState(false)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    request(`/projects/${locationId}/conversations`, { headers: { 'X-User-Id': userId }, signal: controller.signal })
      .then(response => response.json() as Promise<ConversationList>)
      .then(view => {
        if (controller.signal.aborted) return
        setFolder({ revision: recent, items: view.conversations })
        setReadError(false)
      }, error => {
        if (controller.signal.aborted) return
        if (error instanceof HttpError && error.status === 401) onUnauthorized()
        else {
          setReadError(true)
          if (error instanceof HttpError && error.status === 404) void onMissingLocation()
        }
      })
    return () => controller.abort()
  }, [locationId, userId, recent, retry, onUnauthorized, onMissingLocation])

  const children = tree.childrenByParent.get(locationId) ?? []
  const conversations = cachedFolderItems(folder, locationId, tree)
    .filter(item => !item.archived && (!tree.unreadOnly || item.unread))
  const style = conversationIndent(depth)
  return <UnorderedList id={id} aria-labelledby={labelId}>
    {children.map(location => <ProjectBranch key={location.id} location={location} depth={depth} tree={tree} />)}
    {conversations.map(item => tree.renderConversation(item, locationId, depth))}
    {readError ? <ListItem className="conversation-location-hint" style={style}>
      <Paragraph role="alert">暂时无法读取这里的对话。</Paragraph>
      <Button type="button" className="quiet" onClick={() => { setReadError(false); setRetry(count => count + 1) }}>重试</Button>
    </ListItem> : !folder && !conversations.length ? <ListItem className="conversation-location-hint" style={style}>
      <Paragraph role="status">正在读取对话…</Paragraph>
    </ListItem> : !children.length && !conversations.length ? <ListItem className="conversation-location-hint" style={style}>
      <Paragraph>{tree.unreadOnly ? '这里没有新回复。' : '这里还没有对话。'}</Paragraph>
    </ListItem> : null}
  </UnorderedList>
}
