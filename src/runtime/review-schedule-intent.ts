const reviewWords = /复习|复盤|复盘|複習|\breviews?\b|\brevision session\b/u
const moveWords = /改(?:期|到|成|为|在|一下)|移(?:到|至)|换(?:到|成|个时间)|调(?:整|到)|提前|推(?:迟|后|到|至)|延(?:期|后|迟|到)|挪(?:到|至)|改排|重新安排|安排(?:到|在)|往(?:后|前)推|\b(?:reschedule|move|postpone|delay|push|bring|shift)\b/u
const conditional = /如果|假如|假设|要是|万一|考虑|建议|是否|不确定|讨论|会怎样|怎么办|什么意思|怎么翻译|不要|不用|不能|别(?:把|将|改|推|挪|移|调)|不想|不必|\b(?:what if|if|whether|suppose|hypothetically|for example|should i|can i|could i|how (?:can|do|would)|don't|do not|cannot|maybe)\b/u
const alternate = /或者?|或是|还是|要么|也可以|[、/]|\bor\b/u
const anotherDate = /[这本下]?(?:周|星期)[一二三四五六日天]|(?:今|明|后|大后)天|(?:\d{4}\s*年\s*)?\d{1,2}\s*月\s*\d{1,2}\s*[日号]|\d{4}-\d{1,2}-\d{1,2}|(?:\d+|[一二两三四五六七八九十]+)\s*天后|\b(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday|today|the day after tomorrow|tomorrow|in \d+ days?)\b/u
const afterDateClock = /^\s*(?:at\s+\d|(?:[t于]|at\b)?\s*(?:上午|下午|早上|晚上|中午|凌晨|傍晚|[早晚](?=\s*[\d一二两三四五六七八九十])|\d{1,2}(?:[:点时]|\s*(?:am|pm)\b)|[一二两三四五六七八九十]+[点时]|(?:morning|afternoon|evening|noon|midnight)\b))/u
const remainingClock = /^(?:半|\d{1,2}分|:\d{2}|\s*(?:am|pm)\b)/u
const namedTimeZone = /(?:北京|中国标准|新加坡|香港|台北|东京|首尔|悉尼|伦敦|巴黎|纽约|洛杉矶|美国东部|美国西部|格林尼治)(?:时间|时区|时刻)|[东西][一二三四五六七八九十\d]+区|\b(?:utc|gmt|pst|pdt|est|edt|cet|cest|sgt)\b/u

function normalize(text: string) {
  return text.normalize('NFKC').trim().toLowerCase()
}

export function mayRequestReviewSchedule(message: string) {
  const text = normalize(message)
  if (conditional.test(text)) return false
  const date = anotherDate.exec(text)
  if (moveWords.test(text) && (reviewWords.test(text) || date || /(?:\d+|[一二两三四五六七八九十]+)\s*天/u.test(text))) return true
  if (/\blet's review\b/u.test(text) && date) return true
  if (!date || !/^(?:那就|还是|就|定在|on)?\s*$/u.test(text.slice(0, date.index))) return false
  return /^\s*(?:(?:于|at\b|上午|下午|早上|晚上|中午|凌晨|晚)?\s*\d{1,2}(?:[:：]\d{2}|点(?:\d{1,2}分|半)?|\s*(?:am|pm)\b)\s*(?:am|pm)?)?\s*(?:再?复习(?:吧)?|吧|可以|就行|please)?[\s.,!?。！？]*$/u.test(text.slice(date.index + date[0].length))
}

function includesAlternatives(before: string, after: string) {
  if (/^[\s,]*(?:或者?|或是|还是|要么|也可以|[、/]|\bor\b)/u.test(after)) return true
  if (/^[\s,]*(?:到|至|和|以及|and\b|to\b|-)/u.test(after) && anotherDate.test(after)) return true
  return anotherDate.test(before) && alternate.test(before)
}

function isCompleteDate(before: string, date: string, after: string) {
  if (afterDateClock.test(after) || remainingClock.test(after)) return false
  if (/^\s*(?:之前|以前|之后|以后|前后|左右|or later\b|or earlier\b)/u.test(after)) return false
  if (/^(?:[下这本]?(?:周|星期)|[a-z]+day$)/u.test(date)
    && /(?:[下这本每隔]|下周|\b(?:next|this|every)\s+)$/u.test(before)) return false
  if (date === '后天' && before.endsWith('大')) return false
  if (date === 'tomorrow' && /\bday after\s+$/u.test(before)) return false
  if (/^\d/u.test(date) && /(?:\d|\d{4}\s*年\s*)$/u.test(before)) return false
  return !(/^(?:\d|[一二两三四五六七八九十]).*天后$/u.test(date) && /[\d一二两三四五六七八九十百]$/u.test(before))
}

function namesAvailableReview(before: string, topics: readonly string[]) {
  const chinese = before.split(moveWords, 1)[0]!
  const quoted = /复习\s*[“「『"]([^”」』"]+)[”」』"]/u.exec(chinese)?.[1]
  const leading = /^[^,]*[把将]\s*([^,]*)复习/u.exec(chinese)?.[1] ?? /^([^,]*)复习/u.exec(chinese)?.[1]
  const english = /\b(?:move|reschedule|postpone|delay|shift)\s+(?:(?:my|the|this|that|our|a)\s+)?([\w\s-]*?)review\b/u.exec(before)?.[1]
  const subject = normalize(quoted ?? leading ?? english ?? '')
    .replace(/^(?:(?:请(?:你)?|帮我|我的|这个|那项|这项|这道|这次|那道|那次|关于)\s*)+/u, '')
    .replace(/^[“「『"]|(?:[”」』"]|的|[这那][道项个次])+$/gu, '').trim()
  if (!subject || /^(?:这|那|一项|一道|题|当前|待做|下次|本次|今天|明天|后天|[这本下]?(?:周|星期)[一二三四五六日天])$/u.test(subject)) return true
  return topics.some(topic => normalize(topic).includes(subject))
}

export function checkReviewScheduleIntent(
  message: string, dateText: string, reviewTopics: readonly string[], previousClarification = false,
) {
  const text = normalize(message)
  const date = normalize(dateText)
  const start = date ? text.lastIndexOf(date) : -1
  if (start < 0) return false
  const left = text.slice(0, start)
  const right = text.slice(start + date.length)
  const before = left.replace(/^[\s\S]*[。.!?;！？；\n]/u, '')
  const after = right.split(/[。.!?;！？；\n]/u, 1)[0]!
  const clause = before + date + after
  if (/(?:^|\n)\s*>[^\n]*$/u.test(left) || conditional.test(clause)
    || namedTimeZone.test(clause) || !isCompleteDate(before, date, after) || includesAlternatives(before, after)) return false

  if (previousClarification && /^(?:就|那就|改到|改为|定在|on)?\s*$/u.test(before)
    && /^\s*(?:吧|可以|就行|please)?\s*$/u.test(after)) return true

  const review = reviewWords.test(clause) || reviewTopics.some(topic => topic && clause.includes(normalize(topic)))
  const unquoted = (before + date).replace(/[“「『"][^”」』"\n]*(?:[”」』"]|$)/gu, '')
  if (review && moveWords.test(unquoted) && namesAvailableReview(before, reviewTopics)) return true
  if (/^(?:那就|还是|就)?\s*$/u.test(before) && /^\s*(?:再)?复习(?:吧)?\s*$/u.test(after)) return true
  return /\blet's review(?:\s+on)?\s*$/u.test(before)
}
