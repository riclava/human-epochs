import { expect, test as base, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import type { ConversationSnapshot } from '../../src/contracts/conversation'
import { createPool } from '../../src/storage/database'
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

const composer = (page: Page) => page.getByRole('textbox', { name: '对话消息' })
const send = (page: Page) => page.getByRole('button', { name: '发送消息' })
const log = (page: Page) => page.getByRole('log', { name: '对话记录' })
const list = (page: Page) => page.getByRole('region', { name: '最近的对话' })
const menu = (page: Page) => page.getByRole('dialog', { name: '搜索对话' })
const menuField = (page: Page) => menu(page).getByRole('searchbox', { name: '搜索对话和页面' })

async function signIn(page: Page, email: string) {
  await page.goto('/')
  await page.getByLabel('邮箱', { exact: true }).fill(email)
  await page.getByLabel('密码', { exact: true }).fill('Throughline-demo-1!')
  await page.getByRole('button', { name: '进入对话' }).click()
  await page.waitForURL(/#\/c\/[0-9a-f-]{36}$/u)
  await expect(send(page)).toBeEnabled()
}

async function say(page: Page, text: string) {
  await composer(page).fill(text)
  await send(page).click()
  await expect(log(page).getByText(text, { exact: true })).toHaveCount(1)
  await expect(send(page)).toBeEnabled()
}

async function expectComposerAtBottom(page: Page) {
  const height = page.viewportSize()!.height
  await expect.poll(async () => {
    const input = await page.locator('.conversation-composer').boundingBox()
    const bottomGap = input ? height - input.y - input.height : Infinity
    return bottomGap >= 0 && bottomGap <= 16
  }).toBe(true)
}

async function expectWelcomeCentered(page: Page) {
  const reading = page.getByRole('region', { name: '对话内容' })
  const welcome = reading.locator('.conversation-welcome')
  await expect(welcome.getByRole('heading', { name: '你想弄懂什么？' })).toBeVisible()
  await expect.poll(async () => {
    const [area, content] = await Promise.all([reading.boundingBox(), welcome.boundingBox()])
    if (!area || !content) return Infinity
    return Math.abs((area.y + area.height / 2) - (content.y + content.height / 2))
  }).toBeLessThanOrEqual(1)
  await expectComposerAtBottom(page)
}

async function expectShortConversationLayout(page: Page) {
  await expectComposerAtBottom(page)
  await expect.poll(async () => {
    const header = await page.locator('.conversation-header').boundingBox()
    const firstTurn = await log(page).locator('.conversation-turn').first().boundingBox()
    const reply = await log(page).locator('.agent-message').last().boundingBox()
    const input = await page.locator('.conversation-composer').boundingBox()
    if (!header || !firstTurn || !reply || !input) return null
    const topGap = firstTurn.y - header.y - header.height
    return {
      startsBelowHeader: topGap >= 0 && topGap <= 32,
      aligned: Math.abs(input.x - reply.x) <= 1,
      compact: input.height <= 106,
    }
  }).toEqual({ startsBelowHeader: true, aligned: true, compact: true })
}

async function startConversation(page: Page) {
  const before = page.url()
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '新对话' }).click()
  await expect(page).not.toHaveURL(before)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('你想弄懂什么？')
}

