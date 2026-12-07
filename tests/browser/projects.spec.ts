import { expect, test as base, type Locator, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import type { SendConversationCommand } from '../../src/contracts/conversation'
import type { ProjectList } from '../../src/contracts/project'
import { createPool } from '../../src/storage/database'
import { createTestUser, removeTestUser } from '../fixtures/users'

const test = base.extend<{ email: string }>({
  email: async ({}, use) => {
    const pool = createPool()
    const user = await createTestUser(pool)
    try { await use(user.email) } finally {
      try { await removeTestUser(pool, user.id) } finally { await pool.end() }
    }
  },
})

const password = 'Throughline-demo-1!'
const main = (page: Page) => page.getByRole('main')
const drawer = (page: Page) => page.getByRole('dialog', { name: '工作区导航' })
const history = (scope: Page | Locator) => scope.getByRole('region', { name: '最近的对话', exact: true })
const disclosure = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true })
const actions = (scope: Locator, name: string) => scope.getByRole('button', { name: `${name} 的操作`, exact: true })

async function signIn(page: Page, email: string) {
  await page.goto('/')
  await page.getByLabel('邮箱', { exact: true }).fill(email)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '进入对话' }).click()
  await page.waitForURL(/#\/c\/[0-9a-f-]{36}$/u)
}

async function enterName(page: Page, trigger: Locator, dialogName: string, kind: '项目' | '目录', name: string) {
  await trigger.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: dialogName, exact: true })
  const input = dialog.getByRole('textbox', { name: `${kind}名称` })
  await expect(input).toBeFocused()
  await input.fill(name)
  await input.press('Enter')
  await expect(dialog).toBeHidden()
}

async function createProject(page: Page, name: string) {
  const list = history(page)
  const trigger = list.getByRole('button', { name: '新建项目', exact: true })
  await enterName(page, trigger, '新建项目', '项目', name)
  await expect(trigger).toBeFocused()
  await expect(disclosure(list, name)).toBeVisible()
}

async function createFolder(page: Page, list: Locator, parent: string, name: string) {
  const trigger = actions(list, parent)
  await trigger.click()
  await enterName(page, list.getByRole('button', { name: '新建目录', exact: true }), '新建目录', '目录', name)
  await expect(trigger).toBeFocused()
  await expect(disclosure(list, parent)).toHaveAttribute('aria-expanded', 'true')
  await expect(disclosure(list, name)).toBeVisible()
}

async function expand(list: Locator, name: string) {
  const row = disclosure(list, name)
  await expect(row).toBeVisible()
  if (await row.getAttribute('aria-expanded') !== 'true') await row.click()
  await expect(row).toHaveAttribute('aria-expanded', 'true')
}

async function startIn(list: Locator, location: string) {
  await actions(list, location).click()
  await list.getByRole('button', { name: '在此新建对话', exact: true }).click()
}

