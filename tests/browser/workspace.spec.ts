import { expect, test as base, type Page } from '@playwright/test'
import type { Pool } from 'pg'
import type { ConversationSnapshot } from '../../src/contracts/conversation'
import { createPool } from '../../src/storage/database'
import { createTestUser, removeTestUser } from '../fixtures/activity'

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
  await page.getByLabel('密码', { exact: true }).fill('HumanEpochs-demo-1!')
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

async function startConversation(page: Page) {
  const before = page.url()
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '新对话' }).click()
  await expect(page).not.toHaveURL(before)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('新对话')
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
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('新对话')
  await expect(composer(page)).toBeFocused()

  await page.getByRole('button', { name: '收起侧栏' }).click()
  const expand = page.getByRole('button', { name: '展开侧栏' })
  await expect(expand).toBeFocused()
  await expect(expand).toHaveAttribute('aria-expanded', 'false')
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
  await expect(page.getByRole('button', { name: '收起侧栏' })).toHaveAttribute('aria-expanded', 'true')
  await expect(list(page).getByRole('link', { name: '我想学会看星图。' })).toBeVisible()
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
  const confirm = page.getByRole('dialog', { name: '删除这个对话？' })
  await expect(confirm).toContainText('星图入门')
  await confirm.getByRole('button', { name: '删除对话' }).click()
  await expect(confirm).toBeHidden()
  // Like a delete from the sidebar, the most recent remaining conversation opens.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Python 怎么读取 CSV？')
  await expect(list(page).getByRole('link', { name: '星图入门' })).toHaveCount(0)
})

test('回复下方的复制按钮把回复文字放进剪贴板', async ({ page, context, user }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await signIn(page, user.email)
  await say(page, '我想学会看星图。')
  const conversationId = /#\/c\/([0-9a-f-]{36})$/u.exec(page.url())![1]
  const snapshot: ConversationSnapshot = await (await page.request.get('/api/conversations/' + conversationId)).json()
  const turn = snapshot.turns.at(-1)!
  if (turn.kind !== 'user' || !turn.replyBlocks) throw new Error('Expected a published reply')
  const text = turn.replyBlocks.flatMap(block => block.kind === 'text' ? [block.text] : []).join('\n\n')

  await log(page).getByRole('button', { name: '复制回复' }).click()
  await expect(log(page).getByRole('status').filter({ hasText: '已复制' })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text)
})
