import { expect, test as base, type Page, type Response } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { Pool } from 'pg'
import { conversationContentText, type ConversationSnapshot, type UserConversationTurn } from '../../src/contracts/conversation'
import { agentSettingsViewSchema } from '../../src/contracts/agent-settings'
import { publishedDiscussions } from '../../src/courses/catalog'
import { createPool } from '../../src/storage/database'
import { createTestUser, removeTestUser } from '../fixtures/users'
import { makeDocx, makePdf } from '../fixtures/documents'
import { conversationCitations, modelChunk, readConversationTurn, testModelBaseUrl } from '../fixtures/conversation-stream'

const test = base.extend<{ user: { id: string; email: string; pool: Pool }; phone: Page }>({
  user: async ({}, use) => {
    const pool = createPool()
    const user = await createTestUser(pool)
    try { await use({ ...user, pool }) } finally {
      try { await removeTestUser(pool, user.id) } finally { await pool.end() }
    }
  },
  phone: async ({ browser, baseURL }, use) => {
    const phone = await browser.newPage({ baseURL, viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true })
    try { await use(phone) } finally { await phone.close() }
  },
})

const password = 'Throughline-demo-1!'
const composer = (page: Page) => page.getByRole('textbox', { name: '对话消息' })
const send = (page: Page) => page.getByRole('button', { name: '发送消息' })
const log = (page: Page) => page.getByRole('log', { name: '对话记录' })
const accountMenu = (page: Page) => page.getByRole('button', { name: /^账号菜单/ })
const settingsEntry = (page: Page) => page.getByRole('button', { name: '运营设置', exact: true })
const agentSettings = (page: Page) => page.getByRole('dialog', { name: '运营设置' })
async function signOut(page: Page) {
  await accountMenu(page).click()
  await page.getByRole('button', { name: '退出', exact: true }).click()
}

async function signIn(page: Page, email: string, path = '/') {
  await page.goto(path)
  await page.getByLabel('邮箱', { exact: true }).fill(email)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '进入对话' }).click()
  if (path === '/') await page.waitForURL(/#\/c\/[0-9a-f-]{36}$/u)
  await expect(page.getByRole('main')).toBeVisible()
  if (!page.url().endsWith('#/today')) await expect(send(page)).toBeEnabled()
}

function conversationIdOf(page: Page) {
  const id = /#\/c\/([0-9a-f-]{36})$/u.exec(page.url())?.[1]
  if (!id) throw new Error('Expected a conversation address')
  return id
}

async function snapshotOf(page: Page): Promise<ConversationSnapshot> {
  return (await page.request.get('/api/conversations/' + conversationIdOf(page))).json()
}

const isSnapshotRead = (response: Response) =>
  /\/api\/conversations\/[0-9a-f-]{36}$/u.test(response.url()) && response.request().method() === 'GET'

// Writes a published reply the way the conversation service stores one, in a new conversation for the user.
async function publishReply(pool: Pool, userId: string, messageText: string, replyBlocks: object[]) {
  const conversationId = randomUUID()
  await pool.query(`INSERT INTO conversations (user_id, id, title) VALUES ($1, $2, $3)`, [userId, conversationId, messageText])
  await pool.query(`
    INSERT INTO conversation_turns (user_id, conversation_id, request_id, message_text, reply_blocks, status, published_at)
    VALUES ($1, $2, $3, $4, $5, 'complete', clock_timestamp())
  `, [userId, conversationId, randomUUID(), messageText, JSON.stringify(replyBlocks)])
  return conversationId
}

async function expectTextWorkspace(page: Page) {
  const main = page.getByRole('main')
  await expect(main.getByRole('textbox')).toHaveCount(1)
  await expect(composer(page)).toBeInViewport()
  await expect(main.getByRole('combobox')).toHaveCount(0)
  await expect(main.getByRole('spinbutton')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /查看提示|补充材料/ })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

async function sendText(page: Page, text: string): Promise<UserConversationTurn> {
  await composer(page).fill(text)
  const response = page.waitForResponse(r => r.url().endsWith('/api/conversation') && r.request().method() === 'POST')
  await send(page).click()
  const receipt = await response
  expect(receipt.status()).toBe(200)
  await expect(send(page)).toBeEnabled()
  const snapshot: ConversationSnapshot = await snapshotOf(page)
  const turn = snapshot.turns.at(-1)!
  if (turn.kind !== 'user') throw new Error('Expected a user turn after sending')
  expect(turn).toMatchObject({ messageText: text, status: 'complete' })
  expect(conversationContentText(turn.replyBlocks)).toBeTruthy()
  await expect(log(page).getByText(text, { exact: true })).toHaveCount(1)
  // Each block renders on its own, so each text block is looked for separately.
  for (const block of turn.replyBlocks ?? []) if (block.kind === 'text') await expect(log(page)).toContainText(block.text)
  return turn
}

test('运营设置弹窗仅管理员可打开，桌面与窄屏均可修改', async ({ page, phone }) => {
  await signIn(page, 'alice@example.test')
  const conversation = page.url()
  await expect(settingsEntry(page)).toHaveCount(0)
  await accountMenu(page).press('Enter')
  await settingsEntry(page).press('Enter')
  const settings = agentSettings(page)
  await expect(settings.getByRole('heading', { name: '运营设置' })).toBeFocused()
  await expect(settingsEntry(page)).toBeHidden()
  await expect(page).toHaveTitle('对话 · Throughline')
  await expect(page).toHaveURL(conversation)
  await page.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  await expect(accountMenu(page)).toBeFocused()
  await accountMenu(page).click()
  await settingsEntry(page).click()
  for (const section of ['模型连接', '模型生成', '上下文与材料', '执行预算']) {
    await expect(settings.getByRole('region', { name: section })).toBeVisible()
  }
  const output = settings.getByRole('spinbutton', { name: '输出上限' })
  await expect(output).toHaveValue('393216')
  await output.fill('400000')
  const save = settings.getByRole('button', { name: '保存设置' })
  await save.press('Enter')
  await expect(output).toBeFocused()
  await expect(output).toHaveAccessibleDescription(/请输入范围内的整数/)
  await output.fill('3072')
  await save.click()
  await expect(settings.getByRole('status')).toHaveText('设置已保存。')

  await signIn(phone, 'alice@example.test')
  const navigation = phone.getByRole('button', { name: '展开导航' })
  await navigation.click()
  await accountMenu(phone).click()
  await settingsEntry(phone).click()
  const mobileSettings = agentSettings(phone)
  await expect(phone.getByRole('dialog', { name: '工作区导航' })).toBeHidden()
  await expect(mobileSettings.getByRole('spinbutton', { name: '输出上限' })).toHaveValue('3072')
  const mobileSave = mobileSettings.getByRole('button', { name: '保存设置' })
  await expect(mobileSave).toBeInViewport()
  expect(await mobileSettings.evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight
  })).toBe(true)
  await mobileSettings.getByRole('button', { name: '使用默认值' }).click()
  await mobileSave.click()
  await expect(mobileSettings.getByRole('status')).toHaveText('设置已保存。')
  await mobileSettings.getByRole('button', { name: '关闭运营设置' }).click()
  await expect(mobileSettings).toBeHidden()
  await expect(navigation).toBeFocused()

  await settings.getByRole('button', { name: '关闭运营设置' }).click()
  await signOut(page)
  await expect(page.getByRole('heading', { name: '登录', exact: true })).toBeVisible()
  await signIn(page, 'bob@example.test')
  await accountMenu(page).click()
  await expect(settingsEntry(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '搜索对话' }).click()
  const commands = page.getByRole('dialog', { name: '搜索对话' })
  await commands.getByRole('searchbox', { name: '搜索对话和页面' }).fill('运营设置')
  await expect(commands.getByRole('button', { name: '运营设置', exact: true })).toHaveCount(0)
})

