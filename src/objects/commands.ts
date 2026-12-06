import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { ObjectType } from "../contracts/objects.js";

// Equal content gives an equal fingerprint: the command ID is left out and object keys are sorted at every depth.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, item]) => [key, canonical(item)]));
}

export function commandFingerprint(type: ObjectType, { commandId: _commandId, ...content }: { commandId: string }) {
  return createHash("sha256").update(JSON.stringify([type, canonical(content)])).digest("hex");
}

// What a command did: the object it acted on, when it names one, and what a replay answers with.
export interface Executed<Result> {
  objectId: string | null;
  result: Result;
}

export type Applied<Reason extends string, Result> =
  | { kind: "done"; result: Result }
  | { kind: "refused"; reason: Reason | "reused" };

export async function readCommandReceipt<Result>(db: Pool | PoolClient, userId: string, type: ObjectType, command: { commandId: string }) {
  const { rows: [receipt] } = await db.query<{ fingerprint: string; result: Result }>(
    "SELECT fingerprint, result FROM command_receipts WHERE user_id = $1 AND command_id = $2", [userId, command.commandId]);
  return receipt && (receipt.fingerprint === commandFingerprint(type, command)
    ? { kind: "done", result: receipt.result } as const : { kind: "refused", reason: "reused" } as const);
}

// Runs a command inside a transaction that already holds the user's lock. A command ID seen before answers from its
// receipt: the same content gets what it produced then, other content is refused as reused. A refused command writes
// no receipt, so the same ID can be sent again; callers that roll back on refusal also discard what it wrote.
export async function applyCommand<Reason extends string, Result>(
  db: PoolClient, userId: string, type: ObjectType, command: { commandId: string },
  execute: () => Promise<Reason | Executed<Result>>,
): Promise<Applied<Reason, Result>> {
  const receipt = await readCommandReceipt<Result>(db, userId, type, command);
  if (receipt) return receipt;
  const executed = await execute();
  if (typeof executed === "string") return { kind: "refused", reason: executed };
  await db.query(`
    INSERT INTO command_receipts (user_id, command_id, object_type, object_id, fingerprint, result) VALUES ($1, $2, $3, $4, $5, $6)
  `, [userId, command.commandId, type, executed.objectId, commandFingerprint(type, command), executed.result]);
  return { kind: "done", result: executed.result };
}

// Takes the user's lock, which every command of that user takes first, so their commands run one at a time.
export async function lockUser(db: PoolClient, userId: string) {
  await db.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
}

export type CommandOutcome<Reason extends string, Result, View> =
  | { kind: "done"; result: Result; view: View }
  | { kind: "refused"; reason: Reason | "reused" };

// Runs one command of one user in its own transaction and reads the view it leaves. A refusal rolls everything back.
export async function runCommand<Reason extends string, Result, View>(
  pool: Pool, userId: string, type: ObjectType, command: { commandId: string },
  steps: { execute: (db: PoolClient) => Promise<Reason | Executed<Result>>; view: (db: PoolClient) => Promise<View> },
): Promise<CommandOutcome<Reason, Result, View>> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await lockUser(db, userId);
    const applied = await applyCommand(db, userId, type, command, () => steps.execute(db));
    if (applied.kind === "refused") {
      await db.query("ROLLBACK");
      return applied;
    }
    const view = await steps.view(db);
    await db.query("COMMIT");
    return { kind: "done", result: applied.result, view };
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}
