import { useRef, useState } from 'react'
import type { PersonalMemory, PersonalMemoryCandidate } from '../../../src/contracts/personal-memory'
import type { LibrarySectionProps } from './LibraryView'
import { kindLabel, MemoryForm, type MemoryDetails } from './MemoryForm'
import { useObject, type Unsent } from './objects-client'
import { ConfirmDialog, formatDay, matchesQuery, RowActions } from './ui'
import { DialogHeading, Modal } from './ui/overlays'
import { Button, Checkbox, Label } from './ui/controls'
import { Box, Heading, Inline, ListItem, Paragraph, Quote, Section, SmallText, UnorderedList } from './ui/elements'

const detailsOf = (memory: PersonalMemory) => [kindLabel[memory.kind], memory.topic && `主题：${memory.topic}`,
  memory.authorizedForTutoring ? '用于学习辅导' : '不用于学习辅导', memory.expiresAt && `${formatDay(memory.expiresAt)} 后不再使用`]
  .filter(Boolean).join(' · ')

export function LibraryMemories({ userId, onUnauthorized, initial, onChange, query, headingRef }: LibrarySectionProps<'memory'>) {
  const { view, loadError, reload, send } = useObject('memory', userId, onUnauthorized, { initial, onChange })
  const [editing, setEditing] = useState<PersonalMemory | null>(null)
  const [forgetting, setForgetting] = useState<PersonalMemory | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [status, setStatus] = useState('')
  const editTrigger = useRef<HTMLButtonElement | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const forgot = useRef(false)
  const actionsFor = (id: string) => list.current?.querySelector<HTMLButtonElement>(`[data-memory="${id}"] .row-actions-toggle`) ?? null
  const focusActions = (id: string) => requestAnimationFrame(() => actionsFor(id)?.focus())

  async function run(command: Unsent<'memory'>, done: string) {
    setBusy(true)
    setFailure('')
    const outcome = await send(command)
    setBusy(false)
    if (outcome.ok) { setStatus(done); return true }
    if (outcome.reason !== 'signed_out') setFailure(outcome.reason === 'conflict' || outcome.reason === 'missing'
      ? '这条记忆已在别处更新。列表已刷新，请再试一次。' : outcome.problem)
    return false
  }

  async function correct(details: MemoryDetails) {
    if (!editing) return
    if (await run({ operation: 'correct', id: editing.id, expectedRevision: editing.revision, ...details,
      ...(editing.sourceRequestId ? { sourceRequestId: editing.sourceRequestId } : {}) }, '已保存修改。')) setEditing(null)
  }

  async function forget() {
    if (!forgetting) return
    if (!await run({ operation: 'forget', id: forgetting.id, expectedRevision: forgetting.revision }, '已忘记这条记忆。')) return
    forgot.current = true
    setForgetting(null)
  }

  const accept = (candidate: PersonalMemoryCandidate) => run({ operation: 'accept_candidate', candidateId: candidate.id, kind: candidate.kind,
    body: candidate.body, topic: candidate.topic, authorizedForTutoring: candidate.suggestedForTutoring, expiresAt: null }, '已保存这条记忆。')

  if (loadError) return <Box className="notice notice-error">
    <Paragraph role="alert">暂时无法读取记忆。请检查网络连接后重试。</Paragraph>
    <Button type="button" onClick={() => void reload()}>重新读取</Button>
  </Box>
  if (!view) return null
  const memories = view.memories.filter(memory => matchesQuery(query, memory.body, memory.topic))
  const candidates = view.candidates.filter(candidate => matchesQuery(query, candidate.body, candidate.topic, candidate.quote))
  return <Box>
    <Paragraph role="status" className="sr-only">{status}</Paragraph>
    {failure && !forgetting && !editing && <Paragraph role="alert" className="form-error">{failure}</Paragraph>}
    <Label className="object-toggle">
      <Checkbox checked={view.suggestionsEnabled} disabled={busy}
        onChange={event => void run({ operation: 'set_suggestions', enabled: event.target.checked },
          event.target.checked ? '已开启记忆提议。' : '已关闭记忆提议。')} />
      <Inline>让 Agent 从你的消息里提议值得记住的事<SmallText>提议要你确认后才会保存。</SmallText></Inline>
    </Label>
    {candidates.length > 0 && <Section className="object-group" aria-labelledby="memory-candidates">
      <Heading level={2} id="memory-candidates">待确认（{candidates.length}）</Heading>
      <UnorderedList className="object-list">{candidates.map(candidate => <ListItem key={candidate.id} className="object-row">
        <Box className="object-main">
          <Paragraph className="object-title-text">{candidate.body}</Paragraph>
          <Paragraph className="object-detail">{kindLabel[candidate.kind]} · {candidate.reason}</Paragraph>
          <Quote className="source-quote">{candidate.quote}</Quote>
        </Box>
        <Box className="row-buttons">
          <Button type="button" className="row-button" disabled={busy} onClick={() => void accept(candidate)}
            aria-label={`保存这条记忆：${candidate.body}`}>保存</Button>
          <Button type="button" className="row-button" disabled={busy}
            onClick={() => void run({ operation: 'reject_candidate', candidateId: candidate.id }, '已忽略这条提议。')}
            aria-label={`不保存：${candidate.body}`}>不保存</Button>
        </Box>
      </ListItem>)}</UnorderedList>
    </Section>}
    <Section className="object-group" aria-labelledby="memory-saved">
      <Heading level={2} id="memory-saved">已保存（{view.memories.length}）</Heading>
      {!view.memories.length ? <Box className="empty-state"><Paragraph className="empty-state-title">还没有记忆</Paragraph>
        <Paragraph>在对话里点消息下方的「记住这条消息」，或者开启上面的记忆提议，Agent 就能在之后的对话里参考你说过的事。</Paragraph></Box>
        : !memories.length ? <Paragraph className="empty-state">没有找到「{query}」相关的记忆。</Paragraph>
        : <UnorderedList className="object-list" ref={list}>{memories.map(memory => <ListItem key={memory.id} className="object-row" data-memory={memory.id}>
          <Box className="object-main">
            <Paragraph className="object-title-text">{memory.body}</Paragraph>
            <Paragraph className="object-detail">{detailsOf(memory)}</Paragraph>
          </Box>
          <RowActions label={'记忆的操作：' + memory.body}>{close => <>
            <Button type="button" onClick={() => {
              editTrigger.current = actionsFor(memory.id)
              close(false)
              setFailure('')
              setEditing(memory)
            }}>修改</Button>
            <Button type="button" className="danger" onClick={() => { close(false); setFailure(''); setForgetting(memory) }}>忘记</Button>
          </>}</RowActions>
        </ListItem>)}</UnorderedList>}
    </Section>
    <Modal open={!!editing} onOpenChange={open => { if (!open) setEditing(null) }} busy={busy}
      finalFocus={() => editTrigger.current ?? headingRef.current} className="ui-dialog" aria-labelledby="memory-edit-title">
      <DialogHeading id="memory-edit-title" title="修改记忆" />
      {editing && <MemoryForm key={editing.id + editing.revision} inDialog initial={editing} saving={busy} stale={false} error={failure}
        onSubmit={details => void correct(details)} onCancel={() => setEditing(null)} />}
    </Modal>
    <ConfirmDialog open={!!forgetting} title="忘记这条记忆？" confirmLabel="忘记记忆" busyLabel="正在忘记…" busy={busy}
      error={forgetting ? failure : ''} onConfirm={() => void forget()} onClose={() => {
        const target = forgetting
        setForgetting(null)
        if (forgot.current) headingRef.current?.focus()
        else if (target) focusActions(target.id)
        forgot.current = false
      }}>
      <Paragraph>忘记后，Agent 不会再参考这条记忆，用到过它的回复也会失效。</Paragraph>
      {forgetting && <Quote className="source-quote">{forgetting.body}</Quote>}
    </ConfirmDialog>
  </Box>
}