test('模型连接直接配置 Base URL 和 API Key，重新打开时密钥字段为空', async ({ page, phone }) => {
  const pool = createPool()
  try {
    await signIn(page, 'alice@example.test')
    await accountMenu(page).click()
    await settingsEntry(page).click()
    const settings = agentSettings(page)
    const connection = settings.getByRole('region', { name: '模型连接' })
    const address = connection.getByLabel('Base URL')
    const key = connection.getByLabel('API Key')
    const model = connection.getByLabel('模型 ID')
    const save = settings.getByRole('button', { name: '保存设置' })
    await expect(connection.getByRole('combobox')).toHaveCount(0)
    await address.fill('invalid-address')
    await save.click()
    await expect(address).toBeFocused()
    await expect(address).toHaveAccessibleDescription(/请输入有效的 Base URL/)
    await expect(connection.getByRole('alert')).toBeInViewport()
    await address.fill('https://example.test/v1')
    await model.fill('test-model')
    await save.click()
    await expect(key).toBeFocused()
    await expect(key).toHaveAccessibleDescription(/更换 Base URL/)
    await key.fill('demo-settings-key')
    await save.click()
    await expect(settings.getByRole('status')).toHaveText('设置已保存。')
    await expect(key).toHaveValue('')
    await expect(key).toHaveAccessibleDescription(/已配置/)

    await signIn(phone, 'alice@example.test')
    await phone.getByRole('button', { name: '展开导航' }).click()
    await accountMenu(phone).click()
    await settingsEntry(phone).click()
    const mobile = agentSettings(phone).getByRole('region', { name: '模型连接' })
    await expect(mobile.getByLabel('Base URL')).toHaveValue('https://example.test/v1')
    await expect(mobile.getByLabel('模型 ID')).toHaveValue('test-model')
    await expect(mobile.getByLabel('API Key')).toHaveValue('')
    await expect(mobile.getByLabel('API Key')).toHaveAccessibleDescription(/已配置/)
    expect(await mobile.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  } finally {
    await pool.query('DELETE FROM agent_settings')
    await pool.end()
  }
})

test('登录错误关联到凭据输入框，纠正后进入对话', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveTitle('登录 · Throughline')
  const email = page.getByLabel('邮箱', { exact: true })
  const passwordField = page.getByLabel('密码', { exact: true })
  await email.fill('alice@example.test')
  await passwordField.fill('incorrect-demo-password')
  await passwordField.press('Enter')
  await expect(page.getByRole('alert')).toContainText('邮箱或密码')
  for (const field of [email, passwordField]) {
    await expect(field).toHaveAccessibleDescription(/邮箱或密码/)
    await expect(field).toHaveAttribute('aria-invalid', 'true')
  }
  await passwordField.fill(password)
  await expect(page.getByRole('alert')).toHaveCount(0)
  for (const field of [email, passwordField]) {
    await expect(field).not.toHaveAttribute('aria-invalid', 'true')
  }
  await passwordField.press('Enter')
  await expect(page).toHaveTitle('对话 · Throughline')
})

test('桌面与窄屏手机通过同一个文字输入框接续对话', async ({ page, phone, user }) => {
  await signIn(page, user.email)
  await expectTextWorkspace(page)
  const first = await sendText(page, '我想学写诗。')
  await signIn(phone, user.email)
  await expect(log(phone)).toContainText(conversationContentText(first.replyBlocks)!)
  await expectTextWorkspace(phone)
  const toggle = phone.getByRole('button', { name: '展开导航' })
  await toggle.press('Enter')
  const today = phone.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '今天' })
  await today.press('Escape')
  await expect(toggle).toBeFocused()
  await toggle.press('Enter')
  await phone.getByRole('dialog', { name: '工作区导航' }).getByRole('link', { name: 'Throughline 对话' }).press('Enter')
  await expect(phone.getByRole('main')).toBeFocused()

  const followUp = await sendText(phone, '我想写一首送给朋友的短诗。')
  await page.reload()
  await expect(log(page)).toContainText(conversationContentText(followUp.replyBlocks)!)
  await expect(log(page).getByText(followUp.messageText, { exact: true })).toHaveCount(1)
  await expectTextWorkspace(phone)
})

test('回复在途中丢失后，两端恢复同一条已收件的消息', async ({ page, phone, user }) => {
  await signIn(page, user.email)
  let requestId: string | undefined
  await page.route('**/api/conversation', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    requestId = route.request().postDataJSON().requestId
    const received = await route.fetch()
    expect(received.status()).toBe(200)
    await route.abort('connectionreset')
  })
  const question = '我想了解潮汐的周期。'
  const restored = page.waitForResponse(isSnapshotRead)
  await composer(page).fill(question)
  await composer(page).press('Enter')
  expect((await restored).status()).toBe(200)
  await expect(log(page).getByText(question, { exact: true })).toHaveCount(1)
  await signIn(phone, user.email)
  const snapshot: ConversationSnapshot = await snapshotOf(phone)
  expect(snapshot.turns).toHaveLength(1)
  const [turn] = snapshot.turns
  if (turn.kind !== 'user') throw new Error('Expected the recovered user turn')
  expect(turn).toMatchObject({ requestId, messageText: question })
  expect(conversationContentText(turn.replyBlocks)).toBeTruthy()
  for (const device of [page, phone]) {
    await expect(log(device)).toContainText(conversationContentText(turn.replyBlocks)!)
    await expect(log(device).getByText(question, { exact: true })).toHaveCount(1)
    await expect(composer(device)).toHaveValue('')
  }
})

test('消息未送达时保留原文，重新发送复用原请求 ID', async ({ page, user }) => {
  await signIn(page, user.email)
  const ids: string[] = []
  await page.route('**/api/conversation', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    ids.push(route.request().postDataJSON().requestId)
    if (ids.length === 1) return route.abort('connectionreset')
    return route.continue()
  })
  const question = '云是怎样形成的？'
  await composer(page).fill(question)
  await send(page).click()
  await expect(page.getByRole('alert')).toContainText('暂时无法确认回复')
  await expect(composer(page)).toHaveValue(question)
  await page.reload()
  await expect(composer(page)).toHaveValue(question)
  const received = page.waitForResponse(r => r.url().endsWith('/api/conversation') && r.request().method() === 'POST')
  await send(page).click()
  expect((await received).status()).toBe(200)
  await expect(log(page).getByText(question, { exact: true })).toHaveCount(1)
  await expect(composer(page)).toHaveValue('')
  const snapshot: ConversationSnapshot = await snapshotOf(page)
  expect(snapshot.turns).toHaveLength(1)
  expect(ids).toEqual([snapshot.turns[0].requestId, snapshot.turns[0].requestId])
})

