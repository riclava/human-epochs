import { expect, test as base, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { Pool } from 'pg'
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

const send = (page: Page) => page.getByRole('button', { name: '发送消息' })

async function say(page: Page, text: string) {
  await page.getByRole('textbox', { name: '对话消息' }).fill(text)
  await send(page).click()
  await expect(send(page)).toBeEnabled()
}

test('搜索对话后打开匹配的那一轮，并能从账号设置下载自己的数据', async ({ page, user }) => {
  await page.goto('/')
  await page.getByLabel('邮箱', { exact: true }).fill(user.email)
  await page.getByLabel('密码', { exact: true }).fill('Throughline-demo-1!')
  await page.getByRole('button', { name: '进入对话' }).click()
  await page.waitForURL(/#\/c\/[0-9a-f-]{36}$/u)
  await say(page, '我想了解冷锋过境')
  for (let index = 0; index < 6; index++) await say(page, `第 ${index + 1} 个无关问题：月亮为什么有圆缺？`)

  // "搜索对话" opens the command menu, which hands the words on to the search of messages and replies.
  const search = page.getByRole('button', { name: '搜索对话' })
  await search.click()
  const menu = page.getByRole('dialog', { name: '搜索对话' })
  const query = menu.getByRole('searchbox', { name: '搜索对话和页面' })
  await query.fill('冷锋')
  await menu.getByRole('link', { name: '在对话内容中搜索「冷锋」' }).click()
  await expect(menu).toBeHidden()
  await expect(page).toHaveURL(/#\/search\?q=%E5%86%B7%E9%94%8B$/u)
  const box = page.getByRole('searchbox', { name: '搜索内容' })
  await expect(box).toHaveValue('冷锋')
  await expect(page.getByRole('status').filter({ hasText: '找到 1 个对话。' })).toBeVisible()
  const results = page.getByRole('list').filter({ has: page.locator('mark') }).first()
  await expect(results.locator('mark').first()).toHaveText('冷锋')

  await page.getByRole('link', { name: /你的消息.*我想了解冷锋过境/u }).click()
  await expect(page).toHaveURL(/#\/c\/[0-9a-f-]{36}\/t\/[0-9a-f-]{36}$/u)
  const target = page.locator('.conversation-turn.is-target')
  await expect(target).toContainText('我想了解冷锋过境')
  await expect(target).toBeFocused()
  await expect(target).toBeInViewport()

  await page.goBack()
  await expect(page.getByRole('searchbox', { name: '搜索内容' })).toHaveValue('冷锋')
  await page.getByRole('searchbox', { name: '搜索内容' }).fill('海王星')
  await page.getByRole('button', { name: '搜索', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '没有找到包含「海王星」的对话。' })).toBeVisible()

  const resultsUrl = page.url()
  await search.click()
  await query.fill('账号设置')
  await menu.getByRole('button', { name: '账号设置', exact: true }).click()
  await expect(menu).toBeHidden()
  await expect(page).toHaveURL(resultsUrl)
  const account = page.getByRole('dialog', { name: '账号设置' })
  const downloading = page.waitForEvent('download')
  await account.getByRole('link', { name: '下载我的数据' }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toMatch(/^throughline-\d{4}-\d{2}-\d{2}\.json$/u)
  const data = JSON.parse(await readFile((await download.path())!, 'utf8'))
  expect(data.account.email).toBe(user.email)
  expect(data.conversations[0].turns[0].message).toBe('我想了解冷锋过境')
  await account.getByRole('button', { name: '关闭账号设置' }).click()
  await expect(search).toBeFocused()
  await expect(box).toHaveValue('海王星')
})

test('资料库在窄屏用分类选择器，切换分类时保留搜索词', async ({ page, user }) => {
  await page.goto('/#/library')
  await page.getByLabel('邮箱', { exact: true }).fill(user.email)
  await page.getByLabel('密码', { exact: true }).fill('Throughline-demo-1!')
  await page.getByRole('button', { name: '进入对话' }).click()

  const categories = page.getByRole('navigation', { name: '资料类型' })
  await page.getByRole('searchbox', { name: '搜索资料库' }).fill('冷锋')
  await categories.getByRole('link', { name: '对话', exact: true }).click()
  await expect(page).toHaveURL(/#\/library\/conversations$/u)
  await expect(page.getByRole('searchbox', { name: '搜索对话' })).toHaveValue('冷锋')

  await page.setViewportSize({ width: 320, height: 568 })
  const category = page.getByRole('combobox', { name: '资料类型' })
  await expect(categories).toBeHidden()
  await expect(category).toHaveValue('conversations')
  await category.selectOption('materials')
  await expect(page).toHaveURL(/#\/library\/materials$/u)
  await expect(page.getByRole('searchbox', { name: '搜索材料' })).toHaveValue('冷锋')
  const toolbar = page.locator('.library-toolbar')
  expect(await toolbar.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await page.getByRole('button', { name: '清空搜索' }).click()
  await expect(page.getByRole('searchbox', { name: '搜索材料' })).toBeFocused()
})
