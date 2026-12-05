import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { conversationTextLimit } from "../contracts/conversation.js";
import { getActivity } from "../objects/activities/activities.js";
import { readActivityConversation, sendActivityMessage } from "../objects/activities/conversation.js";

const activityId = z.uuid().toLowerCase();
const activityConversationMessage = z.strictObject({
  requestId: activityId, expectedRevision: z.int().positive().max(2147483647),
  messageText: z.string().trim().min(1).max(conversationTextLimit).refine(value => !/[\u0000\uD800-\uDFFF]/u.test(value)),
  intent: z.enum(["message", "hint"]).optional(),
});
type ActivityParams = { Params: { activityId: string } };
const notFound = { reason: "missing", message: "找不到这项活动。" };

// One activity's content and its own conversation. Listing and commands go through the object routes.
export function registerActivities(api: FastifyInstance, pool: Pool) {
  api.get<ActivityParams>("/activities/:activityId", async (request, reply) => {
    const id = activityId.safeParse(request.params.activityId);
    const activity = id.success && await getActivity(pool, request.user!.id, id.data);
    return activity || reply.code(404).send(notFound);
  });

  api.get<ActivityParams>("/activities/:activityId/conversation", async (request, reply) => {
    const id = activityId.safeParse(request.params.activityId);
    if (!id.success) return reply.code(404).send(notFound);
    const snapshot = await readActivityConversation(pool, { userId: request.user!.id, activityId: id.data });
    return snapshot ?? reply.code(404).send(notFound);
  });

  api.post<ActivityParams>("/activities/:activityId/conversation", async (request, reply) => {
    const id = activityId.safeParse(request.params.activityId);
    if (!id.success) return reply.code(404).send(notFound);
    const parsed = activityConversationMessage.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ reason: "invalid", message: "请输入 1 至 4000 个字符后重新发送。" });
    const outcome = await sendActivityMessage(pool, { userId: request.user!.id, activityId: id.data }, parsed.data);
    if (!outcome) return reply.code(404).send(notFound);
    if ("message" in outcome) return reply.code(409).send({ reason: "conflict", ...outcome });
    if (outcome.turn.status === "conflict") return reply.code(409).send({ reason: "conflict", ...outcome, message: outcome.turn.replyText });
    return outcome;
  });
}