test('命令菜单按标题打开对话，方向键在结果间移动，标题里没有的词交给对话内容搜索', async ({ page, user }) => {
  await signIn(page, user.email)
  await say(page, '我想学会看星图。')
  await say(page, '我想先认识北斗七星。')
  const stars = page.url()
  await startConversation(page)
  // Started with a mouse, the new conversation is ready to type into.
  await expect(composer(page)).toBeFocused()
  await say(page, 'Python 怎么读取 CSV？')

  // The shortcut works from the message field, and Escape gives focus back to it.
  await composer(page).focus()
  await page.keyboard.press('ControlOrMeta+K')
  await expect(menuField(page)).toBeFocused()
  await expect(menu(page).getByRole('region', { name: '最近的对话', exact: true }).getByRole('link')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(menu(page)).toBeHidden()
  await expect(composer(page)).toBeFocused()

  // Enter opens the first result, here the conversation whose title has the words.
  await page.keyboard.press('ControlOrMeta+K')
  await menuField(page).fill('星图')
  await expect(menu(page).getByRole('region', { name: '对话', exact: true }).getByRole('link')).toHaveText([/^我想学会看星图。/u])
  await menuField(page).press('Enter')
  await expect(menu(page)).toBeHidden()
  await expect(page).toHaveURL(stars)
  await expect(page.getByRole('main')).toBeFocused()

  // A word from a later message is in no title, so the first result searches messages and replies for it.
  await page.getByRole('button', { name: '搜索对话' }).click()
  await menuField(page).fill('北斗')
  await expect(menu(page).getByRole('status')).toHaveText('没有标题含「北斗」的对话。')
  await menuField(page).press('ArrowDown')
  await expect(menu(page).getByRole('link', { name: '在对话内容中搜索「北斗」' })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(menuField(page)).toBeFocused()
  await menuField(page).press('Enter')
  await expect(page).toHaveURL(/#\/search\?q=%E5%8C%97%E6%96%97$/u)
  await expect(page.getByRole('status').filter({ hasText: '找到 1 个对话。' })).toBeVisible()
})

test('快捷键新建对话，侧栏收成一列图标并在刷新后保持', async ({ page, user }) => {
  await signIn(page, user.email)
  await say(page, '我想学会看星图。')
  const stars = page.url()
  // The shortcut works wherever focus is, here in the conversation rather than the message field.
  await page.getByRole('region', { name: '对话内容' }).focus()
  await page.keyboard.press('ControlOrMeta+Shift+O')
  await expect(page).not.toHaveURL(stars)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('你想弄懂什么？')
  await expect(composer(page)).toBeFocused()

  const sidebar = page.getByRole('complementary', { name: '工作区侧栏' })
  const collapse = sidebar.getByRole('button', { name: '收起侧栏' })
  const position = (await collapse.boundingBox())!
  const rail = (await sidebar.locator('.workspace-rail').boundingBox())!
  expect(position.x + position.width / 2).toBeCloseTo(rail.x + rail.width / 2)
  expect(position.y + position.height).toBeLessThanOrEqual(rail.y)
  for (const item of [sidebar.getByRole('link', { name: 'Throughline 对话' }),
    sidebar.getByRole('button', { name: '只显示有新回复的对话' }), sidebar.getByRole('button', { name: '搜索对话' })]) {
    const box = (await item.boundingBox())!
    expect(box.y + box.height / 2).toBeCloseTo(position.y + position.height / 2, 0)
  }
  const newChat = (await sidebar.getByRole('button', { name: '新对话' }).boundingBox())!
  const history = (await list(page).boundingBox())!
  expect(newChat.y).toBeGreaterThanOrEqual(position.y + position.height)
  expect(newChat.y - rail.y).toBeLessThanOrEqual(16)
  const historyGap = history.y - newChat.y - newChat.height
  expect(historyGap).toBeGreaterThanOrEqual(0)
  expect(historyGap).toBeLessThanOrEqual(32)
  await collapse.click()
  const expand = page.getByRole('button', { name: '展开侧栏' })
  await expect(expand).toBeFocused()
  await expect(expand).toHaveAttribute('aria-expanded', 'false')
  expect(await expand.boundingBox()).toEqual(position)
  await expect(list(page)).toBeHidden()
  // The rail keeps every destination, named for screen readers even though only icons show.
  const navigation = page.getByRole('navigation', { name: '主导航' })
  await expect(navigation.getByRole('button', { name: '新对话' })).toBeVisible()
  await expect(navigation.getByRole('link', { name: '今天' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^账号菜单/u })).toBeVisible()

  await page.reload()
  await expect(composer(page)).toBeVisible()
  await expect(list(page)).toBeHidden()
  await page.keyboard.press('ControlOrMeta+B')
  await expect(list(page)).toBeVisible()
  await expect(collapse).toHaveAttribute('aria-expanded', 'true')
  expect(await collapse.boundingBox()).toEqual(position)
  await expect(list(page).getByRole('link', { name: '我想学会看星图。' })).toBeVisible()
})

test('手机对话用一条标题栏，抽屉关闭后回到导航按钮，可直接新建对话', async ({ browser, baseURL, user }) => {
  const phone = await browser.newPage({ baseURL, viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true })
  try {
    await signIn(phone, user.email)
    await say(phone, '如何用北斗七星找到北极星？')
    const saved = phone.url()
    const header = phone.getByRole('main').locator('header.conversation-header')
    const drawer = phone.getByRole('dialog', { name: '工作区导航' })
    const navigation = header.getByRole('button', { name: '展开导航' })
    await expect(header.getByRole('heading', { name: '如何用北斗七星找到北极星？' })).toBeVisible()
    await expect(phone.locator('.workspace-mobile-header')).toHaveCount(0)
    await expectShortConversationLayout(phone)

    await phone.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
    await phone.keyboard.press('ControlOrMeta+K')
    await expect(menuField(phone)).toBeFocused()
    await phone.keyboard.press('Escape')
    await expect(menu(phone)).toBeHidden()
    await expect(phone.locator('body')).toBeFocused()

    await navigation.click()
    await expect(drawer.getByRole('button', { name: '收起导航' })).toBeFocused()
    await expect(drawer.getByRole('link', { name: 'Throughline 对话' })).toBeVisible()
    await expect(drawer.getByRole('link', { name: '如何用北斗七星找到北极星？' })).toBeVisible()
    await phone.keyboard.press('Escape')
    await expect(navigation).toBeFocused()

    await header.getByRole('button', { name: '新对话' }).click()
    await expect(phone).not.toHaveURL(saved)
    await expect(composer(phone)).toHaveValue('')
    await expect(header.getByRole('button', { name: '展开导航' })).toBeVisible()
    await expect(drawer).toBeHidden()
    await expectWelcomeCentered(phone)
  } finally {
    await phone.close()
  }
})

test('对话顶部的「⋯」可以重命名和删除这个对话', async ({ page, user }) => {
  await signIn(page, user.email)
  await say(page, '我想学会看星图。')
  const stars = page.url()
  await startConversation(page)
  await say(page, 'Python 怎么读取 CSV？')
  await list(page).getByRole('link', { name: '我想学会看星图。' }).click()
  await expect(page).toHaveURL(stars)

  const main = page.getByRole('main')
  const actions = main.getByRole('button', { name: '这个对话的操作' })
  await actions.click()
  await main.getByRole('button', { name: '重命名' }).click()
  const rename = page.getByRole('dialog', { name: '重命名对话' })
  const title = rename.getByRole('textbox', { name: '对话标题' })
  await expect(title).toBeFocused()
  await expect(title).toHaveValue('我想学会看星图。')
  await title.fill('星图入门')
  await title.press('Enter')
  await expect(rename).toBeHidden()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('星图入门')
  await expect(list(page).getByRole('link', { name: '星图入门' })).toHaveAttribute('aria-current', 'page')
  await expect(actions).toBeFocused()

  await actions.click()
  await main.getByRole('button', { name: '删除' }).click()
  const confirm = page.getByRole('alertdialog', { name: '删除这个对话？' })
  await expect(confirm).toContainText('星图入门')
  await confirm.getByRole('button', { name: '删除对话' }).click()
  await expect(confirm).toBeHidden()
  // Like a delete from the sidebar, the most recent remaining conversation opens.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Python 怎么读取 CSV？')
  await expect(list(page).getByRole('link', { name: '星图入门' })).toHaveCount(0)
})

test('新对话的开场问题垂直居中，首轮消息从顶部开始，回复正文可以复制', async ({ page, context, user }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await signIn(page, user.email)
  await expectWelcomeCentered(page)
  await expect(page.getByRole('button', { name: /^聊聊《/u })).toHaveCount(0)
  await composer(page).press('Enter')
  await expect(composer(page)).toHaveAccessibleDescription('写下一条消息再发送。')
  await expectComposerAtBottom(page)
  const message = '我想学会看星图。'
  const field = composer(page)
  await field.fill(message)
  const composingEnter = await field.evaluate(input => input.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Enter', bubbles: true, cancelable: true, isComposing: true,
  })))
  expect(composingEnter).toBe(true)
  await field.press('End')
  await field.press('Shift+Enter')
  await expect(field).toHaveValue(message + '\n')
  await field.press('Enter')
  await expect(log(page).getByText(message, { exact: true })).toHaveCount(1)
  await expect(send(page)).toBeEnabled()
  const conversationId = /#\/c\/([0-9a-f-]{36})$/u.exec(page.url())![1]
  const snapshot: ConversationSnapshot = await (await page.request.get('/api/conversations/' + conversationId)).json()
  const turn = snapshot.turns.at(-1)!
  if (turn.kind !== 'user' || !turn.replyBlocks) throw new Error('Expected a published reply')
  const text = turn.replyBlocks.flatMap(block => block.kind === 'text' ? [block.text] : []).join('\n\n')

  await expectShortConversationLayout(page)
  await log(page).getByRole('button', { name: '复制回复' }).click()
  await expect(log(page).getByRole('status').filter({ hasText: '已复制' })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text)
})

