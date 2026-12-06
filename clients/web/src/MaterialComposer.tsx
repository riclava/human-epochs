import { attachmentLength, describeLabels, type ActiveDiscussion, type Attachment } from './material-draft'
import { icons } from './icons'
import { formatCount } from './ui'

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
  return <div className="material-status">
    {discussion && <div className="material-chip material-discussion-chip" data-paused={leaveDiscussion || undefined}>
      {icons.book}
      <span role="status" title={discussionLabel}>{discussionLabel}</span>
      {leaveDiscussion ? <button type="button" className="quiet" disabled={disabled} onClick={onContinue}>继续讨论</button>
        : <button type="button" className="quiet material-chip-remove" disabled={disabled} onClick={onLeave}
          aria-label="结束讨论" title="结束讨论">{icons.materialClose}</button>}
    </div>}
    {attachment && <div className="material-chip" title={`${attachment.label} · ${formatCount(attachmentLength(attachment))} 字`}>
      {icons.materialFile}
      <span className="sr-only" role="status">已添加材料：{attachment.label}</span>
      {'text' in attachment ? <button type="button" className="quiet material-chip-name" disabled={disabled}
        aria-label={`重命名材料 ${attachment.label}`} aria-expanded={!!renameId} aria-controls={renameId} title="重命名材料"
        onClick={event => onRename(event.currentTarget)}>{attachment.label}</button>
        : <span className="material-chip-name" aria-hidden="true">{attachment.label}</span>}
      <button type="button" className="quiet material-chip-remove" disabled={disabled} onClick={onRemove}
        aria-label={`移除材料 ${attachment.label}`} title="移除材料">{icons.materialClose}</button>
    </div>}
  </div>
}
