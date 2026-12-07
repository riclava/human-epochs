import { useEffect, useId, useRef, useState } from 'react'
import type { UserConversationTurn } from '../../../src/contracts/conversation'
import { personalMemoryBodyLimit } from '../../../src/contracts/personal-memory'
import type { PersonalMemoryCandidate, PersonalMemoryCommand, PersonalMemorySnapshot, PersonalMemory } from '../../../src/contracts/personal-memory'
import type { CommandResponse } from '../../../src/contracts/objects'
import { HttpError, request } from './api'
import { icons } from './icons'
import { kindLabel, MemoryForm, type MemoryDetails } from './MemoryForm'
import { DialogHeading, Modal } from './ui/overlays'
import { Button, Checkbox, Label } from './ui/controls'
import { Box, Inline, ListItem, Paragraph, Quote, Section, SmallText, Time, UnorderedList } from './ui/elements'

type Unsent<T = PersonalMemoryCommand> = T extends PersonalMemoryCommand ? Omit<T, 'commandId'> : never
type Source = Pick<UserConversationTurn, 'requestId' | 'messageText'>
type Editing =
  | { kind: 'new' }
  | { kind: 'record'; record: PersonalMemory }
  | { kind: 'candidate'; candidate: PersonalMemoryCandidate }

const savedStatus: Record<Unsent['operation'], string> = {
  remember: '已保存记忆。', correct: '已保存记忆。', accept_candidate: '已保存记忆。',
  forget: '已忘记这条记忆。', reject_candidate: '不会再提议这条内容。', set_suggestions: '',
}

function editingKey(editing: Editing) {
  return editing.kind === 'new' ? 'new' : editing.kind === 'record' ? editing.record.id : editing.candidate.id
}

function SuggestionSetting({ enabled, saving, onChange }: { enabled: boolean; saving: boolean; onChange: (enabled: boolean) => void }) {
  const id = useId()
  // Show the choice while it is being saved. A failed save clears it and the saved setting shows again.
  const [requested, setRequested] = useState<boolean | null>(null)
  useEffect(() => { if (!saving) setRequested(null) }, [saving])
  return <Label className="memory-suggestions ui-dialog-note">
    <Inline className="memory-suggestions-copy">
      <Inline id={id + '-label'}>让 Agent 从我的消息中提议记忆</Inline>
      <SmallText id={id}>提议需要你确认后才会保存。关闭后，还没处理的提议会被清除。</SmallText>
    </Inline>
    <Checkbox className="memory-suggestions-switch" checked={requested ?? enabled} disabled={saving}
      aria-labelledby={id + '-label'} aria-describedby={id}
      onChange={event => { setRequested(event.target.checked); onChange(event.target.checked) }} />
  </Label>
}