test('长对话可以回看第一轮，输入框停靠并能跳到最新消息', async ({ page, user }) => {
  const longConversation = randomUUID()
  await user.pool.query('INSERT INTO conversations (user_id, id, title) VALUES ($1, $2, $3)',
    [user.id, longConversation, '观测笔记'])
  await user.pool.query(`
    INSERT INTO conversation_turns (user_id, conversation_id, request_id, message_text, reply_blocks, status, published_at)
    SELECT $1, $2, gen_random_uuid(), format('观测笔记 %s 要记录什么？', number),
      jsonb_build_array(jsonb_build_object('kind', 'text', 'id', gen_random_uuid(), 'text', '记下观测时间、地点和原始数据。')),
      'complete', clock_timestamp() FROM generate_series(1, 12) AS number
    ORDER BY number
  `, [user.id, longConversation])
  await signIn(page, user.email)
  const reading = page.getByRole('region', { name: '对话内容' })
  const input = page.locator('.conversation-composer')
  const anchored = (await input.boundingBox())!
  expect(anchored.y + anchored.height).toBeGreaterThan(page.viewportSize()!.height - 64)
  await reading.evaluate(element => { element.scrollTop = 0 })
  await expect(log(page).getByText('观测笔记 1 要记录什么？', { exact: true })).toBeInViewport()
  expect((await input.boundingBox())!.y).toBeCloseTo(anchored.y)
  await page.getByRole('button', { name: '跳到最新消息' }).click()
  await expect(log(page).getByText('观测笔记 12 要记录什么？', { exact: true })).toBeInViewport()
  await page.getByRole('navigation', { name: '跳转到对话轮次' }).getByRole('link', { name: /^第 1 轮 ·/u }).click()
  await expect(log(page).locator('.conversation-turn[aria-current="location"]')).toContainText('观测笔记 1 要记录什么？')

  await page.setViewportSize({ width: 568, height: 250 })
  await expectComposerAtBottom(page)
  await reading.evaluate(element => { element.scrollTop = 0 })
  await expect(log(page).getByText('观测笔记 1 要记录什么？', { exact: true })).toBeInViewport()
  await page.getByRole('button', { name: '跳到最新消息' }).press('Enter')
  await expect(log(page).getByText('观测笔记 12 要记录什么？', { exact: true })).toBeInViewport()
  await expectComposerAtBottom(page)

  const attachment = page.getByRole('button', { name: '添加材料', exact: true })
  await attachment.press('Enter')
  await page.getByRole('button', { name: '粘贴原文' }).press('Enter')
  const editor = page.getByRole('region', { name: '粘贴原文' })
  const original = editor.getByRole('textbox', { name: '原文' })
  await expect(original).toBeFocused()
  await expect(original).toBeInViewport()
  await original.fill('清晨六点，观察员记录了水位变化。')
  const add = editor.getByRole('button', { name: '添加到对话' })
  await add.focus()
  await expect(add).toBeInViewport()
  await add.press('Escape')
  await expect(attachment).toBeFocused()
  await expectComposerAtBottom(page)
})

