import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { objectPaths, objectTypes, type ObjectType } from "../contracts/objects.js";
import { projectLocationIdSchema } from "../contracts/project.js";
import { runCommand } from "../objects/commands.js";
import { listConversationsAt } from "../objects/conversations/conversations.js";
import type { ObjectContext } from "../objects/definition.js";
import { objects, readLibrary } from "../objects/registry.js";

const reused = [409, "这个操作已用于其他内容。请重新操作。"] as const;

// Every object reads at `GET <path>` and changes at `POST <path>/commands`. A command answers with the object's view
// and its result; a refusal answers with the reason and a message for the user.
function registerObject<T extends ObjectType>(api: FastifyInstance, pool: Pool, context: ObjectContext, type: T) {
  const object = objects[type];
  const path = objectPaths[type];
  api.get(path, request => object.read(pool, request.user!.id, context));
  api.post(`${path}/commands`, async (request, reply) => {
    const parsed = object.schema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ reason: "invalid", message: object.invalid });
    const userId = request.user!.id;
    const command = parsed.data;
    const outcome = await runCommand(pool, userId, type, command, {
      execute: db => object.execute(db, userId, command, context),
      view: db => object.read(db, userId, context),
    });
    if (outcome.kind === "done") return { view: outcome.view, result: outcome.result };
    const [status, message] = outcome.reason === "reused" ? reused : object.refusals[outcome.reason]!;
    return reply.code(status).send({ reason: outcome.reason, message });
  });
}

export function registerObjects(api: FastifyInstance, pool: Pool, context: ObjectContext) {
  for (const type of objectTypes) registerObject(api, pool, context, type);
  api.get("/library", request => readLibrary(pool, request.user!.id, context));
  api.get<{ Params: { locationId: string } }>("/projects/:locationId/conversations", async (request, reply) => {
    const locationId = projectLocationIdSchema.safeParse(request.params.locationId);
    const view = locationId.success ? await listConversationsAt(pool, request.user!.id, locationId.data) : null;
    return view ?? reply.code(404).send({ message: "找不到这个项目或目录。" });
  });
}
