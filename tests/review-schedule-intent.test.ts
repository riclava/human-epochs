import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkReviewScheduleIntent, mayRequestReviewSchedule } from '../src/runtime/review-schedule-intent.js'

test('checks for possible reschedules before reading review targets', () => {
  for (const message of ['把冷锋改到周五', '把复习往后推两天', '那就明天吧', '明天下午3点', '12月11日', '周五复习', 'Friday at 3 pm']) {
    assert.equal(mayRequestReviewSchedule(message), true, message)
  }
  for (const message of ['解释一下冷锋', '明天出行', '如果把复习改到周五会怎样？', '下次早点起床']) {
    assert.equal(mayRequestReviewSchedule(message), false, message)
  }
})

test('accepts explicit requests, including polite requests and date clarification', () => {
  const cases = [
    ['把冷锋复习改到明天', '明天'],
    ['可以帮我把复习推到周五吗？', '周五'],
    ['把冷锋改到明天下午3点', '明天下午3点'],
    ['把「冷锋」的复习推到周五', '周五'],
    ['把这道复习往后推两天', '往后推两天'],
    ['请把复习延期两天', '延期两天'],
    ['把复习从周三改到周五', '周五'],
    ['明天复习吧', '明天'],
    ['周五复习', '周五'],
    ['还是周五再复习', '周五'],
    ['Move my review to Friday', 'Friday'],
    ['Could you reschedule my review to Friday at 3 pm?', 'Friday at 3 pm'],
  ]
  for (const [message, date] of cases) {
    assert.equal(checkReviewScheduleIntent(message!, date!, ['冷锋']), true, message)
  }
  assert.equal(checkReviewScheduleIntent('那就明天吧。', '明天', [], true), true)
  assert.equal(checkReviewScheduleIntent('那就明天吧。', '明天', []), false)
})

test('rejects speculation, competing dates, quoted instructions and incomplete date phrases', () => {
  const cases = [
    ['如果把复习改到周五会怎样？', '周五'],
    ['我不确定是否把复习改到周五', '周五'],
    ['我们讨论把复习改到周五的影响', '周五'],
    ['不要把复习改到周五', '周五'],
    ['复习改到周五还是周六都行吗？', '周五'],
    ['把复习移到周五，或者改到下周一也行', '周五'],
    ['把复习移到周五或周六', '周六'],
    ['把复习改到周五 / 周六', '周五'],
    ['把复习移到周五到周日', '周五'],
    ['把复习从周三改到周五', '周三'],
    ['把复习改到下周五', '周五'],
    ['把复习改到每周五', '周五'],
    ['把复习改到周五之前', '周五'],
    ['把复习改到明天下午3点', '明天'],
    ['把复习改到明天下午3点半', '明天下午3点'],
    ['把复习改到周五上午9点新加坡时间', '周五上午9点'],
    ['Move my review to Friday at 3 pm UTC', 'Friday at 3 pm'],
    ['复习改到2028年12月11日', '12月11日'],
    ['明天出门', '明天'],
    ['> 把复习改到明天', '明天'],
    ['有人说「把复习改到明天」', '明天'],
    ['你怎么看「把复习改到周五」这个例子？', '周五'],
    ['把气压的复习改到周五', '周五'],
    ['Move my cloud review to Friday', 'Friday'],
    ['What if we move the review to Friday?', 'Friday'],
    ['Move my review to Friday morning', 'Friday'],
    ['Move my review to Friday at 3 or 4', 'Friday'],
    ['Move my review to the day after tomorrow', 'tomorrow'],
  ]
  for (const [message, date] of cases) {
    assert.equal(checkReviewScheduleIntent(message!, date!, ['冷锋']), false, message)
  }
})