test('工作区宽屏显示材料详情，窄屏从标题栏打开并支持键盘关闭', async ({ page, context, user }) => {
  await page.setViewportSize({ width: 1780, height: 1030 })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await signIn(page, user.email)
  await say(page, '我想学习如何阅读观测笔记。')
  const toggle = page.getByRole('button', { name: '对话详情', exact: true })
  const panel = page.getByRole('complementary', { name: '对话详情' })
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(panel).toBeVisible()
  await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '资料库' })).toBeVisible()
  expect((await page.locator('.workspace-rail').boundingBox())!.width).toBe(52)
  expect((await page.getByRole('complementary', { name: '工作区侧栏' }).boundingBox())!.width).toBe(340)

  await page.getByRole('button', { name: '复制对话链接' }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url())
  await panel.getByRole('button', { name: '添加对话材料' }).click()
  await page.getByRole('button', { name: '粘贴原文' }).click()
  const editor = page.getByRole('region', { name: '粘贴原文' })
  await editor.getByRole('textbox', { name: '原文' }).fill('清晨六点，观察员记录了水位变化。')
  await editor.getByRole('button', { name: '添加到对话' }).click()
  await say(page, '这份原文记录了什么？')
  const source = panel.getByRole('link', { name: /清晨六点/u })
  await source.click()
  await expect(log(page).locator('.conversation-turn[aria-current="location"]')).toBeFocused()
  await toggle.click()
  await expect(panel).toBeHidden()

  await page.setViewportSize({ width: 390, height: 740 })
  await toggle.press('Enter')
  const drawer = page.getByRole('dialog', { name: '对话详情' })
  await expect(drawer.getByRole('link', { name: /清晨六点/u })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
  await expect(toggle).toBeFocused()
})

