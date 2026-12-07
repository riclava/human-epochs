import { z } from 'zod'
import type { ReviewScheduleBlock } from '../contracts/conversation.js'
import type { ReviewScheduleTarget } from '../objects/reviews/reschedule.js'
import { checkReviewScheduleIntent } from './review-schedule-intent.js'

type PendingReview = { reviewInvitationId: string; topic: string; dueAt: Date; scheduleRevision: number }
export type ReviewScheduleContext = {
  pending: PendingReview[]; receivedAt: Date; timeZone: string;
  requireTopic: boolean; previousMessage?: string; previousReply?: string;
}
const visibleReviewLimit = 12

const requestSchema = z.strictObject({
  review: z.int().min(1).max(visibleReviewLimit), dateText: z.string().trim().min(1).max(80), topicText: z.string().trim().min(1).max(80).optional(),
})

export function reviewScheduleReference({ pending, receivedAt, timeZone, requireTopic }: ReviewScheduleContext) {
  return {
    today: localDateTime(receivedAt, timeZone).toISOString().slice(0, 10),
    requireTopic,
    pending: pending.slice(0, visibleReviewLimit).map(({ topic, dueAt }, index) => ({ review: index + 1, topic, date: localDateTime(dueAt, timeZone).toISOString().slice(0, 10) })),
  }
}

export function resolveReviewSchedule(value: unknown, message: string, context?: ReviewScheduleContext) {
  if (!context?.pending.length) return { problem: 'no_review' } as const
  const parsed = requestSchema.safeParse(value)
  if (!parsed.success) return { problem: 'unclear' } as const
  const { dateText, topicText, review } = parsed.data
  const target = context.pending[review - 1]
  if (!target || !identifiesReview(context, target, message, dateText, topicText)) return { problem: 'topic' } as const
  const previousClarification = askedForReviewDate(context)
  const date = message.includes(dateText) && checkReviewScheduleIntent(message, dateText, [target.topic], previousClarification)
    && parseReviewDate(dateText, context.receivedAt, context.timeZone, target.dueAt)
  if (!date) return { problem: 'date' } as const
  const { reviewInvitationId, topic, scheduleRevision } = target
  const block: Omit<ReviewScheduleBlock, 'id'> = { kind: 'review_schedule', reviewInvitationId, topic, dueAt: date.dueAt.toISOString() }
  const expected: ReviewScheduleTarget = { reviewInvitationId, scheduleRevision, immediateUntil: date.immediateUntil }
  return { block, target: expected }
}

function identifiesReview(context: ReviewScheduleContext, target: PendingReview, message: string, dateText: string, topicText?: string) {
  if (!topicText) return !context.requireTopic
  const inMessage = message.includes(topicText)
  const answeringDateQuestion = askedForReviewDate(context) && context.previousMessage?.includes(topicText)
    && checkReviewScheduleIntent(message, dateText, [], true)
  if (!inMessage && !answeringDateQuestion) return false
  const topic = topicText.toLowerCase()
  const matches = context.pending.filter(item => item.topic.toLowerCase().includes(topic))
  return matches.length === 1 && matches[0] === target
}

function askedForReviewDate({ previousMessage, previousReply }: ReviewScheduleContext) {
  if (!previousMessage || !previousReply) return false
  const earlierRequest = /复习|複習|\breview\b/iu.test(previousMessage)
  const dateQuestion = /(?:改到|推到|安排到|定在|想|希望).{0,12}(?:哪[一几]?天|哪[个個].{0,2}日期|什么[时時]候)|(?:哪[一几]?天|什么[时時]候).{0,10}(?:复习|複習)|(?:what|which) (?:day|date|time)|when (?:would|should|do)/iu.test(previousReply)
  return earlierRequest && dateQuestion
}

const dayMs = 86_400_000

// Carries local calendar fields in a Date so day arithmetic is independent of daylight saving transitions.
function localDateTime(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at)
  const values = Object.fromEntries(parts.map(part => [part.type, Number(part.value)]))
  return new Date(Date.UTC(values.year!, values.month! - 1, values.day!, values.hour!, values.minute!))
}

function fromLocalDateTime(local: Date, timeZone: string) {
  const first = local.getTime()
  const corrected = first + (first - localDateTime(local, timeZone).getTime())
  const time = new Date(corrected + (first - localDateTime(new Date(corrected), timeZone).getTime()))
  return first === localDateTime(time, timeZone).getTime() ? time : null
}

const relativeDays = new Map(Object.entries({ 今天: 0, 明天: 1, 后天: 2, 大后天: 3, today: 0, tomorrow: 1, 'the day after tomorrow': 2 }))
const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const chineseWeekdays = ['日', '一', '二', '三', '四', '五', '六']

