import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createApp } from '../src/app/create-app.js'
import { addressBlocked, checkWebAddress, guardedLookup, WebPageError } from '../src/objects/materials/web-page-fetch.js'
import { pageText } from '../src/objects/materials/web-page-text.js'
import type { ConversationSnapshot } from '../src/contracts/conversation.js'
import type { MaterialItem, MaterialLibrary } from '../src/contracts/material.js'
import type { MaterialPrompt } from '../src/runtime/model.js'
import { createTestUser, removeTestUser } from './fixtures/activity.js'
import { readConversationTurn } from './fixtures/conversation-stream.js'
import { login, useTestDatabase } from './fixtures/test-database.js'
import { startWebPageSite, testWebPageOrigin } from './fixtures/web-page.js'

const pool = useTestDatabase()
const paragraph = '离心结束后等待转子完全停止再开盖取出样品。配平误差超过 0.1 克时重新配平，并记录在使用登记表上。'
const article = `<!doctype html><html><head><meta charset="utf-8"><title>离心机使用规程 - 实验室手册</title></head><body>
  <nav><a href="/">首页</a><a href="/about">关于</a></nav>
  <article><h1>离心机使用规程</h1><p>${paragraph}</p><p>${paragraph.replace('离心', '高速离心')}</p>
  <script>document.write('脚本写出的字')</script><ul><li>戴手套</li><li>关好盖子</li></ul></article>
  <footer>版权所有</footer></body></html>`
const pages = {
  '/rules': { type: 'text/html; charset=utf-8', body: article },
  '/moved': { type: 'text/html', body: '', status: 301, location: '/rules' },
  '/to-private': { type: 'text/html', body: '', status: 302, location: 'http://10.0.0.1/admin' },
  '/sign-in': { type: 'text/html', body: '<html><body><form><input name="u"><button>登录</button></form></body></html>' },
  '/image': { type: 'image/png', body: Buffer.alloc(16) },
  '/huge': { type: 'text/plain', body: Buffer.alloc(6 * 1024 * 1024, 'a') },
  '/notes.txt': { type: 'text/plain; charset=utf-8', body: paragraph.repeat(2) },
}

test('a web page becomes a material that keeps where it came from, and can be discussed and deleted', { timeout: 20_000 }, async t => {
  const site = await startWebPageSite(pages)
  t.after(() => site.close())
  const user = await createTestUser(pool)
  t.after(() => removeTestUser(pool, user.id))
  const prompts: MaterialPrompt[] = []
  const server = createApp(pool, async ({ messages }) => {
    const prompt: MaterialPrompt = JSON.parse(messages.at(-1)!.content!)
    prompts.push(prompt)
    const sourceId = prompt.sources[0]!.id
    return { kind: 'text', text: JSON.stringify({ blocks: [{ kind: 'text', text: '等转子停稳。', citations: [{ sourceId, quote: paragraph.slice(0, 21) }] }] }) }
  }, undefined, undefined, { webPages: { allowedOrigins: [testWebPageOrigin] } })
  t.after(() => server.close())
  const cookie = await login(server, user.email)
  const read = (url: string, asCookie = cookie) =>
    server.inject({ method: 'POST', url: '/api/materials/web-pages', headers: { cookie: asCookie }, payload: { url } })

  const response = await read(`${testWebPageOrigin}/moved#section`)
  assert.equal(response.statusCode, 200, response.payload)
  const { material } = response.json<{ material: MaterialItem }>()
  assert.equal(material.sourceUrl, `${testWebPageOrigin}/rules`, 'the address after redirects is kept')
  assert.equal(material.label, '离心机使用规程 - 实验室手册')
  assert.ok(material.fetchedAt)
  const { rows: [stored] } = await pool.query('SELECT text FROM materials WHERE id = $1', [material.id])
  assert.match(stored.text, /^离心机使用规程\n\n离心结束后/u)
  assert.match(stored.text, /\n- 戴手套\n/u, 'list items stay apart')
  for (const left of ['脚本写出的字', 'document.write', '首页', '版权所有']) assert.ok(!stored.text.includes(left), `the text leaves out ${left}`)

  assert.equal((await read(`${testWebPageOrigin}/rules`)).json<{ material: MaterialItem }>().material.id, material.id, 'the same page is stored once')
  assert.deepEqual((await server.inject({ url: '/api/materials', headers: { cookie } })).json<MaterialLibrary>().materials
    .map(item => [item.id, item.sourceUrl]), [[material.id, material.sourceUrl]])
  const text = (await read(`${testWebPageOrigin}/notes.txt`)).json<{ material: MaterialItem }>().material
  assert.deepEqual([text.label, text.length], ['notes（127.0.0.1）', paragraph.length * 2], 'a plain text page is named after its address')

  const conversationId = randomUUID()
  const sent = await server.inject({ method: 'POST', url: '/api/conversation', headers: { cookie }, payload: {
    conversationId, requestId: randomUUID(), messageText: '什么时候开盖？', materialSelection: { materialIds: [material.id] } } })
  const turn = await readConversationTurn(sent.payload, String(sent.headers['content-type']))
  assert.equal(turn.materialContext!.sources[0]!.sourceUrl, material.sourceUrl)
  const before = (await server.inject({ url: '/api/conversations/' + conversationId, headers: { cookie } })).json<ConversationSnapshot>().turns[0]
  assert.ok(before?.kind === 'user')
  assert.equal(before.materialContext!.sources[0]!.sourceUrl, material.sourceUrl, 'the saved discussion shows where it came from')
  assert.equal(prompts.at(-1)!.sources[0]!.text, stored.text)
  const exported = (await server.inject({ url: '/api/account/export', headers: { cookie } })).json()
  assert.ok(exported.materials.some((item: { sourceUrl: string }) => item.sourceUrl === material.sourceUrl))

  const other = await login(server, 'bob@example.test')
  assert.notEqual((await read(`${testWebPageOrigin}/rules`, other)).json<{ material: MaterialItem }>().material.id, material.id,
    'each user has their own copy')
  await server.inject({ method: 'POST', url: '/api/materials/commands', headers: { cookie }, payload: { operation: 'delete', commandId: randomUUID(), materialId: material.id } })
  const { rows: [removed] } = await pool.query('SELECT source_url, fetched_at FROM materials WHERE id = $1 AND user_id = $2', [material.id, user.id])
  assert.deepEqual(removed, { source_url: null, fetched_at: null }, 'deleting forgets the address too')
  const view = (await server.inject({ url: '/api/conversations/' + conversationId, headers: { cookie } })).json<ConversationSnapshot>()
  const [first] = view.turns
  assert.ok(first?.kind === 'user')
  assert.equal(first.materialContext!.sources[0]!.sourceUrl, undefined, 'the discussion no longer shows where it came from')
})

