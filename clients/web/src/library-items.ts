import { delegationActionLabels } from '../../../src/contracts/delegation'
import type { Library } from '../../../src/contracts/objects'
import { kindLabel } from './MemoryForm'
import { activityHref, conversationHref, libraryHref, type LibrarySection } from './routes'
import { formatCount, formatDay, matchesQuery } from './ui'

// One thing in the library as the overview lists it, whatever kind of object it is.
export interface LibraryItem {
  section: LibrarySection
  id: string
  title: string
  detail: string
  href: string
  // When it was last used or changed, for ordering. Objects that keep no time sort last.
  time: number | null
}

export const goalStatusLabels = { active: '进行中', paused: '已暂停', done: '已完成' } as const
export const delegationStateLabels = { active: '有效', expired: '已到期', used_up: '次数已用完', revoked: '已撤销' } as const

export function sectionCounts(library: Library): Record<LibrarySection | 'all', number> {
  const counts: Record<LibrarySection, number> = {
    conversations: library.conversation.conversations.length,
    materials: library.material.materials.length,
    memories: library.memory.memories.length + library.memory.candidates.length,
    goals: library.goal.goals.length,
    reviews: library.review.topics.length,
    delegations: library.delegation.delegations.length,
    activities: library.activity.activities.length,
  }
  return { ...counts, all: Object.values(counts).reduce((sum, count) => sum + count, 0) }
}

const timeOf = (iso: string | null | undefined) => iso ? Date.parse(iso) : null
const joined = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ')

export function libraryItems(library: Library, query: string): LibraryItem[] {
  const goalTitles = new Map(library.goal.goals.map(goal => [goal.id, goal.title]))
  const items: LibraryItem[] = [
    ...library.conversation.conversations.map(item => ({
      section: 'conversations' as const, id: item.conversationId, title: item.title,
      detail: joined(item.archived && '已归档', item.goalId && goalTitles.get(item.goalId), `最近使用 ${formatDay(item.updatedAt)}`),
      href: conversationHref(item.conversationId), time: timeOf(item.updatedAt),
    })),
    ...library.material.materials.map(item => ({
      section: 'materials' as const, id: item.id, title: item.label,
      detail: joined(`${formatCount(item.length)} 字`, `${formatDay(item.createdAt)} 保存`),
      href: libraryHref('materials'), time: timeOf(item.createdAt),
    })),
    ...library.memory.memories.map(item => ({
      section: 'memories' as const, id: item.id, title: item.body,
      detail: joined(kindLabel[item.kind], item.topic, item.authorizedForTutoring ? '用于学习辅导' : '不用于学习辅导'),
      href: libraryHref('memories'), time: null,
    })),
    ...library.goal.goals.map(goal => ({
      section: 'goals' as const, id: goal.id, title: goal.title,
      detail: joined(goalStatusLabels[goal.status], goal.progress && `目前进展：${goal.progress}`),
      href: libraryHref('goals'), time: timeOf(goal.updatedAt),
    })),
    ...library.review.topics.map(topic => ({
      section: 'reviews' as const, id: topic.originRequestId, title: topic.topic,
      detail: joined(`来自${topic.sourceLabel}`, topic.stopped ? '已停止复习' : topic.nextReviewAt && `下次复习：${formatDay(topic.nextReviewAt)}`),
      href: libraryHref('reviews'), time: timeOf(topic.attempts.at(-1)?.answeredAt ?? topic.nextReviewAt),
    })),
    ...library.delegation.delegations.map(item => ({
      section: 'delegations' as const, id: item.id, title: delegationActionLabels[item.action],
      detail: joined(delegationStateLabels[item.state], `已用 ${item.uses} / ${item.maxUses} 次`),
      href: libraryHref('delegations'), time: timeOf(item.createdAt),
    })),
    ...library.activity.activities.map(item => ({
      section: 'activities' as const, id: item.activityId, title: item.title,
      detail: `已领 ${item.hintsClaimed} / ${item.hintsTotal} 条提示`, href: activityHref(item.activityId), time: null,
    })),
  ]
  return items.filter(item => matchesQuery(query, item.title, item.detail)).sort((a, b) => (b.time ?? 0) - (a.time ?? 0))
}
