import { useEffect, useRef } from 'react'
import type { ConversationList, ConversationSnapshot } from '../../../src/contracts/conversation'
import { useObject } from './objects-client'
import { usePageVisible } from './ui'

// The latest turn the page shows that the Agent has finished: a reply or a review question.
function latestPublished(snapshot: ConversationSnapshot) {
  for (let index = snapshot.turns.length - 1; index >= 0; index--) {
    const turn = snapshot.turns[index]!
    if (turn.status === 'complete') return turn.requestId
  }
  return null
}

// What the open conversation shows on screen is read. Opening it reads what was unread, and each reply that arrives
// while the page is visible is read as it appears; a page in the background waits until it is seen. The mark names the
// turn shown, so a reply that appears meanwhile stays unread. Marking the conversation unread from the list while it
// is open is left alone until the user opens it again.
export function useReadMark({ userId, conversationId, snapshot, onUnauthorized, onListChanged }: {
  userId: string
  conversationId: string
  snapshot: ConversationSnapshot | null
  onUnauthorized: () => void
  onListChanged: (list: ConversationList) => void
}) {
  const { send } = useObject('conversation', userId, onUnauthorized, { lazy: true, onChange: onListChanged })
  const visible = usePageVisible()
  // The turn already read, or null when nothing shown is read yet; undefined until the first snapshot.
  const read = useRef<string | null | undefined>(undefined)
  const latest = snapshot && latestPublished(snapshot)

  useEffect(() => {
    if (!snapshot) return
    if (read.current === undefined) read.current = snapshot.unread ? null : latest
    if (!latest || read.current === latest || !visible) return
    read.current = latest
    void send({ operation: 'mark_read', conversationId, throughRequestId: latest })
  }, [snapshot, latest, visible, send, conversationId])
}
