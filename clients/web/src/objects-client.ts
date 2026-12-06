import { useCallback, useEffect, useRef, useState } from 'react'
import {
  objectPaths, type CommandRefusal, type CommandResponse, type ObjectCommands, type ObjectResults, type ObjectType, type ObjectViews,
} from '../../../src/contracts/objects'
import { HttpError, request } from './api'

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
// A command as a page writes it. The client adds the command ID.
export type Unsent<T extends ObjectType> = DistributiveOmit<ObjectCommands[T], 'commandId'>
export type CommandRun<T extends ObjectType> =
  | { ok: true; result: ObjectResults[T] }
  | { ok: false; reason: string | null; problem: string }

const offline = '暂时无法保存。请检查网络连接后重试。'
const signedOut = '登录状态已结束。'

// What a failed command tells the user: the server's reason and message, or that the request did not get through.
async function refusalOf(error: unknown): Promise<{ reason: string | null; problem: string }> {
  if (error instanceof HttpError && error.response) {
    const body = await error.response.json().catch(() => null) as Partial<CommandRefusal> | null
    if (body?.message) return { reason: body.reason ?? null, problem: body.message }
  }
  return { reason: null, problem: offline }
}

export async function readObject<T extends ObjectType>(type: T, userId: string, signal?: AbortSignal): Promise<ObjectViews[T]> {
  const response = await request(objectPaths[type], { headers: { 'X-User-Id': userId }, signal })
  return await response.json() as ObjectViews[T]
}

// One command ID per intent. Sending the same content again reuses the ID until an answer arrives, so a command whose
// answer was lost acts once on the server; other content, or the same content after a success, is a new command.
export function createCommandIds() {
  const pending = new Map<string, string>()
  return {
    take(content: unknown) {
      const key = JSON.stringify(content)
      const id = pending.get(key) ?? crypto.randomUUID()
      pending.set(key, id)
      return { id, settle: () => pending.delete(key) }
    },
  }
}

// The command IDs of one component, kept for its lifetime.
export function useCommandIds() {
  return useState(createCommandIds)[0]
}

export async function sendCommand<T extends ObjectType>(type: T, userId: string, command: ObjectCommands[T]): Promise<CommandResponse<T>> {
  const response = await request(`${objectPaths[type]}/commands`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Id': userId }, body: JSON.stringify(command),
  })
  return await response.json() as CommandResponse<T>
}

// One object's view, kept current by the commands that change it. A refused command reloads the view, so the next
// attempt starts from what another device saved.
export function useObject<T extends ObjectType>(type: T, userId: string, onUnauthorized: () => void, { initial = null, lazy = false, onChange }: {
  // A view already read elsewhere, such as the library, so the page does not read it twice.
  initial?: ObjectViews[T] | null
  // Only sends commands; the view is read when a command answers or a refusal asks for it.
  lazy?: boolean
  // Told about every newer view, so a page holding several objects stays current.
  onChange?: (view: ObjectViews[T]) => void
} = {}) {
  const [view, setCurrent] = useState<ObjectViews[T] | null>(initial)
  const listener = useRef(onChange)
  listener.current = onChange
  const setView = useCallback((next: ObjectViews[T]) => {
    setCurrent(next)
    listener.current?.(next)
  }, [])
  const [loadError, setLoadError] = useState(false)
  const ids = useCommandIds()

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setView(await readObject(type, userId, signal))
      setLoadError(false)
    } catch (error) {
      if (signal?.aborted) return
      if (error instanceof HttpError && error.status === 401) onUnauthorized()
      else setLoadError(true)
    }
  }, [type, userId, onUnauthorized, setView])

  useEffect(() => {
    if (initial || lazy) return
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load, initial, lazy])

  const send = useCallback(async (command: Unsent<T>): Promise<CommandRun<T>> => {
    const taken = ids.take(command)
    try {
      const response = await sendCommand(type, userId, { ...command, commandId: taken.id } as unknown as ObjectCommands[T])
      taken.settle()
      setView(response.view)
      return { ok: true, result: response.result }
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) {
        onUnauthorized()
        return { ok: false, reason: 'signed_out', problem: signedOut }
      }
      if (!lazy && error instanceof HttpError && (error.status === 409 || error.status === 404)) void load()
      return { ok: false, ...await refusalOf(error) }
    }
  }, [type, userId, onUnauthorized, load, lazy, setView])

  // Returns null on success, or what to tell the user.
  const run = useCallback(async (command: Unsent<T>) => {
    const outcome = await send(command)
    return outcome.ok ? null : outcome.problem
  }, [send])

  return { view, setView, loadError, reload: load, send, run }
}
