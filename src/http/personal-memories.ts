import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import { readMemorySource } from '../objects/memories/memories.js'

// The message a memory would be saved from, so the form can show it.
export function registerMemorySource(api: FastifyInstance, pool: Pool) {
  api.get<{ Params: { sourceRequestId: string } }>('/personal-memories/source/:sourceRequestId', async (request, reply) => {
    const id = z.uuid().safeParse(request.params.sourceRequestId)
    const source = id.success && await readMemorySource(pool, request.user!.id, id.data.toLowerCase())
    return source || reply.code(404).send({ reason: 'missing', message: '找不到这条来源消息。' })
  })
}
