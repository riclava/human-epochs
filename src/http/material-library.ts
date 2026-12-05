import type { FastifyInstance } from "fastify";
import type { createMaterialLibrary } from "../objects/materials/materials.js";
import { WebPageError } from "../objects/materials/web-page-fetch.js";
import { materialCommandSchema, webPageCommandSchema } from "../contracts/material.js";

export function registerMaterialLibrary(api: FastifyInstance, library: ReturnType<typeof createMaterialLibrary>) {
  api.get("/materials", request => library.read(request.user!.id));
  api.post("/materials/commands", async (request, reply) => {
    const command = materialCommandSchema.safeParse(request.body);
    if (!command.success) return reply.code(400).send({ message: "请刷新材料列表后再试。" });
    const updated = await library.delete(request.user!.id, command.data.materialId);
    return updated ?? reply.code(404).send({ message: "找不到这份材料。请刷新材料列表。" });
  });
  // A page that cannot be used answers 422 with the reason, which the client explains.
  api.post("/materials/web-pages", async (request, reply) => {
    const command = webPageCommandSchema.safeParse(request.body);
    if (!command.success) return reply.code(422).send({ reason: "invalid_url" });
    try {
      return { material: await library.importWebPage(request.user!.id, command.data.url) };
    } catch (error) {
      if (!(error instanceof WebPageError)) throw error;
      return reply.code(error.reason === "rate_limited" ? 429 : 422).send({ reason: error.reason, length: error.length });
    }
  });
}
