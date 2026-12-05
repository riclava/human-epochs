import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  delegationLimits, type Delegation, type DelegationAction, type DelegationCommand, type DelegationExecution, type DelegationState, type DelegationView,
} from "../../contracts/delegation.js";
import { moveReviewInvitation } from "../reviews/invitations.js";
import { inTransaction } from "../../storage/transaction.js";
import { restoreGoalProgress } from "../goals/goals.js";
import { forgetPersonalMemory } from "../memories/memories.js";

export type DelegationRefusal =
  | "conflict" | "missing" | "limit" | "invalid_proposal" | "email_unavailable" | "below_used" | "revoked" | "changed" | "not_undoable";
type Outcome = { kind: "saved"; view: DelegationView } | { kind: DelegationRefusal };
type GrantCommand = Extract<DelegationCommand, { operation: "grant" }>;

const executionLimit = 50;

type DelegationRow = Omit<Delegation, "state" | "expiresAt" | "createdAt" | "goal"> & {
  expiresAt: Date; createdAt: Date; revokedAt: Date | null; goalId: string | null; goalTitle: string | null;
};

function stateOf(row: DelegationRow, now: Date): DelegationState {
  if (row.revokedAt) return "revoked";
  if (row.expiresAt <= now) return "expired";
  return row.uses >= row.maxUses ? "used_up" : "active";
}

async function readDelegations(db: Pool | PoolClient, userId: string, now: Date): Promise<Delegation[]> {
  const { rows } = await db.query<DelegationRow>(`
    SELECT d.id, d.revision, d.action, d.goal_id AS "goalId", g.title AS "goalTitle", d.memory_kinds AS "memoryKinds", d.email,
      d.expires_at AS "expiresAt", d.max_uses AS "maxUses", d.uses, d.revoked_at AS "revokedAt",
      d.proposal_block_id AS "proposalBlockId", d.created_at AS "createdAt"
    FROM delegations d LEFT JOIN learning_goals g ON g.user_id = d.user_id AND g.id = d.goal_id
    WHERE d.user_id = $1 ORDER BY d.revoked_at IS NOT NULL, d.created_at DESC, d.id
  `, [userId]);
  return rows.map(row => {
    const { goalId, goalTitle, revokedAt: _revokedAt, ...fields } = row;
    return { ...fields, goal: goalId ? { id: goalId, title: goalTitle ?? "" } : null, state: stateOf(row, now),
      expiresAt: row.expiresAt.toISOString(), createdAt: row.createdAt.toISOString() };
  });
}

type ExecutionRow = Omit<DelegationExecution, "executedAt" | "undoneAt" | "target" | "result" | "undoable"> & {
  executedAt: Date; undoneAt: Date | null; detail: Record<string, string>;
  goalTitle: string | null; goalProgress: string | null; memoryBody: string | null; reviewTopic: string | null;
  reviewDueAt: Date | null; reviewPending: boolean | null;
};

// Each record is described from its object as it is now, so a forgotten memory or a deleted review shows no content.
async function readExecutions(db: Pool | PoolClient, userId: string): Promise<DelegationExecution[]> {
  const { rows } = await db.query<ExecutionRow>(`
    SELECT e.action, e.operation_id AS "operationId", e.delegation_id AS "delegationId", e.executed_at AS "executedAt",
      e.undone_at AS "undoneAt", e.detail, e.request_id AS "requestId", t.conversation_id AS "conversationId",
      g.title AS "goalTitle", g.progress AS "goalProgress", m.body AS "memoryBody", r.proposal->>'topic' AS "reviewTopic",
      r.due_at AS "reviewDueAt", r.question_request_id IS NULL AND NOT r.cancelled AS "reviewPending"
    FROM delegation_executions e
    LEFT JOIN conversation_turns t ON t.user_id = e.user_id AND t.request_id = e.request_id
    LEFT JOIN learning_goals g ON g.user_id = e.user_id AND g.id = (e.detail->>'goalId')::uuid
    LEFT JOIN personal_memories m ON m.user_id = e.user_id AND m.id = (e.detail->>'memoryId')::uuid
    LEFT JOIN review_invitations r ON r.user_id = e.user_id AND r.id = (e.detail->>'reviewInvitationId')::uuid
    WHERE e.user_id = $1 ORDER BY e.executed_at DESC, e.operation_id LIMIT ${executionLimit}
  `, [userId]);
  return rows.map(row => {
    const { detail } = row;
    const target = row.action === "goal_progress" ? row.goalTitle : row.action === "save_memory" ? row.memoryBody : row.reviewTopic;
    const result = row.action === "goal_progress" ? detail.after! : row.action === "reschedule_review" ? detail.after! : null;
    const unchanged = row.action === "goal_progress" ? row.goalProgress === detail.after
      : row.action === "save_memory" ? row.memoryBody !== null
      : row.action === "reschedule_review" ? !!row.reviewPending && row.reviewDueAt?.toISOString() === detail.after : false;
    return {
      action: row.action, operationId: row.operationId, delegationId: row.delegationId,
      executedAt: row.executedAt.toISOString(), undoneAt: row.undoneAt?.toISOString() ?? null,
      target, result: target === null ? null : result, undoable: !row.undoneAt && unchanged,
      conversationId: row.conversationId ?? null, requestId: row.requestId ?? null,
    };
  });
}