test('pages that cannot be read say why, and nothing is fetched from private addresses', { timeout: 20_000 }, async t => {
  const site = await startWebPageSite(pages)
  t.after(() => site.close())
  const user = await createTestUser(pool)
  t.after(() => removeTestUser(pool, user.id))
  const server = createApp(pool, null, undefined, undefined, { webPages: { allowedOrigins: [testWebPageOrigin] } })
  t.after(() => server.close())
  const cookie = await login(server, user.email)
  const read = (url: unknown) => server.inject({ method: 'POST', url: '/api/materials/web-pages', headers: { cookie }, payload: { url } })
  const failure = async (url: unknown) => {
    const response = await read(url)
    return [response.statusCode, response.json().reason]
  }

  assert.deepEqual(await failure(''), [422, 'invalid_url'])
  assert.deepEqual(await failure('ftp://example.com/file'), [422, 'invalid_url'])
  assert.deepEqual(await failure('https://user:secret@example.com/'), [422, 'invalid_url'])
  assert.deepEqual(await failure('http://localhost/'), [422, 'blocked'])
  assert.deepEqual(await failure('http://169.254.169.254/latest/meta-data/'), [422, 'blocked'])
  assert.deepEqual(await failure('http://[::ffff:127.0.0.1]/'), [422, 'blocked'])
  assert.deepEqual(await failure('http://127.0.0.1:3322/'), [422, 'blocked'], 'only the allowed origin skips the check')
  assert.deepEqual(await failure('https://example.com:8443/'), [422, 'blocked'], 'only default ports')
  assert.deepEqual(await failure(`${testWebPageOrigin}/to-private`), [422, 'blocked'], 'a redirect is checked again')
  assert.deepEqual(await failure(`${testWebPageOrigin}/missing`), [422, 'not_found'])
  assert.deepEqual(await failure(`${testWebPageOrigin}/image`), [422, 'unsupported'])
  assert.deepEqual(await failure(`${testWebPageOrigin}/huge`), [422, 'too_large'])
  assert.deepEqual(await failure(`${testWebPageOrigin}/sign-in`), [422, 'no_text'])
  assert.equal((await pool.query('SELECT 1 FROM materials WHERE user_id = $1', [user.id])).rowCount, 0)
  assert.equal((await server.inject({ method: 'POST', url: '/api/materials/web-pages', payload: { url: `${testWebPageOrigin}/rules` } })).statusCode, 401)

  // Five of the attempts above reached the network; addresses refused before connecting do not count.
  for (let attempt = 5; attempt < 30; attempt++) assert.equal((await read(`${testWebPageOrigin}/missing`)).statusCode, 422)
  assert.deepEqual(await failure(`${testWebPageOrigin}/rules`), [429, 'rate_limited'])
  assert.deepEqual(await failure('http://localhost/'), [422, 'blocked'], 'a refused address still says why')
})

test('the address check refuses private networks however they are written', async () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1',
    '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:a00:1::', 'not-an-address']) assert.ok(addressBlocked(address), address)
  for (const address of ['93.184.215.14', '2606:4700::1111']) assert.ok(!addressBlocked(address), address)
  assert.throws(() => checkWebAddress('https://example.com/' + 'a'.repeat(2000)), (error: WebPageError) => error.reason === 'invalid_url')
  assert.equal(checkWebAddress('https://example.com/a#b').url.href, 'https://example.com/a')
  const error = await new Promise(resolve => guardedLookup('localhost', {}, resolve))
  assert.ok(error instanceof Error, 'a name that resolves to loopback is refused when connecting')
})

test('page text keeps paragraphs and code indentation and leaves out what is not the article', () => {
  const page = (body: string) => pageText({ url: 'https://example.com/a', kind: 'html', body })
  const result = page(`<html><head><title> 标题 </title><style>p{color:red}</style></head><body><main>
    <p>${paragraph}</p><p>${paragraph}</p><pre>  缩进的一行\n    第二行</pre><p>第二段 <b>加粗</b> 文字。</p><noscript>请开启脚本</noscript></main></body></html>`)
  assert.equal(result?.title, '标题')
  assert.ok(result!.text.includes('  缩进的一行\n    第二行'))
  assert.ok(result!.text.includes('第二段 加粗 文字。'))
  assert.ok(!/color:red|请开启脚本/u.test(result!.text))
  assert.equal(page('<html><body><div id="app"></div><script>render()</script></body></html>'), null)
  const bare = page(`<!doctype html><title>省略标签</title><p>${paragraph}</p><p>${paragraph}</p>`)
  assert.equal(bare?.title, '省略标签', 'a page may leave out <html> and <body>')
  assert.ok(bare!.text.startsWith(paragraph))
})
