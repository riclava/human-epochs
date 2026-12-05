import { z } from 'zod'

// A material in the user's library, as the "我的材料" page and the attach dialog list it.
export interface MaterialItem {
  id: string
  label: string
  length: number
  createdAt: string
  // A material read from a web page: the page's address after redirects, and when it was read.
  sourceUrl: string | null
  fetchedAt: string | null
  // How many conversations have read it.
  conversations: number
}

export interface MaterialLibrary {
  materials: MaterialItem[]
}

export const materialCommandSchema = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('delete'), commandId: z.uuid().toLowerCase(), materialId: z.uuid().toLowerCase() }),
])
export type MaterialCommand = z.infer<typeof materialCommandSchema>

export const webPageCommandSchema = z.strictObject({ url: z.string().trim().min(1).max(2000) })

// Why a web page could not become a material. The client explains each one and suggests pasting the text instead.
export type WebPageFailureReason =
  | 'invalid_url' | 'blocked' | 'unreachable' | 'timeout' | 'forbidden' | 'not_found' | 'unsupported' | 'too_large'
  | 'no_text' | 'too_long' | 'rate_limited'
