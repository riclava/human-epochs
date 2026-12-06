import { expect, test as base, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { Pool } from 'pg'
import { agentSettingsViewSchema } from '../../src/contracts/agent-settings'
import { createPool } from '../../src/storage/database'
import { createTestUser, removeTestUser } from '../fixtures/users'
import { modelChunk, testModelBaseUrl } from '../fixtures/conversation-stream'

const test = base.extend<{ user: { id: string; email: string; pool: Pool } }>({
  user: async ({}, use) => {
    const pool = createPool()
    const user = await createTestUser(pool)
    try { await use({ ...user, pool }) } finally {
      try { await removeTestUser(pool, user.id) } finally { await pool.end() }
    }
  },
})

const password = 'HumanEpochs-demo-1!'
const fenced = (kind: string, value: object) => '好的。\n\n```' + kind + '\n' + JSON.stringify(value) + '\n```'
const log = (page: Page) => page.getByRole('log', { name: '对话记录' })

test('对话里接受代办授权后，Agent 直接更新目标进展，可以在代办授权页撤销这次代办和授权', async ({ page, baseURL, playwright, user }) => {
  const replies = [
    fenced('delegation', { action: 'goal_progress', days: 14, maxUses: 5, reason: '你说以后直接更新进展' }),
    fenced('goal_progress', { progress: '我能区分冷锋和暖锋' }),
  ]
  const provider = createServer(async (request, response) => {
    for await (const _chunk of request) { /* drain */ }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.end(modelChunk(replies.shift() ?? '好的。', 'stop') + 'data: [DONE]\n\n')
  })
  const { port, hostname } = new URL(testModelBaseUrl)
  const admin = await playwright.request.newContext({ baseURL })
  const { rows: [previous] } = await user.pool.query('SELECT revision, settings, connection FROM agent_settings')
  await user.pool.query(`INSERT INTO learning_goals (user_id, id, title, progress, status) VALUES ($1, $2, '看懂天气图', '认识了等压线', 'active')`,
    [user.id, randomUUID()])
  const progress = async () => (await user.pool.query('SELECT progress FROM learning_goals WHERE user_id = $1', [user.id])).rows[0].progress
  try {
    provider.listen(Number(port), hostname)
    await once(provider, 'listening')
    expect((await admin.post('/api/login', { data: { email: 'alice@example.test', password } })).ok()).toBe(true)
    const { revision, settings } = agentSettingsViewSchema.parse(await (await admin.get('/api/agent-settings')).json())
    expect((await admin.put('/api/agent-settings', { data: { expectedRevision: revision, settings, connection: {
      baseUrl: testModelBaseUrl, modelId: 'test-delegation', apiKey: 'fixture-key' } } })).ok()).toBe(true)

    // Starting a goal from Today opens a conversation under that goal.
    await page.goto('/')
    await page.getByLabel('邮箱', { exact: true }).fill(user.email)
    await page.getByLabel('密码', { exact: true }).fill(password)
    await page.getByRole('button', { name: '进入对话' }).click()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '今天' }).click()
    await page.getByRole('button', { name: '开始学：看懂天气图' }).click()
    await page.getByRole('textbox', { name: '对话消息' }).fill('以后进展你直接帮我更新就行，不用每次问我。')
    await page.getByRole('button', { name: '发送消息' }).click()
    const offer = log(page).getByRole('region', { name: '更新目标进展：看懂天气图' })
    await expect(offer).toContainText('14 天内最多 5 次')
    await offer.getByRole('button', { name: '授权' }).click()
    await expect(offer.getByRole('status')).toHaveText('已授权。查看代办授权')

    await page.getByRole('textbox', { name: '对话消息' }).fill('我现在能区分冷锋和暖锋了。')
    await page.getByRole('button', { name: '发送消息' }).click()
    const update = log(page).getByRole('region', { name: '看懂天气图', exact: true })
    await expect(update).toContainText('按代办授权更新了目标进展')
    await expect(update).toContainText('已直接更新，不用你确认。')
    expect(await progress()).toBe('我能区分冷锋和暖锋')

    // The page lists the grant and what was done under it; one update and then the grant are undone.
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '资料库' }).click()
    await page.getByRole('navigation', { name: '资料类型' }).getByRole('link', { name: /^代办授权/u }).click()
    const grants = page.getByRole('region', { name: '授权' })
    await expect(grants.getByRole('listitem')).toContainText('已用 1 / 5 次')
    const records = page.getByRole('region', { name: '代办记录' })
    await expect(records).toContainText('把「看懂天气图」的进展更新为：我能区分冷锋和暖锋')
    await records.getByRole('button', { name: /^撤销这次代办/u }).click()
    await expect(records).toContainText('已撤销')
    await expect(records.getByRole('button', { name: /^撤销这次代办/u })).toHaveCount(0)
    expect(await progress()).toBe('认识了等压线')
    await grants.getByRole('button', { name: '更新目标进展 的操作' }).click()
    await grants.getByRole('button', { name: '撤销授权：更新目标进展' }).click()
    await expect(grants.getByRole('listitem')).toContainText('已撤销')

    // Review rescheduling can still be granted by hand.
    const addGrant = grants.getByRole('button', { name: '添加授权' })
    await addGrant.click()
    const form = page.getByRole('dialog', { name: '添加授权' })
    const actions = form.getByLabel('允许 Agent 直接去做')
    await expect(actions.getByRole('option')).toHaveText(['更新目标进展', '保存记忆提议', '调整复习时间'])
    await actions.selectOption({ label: '调整复习时间' })
    await expect(form).toContainText('Agent 直接改期')
    await form.getByLabel(/^最多次数/u).fill('3')
    await form.getByRole('button', { name: '授权' }).click()
    await expect(form).toBeHidden()
    await expect(addGrant).toBeFocused()
    await expect(page.getByRole('status').filter({ hasText: '已授权：调整复习时间。' })).toBeAttached()
    await expect(grants.getByRole('listitem').filter({ hasText: '调整复习时间' })).toContainText('已用 0 / 3 次')

    // On a phone the page fits the screen.
    await page.setViewportSize({ width: 375, height: 760 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  } finally {
    provider.close()
    provider.closeAllConnections()
    await admin.dispose()
    if (previous) await user.pool.query('UPDATE agent_settings SET revision = $1, settings = $2, connection = $3', [previous.revision, previous.settings, previous.connection])
    else await user.pool.query('DELETE FROM agent_settings')
  }
})
