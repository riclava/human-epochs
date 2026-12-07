import { useState } from 'react'
import type { LearningGoal } from '../../../src/contracts/learning-goal'
import type { LearningTopic, ReviewResult } from '../../../src/contracts/learning'
import type { LibrarySectionProps } from './LibraryView'
import { StartReviewButton } from './LearningActions'
import { useObject, type Unsent } from './objects-client'
import { conversationHref } from './routes'
import { formatDay, matchesQuery, RowActions } from './ui'
import { Button, Label, Link, NativeOption, NativeSelect } from './ui/controls'
import { Article, Box, Heading, Inline, ListItem, OrderedList, Paragraph, Strong, Time, UnorderedList } from './ui/elements'

const resultLabels: Record<ReviewResult, string> = { recalled: '独立答出', partial: '部分答出', forgotten: '没想起来' }

function nextReview(topic: LearningTopic) {
  if (topic.stopped) return '已停止复习这个主题。'
  if (!topic.nextReviewAt) return '暂时没有安排下一次复习。'
  return Date.parse(topic.nextReviewAt) <= Date.now() ? '已到复习时间。' : `下次复习：${formatDay(topic.nextReviewAt)}`
}

function TopicItem({ topic, busy, onStop, userId, onUnauthorized }: {
  topic: LearningTopic; busy: boolean; onStop: () => void; userId: string; onUnauthorized: () => void
}) {
  const headingId = 'learning-topic-' + topic.originRequestId
  return <ListItem className="object-row">
    <Article className="learning-topic object-main" aria-labelledby={headingId}>
      <Heading level={2} id={headingId} className="object-title">{topic.topic}</Heading>
      <Paragraph className="object-detail">来自{topic.sourceLabel} · <Link href={conversationHref(topic.conversationId)}>
        {topic.conversationTitle ?? '原对话'}</Link></Paragraph>
      <Paragraph className="learning-topic-next">{nextReview(topic)}</Paragraph>
      {topic.attempts.length > 0
        ? <OrderedList className="learning-attempts" aria-label="复习结果">
          {topic.attempts.map(attempt => <ListItem key={attempt.answeredAt} data-result={attempt.result}>
            <Inline><Time dateTime={attempt.answeredAt}>{formatDay(attempt.answeredAt)}</Time> · <Strong>{resultLabels[attempt.result]}</Strong></Inline>
            <Inline>{attempt.note}</Inline>
          </ListItem>)}
        </OrderedList>
        : <Paragraph className="object-detail">还没有作答记录。</Paragraph>}
    </Article>
    {!topic.stopped && <Box className="row-buttons">
      {topic.nextReviewInvitationId && <StartReviewButton userId={userId} onUnauthorized={onUnauthorized} conversationId={topic.conversationId}
        reviewInvitationId={topic.nextReviewInvitationId} topic={topic.topic} />}
      <RowActions label={topic.topic + ' 的操作'}>{close => <>
        <Link href={conversationHref(topic.conversationId)} onClick={() => close(false)}>打开原对话</Link>
        <Button type="button" className="danger" disabled={busy} onClick={() => { close(); onStop() }}>不再复习这个主题</Button>
      </>}</RowActions>
    </Box>}
  </ListItem>
}

export function LibraryReviews({ userId, onUnauthorized, initial, onChange, query, goals }: LibrarySectionProps<'review'> & {
  goals: LearningGoal[]
}) {
  const { view: record, loadError, reload: load, send } = useObject('review', userId, onUnauthorized, { initial, onChange })
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [failure, setFailure] = useState('')
  // '' shows every topic, 'none' those outside any goal, otherwise one goal's topics.
  const [goalFilter, setGoalFilter] = useState('')

  async function run(command: Unsent<'review'>, done: string) {
    setBusy(true)
    setFailure('')
    const outcome = await send(command)
    setBusy(false)
    if (outcome.ok) setStatus(done)
    else if (outcome.reason === 'missing') setFailure('这个主题已不存在。复习列表已刷新。')
    else if (outcome.reason !== 'signed_out') setFailure(outcome.problem)
  }

  const shown = (record?.topics ?? [])
    .filter(topic => !goalFilter || (goalFilter === 'none' ? !topic.goalId : topic.goalId === goalFilter))
    .filter(topic => matchesQuery(query, topic.topic, topic.sourceLabel, topic.conversationTitle))
  return <Box className="learning-record">
    <Paragraph role="status" className="sr-only">{status}</Paragraph>
    {failure && <Paragraph role="alert" className="form-error">{failure}</Paragraph>}
    {loadError && <Box className="notice notice-error">
      <Paragraph role="alert">暂时无法读取复习记录。请检查网络连接后重试。</Paragraph>
      <Button type="button" onClick={() => void load()}>重新读取</Button>
    </Box>}
    {record && !record.remindersEnabled && <Box className="notice learning-reminders-off">
      <Paragraph>复习提醒已关闭。你可以在这里或「今天」打开已有的复习。</Paragraph>
      <Button type="button" disabled={busy} onClick={() => void run({ operation: 'resume_reminders' }, '已重新开启复习提醒。')}>
        重新开启复习提醒</Button>
    </Box>}
    {record && !record.topics.length && <Box className="empty-state"><Paragraph className="empty-state-title">还没有复习记录</Paragraph>
      <Paragraph>讨论一份材料后，可以在回复下练一题并安排下次复习。</Paragraph></Box>}
    {record && record.topics.length > 0 && goals.length > 0 && <Box className="learning-filter">
      <Label htmlFor="learning-goal-filter">按学习目标查看</Label>
      <NativeSelect id="learning-goal-filter" value={goalFilter} onChange={event => setGoalFilter(event.target.value)}>
        <NativeOption value="">全部主题</NativeOption>
        {goals.map(goal => <NativeOption key={goal.id} value={goal.id}>{goal.title}</NativeOption>)}
        <NativeOption value="none">未归入目标</NativeOption>
      </NativeSelect>
    </Box>}
    {record && record.topics.length > 0 && !shown.length && <Paragraph className="empty-state">{query
      ? `没有找到「${query}」相关的复习主题。` : '这个目标下还没有复习主题。把相关对话归到这个目标后，它的复习会出现在这里。'}</Paragraph>}
    {shown.length > 0 && <UnorderedList className="object-list learning-topics">
      {shown.map(topic => <TopicItem key={topic.originRequestId} topic={topic} busy={busy} userId={userId} onUnauthorized={onUnauthorized}
        onStop={() => void run({ operation: 'stop_topic', originRequestId: topic.originRequestId }, `已停止复习「${topic.topic}」。`)} />)}
    </UnorderedList>}
  </Box>
}
