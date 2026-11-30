import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shareHashFromSearch, shareRoute } from '../clients/web/src/routes.js'
import { firstWebAddress, siteName } from '../clients/web/src/web-page-client.js'

test('shared content moves from the query string into the share page address and back out', () => {
  const hash = shareHashFromSearch('?share-title=%E8%A7%84%E7%A8%8B&share-text=&share-url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1%26c%3D2')
  assert.ok(hash)
  assert.deepEqual(shareRoute(hash), { title: '规程', text: '', url: 'https://example.com/a?b=1&c=2' })
  assert.equal(shareHashFromSearch(''), null)
  assert.equal(shareHashFromSearch('?share-text=%20%20'), null, 'blank fields are not content')
  assert.equal(shareHashFromSearch('?other=1'), null)
  assert.equal(shareRoute('#/shared'), null)
  assert.deepEqual(shareRoute('#/share'), { title: '', text: '', url: '' })
})

test('a page address is found in shared text and named after its site', () => {
  assert.equal(firstWebAddress('看看这篇：https://www.example.com/post/1。很有意思'), 'https://www.example.com/post/1')
  assert.equal(firstWebAddress('"Quote" http://example.org/a?b=1 more'), 'http://example.org/a?b=1')
  assert.equal(firstWebAddress('没有网址'), null)
  assert.equal(siteName('https://www.example.com/post/1'), 'example.com')
})