// A grant from a proposal must match what the user's own published reply proposed.
async function proposalMatches(db: PoolClient, userId: string, command: GrantCommand) {
  if (!command.proposal) return true;
  const { grant } = command;
  const { rowCount } = await db.query(`
    SELECT 1 FROM conversation_turns, jsonb_array_elements(reply_blocks) AS block
    WHERE user_id = $1 AND request_id = $2 AND status = 'complete' AND block->>'kind' = 'delegation_proposal'
      AND block->>'id' = $3 AND block->>'action' = $4 AND ($5::text IS NULL OR block->>'goalId' = $5)
  `, [userId, command.proposal.requestId, command.proposal.blockId, grant.action, "goalId" in grant ? grant.goalId : null]);
  return !!rowCount;
}

async function grant(db: PoolClient, userId: string, command: GrantCommand, now: Date, emailAvailable: boolean): Promise<DelegationRefusal | null> {
  const { grant } = command;
  const { rows: [counted] } = await db.query<{ active: number }>(`
    SELECT count(*)::int AS active FROM delegations WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > $2 AND uses < max_uses
  `, [userId, now]);
  if (counted!.active >= delegationLimits.active) return "limit";
  if (!await proposalMatches(db, userId, command)) return "invalid_proposal";
  let email: string | null = null;
  if (grant.action === "email_review_reminder") {
    const { rows: [user] } = await db.query<{ email: string }>(
      "SELECT email FROM users WHERE id = $1 AND email_verified_at IS NOT NULL", [userId]);
    if (!user || !emailAvailable) return "email_unavailable";
    email = user.email;
  }
  if (grant.action === "goal_progress") {
    const { rowCount } = await db.query("SELECT 1 FROM learning_goals WHERE user_id = $1 AND id = $2", [userId, grant.goalId]);
    if (!rowCount) return "missing";
  }
  const inserted = await db.query(`
    INSERT INTO delegations (user_id, id, action, goal_id, memory_kinds, email, expires_at, max_uses, proposal_request_id, proposal_block_id, created_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT DO NOTHING
  `, [userId, command.commandId, grant.action, "goalId" in grant ? grant.goalId : null,
    "memoryKinds" in grant ? [...new Set(grant.memoryKinds)] : null, email, new Date(now.getTime() + grant.days * 86_400_000),
    grant.maxUses, command.proposal?.requestId ?? null, command.proposal?.blockId ?? null, now]);
  return inserted.rowCount ? null : "conflict";
}

async function change(db: PoolClient, userId: string, command: Extract<DelegationCommand, { operation: "update" | "revoke" }>, now: Date) {
  const { rows: [current] } = await db.query<{ revision: number; uses: number; revoked: boolean }>(`
    SELECT revision, uses, revoked_at IS NOT NULL AS revoked FROM delegations WHERE user_id = $1 AND id = $2 FOR UPDATE
  `, [userId, command.id]);
  if (!current) return "missing";
  if (command.operation === "revoke") {
    // Revoking twice changes nothing.
    if (!current.revoked) await db.query(`
      UPDATE delegations SET revoked_at = $3, revision = revision + 1 WHERE user_id = $1 AND id = $2
    `, [userId, command.id, now]);
    return null;
  }
  if (current.revoked) return "revoked";
  if (current.revision !== command.expectedRevision) return "conflict";
  if (command.maxUses < current.uses) return "below_used";
  await db.query(`
    UPDATE delegations SET expires_at = $3, max_uses = $4, revision = revision + 1 WHERE user_id = $1 AND id = $2
  `, [userId, command.id, new Date(now.getTime() + command.days * 86_400_000), command.maxUses]);
  return null;
}

