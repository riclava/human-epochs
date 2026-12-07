import { attachmentLength, describeLabels, type ActiveDiscussion, type Attachment } from './material-draft'
import { icons } from './icons'
import { formatCount } from './ui'
import { Button } from './ui/controls'
import { Box, Inline } from './ui/elements'

// Tells the user what the next message will carry: a new source, the continued discussion, or neither.
export function MaterialStatus({ attachment, discussion, leaveDiscussion, disabled, renameId, onRename, onRemove, onLeave, onContinue }: {
  attachment?: Attachment
  discussion: ActiveDiscussion | null
  leaveDiscussion: boolean
  disabled: boolean
  renameId?: string
  onRename: (opener: HTMLButtonElement) => void
  onRemove: () => void
  onLeave: () => void
  onContinue: () => void
}) {
  if (!attachment && !discussion) return null
  const discussionLabel = discussion ? `${leaveDiscussion ? '下一条消息不再讨论' : '接着讨论'}：${describeLabels(discussion.labels)}` : ''
  return <Box className="material-status">
    {discussion && <Box className="material-chip material-discussion-chip" data-paused={leaveDiscussion || undefined}>
      {icons.book}
      <Inline role="status" title={discussionLabel}>{discussionLabel}</Inline>
      {leaveDiscussion ? <Button type="button" className="quiet" disabled={disabled} onClick={onContinue}>继续讨论</Button>
        : <Button type="button" className="quiet material-chip-remove" disabled={disabled} onClick={onLeave}
          aria-label="结束讨论" title="结束讨论">{icons.materialClose}</Button>}
    </Box>}
    {attachment && <Box className="material-chip" title={`${attachment.label} · ${formatCount(attachmentLength(attachment))} 字`}>
      {icons.materialFile}
      <Inline className="sr-only" role="status">已添加材料：{attachment.label}</Inline>
      {'text' in attachment ? <Button type="button" className="quiet material-chip-name" disabled={disabled}
        aria-label={`重命名材料 ${attachment.label}`} aria-expanded={!!renameId} aria-controls={renameId} title="重命名材料"
        onClick={event => onRename(event.currentTarget)}>{attachment.label}</Button>
        : <Inline className="material-chip-name" aria-hidden="true">{attachment.label}</Inline>}
      <Button type="button" className="quiet material-chip-remove" disabled={disabled} onClick={onRemove}
        aria-label={`移除材料 ${attachment.label}`} title="移除材料">{icons.materialClose}</Button>
    </Box>}
  </Box>
}
