import type { Pool } from "pg";
import type { Library, ObjectType } from "../contracts/objects.js";
import { inTransaction } from "../storage/transaction.js";
import { activityObject } from "./activities/activities.js";
import { conversationObject } from "./conversations/conversations.js";
import type { ObjectContext, ObjectDefinition } from "./definition.js";
import { delegationObject } from "./delegations/delegations.js";
import { goalObject } from "./goals/goals.js";
import { materialObject } from "./materials/materials.js";
import { memoryObject } from "./memories/memories.js";
import { reviewObject } from "./reviews/reviews.js";

export const objects: { [T in ObjectType]: ObjectDefinition<T> } = {
  conversation: conversationObject,
  material: materialObject,
  memory: memoryObject,
  goal: goalObject,
  review: reviewObject,
  delegation: delegationObject,
  activity: activityObject,
};

// Every object view of the user, read in one snapshot so the library never mixes states from different moments.
export function readLibrary(pool: Pool, userId: string, context: ObjectContext): Promise<Library> {
  return inTransaction(pool, async db => {
    await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    return {
      conversation: await objects.conversation.read(db, userId, context),
      material: await objects.material.read(db, userId, context),
      memory: await objects.memory.read(db, userId, context),
      goal: await objects.goal.read(db, userId, context),
      review: await objects.review.read(db, userId, context),
      delegation: await objects.delegation.read(db, userId, context),
      activity: await objects.activity.read(db, userId, context),
    };
  });
}
