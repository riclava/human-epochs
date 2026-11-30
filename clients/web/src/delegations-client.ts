import { useCallback, useEffect, useState } from 'react'
import type { DelegationCommand, DelegationView } from '../../../src/contracts/delegation'
import { HttpError, request } from './api'

async function refusal(error: unknown) {
  if (error instanceof HttpError && error.response) {
    const body = await error.response.json().catch(() => null) as { message?: string } | null
    if (body?.message) return body.message
  }
  return '暂时无法保存。请检查网络连接后重试。'
}

// The user's grants and what was done under them. Commands return the whole view, so every caller stays current.
export function useDelegations(userId: string, onUnauthorized: () => void) {
  const [view, setView] = useState<DelegationView | null>(null)
  const [loadError, setLoadError] = useState(false)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await request('/delegations', { headers: { 'X-User-Id': userId }, signal })
      setView(await response.json() as DelegationView)
      setLoadError(false)
    } catch (error) {
      if (signal?.aborted) return
      if (error instanceof HttpError && error.status === 401) onUnauthorized()
      else setLoadError(true)
    }
  }, [userId, onUnauthorized])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  // Returns null on success, or what to tell the user. A conflict reloads, so a retry starts from the current state.
  const run = useCallback(async (command: DelegationCommand): Promise<string | null> => {
    try {
      const response = await request('/delegations/commands', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Id': userId }, body: JSON.stringify(command),
      })
      setView(await response.json() as DelegationView)
      return null
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) {
        onUnauthorized()
        return '登录状态已结束。'
      }
      if (error instanceof HttpError && (error.status === 409 || error.status === 404)) void load()
      return refusal(error)
    }
  }, [userId, onUnauthorized, load])

  return { view, loadError, reload: load, run }
}