test('同浏览器退出及更换账号后隔离对话，另一台设备仍能续读', async ({ page, phone, user }) => {
  await signIn(page, user.email)
  const turn = await sendText(page, '我想讨论只有我自己记下的一次月食观测。')
  await signIn(phone, user.email)
  const otherTab = await page.context().newPage()
  await otherTab.goto('/')
  await expect(log(otherTab)).toContainText(turn.messageText)
  await signOut(page)
  const loginHeading = page.getByRole('heading', { name: '登录', exact: true })
  await expect(loginHeading).toBeFocused()
  await expect(otherTab.getByRole('heading', { name: '登录', exact: true })).toBeVisible()
  expect((await otherTab.request.get('/api/conversations')).status()).toBe(401)
  await signIn(page, 'bob@example.test')
  await expect(otherTab.getByRole('button', { name: '账号菜单：Bob' })).toBeVisible()
  await expect(send(otherTab)).toBeEnabled()
  for (const tab of [page, otherTab]) {
    await expect(log(tab)).not.toContainText(turn.messageText)
  }
  await phone.reload()
  await expect(log(phone)).toContainText(turn.messageText)
})

test('旧材料对话保留引用，重新进入后仍可用文字继续讨论', async ({ page, phone, user }) => {
  await signIn(page, user.email)
  const excerpt = { label: '气象笔记', text: '九点测得树荫下的气温为二十度。' }
  const saved = await page.request.post('/api/conversation', { data: {
    conversationId: conversationIdOf(page), requestId: randomUUID(), messageText: '笔记里记下了什么气温？', materialSelection: { excerpt },
  } })
  expect(saved.status()).toBe(200)
  const turn = await readConversationTurn(await saved.text(), saved.headers()['content-type'])
  expect(conversationCitations(turn.replyBlocks)).toContainEqual(expect.objectContaining({ label: excerpt.label, quote: excerpt.text }))
  await signIn(phone, user.email)
  await expect(log(phone).getByRole('group', { name: '引文' })).toContainText(excerpt.text)
  await expectTextWorkspace(phone)
  const next = await sendText(phone, '我想了解温度计的原理。')
  await page.reload()
  // The follow-up continues the same material discussion, so the reply may be text and excerpt blocks.
  expect(next.materialContext?.discussionId).toBe(turn.materialContext?.discussionId)
  for (const block of next.replyBlocks ?? []) if (block.kind === 'text') await expect(log(page)).toContainText(block.text)
  await expect(log(page).getByRole('group', { name: '引文' }).first()).toContainText(excerpt.text)
})

test('到期复习邀请出现在原对话，窄屏键盘可以接受并跨端作答', async ({ page, phone, user, playwright, baseURL }) => {
  const discussion = publishedDiscussions[0]!
  const source = discussion.sources[0]!
  const question = '如果一件事是听别人说的，可以确定作者亲眼见过吗？'
  const answer = '不能，只能确定作者听说过。'
  const provider = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const prompt = JSON.parse(JSON.parse(body).messages.at(-1).content)
    const citations = [{ sourceId: source.id, quote: source.text }]
    const result = prompt.review
      ? { blocks: [{ kind: 'text', text: '你区分了转述和亲历。', citations }], reviewAnswered: true }
      : { blocks: [{ kind: 'text', text: '作者转述了姨母的说法。', citations }], review: {
        topic: '亲历和转述', question, answer, afterDays: 1, sourceId: source.id, quote: source.text,
      } }
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] }))
  })
  const admin = await playwright.request.newContext({ baseURL })
  const { rows: [previous] } = await user.pool.query('SELECT revision, settings, connection FROM agent_settings')
  try {
    const { port, hostname } = new URL(testModelBaseUrl)
    provider.listen(Number(port), hostname)
    await once(provider, 'listening')
    expect((await admin.post('/api/login', { data: { email: 'alice@example.test', password } })).ok()).toBe(true)
    const path = '/api/agent-settings'
    const { revision, settings } = agentSettingsViewSchema.parse(await (await admin.get(path)).json())
    expect((await admin.put(path, { data: { expectedRevision: revision, settings, connection: {
      baseUrl: testModelBaseUrl, modelId: 'test-review', apiKey: 'fixture-key',
    } } })).ok()).toBe(true)

    await signIn(page, user.email)
    const turn = await sendText(page, `《${discussion.title}》里哪一句是转述？`)
    expect(turn.materialContext?.discussionVersion).toBe(discussion.discussionVersion)
    await expect(log(page)).toContainText('作者转述了姨母的说法。')
    await expect(page.getByRole('region', { name: '复习邀请' })).toHaveCount(0)
    const due = await user.pool.query('UPDATE review_invitations SET due_at = clock_timestamp() WHERE user_id = $1', [user.id])
    expect(due.rowCount).toBe(1)

    await signIn(phone, user.email)
    await expect(phone).toHaveURL(page.url())
    const invite = phone.getByRole('region', { name: '复习邀请' })
    await expect(invite).toContainText('亲历和转述')
    await expect(invite).toContainText(source.label)
    await expect(invite.getByRole('button', { name: '稍后再答' })).toBeInViewport()
    await expectTextWorkspace(phone)
    await expect(log(phone).getByText(question, { exact: true })).toHaveCount(0)
    const accept = invite.getByRole('button', { name: '试一题' })
    await accept.focus()
    await accept.press('Enter')
    await expect(invite).toHaveCount(0)
    await expect(composer(phone)).toBeFocused()
    await expect(log(phone).getByText(question, { exact: true })).toHaveCount(1)
    await expect(log(phone).getByText(answer, { exact: true })).toHaveCount(0)
    await page.reload()
    await expect(log(page).getByText(question, { exact: true })).toHaveCount(1)
    await sendText(page, answer)
    await expect(log(page)).toContainText('你区分了转述和亲历。')
    await phone.reload()
    await expect(log(phone)).toContainText('你区分了转述和亲历。')
  } finally {
    provider.close()
    provider.closeAllConnections()
    await admin.dispose()
    if (previous) await user.pool.query('UPDATE agent_settings SET revision = $1, settings = $2, connection = $3', [previous.revision, previous.settings, previous.connection])
    else await user.pool.query('DELETE FROM agent_settings')
  }
})

