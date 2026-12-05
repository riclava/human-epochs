import type { Pool, PoolClient } from "pg";
import type { ZodType } from "zod";
import type { ObjectCommands, ObjectResults, ObjectType, ObjectViews } from "../contracts/objects.js";
import type { Executed } from "./commands.js";

// What objects need from the deployment.
export interface ObjectContext {
  // The clock grants expire and reviews fall due by.
  now: () => Date;
  // Mail reminders under a grant need a mail service.
  emailAvailable: boolean;
}

// One kind of learning object: how it is read, which commands change it, and why a command may be refused. Each
// command runs in a transaction that holds the user's lock; `execute` writes through the object's own rules and other
// objects' exported entry points.
export interface ObjectDefinition<T extends ObjectType, Reason extends string = string> {
  type: T;
  schema: ZodType<ObjectCommands[T]>;
  // Said when a command does not match the contract.
  invalid: string;
  refusals: Record<Reason, readonly [status: number, message: string]>;
  read(db: Pool | PoolClient, userId: string, context: ObjectContext): Promise<ObjectViews[T]>;
  execute(db: PoolClient, userId: string, command: ObjectCommands[T], context: ObjectContext): Promise<Reason | Executed<ObjectResults[T]>>;
}
