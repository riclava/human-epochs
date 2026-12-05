import { objectPaths, type ObjectType } from '../../src/contracts/objects.js'
import type { FastifyInstance } from 'fastify'

// Sends one object command the way the Web does. `json()` reads the answer as the object's view when the command was
// carried out, and as the refusal otherwise; `result()` reads what the command produced.
export async function sendObjectCommand(server: Pick<FastifyInstance, 'inject'>, type: ObjectType, cookie: string, payload: object) {
  const response = await server.inject({ method: 'POST', url: `/api${objectPaths[type]}/commands`, headers: { cookie }, payload })
  const body = () => JSON.parse(response.payload)
  return {
    statusCode: response.statusCode,
    payload: response.payload,
    json: () => response.statusCode === 200 ? body().view : body(),
    result: () => body().result,
  }
}
