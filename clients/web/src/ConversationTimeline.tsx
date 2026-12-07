import type { ConversationTurn } from '../../../src/contracts/conversation'
import { conversationTurnHref } from './routes'
import { Link } from './ui/controls'
import { Inline, Nav } from './ui/elements'

export function ConversationTimeline({ conversationId, turns, currentId }: {
  conversationId: string
  turns: readonly ConversationTurn[]
  currentId?: string
}) {
  if (turns.length < 3) return null
  const count = Math.min(12, turns.length)
  return <Nav className="conversation-timeline" aria-label="跳转到对话轮次">
    {Array.from({ length: count }, (_, marker) => {
      const index = Math.round(marker * (turns.length - 1) / (count - 1))
      const turn = turns[index]!
      const title = `第 ${index + 1} 轮${turn.kind === 'user' ? ` · ${turn.messageText.slice(0, 40)}` : ' · 复习题'}`
      return <Link key={turn.requestId} href={conversationTurnHref(conversationId, turn.requestId)} aria-label={title} title={title}
        aria-current={currentId === turn.requestId ? 'location' : undefined}><Inline /></Link>
    })}
  </Nav>
}
