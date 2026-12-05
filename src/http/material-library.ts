import type { FastifyInstance } from "fastify";
import { webPageCommandSchema } from "../contracts/material.js";
import type { createWebPageImport } from "../objects/materials/materials.js";
import { WebPageError } from "../objects/materials/web-page-fetch.js";

// A page that cannot be used answers 422 with the reason, which the client explains.
export function registerWebPageImport(api: FastifyInstance, importWebPage: ReturnType<typeof createWebPageImport>) {
  api.post("/materials/web-pages", async (request, reply) => {
    const command = webPageCommandSchema.safeParse(request.body);
    if (!command.success) return reply.code(422).send({ reason: "invalid_url" });
    try {
      return { material: await importWebPage(request.user!.id, command.data.url) };
    } catch (error) {
      if (!(error instanceof WebPageError)) throw error;
      return reply.code(error.reason === "rate_limited" ? 429 : 422).send({ reason: error.reason, length: error.length });
    }
  });
}