test('置顶的对话排在侧栏最上面，归档的离开侧栏，写一条消息或在资料库取消归档就回来', async ({ page, user }) => {
  await signIn(page, user.email)
  await say(page, '我想学会看星图。')
  const stars = page.url()
  await startConversation(page)
  await say(page, 'Python 怎么读取 CSV？')

  // Pinning moves the row into its own group, and focus follows it.
  const starActions = list(page).getByRole('button', { name: '我想学会看星图。 的操作' })
  const pin = list(page).getByRole('button', { name: '置顶', exact: true })
  await starActions.press('Enter')
  await page.keyboard.press('Tab')
  await expect(pin).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(starActions).toBeFocused()
  await starActions.press('Enter')
  await pin.click()
  await expect(list(page).getByRole('list', { name: '置顶' }).getByRole('link')).toHaveText(['我想学会看星图。'])
  await expect(list(page).getByRole('list', { name: '其他对话' }).getByRole('link')).toHaveText(['Python 怎么读取 CSV？'])
  await expect(starActions).toBeFocused()

  // Archiving from the header keeps the conversation open and takes it, pin and all, out of the sidebar.
  await list(page).getByRole('link', { name: '我想学会看星图。' }).click()
  await expect(page).toHaveURL(stars)
  const main = page.getByRole('main')
  await main.getByRole('button', { name: '这个对话的操作' }).click()
  await main.getByRole('button', { name: '归档', exact: true }).click()
  await expect(main.getByText('已归档', { exact: true })).toBeVisible()
  await expect(list(page).getByRole('link', { name: '我想学会看星图。' })).toHaveCount(0)
  await expect(list(page).getByRole('list', { name: '置顶' })).toHaveCount(0)
  // The command menu leaves it out of the recent conversations but still finds it by its title.
  await page.keyboard.press('ControlOrMeta+K')
  await expect(menu(page).getByRole('link', { name: /^我想学会看星图。/u })).toHaveCount(0)
  await menuField(page).fill('星图')
  await expect(menu(page).getByRole('link', { name: /^我想学会看星图。/u })).toContainText('已归档')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  // Writing in it brings it back.
  await say(page, '北斗七星在哪个方向？')
  await expect(list(page).getByRole('link', { name: '我想学会看星图。' })).toBeVisible()
  await expect(main.getByText('已归档', { exact: true })).toHaveCount(0)

  // Archived from the sidebar, it waits in the library and comes back from there.
  await list(page).getByRole('button', { name: '我想学会看星图。 的操作' }).click()
  await list(page).getByRole('button', { name: '归档', exact: true }).click()
  await expect(list(page).getByRole('heading', { name: '最近的对话' })).toBeFocused()
  await expect(list(page).getByRole('link', { name: '我想学会看星图。' })).toHaveCount(0)
  await page.goto('/#/library/conversations')
  const row = main.getByRole('listitem').filter({ hasText: '我想学会看星图。' })
  await expect(row).toContainText('已归档')
  await row.getByRole('button', { name: '我想学会看星图。 的操作' }).click()
  await row.getByRole('button', { name: '取消归档' }).click()
  await expect(row).not.toContainText('已归档')
  await expect(list(page).getByRole('link', { name: '我想学会看星图。' })).toBeVisible()
})

