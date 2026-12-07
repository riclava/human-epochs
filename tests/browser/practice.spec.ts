import { expect, test as base, type Locator, type Page } from '@playwright/test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { Pool } from 'pg'
import { agentSettingsViewSchema } from '../../src/contracts/agent-settings'
import type { StartPractice } from '../../src/contracts/conversation'
import { createPool } from '../../src/storage/database'
import { modelChunk, testModelBaseUrl } from '../fixtures/conversation-stream'
import { createTestUser, removeTestUser } from '../fixtures/users'

const password = 'Throughline-demo-1!'
const originalQuestion = '什么时候能开始校准传感器？'
const originalReply = '传感器需要先预热五分钟，再校准。可以记下读数和温度。'
const topic = '校准条件'
const practiceQuestion = '校准之前要预热多久？'
const secondQuestion = '应该记录哪些信息？'
const fillQuestion = '读数和____都值得记录。'
const variant = '开机三分钟后能开始校准吗？'
const correctChoice = '预热满五分钟'
const hint = '想想校准前需要等待多久。'
const variantAnswer = '不能，预热要满五分钟。'
const feedback = '你选对了校准前的预热时长。'
const fillFeedback = '你记得还要记录温度。'
const variantFeedback = '你能独立判断三分钟还不够。'
const draft = '我还想问一下传感器的量程。'

type ModelInput = { previousQuestions: unknown[]; feedback?: string } | { question: string }

function modelResult(input: ModelInput) {
  if ('previousQuestions' in input) {
    if (input.previousQuestions.length === 0 || (input.previousQuestions.length === 1 && !input.feedback)) {
      return { topic, question: practiceQuestion, answer: correctChoice, hint, knowledgePoint: '预热时长',
        practice: { type: 'single_choice', options: [correctChoice, '无需预热'] }, correctChoices: [1] }
    }
    if (input.previousQuestions.length === 1) {
      return { topic, question: secondQuestion, answer: '读数和温度', hint: '从结果和条件两方面想。', knowledgePoint: '测量条件与结果',
        practice: { type: 'multiple_choice', options: ['读数', '设备颜色', '温度'] }, correctChoices: [1, 3] }
    }
    return { topic, question: fillQuestion, answer: '温度', hint: '想想环境条件。', knowledgePoint: '环境温度',
      practice: { type: 'fill_blank' } }
  }
  const text = input.question === practiceQuestion ? feedback : input.question === variant ? variantFeedback : fillFeedback
  return { feedback: text, result: 'recalled', note: text,
    ...(input.question === practiceQuestion && { variant: { topic, question: variant, answer: variantAnswer, afterDays: 4 } }) }
}

const test = base.extend<{ user: { id: string; email: string; pool: Pool } }>({
  user: async ({ playwright, baseURL }, use) => {
    const pool = createPool()
    const user = await createTestUser(pool)
    const admin = await playwright.request.newContext({ baseURL })
    const provider = createServer(async (request, response) => {
      let body = ''
      for await (const chunk of request) body += chunk
      const { messages, stream } = JSON.parse(body)
      if (stream) {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' })
        response.end(modelChunk(originalReply, 'stop') + 'data: [DONE]\n\n')
        return
      }
      const content = JSON.stringify(modelResult(JSON.parse(messages.at(-1).content)))
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content } }] }))
    })
    const { port, hostname } = new URL(testModelBaseUrl)
    const { rows: [previous] } = await pool.query('SELECT revision, settings, connection FROM agent_settings')
    try {
      provider.listen(Number(port), hostname)
      await once(provider, 'listening')
      expect((await admin.post('/api/login', { data: { email: 'alice@example.test', password } })).ok()).toBe(true)
      const settingsPath = '/api/agent-settings'
      const { revision, settings } = agentSettingsViewSchema.parse(await (await admin.get(settingsPath)).json())
      expect((await admin.put(settingsPath, { data: { settings, expectedRevision: revision,
        connection: { baseUrl: testModelBaseUrl, modelId: 'test-practice', apiKey: 'fixture-key' },
      } })).ok()).toBe(true)
      await use({ ...user, pool })
    } finally {
      provider.close()
      provider.closeAllConnections()
      await admin.dispose()
      try {
        if (previous) await pool.query('UPDATE agent_settings SET revision = $1, settings = $2, connection = $3', [previous.revision, previous.settings, previous.connection])
        else await pool.query('DELETE FROM agent_settings')
        await removeTestUser(pool, user.id)
      } finally { await pool.end() }
    }
  },
})