function calendarDate(text: string, today: Date) {
  const offset = relativeDays.get(text) ?? dayOffset(text) ?? weekdayOffset(text, today.getUTCDay())
  if (offset !== undefined) return new Date(today.getTime() + offset * dayMs)
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/u.exec(text)
  const chinese = /^(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]$/u.exec(text)
  const date = iso ?? chinese
  if (!date) return null
  const year = date[1] ? Number(date[1]) : today.getUTCFullYear()
  const month = Number(date[2]) - 1
  const day = Number(date[3])
  const result = new Date(Date.UTC(year, month, day))
  if (!date[1] && result < today) result.setUTCFullYear(year + 1)
  return result.getUTCMonth() === month && result.getUTCDate() === day ? result : null
}

function dayOffset(text: string) {
  const offset = /^([\d零一二两三四五六七八九十]+)\s*天后$/u.exec(text) ?? /^in\s+(\d+)\s+days?$/u.exec(text)
  const days = readNumber(offset?.[1])
  return days <= 365 ? days : undefined
}

function readNumber(text?: string): number {
  if (text === undefined) return NaN
  if (/^\d+$/u.test(text)) return Number(text)
  const digit = (n: string) => n === '两' ? 2 : n.length === 1 && '零一二三四五六七八九'.includes(n) ? '零一二三四五六七八九'.indexOf(n) : NaN
  const tens = /^([二三四五六七八九]?)十([一二三四五六七八九]?)$/u.exec(text)
  return tens ? (tens[1] ? digit(tens[1]) : 1) * 10 + (tens[2] ? digit(tens[2]) : 0) : digit(text)
}

function weekdayOffset(text: string, today: number) {
  const chinese = /^(这|本|下)?\s*(?:星期|周)\s*([一二三四五六日天])$/u.exec(text)
  const english = /^(?:(this|next)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/u.exec(text)
  const weekday = chinese ? chineseWeekdays.indexOf(chinese[2] === '天' ? '日' : chinese[2]!) : english ? weekdays.indexOf(english[2]!) : -1
  if (weekday < 0) return undefined
  const qualifier = (chinese ?? english)?.[1]
  if (!qualifier) return (weekday - today + 7) % 7
  const inWeek = (weekday + 6) % 7 - (today + 6) % 7
  return qualifier === '下' || qualifier === 'next' ? inWeek + 7 : inWeek
}

function parseReviewDate(text: string, receivedAt: Date, timeZone: string, currentDueAt: Date): { dueAt: Date; immediateUntil?: Date } | null {
  const value = text.normalize('NFKC').toLowerCase()
  const relativeMove = /^(往后推|推迟|推后|延期|延后|往前推|提前)\s*([\d一二两三四五六七八九十]+)\s*天$/u.exec(value)
  if (relativeMove) {
    const days = readNumber(relativeMove[2])
    if (!(days > 0 && days <= 365)) return null
    const direction = relativeMove[1] === '往前推' || relativeMove[1] === '提前' ? -1 : 1
    const shifted = fromLocalDateTime(new Date(localDateTime(currentDueAt, timeZone).getTime() + direction * days * dayMs), timeZone)
    const dueAt = shifted && new Date(shifted.getTime() + currentDueAt.getTime() % 60_000)
    return dueAt && dueAt > receivedAt ? { dueAt } : null
  }
  const clock = /\s*(?:[t于的]|\bat\b)?\s*(上午|下午|早上|晚上|凌晨|中午|晚)?\s*(\d{1,2}|二十[一二三]?|十[一二三四五六七八九]?|[零一二两三四五六七八九])(?::(\d{2})|点(?:(\d{1,2}|[零一二两三四五六七八九十]+)分|(半))?)?\s*(am|pm)?$/u.exec(value)
  const time = clock && (clock[3] || clock[6] || clock[0].includes('点')) ? clock : null
  const dayText = time ? value.slice(0, time.index).trim() : value
  const today = localDateTime(receivedAt, timeZone)
  today.setUTCHours(0, 0, 0, 0)
  const date = calendarDate(dayText, today)
  if (!date) return null
  const sameDay = date.getTime() === today.getTime()
  const hour = time ? readNumber(time[2]) : 9
  const minute = time?.[5] ? 30 : readNumber(time?.[3] ?? time?.[4] ?? '0')
  const period = time?.[1] ?? time?.[6]
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour > 23 || minute > 59 || (period && (hour < 1 || hour > 12))) return null
  const pm = period === '下午' || period === '晚上' || period === '晚' || period === '中午' || period === 'pm'
  date.setUTCHours(period ? hour % 12 + (pm ? 12 : 0) : hour, minute)
  const dueAt = fromLocalDateTime(date, timeZone)
  if (dueAt && dueAt > receivedAt) return { dueAt }
  if (!time && sameDay) {
    const midnight = fromLocalDateTime(new Date(today.getTime() + dayMs), timeZone)
    if (midnight) return { dueAt: receivedAt, immediateUntil: midnight }
  }
  return null
}
