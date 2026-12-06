import { useEffect, useRef, useState } from 'react'
import type { PersonalMemory, PersonalMemoryCandidate } from '../../../src/contracts/personal-memory'
import type { LibrarySectionProps } from './LibraryView'
import { kindLabel, MemoryForm, type MemoryDetails } from './MemoryForm'
import { useObject, type Unsent } from './objects-client'
import { ConfirmDialog, formatDay, matchesQuery, RowActions } from './ui'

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
  const editDialog = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const forgot = useRef(false)
  useEffect(() => {
    const element = editDialog.current
    if (editing && element && !element.open) element.showModal()
  }, [editing])
  const focusActions = (id: string) => requestAnimationFrame(() =>
    list.current?.querySelector<HTMLButtonElement>(`[data-memory="${id}"] .row-actions-toggle`)?.focus())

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
      ...(editing.sourceRequestId ? { sourceRequestId: editing.sourceRequestId } : {}) }, '已保存修改。')) editDialog.current?.close()
  }

  async function forget() {
    if (!forgetting) return
    if (!await run({ operation: 'forget', id: forgetting.id, expectedRevision: forgetting.revision }, '已忘记这条记忆。')) return
    forgot.current = true
    setForgetting(null)
  }

  const accept = (candidate: PersonalMemoryCandidate) => run({ operation: 'accept_candidate', candidateId: candidate.id, kind: candidate.kind,
    body: candidate.body, topic: candidate.topic, authorizedForTutoring: candidate.suggestedForTutoring, expiresAt: null }, '已保存这条记忆。')

  if (loadError) return <div className="notice notice-error">
    <p role="alert">暂时无法读取记忆。请检查网络连接后重试。</p>
    <button type="button" onClick={() => void reload()}>重新读取</button>
  </div>
  if (!view) return null
  const memories = view.memories.filter(memory => matchesQuery(query, memory.body, memory.topic))
  const candidates = view.candidates.filter(candidate => matchesQuery(query, candidate.body, candidate.topic, candidate.quote))
  return <div>
    <p role="status" className="sr-only">{status}</p>
    {failure && !forgetting && <p role="alert" className="form-error">{failure}</p>}
    <label className="object-toggle">
      <input type="checkbox" checked={view.suggestionsEnabled} disabled={busy}
        onChange={event => void run({ operation: 'set_suggestions', enabled: event.target.checked },
          event.target.checked ? '已开启记忆提议。' : '已关闭记忆提议。')} />
      <span>让 Agent 从你的消息里提议值得记住的事<small>提议要你确认后才会保存。</small></span>
    </label>
    {candidates.length > 0 && <section className="object-group" aria-labelledby="memory-candidates">
      <h2 id="memory-candidates">待确认（{candidates.length}）</h2>
      <ul className="object-list">{candidates.map(candidate => <li key={candidate.id} className="object-row">
        <div className="object-main">
          <p className="object-title-text">{candidate.body}</p>
          <p className="object-detail">{kindLabel[candidate.kind]} · {candidate.reason}</p>
          <blockquote className="source-quote">{candidate.quote}</blockquote>
        </div>
        <div className="row-buttons">
          <button type="button" className="row-button" disabled={busy} onClick={() => void accept(candidate)}
            aria-label={`保存这条记忆：${candidate.body}`}>保存</button>
          <button type="button" className="row-button" disabled={busy}
            onClick={() => void run({ operation: 'reject_candidate', candidateId: candidate.id }, '已忽略这条提议。')}
            aria-label={`不保存：${candidate.body}`}>不保存</button>
        </div>
      </li>)}</ul>
    </section>}
    <section className="object-group" aria-labelledby="memory-saved">
      <h2 id="memory-saved">已保存（{view.memories.length}）</h2>
      {!view.memories.length ? <div className="empty-state"><p className="empty-state-title">还没有记忆</p>
        <p>在对话里点消息下方的「记住这条消息」，或者开启上面的记忆提议，Agent 就能在之后的对话里参考你说过的事。</p></div>
        : !memories.length ? <p className="empty-state">没有找到「{query}」相关的记忆。</p>
        : <ul className="object-list" ref={list}>{memories.map(memory => <li key={memory.id} className="object-row" data-memory={memory.id}>
          <div className="object-main">
            <p className="object-title-text">{memory.body}</p>
            <p className="object-detail">{detailsOf(memory)}</p>
          </div>
          <RowActions label={'记忆的操作：' + memory.body}>{close => <>
            <button type="button" onClick={() => { close(false); setFailure(''); setEditing(memory) }}>修改</button>
            <button type="button" className="danger" onClick={() => { close(false); setFailure(''); setForgetting(memory) }}>忘记</button>
          </>}</RowActions>
        </li>)}</ul>}
    </section>
    <dialog ref={editDialog} className="memory-dialog" aria-labelledby="memory-edit-title"
      onCancel={event => { if (busy) event.preventDefault() }} onClose={() => {
        const target = editing
        setEditing(null)
        if (target) focusActions(target.id)
      }}>
      <h2 id="memory-edit-title">修改记忆</h2>
      {editing && <MemoryForm key={editing.id + editing.revision} initial={editing} saving={busy} stale={false} error={failure}
        onSubmit={details => void correct(details)} onCancel={() => editDialog.current?.close()} />}
    </dialog>
    <ConfirmDialog open={!!forgetting} title="忘记这条记忆？" confirmLabel="忘记记忆" busyLabel="正在忘记…" busy={busy}
      error={forgetting ? failure : ''} onConfirm={() => void forget()} onClose={() => {
        const target = forgetting
        setForgetting(null)
        if (forgot.current) headingRef.current?.focus()
        else if (target) focusActions(target.id)
        forgot.current = false
      }}>
      <p>忘记后，Agent 不会再参考这条记忆，用到过它的回复也会失效。</p>
      {forgetting && <blockquote className="source-quote">{forgetting.body}</blockquote>}
    </ConfirmDialog>
  </div>
}