test('自带材料可在弹窗练习，另一台设备可以继续并安排复习', async ({ page, phone, user, playwright, baseURL }) => {
  const excerpt = { label: '校准笔记', text: '传感器预热五分钟后，才可以开始校准。' }
  const topic = '校准条件'
  const question = '什么时候可以开始校准？'
  const hint = '留意原文里「才」前面写的条件。'
  const variant = '传感器开机两分钟后能开始校准吗？'
  const feedback = '你答出了预热条件。'
  const draft = '接下来我还想问另一个问题。'
  const provider = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += chunk
    const { messages } = JSON.parse(text)
    const input = JSON.parse(messages.at(-1).content)
    const result = input.origin ? { topic, question, answer: '预热五分钟以后。', hint,
      knowledgePoint: '校准前的预热条件', practice: { type: 'short_answer' } }
      : input.referenceAnswer ? { feedback, result: 'partial', note: feedback,
        variant: { topic, question: variant, answer: '不能，预热要满五分钟。', afterDays: 2 } }
        : { blocks: [{ kind: 'text', text: '原文说明了校准时间。',
          citations: [{ sourceId: input.sources[0].id, quote: excerpt.text }] }] }
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] }))
  })
  const admin = await playwright.request.newContext({ baseURL })
  const { rows: [previous] } = await user.pool.query('SELECT revision, settings, connection FROM agent_settings')
  try {
    const { port, hostname } = new URL(testModelBaseUrl)
    provider.listen(Number(port), hostname)
    await once(provider, 'listening')
    expect((await admin.post('/api/login', { data: { email: 'alice@example.test', password } })).ok()).toBe(true)
    const path = '/api/agent-settings'
    const { settings, revision } = agentSettingsViewSchema.parse(await (await admin.get(path)).json())
    expect((await admin.put(path, { data: { settings, expectedRevision: revision,
      connection: { baseUrl: testModelBaseUrl, modelId: 'test-practice', apiKey: 'fixture-key' },
    } })).ok()).toBe(true)

    await signIn(page, user.email)
    const conversationId = conversationIdOf(page)
    const sourceReply = await page.request.post('/api/conversation', { data: {
      conversationId, requestId: randomUUID(), messageText: '解释这份笔记。', materialSelection: { excerpt },
    } })
    expect(sourceReply.ok()).toBe(true)
    await page.reload()
    await expect(log(page).getByRole('group', { name: '引文' })).toContainText(excerpt.text)
    await composer(page).fill(draft)
    const desktopPractice = page.getByRole('dialog', { name: '练习', exact: true })
    const phonePractice = phone.getByRole('dialog', { name: '练习', exact: true })
    await log(page).getByRole('button', { name: '练一题', exact: true }).press('Enter')
    await expect(desktopPractice.getByRole('region', { name: '题目' })).toContainText(question)
    await expect(desktopPractice.getByLabel('你的答案', { exact: true })).toHaveValue('')
    await page.keyboard.press('Escape')
    await expect(desktopPractice).toBeHidden()
    await expect(composer(page)).toHaveValue(draft)

    await signIn(phone, user.email)
    await expect(log(phone)).toContainText(question)
    const resumePhone = log(phone).getByRole('button', { name: '继续练习', exact: true })
    await resumePhone.press('Enter')
    await expect(phonePractice).not.toContainText(hint)
    await phonePractice.getByRole('button', { name: '查看提示' }).press('Enter')
    await expect(phonePractice).toContainText(hint)
    await page.reload()
    await log(page).getByRole('button', { name: '继续练习', exact: true }).press('Enter')
    await expect(desktopPractice).toContainText(hint)
    expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    const answer = phonePractice.getByLabel('你的答案', { exact: true })
    await answer.fill('预热五分钟后。')
    await phone.keyboard.press('Escape')
    await expect(phonePractice).toBeHidden()
    await expect(resumePhone).toBeFocused()
    await resumePhone.press('Enter')
    await expect(answer).toHaveValue('预热五分钟后。')
    await phonePractice.getByRole('button', { name: '提交答案', exact: true }).press('Enter')
    await expect(phonePractice.getByRole('region', { name: '作答反馈' })).toContainText(feedback)
    await page.reload()
    await expect(log(page)).toContainText(feedback)
    await expect(composer(page)).toHaveValue(draft)
    await phonePractice.getByRole('button', { name: '安排下次复习' }).press('Enter')
    await expect(phonePractice.getByText('已安排下次复习')).toBeVisible()
    await phonePractice.getByRole('button', { name: '关闭练习' }).press('Enter')
    await expect(phonePractice).toBeHidden()
    await user.pool.query(`UPDATE review_invitations SET due_at = clock_timestamp() WHERE user_id = $1 AND question_request_id IS NULL`, [user.id])

    await phone.goto('/#/today')
    const today = phone.getByRole('region', { name: '复习到期' })
    await today.getByRole('button', { name: `开始复习：${topic}` }).press('Enter')
    await expect(phonePractice).toBeHidden()
    const opened = log(phone).locator('.conversation-turn[aria-current="location"]')
    await expect(opened).toContainText(variant)
    await expect(opened).toBeFocused()
  } finally {
    provider.close()
    provider.closeAllConnections()
    await admin.dispose()
    if (previous) await user.pool.query('UPDATE agent_settings SET revision = $1, settings = $2, connection = $3', [previous.revision, previous.settings, previous.connection])
    else await user.pool.query('DELETE FROM agent_settings')
  }
})

test('Markdown 在模型完成前显示，失败片段可重试，已发布回复可跨端恢复', async ({ page, phone, user, playwright, baseURL }) => {
  let finishFirst!: () => void
  const firstGate = new Promise<void>(resolve => { finishFirst = resolve })
  let finishSecond!: () => void
  const secondGate = new Promise<void>(resolve => { finishSecond = resolve })
  const answerStart = '# 先看月相 🌙\n\n- **第一步**\n'
  const longCode = 'moonPhase'.repeat(50)
  const answerEnd = '\n```text\n' + longCode + '\n```\n\n[资料](https://example.test/moon) [无效链接](javascript:alert%281%29)' +
    '\n\n<img src="/hidden.png" />\n\n![图示说明](/remote.png)'
  let calls = 0
  let stoppedConnection = false
  const provider = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    if (request.url !== '/chat/completions' || JSON.parse(body).stream !== true) {
      response.writeHead(400).end()
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    if (++calls === 1) {
      response.write(modelChunk('**尚未完成的解释**'))
      await firstGate
      response.end()
      return
    }
    if (calls === 3) {
      response.once('close', () => { stoppedConnection = true })
      response.write(modelChunk('这段生成将被停止。'))
      return
    }
    const chunk = Buffer.from(modelChunk(answerStart))
    const split = chunk.indexOf(Buffer.from('🌙')) + 1
    response.write(chunk.subarray(0, split))
    response.write(chunk.subarray(split))
    await secondGate
    response.end(modelChunk(answerEnd, 'stop') + 'data: [DONE]\n\n')
  })
  const { port, hostname } = new URL(testModelBaseUrl)
  const admin = await playwright.request.newContext({ baseURL })
  const { rows: [previous] } = await user.pool.query('SELECT revision, settings, connection FROM agent_settings')
  try {
    provider.listen(Number(port), hostname)
    await once(provider, 'listening')
    expect((await admin.post('/api/login', { data: { email: 'alice@example.test', password } })).ok()).toBe(true)
    const path = '/api/agent-settings'
    const { revision, settings } = agentSettingsViewSchema.parse(await (await admin.get(path)).json())
    const configured = await admin.put(path, { data: { expectedRevision: revision, settings: { ...settings, maxOutputTokens: 1024 }, connection: {
      baseUrl: testModelBaseUrl, modelId: 'test-stream', apiKey: 'fixture-key',
    } } })
    expect(configured.ok()).toBe(true)
    await signIn(phone, user.email)
    const question = '怎样观察月相？'
    await composer(phone).fill(question)
    await send(phone).click()
    const draftReply = log(phone).getByText('尚未完成的解释', { exact: true })
    await expect(draftReply).toBeVisible()
    const pending: ConversationSnapshot = await snapshotOf(phone)
    expect(pending.turns).toEqual([expect.objectContaining({ messageText: question, status: 'pending', replyBlocks: null })])
    finishFirst()
    const retry = log(phone).getByRole('button', { name: '重试回复' })
    await expect(retry).toBeEnabled()
    await expect(draftReply).toHaveCount(0)

    await retry.click()
    await expect(log(phone).getByRole('heading', { level: 2, name: '先看月相 🌙' })).toBeVisible()
    await expect(log(phone).locator('li strong')).toHaveText('第一步')
    await expect(phone.getByRole('button', { name: '停止回复' })).toBeEnabled()
    finishSecond()
    await expect(send(phone)).toBeEnabled()
    await expect(log(phone).locator('pre code')).toHaveText(longCode)
    await expect(log(phone).getByRole('link', { name: '资料' })).toHaveAttribute('href', 'https://example.test/moon')
    await expect(log(phone)).toContainText('无效链接')
    await expect(log(phone).getByRole('link', { name: '无效链接' })).toHaveCount(0)
    await expect(log(phone).locator('img')).toHaveCount(0)
    await expectTextWorkspace(phone)
    expect(await log(phone).evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)

    await signIn(page, user.email)
    await expect(log(page).getByRole('heading', { level: 2, name: '先看月相 🌙' })).toBeVisible()
    const published: ConversationSnapshot = await snapshotOf(page)
    expect(published.turns).toEqual([{ ...pending.turns[0], status: 'complete', canStartPractice: true,
      replyBlocks: [{ id: expect.any(String), kind: 'text', text: answerStart + answerEnd }] }])

    await composer(phone).fill('还能观察什么？')
    await send(phone).click()
    const partial = log(phone).getByText('这段生成将被停止。', { exact: true })
    await expect(partial).toBeVisible()
    await page.reload()
    const stop = page.getByRole('button', { name: '停止回复' })
    await expect(stop).toBeEnabled()
    await stop.press('Enter')
    await expect(composer(page)).toBeFocused()
    for (const device of [page, phone]) {
      await expect(log(device)).toContainText('已停止回复。')
      await expect(send(device)).toBeEnabled()
    }
    await expect(partial).toHaveCount(0)
    await expect.poll(() => stoppedConnection).toBe(true)
    const restored: ConversationSnapshot = await snapshotOf(phone)
    expect(restored.turns.at(-1)).toMatchObject({ messageText: '还能观察什么？', status: 'stopped', replyBlocks: null })
    expect(calls).toBe(3)
  } finally {
    finishFirst()
    finishSecond()
    provider.close()
    provider.closeAllConnections()
    await admin.dispose()
    if (previous) await user.pool.query('UPDATE agent_settings SET revision = $1, settings = $2, connection = $3', [previous.revision, previous.settings, previous.connection])
    else await user.pool.query('DELETE FROM agent_settings')
  }
})