test('侧栏标出正在回复和有新回复的对话，打开后标为已读，也可以再标为未读', async ({ page, user }) => {
  await signIn(page, user.email)
  await say(page, '我想学会看星图。')
  // Another device left a question in another conversation, and its reply is still being written.
  const conversationId = randomUUID()
  const requestId = randomUUID()
  await user.pool.query(`INSERT INTO conversations (user_id, id, title) VALUES ($1, $2, '冷锋过境会怎样？')`, [user.id, conversationId])
  await user.pool.query(`INSERT INTO conversation_turns (user_id, conversation_id, request_id, message_text, status, lease_until)
    VALUES ($1, $2, $3, '冷锋过境会怎样？', 'pending', clock_timestamp() + interval '1 minute')`, [user.id, conversationId, requestId])
  await page.reload()
  const cold = list(page).getByRole('listitem').filter({ hasText: '冷锋过境会怎样？' })
  const stars = list(page).getByRole('listitem').filter({ hasText: '我想学会看星图。' })
  await expect(cold).toContainText('正在回复')

  // Once the reply is published the list follows by itself, and the reply counts as new.
  await user.pool.query(`UPDATE conversation_turns SET status = 'complete', lease_until = NULL, published_at = clock_timestamp(), reply_blocks = $3
    WHERE user_id = $1 AND request_id = $2`, [user.id, requestId, JSON.stringify([{ id: randomUUID(), kind: 'text', text: '气温会下降。' }])])
  await expect(cold).toContainText('有新回复')
  await expect(cold).not.toContainText('正在回复')
  // The reply the user watched arrive here was read as it appeared.
  await expect(stars).not.toContainText('有新回复')

  await cold.getByRole('link').click()
  await expect(log(page)).toContainText('气温会下降。')
  await expect(cold).not.toContainText('有新回复')
  await page.reload()
  await expect(log(page)).toContainText('气温会下降。')
  await expect(cold).toContainText(/\d|刚刚/u)
  await expect(cold).not.toContainText('有新回复')

  await list(page).getByRole('button', { name: '冷锋过境会怎样？ 的操作' }).click()
  await list(page).getByRole('button', { name: '标为未读' }).click()
  await expect(cold).toContainText('有新回复')
  await expect(page.getByRole('status').filter({ hasText: '已标为未读。' })).toBeAttached()
})