test('在对话列表管理项目和多级目录，窄屏可移动对话，删除目录后原链接仍可打开', async ({ page, browser, baseURL, email }) => {
  const project = '准备日本旅行'
  const directory = '口语'
  const nested = '餐厅点餐与素食过敏原表达练习记录及常见问法汇总'
  const renamed = '餐厅常见问法'
  const message = '怎么用日语问有没有素食？'
  const initialPath = `${project} / ${directory} / ${nested}`
  const phone = await browser.newPage({ baseURL, viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true })
  try {
    await signIn(page, email)
    const startUrl = page.url()
    const desktopList = history(page)
    await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '项目', exact: true })).toHaveCount(0)
    await page.keyboard.press('ControlOrMeta+K')
    const commands = page.getByRole('dialog', { name: '搜索对话' })
    await expect(commands).toBeVisible()
    await expect(commands.getByRole('link', { name: '项目', exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(commands).toBeHidden()
    await createProject(page, project)
    await createFolder(page, desktopList, project, directory)
    await createFolder(page, desktopList, directory, nested)
    await expect(page).toHaveURL(startUrl)
    await expect(main(page).getByRole('heading', { name: '你想弄懂什么？' })).toBeVisible()

    await startIn(desktopList, nested)
    await expect(main(page).getByRole('button', { name: `更改对话位置，当前位置 ${initialPath}` })).toBeVisible()
    await page.getByRole('textbox', { name: '对话消息' }).fill(message)
    await page.getByRole('button', { name: '发送消息' }).click()
    await expect(main(page).getByRole('button').filter({ hasText: initialPath })).toBeVisible()
    const conversationUrl = page.url()
    const chat = desktopList.getByRole('link', { name: message, exact: true })
    await expand(desktopList, nested)
    await expect(chat).toHaveAttribute('aria-current', 'page')
    await disclosure(desktopList, directory).click()
    await expect(chat).toBeHidden()
    await expect(page).toHaveURL(conversationUrl)
    await main(page).getByRole('button').filter({ hasText: initialPath }).click()
    await expect(disclosure(desktopList, nested)).toBeFocused()
    await expect(chat).toBeVisible()

    await page.goto('/#/search?q=' + encodeURIComponent('素食'))
    await expect(main(page).getByRole('link', { name: message, exact: true })).toBeVisible()
    await expect(main(page).getByText(initialPath, { exact: true })).toBeVisible()

    await signIn(phone, email)
    const openNavigation = phone.getByRole('button', { name: '展开导航' })
    await main(phone).getByRole('button', { name: initialPath, exact: true }).click()
    const mobileList = history(drawer(phone))
    await expect(disclosure(mobileList, nested)).toBeFocused()
    for (const name of [project, directory, nested]) await expand(mobileList, name)
    await expect(phone).toHaveURL(conversationUrl)
    await expect(mobileList.getByRole('link', { name: message, exact: true })).toBeVisible()
    await expect.poll(() => mobileList.evaluate(pane => pane.scrollWidth <= pane.clientWidth)).toBe(true)
    const enlarged = await phone.addStyleTag({ content: 'html { font-size: 200%; }' })
    await expect(disclosure(mobileList, nested)).toBeVisible()
    await expect.poll(() => mobileList.evaluate(pane => pane.scrollWidth <= pane.clientWidth)).toBe(true)
    await enlarged.evaluate(style => style.parentNode?.removeChild(style))

    await actions(mobileList, nested).click()
    await enterName(phone, mobileList.getByRole('button', { name: '重命名', exact: true }), '重命名目录', '目录', renamed)
    await expect(disclosure(mobileList, renamed)).toBeVisible()
    await expect(phone).toHaveURL(conversationUrl)

    const recentAction = actions(mobileList, message)
    await recentAction.click()
    await mobileList.getByRole('button', { name: '移动对话', exact: true }).click()
    const move = phone.getByRole('dialog', { name: '移动对话' })
    await expect(move.getByRole('heading', { name: '移动对话', exact: true })).toBeFocused()
    await expect(drawer(phone)).toBeHidden()
    await phone.keyboard.press('Escape')
    await expect(move).toBeHidden()
    await expect(openNavigation).toBeFocused()
    await openNavigation.click()
    await recentAction.click()
    await mobileList.getByRole('button', { name: '移动对话', exact: true }).click()
    await move.getByRole('button', { name: project, exact: true }).click()
    await expect(move.getByRole('heading', { name: project, exact: true })).toBeFocused()
    await move.getByRole('button', { name: '移到这里' }).click()
    await expect(move).toBeHidden()
    await expect(openNavigation).toBeFocused()
    await expect(phone).toHaveURL(conversationUrl)
    await expect(main(phone).getByRole('button').filter({ hasText: project })).toHaveText(project)
    await openNavigation.click()
    await expect(disclosure(mobileList, renamed)).toHaveAttribute('aria-expanded', 'true')
    await expect(mobileList.getByRole('link', { name: message, exact: true })).toHaveCount(1)

    await page.goto(conversationUrl)
    // Refresh the other surface before verifying the new location and editing the tree.
    await page.reload()
    await expand(desktopList, project)
    await expect(chat).toBeVisible()
    const directoryAction = actions(desktopList, directory)
    const deletion = page.getByRole('alertdialog', { name: '删除目录？' })
    await directoryAction.click()
    await desktopList.getByRole('button', { name: '删除目录', exact: true }).click()
    await expect(deletion.getByRole('button', { name: '取消' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(deletion).toBeHidden()
    await expect(directoryAction).toBeFocused()
    await directoryAction.click()
    await desktopList.getByRole('button', { name: '删除目录', exact: true }).click()
    await deletion.getByRole('button', { name: '删除目录' }).click()
    await expect(disclosure(desktopList, renamed)).toBeVisible()
    await expect(disclosure(desktopList, directory)).toHaveCount(0)
    await expect(page).toHaveURL(conversationUrl)
    await expect(main(page).getByRole('log', { name: '对话记录' }).getByText(message, { exact: true })).toHaveCount(1)
  } finally {
    await phone.close()
  }
})

test('另一端删除草稿的项目后可以保留原消息和请求标识再发送', async ({ page, playwright, baseURL, email }) => {
  const project = '临时项目'
  const message = '我想了解星图怎么读。'
  await signIn(page, email)
  await createProject(page, project)
  const ownProjects = await page.request.get('/api/projects')
  expect(ownProjects.ok()).toBe(true)
  const projectView: ProjectList = await ownProjects.json()
  const locationId = projectView.locations.find(location => location.name === project)?.id
  expect(locationId).toBeDefined()
  await startIn(history(page), project)
  const field = page.getByRole('textbox', { name: '对话消息' })
  const send = page.getByRole('button', { name: '发送消息' })
  const position = main(page).getByRole('button', { name: /^(更改对话位置，当前位置 临时项目|选择对话位置)$/u })
  await expect(position).toBeVisible()
  await field.fill(message)

  const other = await playwright.request.newContext({ baseURL })
  try {
    expect((await other.post('/api/login', { data: { email, password } })).ok()).toBe(true)
    expect((await other.post('/api/projects/commands', { data: {
      operation: 'delete', commandId: randomUUID(), locationId,
    } })).ok()).toBe(true)
  } finally {
    await other.dispose()
  }

  const conversationResponse = () => page.waitForResponse(response => new URL(response.url()).pathname === '/api/conversation' &&
    response.request().method() === 'POST')
  const rejected = conversationResponse()
  await send.click()
  const refusal = await rejected
  expect(refusal.status()).toBe(404)
  const first = refusal.request().postDataJSON() as SendConversationCommand
  expect(first.locationId).toBe(locationId)
  await expect(page.getByRole('alert').filter({ hasText: '这个项目或目录已不可用' })).toBeVisible()
  await expect(field).toHaveValue(message)
  await position.click()
  const move = page.getByRole('dialog', { name: '移动对话' })
  await move.getByRole('button', { name: '移出项目' }).click()
  await expect(move).toBeHidden()
  await expect(field).toHaveValue(message)
  const received = conversationResponse()
  await send.click()
  const success = await received
  expect(success.ok()).toBe(true)
  const resend = success.request().postDataJSON() as SendConversationCommand
  expect(resend).toMatchObject({ requestId: first.requestId, conversationId: first.conversationId, messageText: first.messageText })
  expect(resend.locationId).toBeUndefined()
  await expect(page.getByRole('log', { name: '对话记录' }).getByText(message, { exact: true })).toHaveCount(1)
  await expect(field).toHaveValue('')
})
