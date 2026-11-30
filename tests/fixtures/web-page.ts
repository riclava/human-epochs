import { once } from 'node:events'
import { createServer } from 'node:http'

// A local site that tests read pages from; the test server reads this origin without the public-address check.
export const testWebPageOrigin = 'http://127.0.0.1:3321'

export async function startWebPageSite(pages: Record<string, { type: string; body: string | Buffer; status?: number; location?: string }>) {
  const server = createServer((request, response) => {
    const page = pages[request.url!]
    if (!page) return response.writeHead(404).end()
    response.writeHead(page.status ?? 200, { 'Content-Type': page.type, ...(page.location ? { Location: page.location } : {}) }).end(page.body)
  })
  const { port, hostname } = new URL(testWebPageOrigin)
  server.listen(Number(port), hostname)
  await once(server, 'listening')
  return { close: () => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()) }) }
}