// Undoing reverses one execution through the owning domain, only while its object still shows what the grant did.
async function undo(db: PoolClient, userId: string, command: Extract<DelegationCommand, { operation: "undo" }>, now: Date) {
  const { rows: [execution] } = await db.query<{ detail: Record<string, string>; undone: boolean }>(`
    SELECT detail, undone_at IS NOT NULL AS undone FROM delegation_executions
    WHERE user_id = $1 AND action = $2 AND operation_id = $3 FOR UPDATE
  `, [userId, command.action, command.operationId]);
  if (!execution) return "missing";
  if (execution.undone) return null;
  const { detail } = execution;
  const reversed = command.action === "goal_progress" ? await restoreGoalProgress(db, userId, detail.goalId!, detail.after!, detail.before!)
    : command.action === "save_memory" ? await forgetPersonalMemory(db, userId, detail.memoryId!)
    : command.action === "reschedule_review"
      ? !!await moveReviewInvitation(db, userId, detail.reviewInvitationId!, new Date(detail.before!), new Date(detail.after!))
    : "not_undoable" as const;
  if (reversed === "not_undoable") return reversed;
  if (!reversed) return "changed";
  await db.query(`
    UPDATE delegation_executions SET undone_at = $4 WHERE user_id = $1 AND action = $2 AND operation_id = $3
  `, [userId, command.action, command.operationId, now]);
  return null;
}

function fingerprint(command: DelegationCommand) {
  const { commandId: _commandId, ...details } = command;
  return createHash("sha256").update(JSON.stringify(details, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value)).digest("hex");
}

export function createDelegationService(pool: Pool, { emailAvailable, now = () => new Date() }: { emailAvailable: boolean; now?: () => Date }) {
  async function view(db: Pool | PoolClient, userId: string): Promise<DelegationView> {
    const { rows: [user] } = await db.query<{ email: string | null }>(
      "SELECT CASE WHEN email_verified_at IS NOT NULL THEN email END AS email FROM users WHERE id = $1", [userId]);
    return { delegations: await readDelegations(db, userId, now()), executions: await readExecutions(db, userId),
      emailAvailable, confirmedEmail: user?.email ?? null };
  }

  // A command runs once; replaying it returns the current view, and reusing its ID for other content is a conflict.
  function run(userId: string, command: DelegationCommand): Promise<Outcome> {
    return inTransaction(pool, async db => {
      await db.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
      const { rows: [receipt] } = await db.query<{ matches: boolean }>(`
        SELECT command_fingerprint = $3 AS matches FROM delegation_command_receipts WHERE user_id = $1 AND command_id = $2
      `, [userId, command.commandId, fingerprint(command)]);
      if (receipt && !receipt.matches) return { kind: "conflict" as const };
      if (!receipt) {
        const at = now();
        const refusal = command.operation === "grant" ? await grant(db, userId, command, at, emailAvailable)
          : command.operation === "undo" ? await undo(db, userId, command, at) : await change(db, userId, command, at);
        if (refusal) return { kind: refusal };
        await db.query(`
          INSERT INTO delegation_command_receipts (user_id, command_id, command_fingerprint) VALUES ($1, $2, $3)
        `, [userId, command.commandId, fingerprint(command)]);
      }
      return { kind: "saved" as const, view: await view(db, userId) };
    });
  }

  return { read: (userId: string) => view(pool, userId), run };
}

// Which of these proposal blocks were carried out under a grant and not undone, so every device can mark them.
export async function readDelegatedProposals(db: PoolClient, userId: string, blockIds: string[]) {
  const { rows } = await db.query<{ operationId: string }>(`
    SELECT operation_id AS "operationId" FROM delegation_executions
    WHERE user_id = $1 AND operation_id = ANY($2::uuid[]) AND action IN ('goal_progress', 'reschedule_review') AND undone_at IS NULL
  `, [userId, blockIds]);
  return rows.map(row => row.operationId);
}

// Grants in force, which the Agent reads so it does not propose the same grant again.
export async function readActiveGrants(db: PoolClient, userId: string) {
  const { rows } = await db.query<{ action: DelegationAction; goalId: string | null }>(`
    SELECT action, goal_id AS "goalId" FROM delegations
    WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > clock_timestamp() AND uses < max_uses
  `, [userId]);
  return rows;
}