test('两端在原消息旁保存、纠正授权并忘记记忆', async ({ page, phone, user }) => {
  const text = '我想先学会看星图。'
  await signIn(page, user.email)
  const original = await sendText(page, text)
  const source = (device: Page) => log(device).locator('.user-message').filter({ hasText: text })
  const save = source(page).getByRole('button', { name: '记住这条消息' })
  await save.focus()
  await save.press('Enter')
  const body = page.getByRole('textbox', { name: '记忆内容' })
  await expect(body).toHaveValue(text)
  await expect(body).toBeFocused()
  const draft = '我想先学会辨认星座。'
  await body.fill(draft)
  const rechecked = page.waitForResponse(response => response.url().endsWith('/api/session'))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await rechecked
  await expect(body).toHaveValue(draft)
  await body.fill(text)
  await page.getByLabel('允许用于学习辅导').check()
  await page.getByRole('button', { name: '保存记忆' }).click()
  await expect(source(page).getByRole('region', { name: '这条消息的记忆' })).toContainText('已授权学习辅导')
  const snapshot: ConversationSnapshot = await snapshotOf(page)
  expect(snapshot.memories).toEqual([expect.objectContaining({ sourceRequestId: original.requestId, body: text })])
  await expect(page.getByRole('link', { name: '个人记忆', exact: true })).toHaveCount(0)

  await signIn(phone, user.email)
  await source(phone).getByRole('button', { name: '查看这条消息的记忆' }).click()
  const saved = source(phone).getByRole('region', { name: '这条消息的记忆' })
  await saved.getByRole('button', { name: '纠正', exact: true }).click()
  await phone.getByRole('textbox', { name: '记忆内容' }).fill('我想先练习辨认北斗。')
  await phone.getByLabel('允许用于学习辅导').uncheck()
  await phone.getByRole('button', { name: '保存记忆' }).click()
  await expect(saved).toContainText('仅供回看')
  await expect(saved).toContainText('我想先练习辨认北斗。')
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  const forget = saved.getByRole('button', { name: '忘记', exact: true })
  await forget.click()
  const dialog = phone.getByRole('dialog', { name: '忘记这条记忆？' })
  await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused()
  await phone.keyboard.press('Escape')
  await expect(forget).toBeFocused()
  await forget.click()
  await dialog.getByRole('button', { name: '忘记记忆' }).click()
  await expect(source(phone)).toContainText('已忘记这条记忆。')
  await expect(saved).not.toContainText('我想先练习辨认北斗。')
  await page.reload()
  await expect(source(page).getByRole('button', { name: '记住这条消息' })).toBeVisible()
})

test('两端开启记忆提议，确认后才保存为记忆', async ({ page, phone, user }) => {
  const text = '我想每天读二十分钟《史记》。'
  await signIn(page, user.email)
  const actions = page.getByRole('button', { name: '这个对话的操作' })
  await actions.press('Enter')
  await page.getByRole('button', { name: '记忆设置' }).press('Enter')
  const memoryDialog = page.getByRole('dialog', { name: '记忆设置' })
  await memoryDialog.getByLabel('让 Agent 从我的消息中提议记忆').check()
  await expect(memoryDialog.getByText('已开启记忆提议。')).toBeVisible()
  await memoryDialog.getByRole('button', { name: '完成' }).click()
  await expect(actions).toBeFocused()
  const original = await sendText(page, text)
  // The extraction job needs an online model, so the candidate is written the way a finished job writes it.
  await user.pool.query(`
    INSERT INTO personal_memory_candidates (user_id, id, source_request_id, fingerprint, kind, body, quote, reason, topic, suggested_for_tutoring)
    VALUES ($1, $2, $3, repeat('a', 64), 'wish', '每天读二十分钟《史记》', '每天读二十分钟', '安排阅读计划时有用', '史记', true)
  `, [user.id, randomUUID(), original.requestId])

  await signIn(phone, user.email)
  await expect(log(phone)).toContainText(text)
  await phone.getByRole('button', { name: '展开导航' }).click()
  await phone.getByRole('dialog', { name: '工作区导航' }).getByRole('link', { name: '今天' }).click()
  await phone.getByRole('region', { name: '待确认' }).getByRole('link', { name: /记忆提议/u }).click()
  await expect(send(phone)).toBeEnabled()
  const source = (device: Page) => log(device).locator('.user-message').filter({ hasText: text })
  await source(phone).getByRole('button', { name: '查看记忆提议（1）' }).click()
  const proposals = source(phone).getByRole('list', { name: 'Agent 的记忆提议' })
  await expect(proposals).toContainText('安排阅读计划时有用')
  await proposals.getByRole('button', { name: '确认记住' }).click()
  const body = phone.getByRole('textbox', { name: '记忆内容' })
  await expect(body).toHaveValue('每天读二十分钟《史记》')
  await expect(body).toBeFocused()
  const authorization = phone.getByLabel('允许用于学习辅导')
  await expect(authorization).not.toBeChecked()
  await authorization.check()
  await phone.getByRole('button', { name: '保存记忆' }).click()
  await expect(source(phone)).toContainText('已保存记忆。')
  await expect(proposals).toHaveCount(0)
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await page.reload()
  await source(page).getByRole('button', { name: '查看这条消息的记忆' }).click()
  await expect(source(page).getByRole('region', { name: '这条消息的记忆' })).toContainText('已授权学习辅导')
  const snapshot: ConversationSnapshot = await snapshotOf(page)
  expect(snapshot.candidates).toEqual([])
  expect(snapshot.memories).toEqual([expect.objectContaining({ sourceRequestId: original.requestId, kind: 'wish' })])
})

