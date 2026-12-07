import { expect, test as base, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { Pool } from 'pg'
import { agentSettingsViewSchema } from '../../src/contracts/agent-settings'
import { createPool } from '../../src/storage/database'
import { modelChunk, testModelBaseUrl } from '../fixtures/conversation-stream'
import { createTestUser, removeTestUser } from '../fixtures/users'

const test = base.extend<{ user: { id: string; email: string; pool: Pool } }>({
  user: async ({}, use) => {
    const pool = createPool()
    const user = await createTestUser(pool)
    try { await use({ ...user, pool }) } finally {
      try { await removeTestUser(pool, user.id) } finally { await pool.end() }
    }
  },
})

const timeZone = 'Asia/Singapore'
const password = 'Throughline-demo-1!'
const topic = '冷锋过境'
const quote = '冷锋过境时气温下降'
const dateText = '明天晚上7点'
const reviewFence = '\n\n```review_schedule\n' + JSON.stringify({ dateText, review: 1 }) + '\n```'

test.use({ timezoneId: timeZone })

async function signIn(page: Page, email: string) {
  await page.goto('/')
  await page.getByLabel('邮箱', { exact: true }).fill(email)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '进入对话' }).click()
  await expect(page.getByRole('button', { name: '发送消息' })).toBeEnabled()
}

test('说清楚复习改到哪天后直接改期，可以用键盘撤销，另一个会话能读到结果', async ({ page, browser, baseURL, playwright, user }) => {
  const provider = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const latest: string = JSON.parse(body).messages.at(-1).content
    if (latest.startsWith('{')) {
      const sourceId = JSON.parse(latest).sources[0].id
      const reply = JSON.stringify({
        blocks: [{ kind: 'text', text: '气温会下降。', citations: [{ sourceId, quote }] }],
        review: { topic, question: '冷锋过境时气温怎么变？', answer: '下降。', afterDays: 3, sourceId, quote },
      })
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: reply } }] }))
      return
    }
    const reply = latest.includes(dateText) ? '我来调整复习日期。' : '你想改到哪一天？'
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.end(modelChunk(reply + reviewFence, 'stop') + 'data: [DONE]\n\n')
  })
  const { port, hostname } = new URL(testModelBaseUrl)
  const admin = await playwright.request.newContext({ baseURL })
  const { rows: [previous] } = await user.pool.query('SELECT revision, settings, connection FROM agent_settings')
  const dueAt = async () => (await user.pool.query<{ dueAt: Date }>(
    'SELECT due_at AS "dueAt" FROM review_invitations WHERE user_id = $1', [user.id],
  )).rows[0]!.dueAt
  try {
    provider.listen(Number(port), hostname)
    await once(provider, 'listening')
    expect((await admin.post('/api/login', { data: { email: 'alice@example.test', password } })).ok()).toBe(true)
    const { revision, settings } = agentSettingsViewSchema.parse(await (await admin.get('/api/agent-settings')).json())
    expect((await admin.put('/api/agent-settings', { data: { expectedRevision: revision, settings,
      connection: { baseUrl: testModelBaseUrl, modelId: 'test-review-reschedule', apiKey: 'fixture-key' },
    } })).ok()).toBe(true)

    await signIn(page, user.email)
    const conversationId = randomUUID()
    const seeded = await page.request.post('/api/conversation', { headers: { 'X-User-Id': user.id }, data: {
      conversationId, requestId: randomUUID(), messageText: '冷锋过境会怎样？',
      materialSelection: { excerpt: { label: '锋面笔记', text: quote + '，气压上升。' } },
    } })
    expect(seeded.ok()).toBe(true)
    const originalDate = await dueAt()
    const conversationUrl = '/#/c/' + conversationId
    await page.goto(conversationUrl)
    await page.getByRole('button', { name: '结束讨论' }).click()

    const log = page.getByRole('log', { name: '对话记录' })
    const composer = page.getByRole('textbox', { name: '对话消息' })
    await composer.fill('冷锋过境的复习能往后推一下吗？')
    await page.getByRole('button', { name: '发送消息' }).click()
    await expect(log).toContainText('你想改到哪一天？')
    await expect(page.getByRole('button', { name: '发送消息' })).toBeEnabled()
    expect(await dueAt()).toEqual(originalDate)

    const tomorrow = new Date(Date.now() + 86_400_000)
    await composer.fill(`把冷锋过境的复习改到${dateText}。`)
    await page.getByRole('button', { name: '发送消息' }).click()
    const card = log.getByRole('region', { name: topic })
    await expect(card.getByRole('status')).toContainText('复习已改到')
    const movedDate = await dueAt()
    const dateFormat = new Intl.DateTimeFormat('zh-CN', { timeZone, year: 'numeric', month: 'long', day: 'numeric' })
    expect(dateFormat.format(movedDate)).toBe(dateFormat.format(tomorrow))
    await expect(card.locator('time')).toHaveAttribute('datetime', movedDate.toISOString())
    await expect(card.locator('time')).toHaveText(dateFormat.format(tomorrow) + ' 19:00')

    const other = await browser.newPage({ baseURL, timezoneId: timeZone })
    try {
      await signIn(other, user.email)
      await other.goto(conversationUrl)
      const otherCard = other.getByRole('log', { name: '对话记录' }).getByRole('region', { name: topic })
      await expect(otherCard.getByRole('button', { name: '撤销改期：' + topic })).toBeEnabled()

      await page.setViewportSize({ width: 320, height: 760 })
      const undo = card.getByRole('button', { name: '撤销改期：' + topic })
      await expect(undo).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      await undo.press('Enter')
      await expect(card.getByRole('status')).toContainText('已撤销改期')
      await expect(card.locator('time')).toHaveAttribute('datetime', originalDate.toISOString())
      await expect(card.getByRole('heading', { name: topic })).toBeFocused()
      await expect(undo).toHaveCount(0)
      expect(await dueAt()).toEqual(originalDate)

      await other.reload()
      await expect(otherCard.getByRole('status')).toContainText('已撤销改期')
      await expect(otherCard.locator('time')).toHaveAttribute('datetime', originalDate.toISOString())
    } finally {
      await other.close()
    }

    await page.goto('/#/library')
    await expect(page.getByRole('combobox', { name: '资料类型' }).getByRole('option'))
      .toHaveText(['全部资料', '对话', '材料', '记忆', '学习目标', '复习'])
  } finally {
    provider.close()
    provider.closeAllConnections()
    await admin.dispose()
    if (previous) await user.pool.query('UPDATE agent_settings SET revision = $1, settings = $2, connection = $3', [previous.revision, previous.settings, previous.connection])
    else await user.pool.query('DELETE FROM agent_settings')
  }
})
