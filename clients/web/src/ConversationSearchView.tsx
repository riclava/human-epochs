import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { searchQueryLimit, type SearchMatch, type SearchResponse } from '../../../src/contracts/search'
import { HttpError, request } from './api'
import { conversationHref, conversationTurnHref, searchHref, searchRoute } from './routes'
import { useHash, type WorkspacePageProps } from './workspace-pages'
import { Button, Form, Input, Label, Link } from './ui/controls'
import { Box, Header, Heading, Highlight, Inline, ListItem, OrderedList, Paragraph, UnorderedList } from './ui/elements'

const fieldLabel: Record<SearchMatch['field'], string> = { title: '标题', message: '你的消息', reply: '回复' }

function Snippet({ match }: { match: SearchMatch }) {
  const parts: ReactNode[] = []
  let cursor = 0
  for (const [start, end] of match.highlights) {
    parts.push(match.snippet.slice(cursor, start), <Highlight key={start}>{match.snippet.slice(start, end)}</Highlight>)
    cursor = end
  }
  parts.push(match.snippet.slice(cursor))
  return <>{match.clippedStart && '…'}{parts}{match.clippedEnd && '…'}</>
}

type State = { kind: 'idle' } | { kind: 'loading' } | { kind: 'error' } | { kind: 'done'; response: SearchResponse }

// The query lives in the address, so a search can be reloaded, shared between tabs and returned to with Back.
export function ConversationSearchView({ userId, onUnauthorized, heading }: WorkspacePageProps) {
  const query = searchRoute(useHash()) ?? ''
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [attempt, setAttempt] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!query.trim()) {
      setState({ kind: 'idle' })
      input.current?.focus()
      return
    }
    const controller = new AbortController()
    setState({ kind: 'loading' })
    request('/conversation-search?q=' + encodeURIComponent(query), { headers: { 'X-User-Id': userId }, signal: controller.signal })
      .then(response => response.json() as Promise<SearchResponse>)
      .then(response => setState({ kind: 'done', response }), error => {
        if (controller.signal.aborted) return
        if (error instanceof HttpError && error.status === 401) onUnauthorized()
        else setState({ kind: 'error' })
      })
    return () => controller.abort()
  }, [query, userId, onUnauthorized, attempt])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = String(new FormData(event.currentTarget).get('q') ?? '').trim()
    if (next === query) setAttempt(value => value + 1)
    else window.location.hash = searchHref(next)
  }

  const count = state.kind === 'done' ? state.response.results.length : 0
  return <Box className="settings-content search-page">
    <Header className="settings-heading">
      <Heading level={1} id={heading.id} tabIndex={-1}>{heading.text}</Heading>
      <Paragraph>在你的对话标题、消息和回复里查找。用空格分开多个词时，结果需要同时包含这些词。</Paragraph>
    </Header>
    <Form role="search" className="search-form" onSubmit={submit}>
      <Label htmlFor="conversation-search" className="sr-only">搜索内容</Label>
      <Input ref={input} id="conversation-search" name="q" type="search" defaultValue={query} key={query}
        maxLength={searchQueryLimit} placeholder="例如：等压线" autoComplete="off" />
      <Button type="submit" className="primary">搜索</Button>
    </Form>
    <Paragraph role="status" className="search-status">
      {state.kind === 'loading' ? '正在搜索…'
        : state.kind === 'done' ? (count ? `找到 ${count} 个对话${state.response.truncated ? '，只显示最近的 20 个' : ''}。` : `没有找到包含「${query}」的对话。换个词或减少几个词再试。`)
        : ''}
    </Paragraph>
    {state.kind === 'error' && <Box className="notice notice-error">
      <Paragraph role="alert">暂时无法搜索。请检查网络连接后重试。</Paragraph>
      <Button type="button" onClick={() => setAttempt(value => value + 1)}>重新搜索</Button>
    </Box>}
    {state.kind === 'done' && count > 0 && <OrderedList className="search-results">
      {state.response.results.map(result => <ListItem key={result.conversationId}>
        <Heading level={2}><Link href={conversationHref(result.conversationId)}>{result.title}</Link></Heading>
        {result.locationPath.length > 0 && <Paragraph className="search-location">{result.locationPath.join(' / ')}</Paragraph>}
        <UnorderedList>{result.matches.filter(match => match.requestId).map(match =>
          <ListItem key={match.requestId + match.field}>
            <Link href={conversationTurnHref(result.conversationId, match.requestId!)}>
              <Inline className="search-field">{fieldLabel[match.field]}</Inline>
              <Inline className="search-snippet"><Snippet match={match} /></Inline>
            </Link>
          </ListItem>)}</UnorderedList>
      </ListItem>)}
    </OrderedList>}
  </Box>
}
