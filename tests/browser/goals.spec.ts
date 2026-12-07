import { expect, test as base, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { Pool } from 'pg'
import { agentSettingsViewSchema } from '../../src/contracts/agent-settings'
import type { MaterialPrompt } from '../../src/runtime/model'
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

const password = 'Throughline-demo-1!'
const log = (page: Page) => page.getByRole('log', { name: '对话记录' })

async function signIn(page: Page, email: string) {
  await page.goto('/')
  await page.getByLabel('邮箱', { exact: true }).fill(email)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '进入对话' }).click()
  // Today opens instead when something waits there, such as an open goal proposal.
  await page.waitForURL(/#\/(?:c\/[0-9a-f-]{36}|today)$/u)
  if (!page.url().endsWith('#/today')) await expect(page.getByRole('button', { name: '发送消息' })).toBeEnabled()
}

test('Agent 提议的学习目标可以一键设为目标，并在学习目标页修改、暂停和删除', async ({ page, browser, baseURL, playwright, user }) => {
  const reply = '可以从等压线学起。\n\n```goal\n{"title":"看懂天气图","motivation":"想自己判断周末能不能登山"}\n```'
  const provider = createServer(async (request, response) => {
    for await (const _chunk of request) { /* drain */ }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.end(modelChunk(reply, 'stop') + 'data: [DONE]\n\n')
  })
  const { port, hostname } = new URL(testModelBaseUrl)
  const admin = await playwright.request.newContext({ baseURL })
  const { rows: [previous] } = await user.pool.query('SELECT revision, settings, connection FROM agent_settings')
  try {
    provider.listen(Number(port), hostname)
    await once(provider, 'listening')
    expect((await admin.post('/api/login', { data: { email: 'alice@example.test', password } })).ok()).toBe(true)
    const { revision, settings } = agentSettingsViewSchema.parse(await (await admin.get('/api/agent-settings')).json())
    expect((await admin.put('/api/agent-settings', { data: { expectedRevision: revision, settings, connection: {
      baseUrl: testModelBaseUrl, modelId: 'test-goal', apiKey: 'fixture-key',
    } } })).ok()).toBe(true)

    await signIn(page, user.email)
    await page.getByRole('textbox', { name: '对话消息' }).fill('我想学会看天气图，周末想自己判断能不能登山。')
    await page.getByRole('button', { name: '发送消息' }).click()
    const card = log(page).getByRole('region', { name: '看懂天气图' })
    await expect(card).toContainText('为什么想学：想自己判断周末能不能登山')
    await expect(log(page)).not.toContainText('```')
    const conversationUrl = page.url()

    // A second device sees the proposal taken once the first accepts it.
    const other = await browser.newPage({ baseURL })
    await signIn(other, user.email)
    await other.goto(conversationUrl)
    await expect(log(other).getByRole('button', { name: '设为学习目标' })).toBeVisible()
    await card.getByRole('button', { name: '设为学习目标' }).click()
    await expect(card.getByRole('status')).toHaveText('已设为学习目标。查看学习目标')
    await other.reload()
    await expect(log(other).getByRole('region', { name: '看懂天气图' })).toContainText('已设为学习目标。')
    await other.close()

    await card.getByRole('link', { name: '查看学习目标' }).click()
    await expect(page.getByRole('heading', { level: 1, name: '学习目标' })).toBeVisible()
    const active = page.getByRole('region', { name: /进行中/ })
    await expect(active.getByRole('heading', { level: 2 })).toHaveText('进行中（1/5）')
    await expect(active.locator('.goal-item')).toContainText('想自己判断周末能不能登山')

    await active.getByRole('button', { name: '看懂天气图 的操作' }).click()
    await active.getByRole('button', { name: '修改：看懂天气图' }).click()
    await page.getByLabel('目前学到哪里（可选）').first().fill('认识了等压线和锋面符号')
    await page.getByRole('button', { name: '保存' }).click()
    await expect(active.locator('.goal-item')).toContainText('目前进展认识了等压线和锋面符号')
    await expect(active.getByRole('button', { name: '看懂天气图 的操作' })).toBeFocused()

    const addGoalButton = page.getByRole('button', { name: '添加目标' })
    await addGoalButton.click()
    const addGoal = page.getByRole('dialog', { name: '添加目标' })
    await expect(addGoal.getByLabel('想学会什么')).toBeFocused()
    await addGoal.getByLabel('想学会什么').fill('学会弹吉他')
    await addGoal.getByRole('button', { name: '添加目标' }).click()
    await expect(addGoal).toBeHidden()
    await expect(addGoalButton).toBeFocused()
    await expect(active.locator('.goal-item')).toHaveCount(2)
    await active.getByRole('button', { name: '学会弹吉他 的操作' }).click()
    await active.getByRole('button', { name: '暂停：学会弹吉他' }).click()
    await expect(page.getByRole('region', { name: '已暂停' }).getByRole('listitem')).toContainText('学会弹吉他')
    await expect(page.getByRole('heading', { level: 1, name: '学习目标' })).toBeFocused()
    await expect(page.getByRole('status').filter({ hasText: '「学会弹吉他」已暂停。' })).toBeAttached()

    await active.getByRole('button', { name: '看懂天气图 的操作' }).click()
    await active.getByRole('button', { name: '删除：看懂天气图' }).click()
    const confirm = page.getByRole('alertdialog', { name: '删除这个目标？' })
    await confirm.getByRole('button', { name: '删除目标' }).click()
    await expect(confirm).toBeHidden()
    await expect(active).toContainText('还没有进行中的目标。')
    await expect(page.getByRole('heading', { level: 1, name: '学习目标' })).toBeFocused()

    await page.goto(conversationUrl)
    await expect(log(page).getByRole('button', { name: '设为学习目标' })).toBeVisible()
  } finally {
    provider.close()
    provider.closeAllConnections()
    await admin.dispose()
    // Put the runtime settings back as they were, removing them when this test created them, so later tests run offline.
    if (previous) await user.pool.query('UPDATE agent_settings SET revision = $1, settings = $2, connection = $3', [previous.revision, previous.settings, previous.connection])
    else await user.pool.query('DELETE FROM agent_settings')
  }
})