test('事件块在桌面显示时序图，在窄屏和放大文字时显示同一份事件列表', async ({ page, phone, user }) => {
  // Rendering is checked from a published reply. Verification and fallback are covered by the API tests.
  const replyBlocks = [{
    id: randomUUID(), kind: 'event_log', title: '借书时的往来', view: 'sequence',
    participants: [{ id: 'lin', label: '小林' }, { id: 'staff', label: '馆员' }],
    events: [
      { id: 'e1', from: 'lin', to: 'staff', text: '借《史记》' },
      { id: 'e2', from: 'staff', to: 'lin', text: '书已借出，请登记预约' },
      { id: 'e3', from: 'lin', text: '登记预约' },
    ],
    citations: [{ sourceId: 'notes', label: '借书记录（合成）', quote: '馆员查到书已借出，请小林登记预约。' }],
  }]
  await publishReply(user.pool, user.id, '借书时发生了什么？', replyBlocks)
  const figure = (device: Page) => log(device).getByRole('figure', { name: '借书时的往来' })
  const steps = ['小林 → 馆员借《史记》', '馆员 → 小林书已借出，请登记预约', '小林登记预约']

  await signIn(page, user.email)
  await expect(figure(page).getByRole('list', { name: '参与方' })).toBeVisible()
  await expect(figure(page).locator('.event-log-events > li')).toHaveText(steps)
  await expect(figure(page).locator('li[data-direction="backward"]')).toHaveCount(1)
  await expect(log(page).getByRole('group', { name: '引文' })).toContainText('借书记录（合成）')

  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  await expect(figure(page).getByRole('list', { name: '参与方' })).toBeHidden()
  await expect(figure(page).locator('.event-log-actors').first()).toBeVisible()
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })

  await signIn(phone, user.email)
  await expect(figure(phone).getByRole('list', { name: '参与方' })).toBeHidden()
  await expect(figure(phone).locator('.event-log-events > li')).toHaveText(steps)
  await expect(figure(phone).locator('.event-log-actors').first()).toBeVisible()
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('关系图在桌面显示图形，在窄屏和放大文字时显示同一份关系列表', async ({ page, phone, user }) => {
  const replyBlocks = [{
    id: randomUUID(), kind: 'diagram', title: '借书流程',
    nodes: [{ id: 'ask', label: '借书' }, { id: 'reserve', label: '登记预约' }, { id: 'notify', label: '到书通知' }],
    edges: [{ from: 'ask', to: 'reserve', label: '书已借出' }, { from: 'reserve', to: 'notify' }, { from: 'notify', to: 'ask', label: '再借' }],
    citations: [{ sourceId: 'notes', label: '借书记录（合成）', quote: '小林登记后，馆员说书到了会通知。' }],
  }, {
    id: randomUUID(), kind: 'diagram', title: '六种借阅方式',
    nodes: [{ id: 'start', label: '选择方式' }, ...['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({ id, label: '方式' + id }))],
    edges: ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({ from: 'start', to: id })),
    citations: [{ sourceId: 'notes', label: '借书记录（合成）', quote: '小林登记后，馆员说书到了会通知。' }],
  }]
  await publishReply(user.pool, user.id, '借书流程是什么？', replyBlocks)
  const figure = (device: Page) => log(device).getByRole('figure', { name: '借书流程' })
  const relations = ['借书 → 登记预约（书已借出）', '登记预约 → 到书通知', '到书通知 → 借书（再借）']

  await signIn(page, user.email)
  await expect(figure(page).locator('svg.diagram-drawing')).toBeVisible()
  await expect(figure(page).locator('svg .diagram-node')).toHaveCount(3)
  await expect(figure(page).locator('svg .diagram-edge')).toHaveCount(3)
  await expect(figure(page).getByRole('list', { name: '关系' }).getByRole('listitem')).toHaveText(relations)
  await expect(figure(page).getByRole('region')).toHaveCount(0)
  const wide = log(page).getByRole('figure', { name: '六种借阅方式' }).getByRole('region', { name: /可横向滚动/u })
  await expect(wide).toBeVisible()
  expect(await wide.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await wide.focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => wide.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)

  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  await expect(figure(page).locator('svg.diagram-drawing')).toBeHidden()
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })

  await signIn(phone, user.email)
  await expect(figure(phone).locator('svg.diagram-drawing')).toBeHidden()
  await expect(figure(phone).getByRole('list', { name: '关系' }).getByRole('listitem')).toHaveText(relations)
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('新建对话、在侧栏切换，手机打开最近的对话', async ({ page, phone, user }) => {
  await signIn(page, user.email)
  const list = (device: Page) => device.getByRole('region', { name: '最近的对话' })
  await expect(list(page)).toContainText('发出消息后，对话会出现在这里。')
  await sendText(page, '我想学会看星图。')
  const stars = conversationIdOf(page)
  await expect(list(page).getByRole('link', { name: '我想学会看星图。' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('我想学会看星图。')

  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '新对话' }).click()
  await expect.poll(() => conversationIdOf(page)).not.toBe(stars)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('你想弄懂什么？')
  await expect(log(page).getByRole('listitem')).toHaveCount(0)
  await expect(composer(page)).toHaveValue('')
  await sendText(page, 'Python 怎么读取 CSV？')
  await expect(list(page).getByRole('link')).toHaveText(['Python 怎么读取 CSV？', '我想学会看星图。'])
  await expect(log(page)).not.toContainText('我想学会看星图。')

  await list(page).getByRole('link', { name: '我想学会看星图。' }).click()
  await expect(log(page).getByText('我想学会看星图。', { exact: true })).toHaveCount(1)
  await expect(log(page)).not.toContainText('Python 怎么读取 CSV？')
  expect(conversationIdOf(page)).toBe(stars)

  await signIn(phone, user.email)
  await expect(log(phone).getByText('Python 怎么读取 CSV？', { exact: true })).toHaveCount(1)
  await phone.getByRole('button', { name: '展开导航' }).click()
  await list(phone).getByRole('link', { name: '我想学会看星图。' }).click()
  await expect(phone.getByRole('button', { name: '展开导航' })).toBeVisible()
  await expect(log(phone).getByText('我想学会看星图。', { exact: true })).toHaveCount(1)
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('回复下方列出参考过的记忆，忘记后不再显示', async ({ page, user }) => {
  const conversationId = await publishReply(user.pool, user.id, '口语怎么练比较快？', [{ id: randomUUID(), kind: 'text', text: '先每天开口十分钟。' }])
  const { rows: [turn] } = await user.pool.query('SELECT request_id FROM conversation_turns WHERE conversation_id = $1', [conversationId])
  const memoryId = randomUUID()
  await user.pool.query(`INSERT INTO personal_memories (user_id, id, kind, body, topic, authorized_for_tutoring) VALUES ($1, $2, 'statement', '我的雅思口语是最弱的一项。', '雅思', true)`, [user.id, memoryId])
  await user.pool.query('INSERT INTO conversation_memory_sources (user_id, request_id, memory_id) VALUES ($1, $2, $3)', [user.id, turn.request_id, memoryId])

  await signIn(page, user.email)
  const used = log(page).getByRole('group').filter({ hasText: '参考了 1 条记忆' })
  await used.getByText('参考了 1 条记忆').click()
  await expect(used).toContainText('我的雅思口语是最弱的一项。')

  await user.pool.query('UPDATE personal_memories SET body = NULL WHERE id = $1', [memoryId])
  await page.reload()
  await expect(log(page)).toContainText('先每天开口十分钟。')
  await expect(log(page).getByText(/参考了 \d+ 条记忆/u)).toHaveCount(0)
})

test('在侧栏重命名和删除对话，另一台设备看到已删除', async ({ page, phone, user }) => {
  const list = (device: Page) => device.getByRole('region', { name: '最近的对话' })
  await signIn(page, user.email)
  await sendText(page, '我想学会看星图。')
  const stars = conversationIdOf(page)
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '新对话' }).click()
  await expect.poll(() => conversationIdOf(page)).not.toBe(stars)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('你想弄懂什么？')
  await sendText(page, 'Python 怎么读取 CSV？')

  await list(page).getByRole('link', { name: '我想学会看星图。' }).click()
  await signIn(phone, user.email, '/#/c/' + stars)
  await expect(log(phone).getByText('我想学会看星图。', { exact: true })).toHaveCount(1)

  const actions = list(page).getByRole('button', { name: '我想学会看星图。 的操作' })
  await actions.click()
  await list(page).getByRole('button', { name: '重命名' }).click()
  const title = list(page).getByRole('textbox', { name: '对话标题' })
  await expect(title).toBeFocused()
  await title.fill('星图入门')
  await title.press('Enter')
  await expect(list(page).getByRole('link', { name: '星图入门' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('星图入门')
  await expect(list(page).getByRole('button', { name: '星图入门 的操作' })).toBeFocused()

  await list(page).getByRole('button', { name: '星图入门 的操作' }).click()
  await list(page).getByRole('button', { name: '删除' }).click()
  const dialog = page.getByRole('alertdialog', { name: '删除这个对话？' })
  await expect(dialog).toContainText('从这个对话保存的记忆会保留')
  await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused()
  await dialog.getByRole('button', { name: '删除对话' }).click()
  await expect(dialog).toBeHidden()
  await expect(list(page).getByRole('link', { name: '星图入门' })).toHaveCount(0)
  await expect(log(page).getByText('Python 怎么读取 CSV？', { exact: true })).toHaveCount(1)
  expect(conversationIdOf(page)).not.toBe(stars)

  await phone.reload()
  await expect(phone.getByRole('heading', { level: 1 })).toHaveText('对话已删除')
  await phone.getByRole('link', { name: '打开最近的对话' }).click()
  await expect(log(phone).getByText('Python 怎么读取 CSV？', { exact: true })).toHaveCount(1)
})

test('从输入框上传材料后提问，接着讨论，结束讨论后回到普通对话', async ({ page, user }) => {
  await signIn(page, user.email)
  const status = page.locator('.material-status')
  const add = page.getByRole('button', { name: '添加材料' })
  await composer(page).fill('九点的气温是多少？')
  await add.press('Enter')
  const upload = page.getByRole('button', { name: '上传文件' })
  await expect(upload).toBeFocused()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const picker = page.waitForEvent('filechooser')
  await upload.press('Enter')
  await (await picker).setFiles({
    name: '气象笔记.md', mimeType: 'text/markdown', buffer: Buffer.from('九点测得树荫下的气温为二十度。\n十点升到二十二度。'),
  })
  await expect(status.getByRole('status')).toHaveText('已添加材料：气象笔记')
  await expect(composer(page)).toBeFocused()
  await expect(composer(page)).toHaveValue('九点的气温是多少？')

  const renameChip = status.getByRole('button', { name: '重命名材料 气象笔记' })
  await renameChip.press('Enter')
  const rename = page.getByRole('region', { name: '重命名材料' })
  const name = rename.getByRole('textbox', { name: '材料名称' })
  await expect(name).toBeFocused()
  await name.fill('未保存的名字')
  await name.press('Escape')
  await expect(renameChip).toBeFocused()
  await renameChip.press('Enter')
  await expect(name).toHaveValue('气象笔记')
  await name.fill('气温记录')
  await rename.getByRole('button', { name: '保存名称' }).click()
  await expect(composer(page)).toBeFocused()

  await page.reload()
  await expect(status.getByRole('button', { name: '移除材料 气温记录' })).toBeVisible()
  const first = await sendText(page, '九点的气温是多少？')
  expect(first.materialContext?.sources.map(source => source.label)).toEqual(['气温记录'])
  await expect(status).toHaveText(/接着讨论：气温记录/u)
  await expect(log(page).getByText('查看当轮材料').first()).toBeVisible()

  const second = await sendText(page, '十点呢？')
  expect(second.materialContext?.discussionId).toBe(first.materialContext?.discussionId)

  await status.getByRole('button', { name: '结束讨论' }).click()
  await expect(status).toContainText('下一条消息不再讨论：气温记录')
  const plain = await sendText(page, '换个话题，怎么认星座？')
  expect(plain.materialContext).toBeUndefined()
  await expect(status).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('上传 PDF 时选择页码，Word 直接添加，文件错误可以重试', async ({ page, user }) => {
  await signIn(page, user.email)
  const file = page.locator('input[aria-label="上传材料文件"]')
  const chip = page.locator('.material-status').getByRole('status')

  // Ninety pages of about 6,100 characters each exceed the budget of one discussion.
  const pageText = (n: number) => Array.from({ length: 70 }, (_, line) => `Page ${n} line ${line} ` + 'lorem ipsum '.repeat(6)).join('\n')
  await file.setInputFiles({ name: 'lecture.pdf', mimeType: 'application/pdf', buffer: makePdf(Array.from({ length: 90 }, (_, index) => pageText(index + 1))) })
  const pdf = page.getByRole('dialog', { name: '选择 PDF 页码' })
  const range = pdf.getByRole('group', { name: '页码范围（共 90 页）' })
  await expect(range).toBeVisible({ timeout: 30_000 })
  await expect(range.getByRole('spinbutton', { name: '起始页' })).toBeFocused()
  const last = range.getByRole('spinbutton', { name: '结束页' })
  const chosen = Number(await last.inputValue())
  expect(chosen).toBeGreaterThan(70)
  expect(chosen).toBeLessThan(90)
  await range.getByRole('spinbutton', { name: '起始页' }).fill(String(chosen))
  await last.fill('90')
  await pdf.getByRole('button', { name: '添加到对话' }).click()
  await expect(chip).toHaveText(`已添加材料：lecture（第 ${chosen}–90 页）`)
  const turn = await sendText(page, '这一部分主要讲了什么？')
  expect(turn.materialContext?.sources[0]?.preview).toMatch(new RegExp(`^【第 ${chosen} 页】\nPage ${chosen} line 0 `, 'u'))
  await page.getByRole('button', { name: '结束讨论' }).click()

  await file.setInputFiles({ name: 'notes.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: makeDocx(['光反应在类囊体膜上进行。', '暗反应在叶绿体基质中进行。']) })
  const notes = page.getByRole('button', { name: '移除材料 notes' })
  await expect(notes).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await file.setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: makePdf(['']) })
  await expect(page.getByRole('alert')).toContainText('没有可读取的文字')
  await expect(notes).toBeVisible()
  const picker = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '重新选择文件' }).click()
  await (await picker).setFiles({ name: 'old.doc', mimeType: 'application/msword', buffer: Buffer.from('not a docx') })
  await expect(page.getByRole('alert')).toContainText('另存为 .docx')

  await file.setInputFiles({ name: 'long.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: makeDocx(['长'.repeat(501_000)]) })
  const excerpt = page.getByRole('dialog', { name: '调整文件原文' })
  await expect(excerpt.getByRole('alert')).toContainText('还能添加 500,000 字')
  await excerpt.getByRole('button', { name: '只保留前 500,000 字' }).click()
  await excerpt.getByRole('button', { name: '添加到对话' }).click()
  await expect(page.getByRole('button', { name: '移除材料 long（节选）' })).toBeVisible()
})

test('学习记录列出复习结果和下次时间，可以停止一个主题并回到原对话', async ({ page, phone, user }) => {
  const source = { id: 'material:' + randomUUID(), label: '实验室安全规程', text: '离心结束后等待转子完全停止再开盖取出样品。' }
  const conversationId = await publishReply(user.pool, user.id, '离心机什么时候能开盖？', [{ id: randomUUID(), kind: 'text', text: '要等转子停稳。' }])
  const { rows: [origin] } = await user.pool.query('SELECT request_id FROM conversation_turns WHERE conversation_id = $1', [conversationId])
  await user.pool.query(`UPDATE conversation_turns SET material_selection = '{}', material_context = $2 WHERE request_id = $1`,
    [origin.request_id, JSON.stringify({ discussionVersion: null, discussionId: origin.request_id, sources: [source] })])
  const proposal = { topic: '离心机开盖时机', question: '什么时候能开盖？', answer: '转子停稳后。', afterDays: 3, quote: source.text, source }
  await user.pool.query(`INSERT INTO review_invitations (user_id, id, origin_request_id, due_at, proposal, question_request_id)
    VALUES ($1, $2, $2, '2026-12-01T08:00:00Z', $3, $2)`, [user.id, origin.request_id, JSON.stringify(proposal)])
  await user.pool.query(`INSERT INTO review_attempts (user_id, request_id, review_invitation_id, outcome, note, answered_at)
    VALUES ($1, $2, $2, 'partial', '说出了要停下，但没提到完全停止。', '2026-12-02T08:00:00Z')`, [user.id, origin.request_id])
  const next = randomUUID()
  await user.pool.query(`INSERT INTO conversation_turns (user_id, conversation_id, request_id, message_text, reply_blocks, status, published_at)
    VALUES ($1, $2, $3, '答案', $4, 'complete', clock_timestamp())`, [user.id, conversationId, next, JSON.stringify([{ id: randomUUID(), kind: 'text', text: '好的。' }])])
  await user.pool.query(`INSERT INTO review_invitations (user_id, id, origin_request_id, due_at, proposal)
    VALUES ($1, $2, $3, '2099-01-05T08:00:00Z', $4)`, [user.id, next, origin.request_id, JSON.stringify(proposal)])

  await signIn(page, user.email)
  await page.getByRole('link', { name: '资料库' }).click()
  await page.getByRole('navigation', { name: '资料类型' }).getByRole('link', { name: /^复习/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: '复习' })).toBeVisible()
  const card = page.getByRole('article', { name: '离心机开盖时机' })
  await expect(card).toContainText('来自实验室安全规程')
  await expect(card.getByRole('list', { name: '复习结果' })).toContainText('部分答出')
  await expect(card.getByRole('list', { name: '复习结果' })).toContainText('说出了要停下，但没提到完全停止。')
  await expect(card).toContainText('下次复习：2099年1月5日')
  const actions = page.getByRole('button', { name: '离心机开盖时机 的操作' })
  await actions.click()
  await page.getByRole('button', { name: '不再复习这个主题' }).click()
  await expect(card).toContainText('已停止复习这个主题。')
  await expect(actions).toHaveCount(0)
  await card.getByRole('link', { name: '离心机什么时候能开盖？' }).click()
  await expect(log(page).getByText('要等转子停稳。')).toBeVisible()

  await signIn(phone, user.email)
  await phone.goto('/#/library/reviews')
  await expect(phone.getByRole('article', { name: '离心机开盖时机' })).toContainText('已停止复习这个主题。')
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('附加过的原文可以在新对话里从我的材料选用，删除后对话里显示已删除', async ({ page, user }) => {
  await signIn(page, user.email)
  const list = page.getByRole('region', { name: '最近的对话' })
  const add = page.getByRole('button', { name: '添加材料' })
  await add.click()
  await page.getByRole('button', { name: '选择已保存材料' }).click()
  let dialog = page.getByRole('dialog', { name: '选择已保存材料' })
  await expect(dialog.getByText('讨论过的原文会保存在这里。')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(add).toBeFocused()
  await composer(page).fill('九点的气温是多少？')
  await add.press('Enter')
  await page.getByRole('button', { name: '粘贴原文' }).press('Enter')
  const editor = page.getByRole('region', { name: '粘贴原文' })
  const original = editor.getByRole('textbox', { name: '原文' })
  await expect(original).toBeFocused()
  await expect(composer(page)).toHaveValue('九点的气温是多少？')
  await expect(composer(page)).toBeInViewport()
  await expect(send(page)).toBeDisabled()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await editor.getByRole('button', { name: '添加到对话' }).click()
  await expect(editor.getByRole('alert')).toHaveText('粘贴原文后即可添加。')
  await expect(original).toBeFocused()
  await original.fill('九点测得树荫下的气温为二十度。')
  await editor.getByText('名称（可选）', { exact: true }).click()
  await editor.getByRole('textbox', { name: '材料名称' }).fill('气象笔记')
  await editor.getByRole('button', { name: '添加到对话' }).click()
  await expect(editor).toBeHidden()
  await expect(composer(page)).toBeFocused()
  const first = await sendText(page, '九点的气温是多少？')

  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '新对话' }).click()
  await expect.poll(() => conversationIdOf(page)).not.toBe('')
  await add.click()
  await page.getByRole('button', { name: '选择已保存材料' }).click()
  dialog = page.getByRole('dialog', { name: '选择已保存材料' })
  await dialog.getByRole('searchbox', { name: '搜索材料' }).fill('气象')
  await dialog.getByRole('button', { name: '选用 气象笔记' }).click()
  await expect(dialog).toBeHidden()
  await expect(composer(page)).toBeFocused()
  await expect(page.getByRole('button', { name: '移除材料 气象笔记' })).toBeVisible()
  const second = await sendText(page, '记录里写了什么？')
  expect(second.materialContext?.sources.map(source => source.id)).toEqual(first.materialContext?.sources.map(source => source.id))

  await page.getByRole('link', { name: '资料库' }).click()
  await page.getByRole('navigation', { name: '资料类型' }).getByRole('link', { name: /^材料/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: '材料' })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: '气象笔记' })).toContainText('用于 2 个对话')
  await page.getByRole('button', { name: '气象笔记 的操作' }).click()
  await page.getByRole('button', { name: '删除 气象笔记' }).click()
  const confirm = page.getByRole('alertdialog', { name: '删除这份材料？' })
  await expect(confirm.getByRole('button', { name: '取消' })).toBeFocused()
  await confirm.getByRole('button', { name: '删除材料' }).click()
  await expect(confirm).toBeHidden()
  await expect(page.getByText('还没有保存过材料')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: '材料' })).toBeFocused()

  await list.getByRole('link', { name: '记录里写了什么？' }).click()
  await log(page).getByText('查看当轮材料').click()
  await expect(log(page)).toContainText('这份材料已删除。')
  await expect(log(page)).toContainText('这部分回复已失效。')
  await expect(page.locator('.material-status')).toHaveCount(0)
})
