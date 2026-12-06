import type { PoolClient } from "pg";
import type { ConversationContent } from "../../contracts/conversation.js";
import type { DelegationAction } from "../../contracts/delegation.js";
import type { PersonalMemoryKind } from "../../contracts/personal-memory.js";
import { moveReviewInvitation } from "../reviews/invitations.js";
import { applyGoalProgress } from "../goals/goals.js";
import { acceptCandidate } from "../memories/candidates.js";

// Acting under a grant. Each executor runs inside the transaction that produced what prompted it, takes the grant row
// with a lock and checks it again at that moment: not revoked, not expired, uses left and the object matches. The
// prompt's ID is the operation ID, so a replayed prompt never acts twice. Writes go through the owning domain.

type ObjectMatch = { goalId: string } | { memoryKind: PersonalMemoryKind } | Record<string, never>;

async function takeGrant(db: PoolClient, userId: string, action: DelegationAction, object: ObjectMatch, now: Date) {
  const { rows: [grant] } = await db.query<{ id: string }>(`
    SELECT id FROM delegations
    WHERE user_id = $1 AND action = $2 AND revoked_at IS NULL AND expires_at > $3 AND uses < max_uses
      AND ($4::uuid IS NULL OR goal_id = $4) AND ($5::text IS NULL OR $5 = ANY(memory_kinds))
    ORDER BY expires_at, id LIMIT 1 FOR UPDATE
  `, [userId, action, now, "goalId" in object ? object.goalId : null, "memoryKind" in object ? object.memoryKind : null]);
  return grant?.id;
}

async function alreadyDone(db: PoolClient, userId: string, action: DelegationAction, operationId: string) {
  const { rowCount } = await db.query(
    "SELECT 1 FROM delegation_executions WHERE user_id = $1 AND action = $2 AND operation_id = $3", [userId, action, operationId]);
  return !!rowCount;
}

async function record(
  db: PoolClient, userId: string, action: DelegationAction, operationId: string, delegationId: string,
  requestId: string, detail: object, now: Date,
) {
  await db.query(`
    INSERT INTO delegation_executions (user_id, action, operation_id, delegation_id, request_id, detail, executed_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
  `, [userId, action, operationId, delegationId, requestId, JSON.stringify(detail), now]);
  await db.query("UPDATE delegations SET uses = uses + 1 WHERE user_id = $1 AND id = $2", [userId, delegationId]);
}

// Proposals in a just-published reply that a grant covers are carried out in the same transaction as the reply.
export async function applyDelegatedProposals(db: PoolClient, userId: string, requestId: string, blocks: ConversationContent, now: Date) {
  for (const block of blocks) {
    if (block.kind === "goal_progress_proposal") {
      if (await alreadyDone(db, userId, "goal_progress", block.id)) continue;
      const grant = await takeGrant(db, userId, "goal_progress", { goalId: block.goalId }, now);
      const changed = grant && await applyGoalProgress(db, userId, block.goalId, block.progress);
      if (grant && changed) await record(db, userId, "goal_progress", block.id, grant, requestId,
        { goalId: block.goalId, before: changed.before, after: block.progress }, now);
    }
    if (block.kind === "review_schedule_proposal") {
      if (await alreadyDone(db, userId, "reschedule_review", block.id)) continue;
      const grant = await takeGrant(db, userId, "reschedule_review", {}, now);
      const dueAt = new Date(now.getTime() + block.afterDays * 86_400_000);
      const moved = grant && await moveReviewInvitation(db, userId, block.reviewInvitationId, dueAt);
      if (grant && moved) await record(db, userId, "reschedule_review", block.id, grant, requestId,
        { reviewInvitationId: block.reviewInvitationId, before: moved.before.toISOString(), after: dueAt.toISOString() }, now);
    }
  }
}

// A memory proposal of a kind the user let the Agent save is accepted as soon as it is written.
export async function applyDelegatedMemory(
  db: PoolClient, userId: string, candidate: { id: string; kind: PersonalMemoryKind; body: string; topic: string; tutoring: boolean },
  requestId: string, now: Date,
) {
  if (candidate.kind === "inference" || await alreadyDone(db, userId, "save_memory", candidate.id)) return;
  const grant = await takeGrant(db, userId, "save_memory", { memoryKind: candidate.kind }, now);
  if (!grant) return;
  const refused = await acceptCandidate(db, userId, {
    operation: "accept_candidate", commandId: candidate.id, candidateId: candidate.id, kind: candidate.kind, body: candidate.body,
    topic: candidate.topic, authorizedForTutoring: candidate.tutoring, expiresAt: null,
  });
  if (!refused) await record(db, userId, "save_memory", candidate.id, grant, requestId, { memoryId: candidate.id }, now);
}
