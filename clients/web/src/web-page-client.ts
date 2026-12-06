import { materialTextLimit } from '../../../src/contracts/conversation'
import type { MaterialItem, WebPageFailureReason } from '../../../src/contracts/material'
import { HttpError, request } from './api'

const count = (value: number) => value.toLocaleString('zh-CN')
const pasteInstead = '可以打开网页，复制需要的文字后选择「粘贴原文」。'

const failures: Record<WebPageFailureReason, (length?: number) => string> = {
  invalid_url: () => '请输入以 http:// 或 https:// 开头的完整网址。',
  blocked: () => '只能读取公开网站上的网页，这个地址无法读取。',
  unreachable: () => '打不开这个网页。请检查网址后重试，或' + pasteInstead,
  timeout: () => '网页长时间没有响应。请稍后重试，或' + pasteInstead,
  forbidden: () => '这个网页需要登录或拒绝了读取。' + pasteInstead,
  not_found: () => '找不到这个网页。请检查网址是否完整。',
  unsupported: () => '这个地址不是网页。如果是文件，可以下载后选择「上传文件」。',
  too_large: () => '网页超过 5 MB，无法读取。' + pasteInstead,
  no_text: () => '没有在这个网页上找到正文，它可能需要登录，或由脚本生成。' + pasteInstead,
  too_long: length => `网页正文${length ? `有 ${count(length)} 字，` : ''}超过单份原文的上限 ${count(materialTextLimit)} 字。` + pasteInstead,
  rate_limited: () => '一小时内读取的网页太多了，请稍后再试。也' + pasteInstead,
}

export class WebPageReadError extends Error {
  constructor(message: string, readonly unauthorized = false) {
    super(message)
  }
}

// Reads a page into the user's library and returns it as a material. Failures carry a message the user can act on.
export async function readWebPage(userId: string, url: string, signal?: AbortSignal): Promise<MaterialItem> {
  try {
    const response = await request('/materials/web-pages', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Id': userId }, body: JSON.stringify({ url }), signal,
    })
    return (await response.json() as { material: MaterialItem }).material
  } catch (error) {
    if (signal?.aborted) throw error
    if (error instanceof HttpError && error.status === 401) throw new WebPageReadError('登录状态已结束。', true)
    const failure = error instanceof HttpError && error.response
      ? await error.response.json().catch(() => null) as { reason?: WebPageFailureReason; length?: number } | null : null
    const explain = failure?.reason && failures[failure.reason]
    throw new WebPageReadError(explain ? explain(failure.length) : '暂时无法读取网页。请检查网络连接后重试。')
  }
}

// The site a material came from, as people recognise it.
export function siteName(url: string) {
  try { return new URL(url).hostname.replace(/^www\./u, '') } catch { return url }
}

// Shared text often carries the page address; the first http(s) address in it is the page.
export function firstWebAddress(text: string) {
  return /https?:\/\/[^\s<>"'，。；、）)】]+/u.exec(text)?.[0] ?? null
}