test('目标页列出对话与独立作答依据，Agent 提议的进展可以保存', async ({ page, baseURL, playwright, user }) => {
  const material = { label: '锋面笔记', text: '冷锋过境时气温下降、气压上升。' }
  const provider = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const input = JSON.parse(body)
    if (input.response_format?.type === 'json_object') {
      const prompt: MaterialPrompt = JSON.parse(input.messages.at(-1).content)
      const sourceId = prompt.sources[0]!.id
      const blocks = [{ kind: 'text', text: '对照原文，冷锋过境时会降温。', citations: [{ sourceId, quote: material.text }] }]
      const content = JSON.stringify(prompt.review ? {
        blocks, reviewAnswered: true, reviewOutcome: { result: 'recalled', note: '你答出了气温和气压的变化。' },
      } : {
        blocks, review: { topic: '冷锋过境', question: '气温和气压怎么变？', answer: '气温下降、气压上升。', afterDays: 2,
          sourceId, quote: material.text },
      })
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content } }] }))
      return
    }
    // Inside a goal the model sees currentGoal and proposes progress; elsewhere it just answers.
    const reply = body.includes('\\"currentGoal\\":')
      ? '对，冷锋过境后气温下降。\n\n```goal_progress\n{"progress":"我能说出冷锋过境时气温和气压的变化"}\n```'
      : '冷锋过境时气温下降、气压上升。'
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.end(modelChunk(reply, 'stop') + 'data: [DONE]\n\n')
  })
  const { port, hostname } = new URL(testModelBaseUrl)
  const admin = await playwright.request.newContext({ baseURL })
  const { rows: [previous] } = await user.pool.query('SELECT revision, settings, connection FROM agent_settings')
  try {
    provider.listen(Number(port), hostname)
    await once(provider, 'listening')
    expect((await admin.post('/api/login', { data: { email: 'alice@example.test', password } })).ok()).toBe(true)
    const { revision, settings } = agentSettingsViewSchema.parse(await (await admin.get('/api/agent-settings')).json())
    expect((await admin.put('/api/agent-settings', { data: { expectedRevision: revision, settings, connection: {
      baseUrl: testModelBaseUrl, modelId: 'test-goal', apiKey: 'fixture-key',
    } } })).ok()).toBe(true)

    await signIn(page, user.email)
    await page.goto('/#/library/goals')
    await page.getByRole('button', { name: '添加目标' }).click()
    const addGoal = page.getByRole('dialog', { name: '添加目标' })
    await addGoal.getByLabel('想学会什么').fill('看懂天气图')
    await addGoal.getByLabel('目前学到哪里（可选）').fill('认识了等压线')
    await addGoal.getByRole('button', { name: '添加目标' }).click()
    await expect(page.getByText('还没有对话归入这个目标。')).toBeVisible()

    await page.getByRole('link', { name: 'Throughline 对话' }).click()
    await expect(page.getByRole('button', { name: '发送消息' })).toBeEnabled()
    await page.getByRole('textbox', { name: '对话消息' }).fill('冷锋过境时气温怎么变？')
    await page.getByRole('button', { name: '发送消息' }).click()
    await expect(log(page)).toContainText('气压上升')
    const actions = page.getByRole('button', { name: '这个对话的操作' })
    await actions.press('Enter')
    await page.getByRole('button', { name: '归入学习目标' }).press('Enter')
    const goalDialog = page.getByRole('dialog', { name: '归入学习目标' })
    const picker = goalDialog.getByRole('combobox', { name: '学习目标' })
    await expect(picker).toBeFocused()
    await expect(picker).toHaveValue('')
    await picker.selectOption({ label: '看懂天气图' })
    await goalDialog.getByRole('button', { name: '保存' }).click()
    await expect(actions).toBeFocused()
    const currentGoal = page.getByRole('main').getByText('学习目标 · 看懂天气图', { exact: true })
    await expect(currentGoal).toBeVisible()

    await page.getByRole('textbox', { name: '对话消息' }).fill('所以冷锋过境后气温下降，对吗？')
    await page.getByRole('button', { name: '发送消息' }).click()
    const card = log(page).getByRole('region', { name: '看懂天气图' })
    await expect(card).toContainText('我能说出冷锋过境时气温和气压的变化')
    await expect(card).toContainText('原来的进展：认识了等压线')
    await card.getByRole('button', { name: '更新目前进展' }).click()
    await expect(card.getByRole('status')).toHaveText('已更新为目前进展。查看学习目标')

    await card.getByRole('link', { name: '查看学习目标' }).click()
    const goal = page.getByRole('region', { name: /进行中/ }).locator('.goal-item')
    await expect(goal).toContainText('目前进展我能说出冷锋过境时气温和气压的变化')
    await expect(goal).toContainText('1 个对话')
    await goal.getByRole('link', { name: '冷锋过境时气温怎么变？' }).click()
    await expect(currentGoal).toBeVisible()

    const originId = page.url().split('/').at(-1)!
    const reviewInvitationId = randomUUID()
    expect((await page.request.post('/api/conversation', { data: { conversationId: originId, requestId: reviewInvitationId,
      messageText: '结合笔记解释冷锋过境。', materialSelection: { excerpt: material } } })).ok()).toBe(true)
    const conversationId = randomUUID()
    expect((await page.request.post('/api/reviews/commands', { data: {
      operation: 'start_review', conversationId, reviewInvitationId, commandId: randomUUID(),
    } })).ok()).toBe(true)
    const requestId = randomUUID()
    const answer = '气温降低，气压升高。'
    expect((await page.request.post('/api/conversation', { data: { conversationId, requestId, messageText: answer, reviewInvitationId } })).ok()).toBe(true)

    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto('/#/library/goals')
    await expect(goal).toContainText('最近独立答出 · 冷锋过境 · 锋面笔记')
    await expect(goal).toContainText('你答出了气温和气压的变化。')
    const assessment = goal.getByRole('link', { name: '查看作答：冷锋过境' })
    const href = `#/c/${conversationId}/t/${requestId}`
    await expect(assessment).toHaveAttribute('href', href)
    await assessment.press('Enter')
    await expect(page).toHaveURL(`${baseURL}/${href}`)
    const turn = log(page).locator(`#turn-${requestId}`)
    await expect(turn).toContainText(answer)
    await expect(turn).toBeFocused()
  } finally {
    provider.close()
    provider.closeAllConnections()
    await admin.dispose()
    if (previous) await user.pool.query('UPDATE agent_settings SET revision = $1, settings = $2, connection = $3', [previous.revision, previous.settings, previous.connection])
    else await user.pool.query('DELETE FROM agent_settings')
  }
})
