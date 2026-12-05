import type { FastifyInstance } from 'fastify'
import type { createDelegationService, DelegationRefusal } from '../objects/delegations/delegations.js'
import { delegationCommandSchema, delegationLimits } from '../contracts/delegation.js'

const refusals: Record<DelegationRefusal, [number, string]> = {
  conflict: [409, '这项授权已在别处修改。请刷新后再试。'],
  missing: [404, '找不到这项授权或它要处理的内容。请刷新后再试。'],
  limit: [409, `同时有效的代办授权最多 ${delegationLimits.active} 项。请先撤销不再需要的授权。`],
  invalid_proposal: [400, '找不到这条提议。请刷新对话后再试。'],
  email_unavailable: [409, '邮件提醒需要先在「账号设置」里确认邮箱。'],
  below_used: [409, '次数不能少于已经用掉的次数。'],
  revoked: [409, '这项授权已撤销，不能再修改。需要时请重新授权。'],
  changed: [409, '这项内容之后又改过，不能撤销这次代办。'],
  not_undoable: [409, '已经发出的邮件不能撤回。'],
}

export function registerDelegations(api: FastifyInstance, delegations: ReturnType<typeof createDelegationService>) {
  api.get('/delegations', request => delegations.read(request.user!.id))
  api.post('/delegations/commands', async (request, reply) => {
    const command = delegationCommandSchema.safeParse(request.body)
    if (!command.success) return reply.code(400).send({ message: `请检查期限（1 至 ${delegationLimits.days} 天）和次数（1 至 ${delegationLimits.uses} 次）。` })
    const outcome = await delegations.run(request.user!.id, command.data)
    if (outcome.kind === 'saved') return outcome.view
    const [status, message] = refusals[outcome.kind]
    return reply.code(status).send({ message, reason: outcome.kind })
  })
}