export function PersonalMemorySection({ userId, memories, candidates = [], suggestionsEnabled, settingsOpen, source,
  onSettingsClose, onSaved, onReload, onUnauthorized }: {
  userId: string
  memories: PersonalMemory[]
  candidates?: PersonalMemoryCandidate[]
  // Only the conversation-level section manages the suggestion setting.
  suggestionsEnabled?: boolean
  settingsOpen?: boolean
  onSettingsClose?: () => void
  source?: Source
  onSaved: (snapshot: PersonalMemorySnapshot) => void
  onReload: () => void
  onUnauthorized: () => void
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [forgetting, setForgetting] = useState<PersonalMemory | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [status, setStatus] = useState('')
  const pending = useRef<{ key: string; id: string; controller: AbortController } | null>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const settingsTitle = useRef<HTMLHeadingElement>(null)
  const focusControl = () => (settingsTitle.current ?? toggle.current)?.focus()
  const forgetTrigger = useRef<HTMLButtonElement | null>(null)
  const forgetCancel = useRef<HTMLButtonElement>(null)
  const managesSuggestions = suggestionsEnabled !== undefined
  const expanded = managesSuggestions ? settingsOpen === true : open
  useEffect(() => () => pending.current?.controller.abort(), [])

  async function change(command: Unsent) {
    if (saving || stale) return
    const key = JSON.stringify(command)
    const commandId = pending.current?.key === key ? pending.current.id : crypto.randomUUID()
    const controller = new AbortController()
    pending.current = { key, id: commandId, controller }
    setSaving(true)
    setError('')
    setStatus('')
    try {
      const response = await request('/personal-memories/commands', {
        method: 'POST', headers: { 'X-User-Id': userId, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...command, commandId }), signal: controller.signal,
      })
      const { view: snapshot } = await response.json() as CommandResponse<'memory'>
      if (controller.signal.aborted) return
      pending.current = null
      setEditing(null)
      if (command.operation === 'forget') {
        forgetTrigger.current = null
        setForgetting(null)
      }
      onSaved(snapshot)
      setStatus(command.operation === 'set_suggestions'
        ? command.enabled ? '已开启记忆提议。' : '已关闭记忆提议。' : savedStatus[command.operation])
      if (command.operation !== 'set_suggestions' && command.operation !== 'forget') focusControl()
    } catch (failure) {
      if (controller.signal.aborted) return
      if (failure instanceof HttpError && failure.status === 401) onUnauthorized()
      else if (failure instanceof HttpError && (failure.status === 409 || failure.status === 404)) {
        setStale(true)
        setError('这条记忆已更新。请重新读取后再操作。')
      } else setError('暂时无法完成操作。请核对内容和网络后重试。')
    } finally {
      if (!controller.signal.aborted) setSaving(false)
    }
  }

  function submit(target: Editing, details: MemoryDetails) {
    if (target.kind === 'candidate') {
      void change({ operation: 'accept_candidate', candidateId: target.candidate.id, ...details })
      return
    }
    const sourceRequestId = target.kind === 'record' ? target.record.sourceRequestId : source?.requestId
    const withSource = { ...details, ...(sourceRequestId ? { sourceRequestId } : {}) }
    void change(target.kind === 'record'
      ? { operation: 'correct', id: target.record.id, expectedRevision: target.record.revision, ...withSource }
      : { operation: 'remember', ...withSource })
  }

  function initialDetails(target: Editing): Partial<MemoryDetails> {
    if (target.kind === 'record') return target.record
    if (target.kind === 'candidate') {
      const { kind, body, topic } = target.candidate
      return { kind, body, topic }
    }
    return { body: source && source.messageText.length <= personalMemoryBodyLimit ? source.messageText : '' }
  }

  function reset() {
    forgetTrigger.current = null
    setForgetting(null)
    setEditing(null)
    setError('')
    setStale(false)
    onReload()
    if (!forgetting) focusControl()
  }

  function closeForget() {
    setForgetting(null)
    setError('')
  }

  function closeSettings() {
    setEditing(null)
    setStatus('')
    if (!stale) setError('')
    onSettingsClose?.()
  }

  if (!source && !managesSuggestions && !memories.length && !open && !status) return null
  const label = open ? '收起记忆'
    : !source ? memories.length ? '查看已保存的记忆' : '记忆设置'
      : memories.length ? '查看这条消息的记忆'
        : candidates.length ? `查看记忆提议（${candidates.length}）` : '记住这条消息'
  const quietAction = !!source && !open && !memories.length && !candidates.length
  const feedback = <Paragraph className="memory-status" role="status">{status}</Paragraph>
  const panel = <Section id={id} className={managesSuggestions ? 'memory-settings-body' : 'message-memory-panel'}
    aria-label={source ? '这条消息的记忆' : '已保存的记忆'} hidden={!expanded}>
    {expanded && <>
      {suggestionsEnabled !== undefined && <SuggestionSetting enabled={suggestionsEnabled} saving={saving || stale}
        onChange={enabled => void change({ operation: 'set_suggestions', enabled })} />}
      {memories.length > 0 && <UnorderedList className="message-memory-list">{memories.map(record => <ListItem key={record.id}>
        <Paragraph>{record.body}</Paragraph>
        <SmallText>{kindLabel[record.kind]} · {record.authorizedForTutoring ? '已授权学习辅导' : '仅供回看'}
          {record.topic && <> · {record.topic}</>}
          {record.expiresAt && <> · 有效至 <Time dateTime={record.expiresAt}>{new Date(record.expiresAt).toLocaleString('zh-CN')}</Time></>}
        </SmallText>
        <Box className="memory-actions">
          <Button type="button" disabled={saving || stale} onClick={() => { setError(''); setEditing({ kind: 'record', record }) }}>纠正</Button>
          <Button type="button" className={managesSuggestions ? 'quiet' : undefined} disabled={saving || stale} onClick={event => {
            forgetTrigger.current = event.currentTarget
            setForgetting(record)
            setError('')
          }}>忘记</Button>
        </Box>
      </ListItem>)}</UnorderedList>}
      {candidates.length > 0 && <UnorderedList className="message-memory-list memory-candidates" aria-label="Agent 的记忆提议">
        {candidates.map(candidate => <ListItem key={candidate.id}>
          <Paragraph>{candidate.body}</Paragraph>
          <SmallText>Agent 提议 · {kindLabel[candidate.kind]}{candidate.topic && <> · {candidate.topic}</>}</SmallText>
          <SmallText>{candidate.reason}</SmallText>
          <Quote className="source-quote">{candidate.quote}</Quote>
          <Box className="memory-actions">
            <Button type="button" className={managesSuggestions ? 'primary' : undefined} disabled={saving || stale}
              onClick={() => { setError(''); setEditing({ kind: 'candidate', candidate }) }}>
              确认记住
            </Button>
            <Button type="button" className={managesSuggestions ? 'quiet' : undefined} disabled={saving || stale}
              onClick={() => void change({ operation: 'reject_candidate', candidateId: candidate.id })}>不用记</Button>
          </Box>
        </ListItem>)}
      </UnorderedList>}
      {editing ? <MemoryForm key={editingKey(editing)} initial={initialDetails(editing)}
        authorizationHint={editing.kind === 'candidate' && editing.candidate.suggestedForTutoring ? 'Agent 建议用于学习辅导，由你决定是否授权。' : undefined}
        saving={saving} stale={stale} error={forgetting ? '' : error}
        onSubmit={details => submit(editing, details)} onCancel={() => { setEditing(null); setError(''); focusControl() }} />
        : source && <Button type="button" disabled={saving || stale} onClick={() => setEditing({ kind: 'new' })}>从这条消息记住信息</Button>}
      {!editing && error && !forgetting && <Paragraph role="alert" className="form-error">{error}</Paragraph>}
      {stale && !forgetting && <Button type="button" onClick={reset}>重新读取对话</Button>}
      <Modal open={!!forgetting} onOpenChange={open => { if (!open) closeForget() }} busy={saving}
        initialFocus={forgetCancel} finalFocus={() => forgetTrigger.current ?? settingsTitle.current ?? toggle.current}
        className="ui-dialog" aria-labelledby={id + '-forget'} aria-describedby={id + '-forget-effect'}>
        <DialogHeading id={id + '-forget'} title="忘记这条记忆？" />
        <Box className="ui-dialog-body">
          <Paragraph id={id + '-forget-effect'} className="ui-dialog-note ui-dialog-note-danger">这条记忆和使用它生成的回复内容将被清除。</Paragraph>
          {forgetting && <Quote className="source-quote memory-forget-quote">{forgetting.body}</Quote>}
          {error && <Paragraph role="alert" className="form-error">{error}</Paragraph>}
        </Box>
        <Box className="ui-dialog-actions">
          <Button ref={forgetCancel} type="button" className="quiet" disabled={saving} onClick={closeForget}>取消</Button>
          {stale ? <Button type="button" className="primary" onClick={reset}>重新读取对话</Button>
            : <Button type="button" className="ui-dialog-danger" disabled={saving} onClick={() => {
              if (forgetting) void change({ operation: 'forget', id: forgetting.id, expectedRevision: forgetting.revision })
            }}>{saving ? '正在忘记…' : '忘记记忆'}</Button>}
        </Box>
      </Modal>
    </>}
  </Section>

  if (managesSuggestions) return <Modal open={expanded} onOpenChange={open => { if (!open) closeSettings() }}
      busy={saving} initialFocus={settingsTitle} className="ui-dialog ui-dialog-wide" aria-labelledby={id + '-title'}>
      <DialogHeading id={id + '-title'} title="记忆设置" titleRef={settingsTitle} />
      <Box className="ui-dialog-body memory-settings-content">{panel}{feedback}</Box>
      <Box className="ui-dialog-actions">
        <Button type="button" className="primary" disabled={saving} onClick={closeSettings}>完成</Button>
      </Box>
    </Modal>

  return <Box className="message-memory" data-open={open || undefined} data-inline={quietAction && !status || undefined}>
    <Button ref={toggle} type="button" className={quietAction ? 'memory-toggle is-icon' : 'memory-toggle'}
      aria-label={quietAction ? label : undefined} title={quietAction ? label : undefined}
      aria-expanded={open} aria-controls={id} aria-disabled={saving || undefined}
      onClick={() => {
        if (saving) return
        setOpen(!open)
        if (!stale) setError('')
        setEditing(!open && !stale && source && !memories.length && !candidates.length ? { kind: 'new' } : null)
      }}>{quietAction ? icons.bookmark : label}</Button>
    {feedback}{panel}
  </Box>
}
