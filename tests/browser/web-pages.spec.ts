import { expect, test as base } from '@playwright/test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { Pool } from 'pg'
import { agentSettingsViewSchema } from '../../src/contracts/agent-settings'
import { createPool } from '../../src/storage/database'
import { createTestUser, removeTestUser } from '../fixtures/users'
import { testModelBaseUrl } from '../fixtures/conversation-stream'
import { startWebPageSite, testWebPageOrigin } from '../fixtures/web-page'

const test = base.extend<{ user: { id: string; email: string; pool: Pool } }>({
  user: async ({}, use) => {
    const pool = createPool()
    const user = await createTestUser(pool)
    try { await use({ ...user, pool }) } finally {
      try { await removeTestUser(pool, user.id) } finally { await pool.end() }
    }
  },
})

const paragraph = '离心结束后等待转子完全停止再开盖取出样品。配平误差超过 0.1 克时重新配平，并记录在使用登记表上。'
const pages = {
  '/rules': { type: 'text/html; charset=utf-8', body: `<!doctype html><html><head><title>离心机使用规程</title></head><body>
    <article><h1>离心机使用规程</h1><p>${paragraph}</p><p>${paragraph}</p></article></body></html>` },
  '/notes.txt': { type: 'text/plain; charset=utf-8', body: paragraph.repeat(2) },
  '/sign-in': { type: 'text/html', body: '<html><body><form><input name="u"><button>登录</button></form></body></html>' },
}

test('分享来的网页带入新对话，附加原文时也能读取网页，材料标出来源网站', async ({ page, user, playwright, baseURL }) => {
  // A model that explains a material with a citation of its first sentence.
  const provider = createServer(async (incoming, response) => {
    let body = ''
    for await (const chunk of incoming) body += chunk
    const prompt = JSON.parse(JSON.parse(body).messages.at(-1).content)
    const source = prompt.sources[0]
    const reply = JSON.stringify({ blocks: [{ kind: 'text', text: '要等转子停稳再开盖。', citations: [{ sourceId: source.id, quote: source.text.slice(0, 21) }] }] })
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: reply } }] }))
  })
  const { port, hostname } = new URL(testModelBaseUrl)
  provider.listen(Number(port), hostname)
  await once(provider, 'listening')
  const site = await startWebPageSite(pages)
  const admin = await playwright.request.newContext({ baseURL })
  const { rows: [previous] } = await user.pool.query('SELECT revision, settings, connection FROM agent_settings')
  try {
    expect((await admin.post('/api/login', { data: { email: 'alice@example.test', password: 'Throughline-demo-1!' } })).ok()).toBe(true)
    const { revision, settings } = agentSettingsViewSchema.parse(await (await admin.get('/api/agent-settings')).json())
    expect((await admin.put('/api/agent-settings', { data: { expectedRevision: revision, settings, connection: {
      baseUrl: testModelBaseUrl, modelId: 'test-web-pages', apiKey: 'fixture-key' } } })).ok()).toBe(true)

    // The manifest's share target opens the app with the shared page in the query string; it survives signing in.
    const manifest = await (await page.request.get('/manifest.webmanifest')).json()
    expect(manifest.share_target).toMatchObject({ action: '/', method: 'GET', params: { url: 'share-url' } })
    await page.goto('/?' + new URLSearchParams({ 'share-title': '离心机使用规程', 'share-url': `${testWebPageOrigin}/rules` }))
    await page.getByLabel('邮箱', { exact: true }).fill(user.email)
    await page.getByLabel('密码', { exact: true }).fill('Throughline-demo-1!')
    await page.getByRole('button', { name: '进入对话' }).click()
    await expect(page.getByRole('heading', { name: '带入对话', level: 1 })).toBeVisible()
    expect(new URL(page.url()).search).toBe('')
    await page.getByRole('button', { name: '读取网页，带入新对话' }).click()
    await page.waitForURL(/#\/c\/[0-9a-f-]{36}$/u)
    await expect(page.getByRole('button', { name: '移除材料 离心机使用规程' })).toBeVisible()

    await page.getByRole('textbox', { name: '对话消息' }).fill('什么时候可以开盖？')
    await page.getByRole('button', { name: '发送消息' }).click()
    const log = page.getByRole('log', { name: '对话记录' })
    await expect(log).toContainText('要等转子停稳再开盖。')
    await log.getByText('查看当轮材料').click()
    await expect(log.getByRole('link', { name: '打开原网页（127.0.0.1）' })).toHaveAttribute('href', `${testWebPageOrigin}/rules`)

    // A page without an article explains why and suggests pasting; a readable one is attached right away.
    const draft = page.getByRole('textbox', { name: '对话消息' })
    await draft.fill('再读一份笔记。')
    await page.getByRole('button', { name: '添加材料' }).click()
    await page.getByRole('button', { name: '添加网页' }).click()
    const editor = page.getByRole('region', { name: '添加网页' })
    const address = editor.getByRole('textbox', { name: '网页地址' })
    await expect(address).toBeFocused()
    await expect(draft).toBeInViewport()
    await address.fill(`${testWebPageOrigin}/sign-in`)
    await address.press('Enter')
    await expect(editor.getByRole('alert')).toContainText('没有在这个网页上找到正文')
    await expect(editor).toBeVisible()
    await expect(address).toHaveValue(`${testWebPageOrigin}/sign-in`)
    await address.fill(`${testWebPageOrigin}/notes.txt`)
    await editor.getByRole('button', { name: '读取并添加' }).click()
    await expect(editor).toBeHidden()
    await expect(draft).toBeFocused()
    await expect(draft).toHaveValue('再读一份笔记。')
    await expect(page.getByRole('button', { name: '移除材料 notes' })).toBeVisible()

    await page.goto('/#/library/materials')
    const items = page.locator('.material-items li')
    await expect(items).toHaveCount(2)
    await expect(items.filter({ hasText: '离心机使用规程' })).toContainText('读取自 127.0.0.1')
    await expect(items.filter({ hasText: '离心机使用规程' })).toContainText('用于 1 个对话')
  } finally {
    await site.close()
    provider.close()
    provider.closeAllConnections()
    await admin.dispose()
    if (previous) await user.pool.query('UPDATE agent_settings SET revision = $1, settings = $2, connection = $3', [previous.revision, previous.settings, previous.connection])
    else await user.pool.query('DELETE FROM agent_settings')
  }
})
