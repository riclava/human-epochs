import { useId } from 'react'
import type { CSSProperties } from 'react'
import { eventLogLines, type EventLogBlock } from '../../../src/contracts/conversation'
import { Box, Figure, FigureCaption, Inline, ListItem, OrderedList, Paragraph, UnorderedList } from './ui/elements'

type Direction = 'forward' | 'backward' | 'self'

// One ordered list serves every view. A sequence view only changes its layout when the container is wide enough,
// so narrow screens, enlarged text and screen readers read the same events in the same order.
export function EventLog({ block }: { block: EventLogBlock }) {
  const id = useId()
  const lines = eventLogLines(block)
  const column = new Map(block.participants.map((participant, index) => [participant.id, index]))
  const columns = { '--event-columns': block.participants.length } as CSSProperties
  return <Figure className="event-log" data-view={block.view} aria-labelledby={id}>
    <FigureCaption id={id}>{block.title}</FigureCaption>
    <Box className="event-log-frame" style={columns}>
      {block.view === 'sequence' && <UnorderedList className="event-log-participants" aria-label="参与方">
        {block.participants.map(participant => <ListItem key={participant.id}>{participant.label}</ListItem>)}
      </UnorderedList>}
      <OrderedList className="event-log-events">
        {block.events.map((event, index) => {
          const from = column.get(event.from) ?? 0
          const to = column.get(event.to ?? event.from) ?? from
          const direction: Direction = to > from ? 'forward' : to < from ? 'backward' : 'self'
          const start = Math.min(from, to)
          const span = Math.abs(to - from) + 1
          const place = { '--event-start': start + 1, '--event-span': span } as CSSProperties
          return <ListItem key={event.id} data-direction={direction} style={place}>
            <Inline className="event-log-actors">{lines[index]!.actors}</Inline>
            <Inline className="event-log-text">{lines[index]!.text}</Inline>
          </ListItem>
        })}
      </OrderedList>
    </Box>
    {!block.citations?.length && <Paragraph className="structured-note">由 AI 整理，未核对来源</Paragraph>}
  </Figure>
}
