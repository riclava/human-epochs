import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConversationList, ConversationListItem } from '../../../src/contracts/conversation'
import { HttpError } from './api'
import { readObject } from './objects-client'

interface ListState {
  items: ConversationListItem[]
  loaded: boolean
  error: boolean
}

// While a reply is being written somewhere, the list is read again this often, so its marks follow the reply.
const replyingPoll = 2500

export function useConversationList(userId: string, onUnauthorized: () => void) {
  const [state, setState] = useState<ListState>({ items: [], loaded: false, error: false })
  const [version, setVersion] = useState(0)
  const refresh = useCallback(() => setVersion(value => value + 1), [])
  // A command's answer is newer than any read that started before it, so such a read is dropped.
  const replaced = useRef(0)

  useEffect(() => {
    const controller = new AbortController()
    const started = performance.now()
    readObject('conversation', userId, controller.signal)
      .then(list => {
        if (controller.signal.aborted || started < replaced.current) return
        setState({ items: list.conversations, loaded: true, error: false })
      })
      .catch(error => {
        if (controller.signal.aborted) return
        if (error instanceof HttpError && error.status === 401) onUnauthorized()
        else setState(previous => ({ ...previous, loaded: true, error: true }))
      })
    return () => controller.abort()
  }, [userId, version, onUnauthorized])

  // Another device may have started or continued a conversation while this page was hidden.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])

  const replying = state.items.some(item => item.replying)
  useEffect(() => {
    if (!replying) return
    const timer = setInterval(() => { if (document.visibilityState === 'visible') refresh() }, replyingPoll)
    return () => clearInterval(timer)
  }, [replying, refresh])

  // A command response already carries the current list.
  const replace = useCallback((list: ConversationList) => {
    replaced.current = performance.now()
    setState({ items: list.conversations, loaded: true, error: false })
  }, [])

  return { ...state, refresh, replace }
}
