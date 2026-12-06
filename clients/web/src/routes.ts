const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
// A conversation address may name one of its turns, as search results do.
const conversationPath = new RegExp(`^#/c/(${uuid})(?:/t/(${uuid}))?$`, 'u')

export const conversationHref = (conversationId: string) => `#/c/${conversationId}` as const
export const conversationTurnHref = (conversationId: string, requestId: string) => `#/c/${conversationId}/t/${requestId}` as const

export function conversationRoute(hash: string) {
  return conversationPath.exec(hash.toLowerCase())?.[1] ?? null
}

export function conversationTurnRoute(hash: string) {
  return conversationPath.exec(hash.toLowerCase())?.[2] ?? null
}

// The library keeps one section per kind of object the user owns.
export const librarySections = ['conversations', 'materials', 'memories', 'goals', 'reviews', 'delegations', 'activities'] as const
export type LibrarySection = typeof librarySections[number]
export const libraryHref = (section?: LibrarySection) => (section ? `#/library/${section}` : '#/library') as `#/${string}`

// "all" for the overview, a section, or null for an address outside the library.
export function libraryRoute(hash: string): LibrarySection | 'all' | null {
  const match = /^#\/library(?:\/([a-z]+))?$/u.exec(hash)
  if (!match) return null
  if (!match[1]) return 'all'
  return librarySections.find(section => section === match[1]) ?? null
}

const activityPath = new RegExp(`^#/activities/(${uuid})$`, 'u')
export const activityHref = (activityId: string) => `#/activities/${activityId}` as const
export function activityRoute(hash: string) {
  return activityPath.exec(hash.toLowerCase())?.[1] ?? null
}

export const searchHref = (query = '') => (query ? `#/search?q=${encodeURIComponent(query)}` : '#/search') as `#/${string}`

export function searchRoute(hash: string) {
  if (hash !== '#/search' && !hash.startsWith('#/search?')) return null
  return new URLSearchParams(hash.slice('#/search'.length)).get('q') ?? ''
}

// Links sent by mail open these pages whether or not someone is signed in.
export type RecoveryRoute = { kind: 'reset-password' | 'verify-email'; token: string }

export function recoveryRoute(hash: string): RecoveryRoute | null {
  const match = /^#\/(reset-password|verify-email)\?(.*)$/u.exec(hash)
  if (!match) return null
  return { kind: match[1] as RecoveryRoute['kind'], token: new URLSearchParams(match[2]).get('token') ?? '' }
}

// What another app shared to Human Epochs. The manifest's share target opens "/?share-title=…&share-text=…&share-url=…",
// which the app moves into "#/share?…" so the hash router can show it, including after signing in.
export type SharedContent = { title: string; text: string; url: string }
const shareFields = { title: 'share-title', text: 'share-text', url: 'share-url' } as const

export function shareHashFromSearch(search: string): `#/share?${string}` | null {
  const params = new URLSearchParams(search)
  const kept = new URLSearchParams()
  for (const [field, name] of Object.entries(shareFields)) {
    const value = params.get(name)?.trim()
    if (value) kept.set(field, value)
  }
  return [...kept].length ? `#/share?${kept}` : null
}

export function shareRoute(hash: string): SharedContent | null {
  if (hash !== '#/share' && !hash.startsWith('#/share?')) return null
  const params = new URLSearchParams(hash.slice('#/share'.length))
  return { title: params.get('title') ?? '', text: params.get('text') ?? '', url: params.get('url') ?? '' }
}
