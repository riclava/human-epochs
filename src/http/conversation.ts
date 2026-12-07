import { PassThrough } from "node:stream";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { createConversationService } from "../app/conversation/service.js";
import { conversationTextLimit, sendConversationCommandSchema, startPracticeSchema, type ConversationStreamEvent } from "../contracts/conversation.js";

const deletedMessage = { reason: "deleted", message: "这个对话已删除。请打开其他对话或新建对话。" };

// Reading a conversation and running its turns. Renaming, deleting and grouping go through the object routes.
export function registerConversation(api: FastifyInstance, conversation: ReturnType<typeof createConversationService>) {
  api.get<{ Params: { conversationId: string } }>("/conversations/:conversationId", async (request, reply) => {
    const id = z.uuid().toLowerCase().safeParse(request.params.conversationId);
    if (!id.success) return reply.code(404).send({ message: "找不到这个对话。" });
    const snapshot = await conversation.readSnapshot(request.user!.id, id.data);
    return snapshot ?? reply.code(410).send(deletedMessage);
  });
  api.get("/conversation/materials", () => conversation.listMaterials());

  api.post<{ Params: { conversationId: string } }>("/conversations/:conversationId/practice", async (request, reply) => {
    const id = z.uuid().toLowerCase().safeParse(request.params.conversationId);
    const input = startPracticeSchema.safeParse(request.body);
    if (!id.success || !input.success) return reply.code(400).send({ message: "请刷新对话后再试。" });
    const result = await conversation.startPractice(request.user!.id, id.data, input.data,
      event => request.log.info({ ...event, requestId: input.data.commandId }, "Practice question"));
    if (result.kind === "done") return result.result;
    if (result.reason === "missing") return reply.code(404).send({ message: "这轮回复已不可用，请从其他回复开始练习。" });
    if (result.reason === "unavailable") return reply.code(503).send({ message: "暂时没能生成新的练习题。你可以再试一次。" });
    if (result.reason === "reused") return reply.code(409).send({ message: "这个操作已用于其他内容。请重新操作。" });
    return reply.code(409).send({ message: "请先处理对话里的最新消息，再开始练习。" });
  });

  api.post<{ Params: { requestId: string } }>("/conversation/:requestId/stop", async (request, reply) => {
    const id = z.uuid().toLowerCase().safeParse(request.params.requestId);
    const missing = { message: "找不到这条消息。" };
    if (!id.success) return reply.code(404).send(missing);
    const turn = await conversation.stopTurn(request.user!.id, id.data,
      event => request.log.info({ ...event, requestId: id.data }, "Conversation turn"));
    return turn ? { turn } : reply.code(404).send(missing);
  });

  // A message may carry a newly attached source of up to 500,000 characters.
  api.post("/conversation", { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    const parsed = sendConversationCommandSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ message: `请输入 1 至 ${conversationTextLimit} 个字符，并重新发送。` });
    const requestId = parsed.data.requestId;
    const result = await conversation.prepareTurn(request.user!.id, parsed.data,
      event => request.log.info({ ...event, requestId }, "Conversation turn"));
    if (result.kind === "invalid_material") return reply.code(400).send({ message: "请重新选择可访问的材料。每段讨论最多保留 16 个来源，原文合计最多 32,000 个字符。" });
    if (result.kind === "invalid_review") return reply.code(409).send({ message: "这道复习题已不可用。请查看最新消息。" });
    if (result.kind === "invalid_location") return reply.code(404).send({ reason: "invalid_location", message: "这个项目或目录已不可用。请重新选择位置后再发送。" });
    if (result.kind === "conflict") return reply.code(409).send({ message: result.message });
    if (result.kind === "deleted") return reply.code(410).send(deletedMessage);

    reply.type("text/event-stream; charset=utf-8").header("X-Accel-Buffering", "no");
    const frame = (event: ConversationStreamEvent) => `data: ${JSON.stringify(event)}\n\n`;
    if (result.kind === "existing") {
      return reply.send(frame({ kind: "turn", turn: result.turn }));
    }

    const stream = new PassThrough();
    const send = (event: ConversationStreamEvent) => {
      if (!stream.destroyed) stream.write(frame(event));
    };
    const heartbeat = setInterval(() => {
      if (!stream.destroyed) stream.write(": keep-alive\n\n");
    }, 15_000);
    // A disconnected reader can recover the published turn from the snapshot.
    reply.raw.once("close", () => {
      clearInterval(heartbeat);
      stream.destroy();
    });
    reply.send(stream);
    send({ kind: "received", requestId });
    void result.run(text => send({ kind: "delta", text }), progress => send({ kind: "progress", progress })).then(turn => {
      send({ kind: "turn", turn });
    }).catch(() => {
      // The service recorded the failed write. Reconnect through the snapshot.
    }).finally(() => {
      clearInterval(heartbeat);
      stream.end();
    });
    return reply;
  });
}