async function signIn(page: Page, email: string) {
  await page.goto('/')
  await page.getByLabel('邮箱', { exact: true }).fill(email)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '进入对话' }).click()
  await page.waitForURL(/#\/c\/[0-9a-f-]{36}$/u)
}

async function recoverPractice(page: Page, start: Locator, dialog: Locator) {
  const endpoint = '**/api/conversations/*/practice'
  const attempts: StartPractice[] = []
  let acceptedStatus: number | undefined
  let disconnect: () => void = () => {}
  const afterLoading = new Promise<void>(resolve => { disconnect = resolve })
  await page.route(endpoint, async route => {
    if (route.request().method() !== 'POST') return route.continue()
    attempts.push(route.request().postDataJSON())
    if (attempts.length > 1) return route.continue()
    const accepted = await route.fetch()
    acceptedStatus = accepted.status()
    await afterLoading
    await route.abort('connectionreset')
  })
  try {
    await start.press('Enter')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('正在出题…', { exact: true })).toBeVisible()
    await expect(dialog.getByRole('heading', { name: '练习', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true)
    disconnect()
    await expect(dialog.getByRole('alert')).toContainText('暂时无法出题')
    await dialog.getByRole('button', { name: '重试', exact: true }).press('Enter')
    await expect(dialog.getByRole('region', { name: '题目' })).toContainText(practiceQuestion)
    expect(acceptedStatus).toBe(200)
    expect(attempts).toHaveLength(2)
    expect(attempts[1]).toEqual(attempts[0])
  } finally {
    disconnect()
    await page.unroute(endpoint)
  }
}

test('在练习弹窗里恢复出题、保留答案草稿并练下一题', async ({ page, user }) => {
  await signIn(page, user.email)
  const composer = page.getByRole('textbox', { name: '对话消息' })
  const log = page.getByRole('log', { name: '对话记录' })
  const dialog = page.getByRole('dialog', { name: '练习', exact: true })
  const question = dialog.getByRole('region', { name: '题目', exact: true })
  const feedbackRegion = dialog.getByRole('region', { name: '作答反馈', exact: true })
  const resume = log.getByRole('button', { name: '继续练习', exact: true })
  const close = dialog.getByRole('button', { name: '关闭练习', exact: true })
  await expect(page.getByRole('button', { name: '发送消息' })).toBeEnabled()
  await composer.fill(originalQuestion)
  await composer.press('Enter')
  await expect(log).toContainText(originalReply)

  await composer.fill(draft)
  await recoverPractice(page, log.getByRole('button', { name: '练一题', exact: true }), dialog)
  await expect(question).toBeFocused()
  await page.setViewportSize({ width: 320, height: 420 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await expect(close).toBeInViewport()
  await dialog.getByRole('button', { name: '查看提示' }).press('Enter')
  await expect(dialog).toContainText(hint)

  const option = dialog.getByRole('radio', { name: correctChoice })
  const submit = dialog.getByRole('button', { name: '提交答案', exact: true })
  await expect(submit).toBeInViewport()
  await expect(submit).toBeDisabled()
  await option.press('Space')
  await expect(option).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(composer).toHaveValue(draft)
  await page.getByRole('button', { name: '对话详情', exact: true }).press('Enter')
  const details = page.getByRole('dialog', { name: '对话详情', exact: true })
  await details.getByRole('button', { name: '继续练习', exact: true }).press('Enter')
  await expect(details).toBeHidden()
  await expect(option).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await resume.press('Enter')
  await expect(option).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(resume).toBeFocused()
  await page.reload()
  await resume.press('Enter')
  await expect(option).toBeChecked()
  const answerEndpoint = '**/api/conversation'
  let releaseAnswer: () => void = () => {}
  const answerCanFinish = new Promise<void>(resolve => { releaseAnswer = resolve })
  await page.route(answerEndpoint, async route => {
    if (route.request().method() !== 'POST') return route.continue()
    const answerReply = await route.fetch()
    await answerCanFinish
    await route.fulfill({ response: answerReply })
  })
  try {
    await submit.press('Enter')
    await expect(dialog.getByText('正在生成反馈…', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await resume.press('Enter')
    await expect(dialog.getByText('正在生成反馈…', { exact: true })).toBeVisible()
    releaseAnswer()
    await expect(feedbackRegion).toContainText(feedback)
  } finally {
    releaseAnswer()
    await page.unroute(answerEndpoint)
  }
  await expect(feedbackRegion).toBeFocused()
  await dialog.getByRole('button', { name: '安排下次复习' }).press('Enter')
  await expect(dialog.getByText('已安排下次复习')).toBeVisible()

  const nextAction = dialog.getByRole('button', { name: '下一题', exact: true })
  const snapshotEndpoint = '**/api/conversations/' + page.url().split('/').at(-1)
  let blockRead = true
  await page.route(snapshotEndpoint, route => {
    if (!blockRead || route.request().method() !== 'GET') return route.continue()
    blockRead = false
    return route.fulfill({ status: 503, json: { message: '暂时无法读取对话。' } })
  })
  try {
    await nextAction.press('Enter')
    await expect(dialog.getByRole('alert')).toContainText('暂时无法读取题目')
    await dialog.getByRole('button', { name: '重试', exact: true }).press('Enter')
    await expect(question).toContainText(secondQuestion)
  } finally {
    await page.unroute(snapshotEndpoint)
  }
  const reading = dialog.getByRole('checkbox', { name: '读数' })
  const temperature = dialog.getByRole('checkbox', { name: '温度' })
  await reading.press('Space')
  await temperature.press('Space')
  await expect(reading).toBeChecked()
  await expect(temperature).toBeChecked()
  await nextAction.press('Enter')
  await expect(question).toContainText(fillQuestion)
  const answer = dialog.getByLabel('你的答案', { exact: true })
  await expect(answer).toHaveValue('')
  await answer.fill('温度')
  await submit.press('Enter')
  await expect(feedbackRegion).toContainText(fillFeedback)
  await close.press('Enter')
  await expect(dialog).toBeHidden()
  await expect(log.getByText(practiceQuestion, { exact: true })).toHaveCount(1)
  await expect(log).toContainText(feedback)
  await expect(log).toContainText(fillFeedback)
  await expect(composer).toHaveValue(draft)
  const viewFeedback = log.locator('.conversation-turn').filter({ hasText: fillFeedback })
    .getByRole('button', { name: '查看练习', exact: true })
  await viewFeedback.press('Enter')
  await expect(feedbackRegion).toContainText(fillFeedback)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(viewFeedback).toBeFocused()

  await user.pool.query(`UPDATE review_invitations SET due_at = clock_timestamp()
    WHERE user_id = $1 AND scheduled AND question_request_id IS NULL`, [user.id])
  await page.goto('/#/today')
  await page.getByRole('button', { name: `开始复习：${topic}` }).press('Enter')
  await expect(dialog).toBeHidden()
  await expect(log).toContainText(variant)
  await composer.fill(variantAnswer)
  await composer.press('Enter')
  await expect(log).toContainText(variantFeedback)
  await expect(composer).toHaveValue(draft)
})
