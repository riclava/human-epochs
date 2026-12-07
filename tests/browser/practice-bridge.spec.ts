import { expect, test as base, type Locator, type Page } from '@playwright/test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { Pool } from 'pg'
import { agentSettingsViewSchema } from '../../src/contracts/agent-settings'
import type { SendConversationCommand } from '../../src/contracts/conversation'
import type { MaterialPrompt } from '../../src/runtime/model'
import type { PracticeEvidence } from '../../src/runtime/practice'
import { createPool } from '../../src/storage/database'
import { modelChunk, testModelBaseUrl } from '../fixtures/conversation-stream'
import { createTestUser, removeTestUser } from '../fixtures/users'

const password = 'Throughline-demo-1!'
const originalQuestion = '什么时候能开始校准传感器？'
const originalReply = '校准前需要先预热传感器。'
const quote = '传感器预热五分钟后，才可以开始校准。'
const groundedReply = '这份原文要求预热满五分钟。'
const topic = '校准条件'
const practiceQuestion = '校准之前要等多久？'
const variant = '开机三分钟后能开始校准吗？'
const correctAnswer = '预热满五分钟后。'
const variantAnswer = '不能，预热要满五分钟。'
const feedback = '你答出了需要预热满五分钟。'
const variantFeedback = '你能独立判断三分钟还不够。'
const draft = '我还想问一下传感器的量程。'

function modelResult(input: MaterialPrompt | PracticeEvidence) {
  const sourceId = ('discussionQuestion' in input ? input.source : input.sources[0]).id
  const citation = { sourceId, quote }
  const followup = { topic, question: variant, answer: variantAnswer, afterDays: 4, ...citation }
  if ('discussionQuestion' in input) {
    return { topic, question: practiceQuestion, answer: correctAnswer, hint: '想想预热时间。', afterDays: 2, ...citation }
  }
  if (input.review) {
    const isVariant = input.review.question === variant
    const note = isVariant ? variantFeedback : feedback
    return { blocks: [{ kind: 'text', text: note, citations: [citation] }],
      reviewAnswered: true, reviewOutcome: { result: 'recalled', note }, ...(!isVariant && { review: followup }) }
  }
  // Exercise the server's review opt-in even if the model suggests a follow-up while checking the source.
  return { blocks: [{ kind: 'text', text: groundedReply, citations: [citation] }], review: followup }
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
        connection: { baseUrl: testModelBaseUrl, modelId: 'test-practice-bridge', apiKey: 'fixture-key' },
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

async function chooseSource(page: Page, bridge: Locator, composer: Locator) {
  await bridge.press('Enter')
  const dialog = page.getByRole('dialog', { name: '为练习选择原文', exact: true })
  await expect(dialog).toContainText(originalQuestion)
  const paste = dialog.getByRole('button', { name: '粘贴原文', exact: true })
  await expect(paste).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(bridge).toBeFocused()
  await expect(composer).toHaveValue(draft)

  await page.setViewportSize({ width: 320, height: 700 })
  await bridge.press('Enter')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await paste.press('Enter')
  const source = dialog.getByRole('textbox', { name: '原文', exact: true })
  await expect(source).toBeFocused()
  await source.fill(quote)
  await dialog.getByRole('button', { name: '选用这段原文', exact: true }).press('Enter')
  return dialog
}

async function recoverSourceTurn(page: Page, dialog: Locator) {
  const endpoint = '**/api/conversation'
  const attempts: SendConversationCommand[] = []
  let acceptedStatus: number | undefined
  await page.route(endpoint, async route => {
    if (route.request().method() !== 'POST') return route.continue()
    attempts.push(route.request().postDataJSON())
    if (attempts.length === 1) return route.fulfill({ status: 503 })
    const accepted = await route.fetch()
    acceptedStatus = accepted.status()
    return route.abort('connectionreset')
  })
  try {
    const confirm = dialog.getByRole('button', { name: '核对原文', exact: true })
    await confirm.press('Enter')
    await expect(dialog.getByRole('alert')).toContainText('暂时无法确认回复')
    await expect(confirm).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    expect(acceptedStatus).toBe(200)
    expect(attempts).toHaveLength(2)
    expect(attempts[1]).toEqual(attempts[0])
    return attempts[1]
  } finally {
    await page.unroute(endpoint)
  }
}

test('从普通回复带入原文后可以恢复发送、练习和按时复习', async ({ page, user }) => {
  await signIn(page, user.email)
  const conversationId = page.url().split('/').at(-1)
  const composer = page.getByRole('textbox', { name: '对话消息' })
  const log = page.getByRole('log', { name: '对话记录' })
  await expect(page.getByRole('button', { name: '发送消息' })).toBeEnabled()
  await composer.fill(originalQuestion)
  await composer.press('Enter')
  const bridge = log.getByRole('button', { name: '练一题', exact: true })
  await expect(bridge).toBeEnabled()
  await expect(log).toContainText(originalReply)
  await expect(log.getByRole('button', { name: '用这份材料练一题' })).toHaveCount(0)

  await composer.fill(draft)
  const submitted = await recoverSourceTurn(page, await chooseSource(page, bridge, composer))
  expect(submitted.conversationId).toBe(conversationId)
  expect(submitted.messageText).toContain(originalQuestion)
  expect(submitted.messageText).not.toBe(originalQuestion)
  expect(submitted.materialSelection).toMatchObject({ preparePractice: true, excerpt: { text: quote } })
  await expect(log.getByText(submitted.messageText, { exact: true })).toHaveCount(1)
  await expect(log).toContainText(groundedReply)
  await expect(log.getByRole('group', { name: '引文' })).toContainText(quote)
  await expect(composer).toHaveAttribute('placeholder', '继续对话…')
  await expect(composer).toHaveValue(draft)
  const reviewRecord = await page.request.get('/api/reviews')
  expect(reviewRecord.ok()).toBe(true)
  expect(await reviewRecord.json()).toMatchObject({ topics: [] })

  await log.getByRole('button', { name: '用这份材料练一题' }).press('Enter')
  await expect(log).toContainText(practiceQuestion)
  await expect(composer).toHaveValue('')
  await composer.fill(correctAnswer)
  await composer.press('Enter')
  await expect(log).toContainText(feedback)
  await log.getByRole('button', { name: '安排下次复习' }).press('Enter')
  await expect(log.getByText('已安排下次复习')).toBeVisible()
  await page.reload()
  await expect(log.getByText('已安排下次复习')).toBeVisible()
  await expect(composer).toHaveValue(draft)

  await user.pool.query(`UPDATE review_invitations SET due_at = clock_timestamp()
    WHERE user_id = $1 AND scheduled AND question_request_id IS NULL`, [user.id])
  await page.goto('/#/today')
  await page.getByRole('button', { name: `开始复习：${topic}` }).press('Enter')
  await expect(log).toContainText(variant)
  await composer.fill(variantAnswer)
  await composer.press('Enter')
  await expect(log).toContainText(variantFeedback)
  await expect(composer).toHaveValue(draft)
})
