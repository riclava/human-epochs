import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { activityCommandSchema, ActivityViewSchema, type ActivityList, type ActivityView, type RequestHintCommand } from "../../contracts/activity.js";
import type { ObjectDefinition } from "../definition.js";
import { startDiscussionActivity } from "./discussion.js";

export async function listActivities(db: Pool | PoolClient, userId: string): Promise<ActivityList> {
  const { rows } = await db.query<ActivityList["activities"][number]>(`
    SELECT a.id AS "activityId", a.title, a.revision, cardinality(a.claimed_hints) AS "hintsClaimed",
      jsonb_array_length(c.private_content->'hints') AS "hintsTotal",
      CASE WHEN t.request_id IS NULL THEN NULL
        ELSE jsonb_build_object('conversationId', t.conversation_id, 'requestId', t.request_id) END AS discussion
    FROM activities a
    JOIN course_versions c ON c.version = a.course_version
    LEFT JOIN discussion_activities d ON d.user_id = a.user_id AND d.activity_id = a.id
    LEFT JOIN conversation_turns t ON t.user_id = d.user_id AND t.request_id = d.source_request_id
    WHERE a.user_id = $1 ORDER BY a.title, a.id
  `, [userId]);
  return { activities: rows };
}

export async function getActivity(db: Pool | PoolClient, userId: string, activityId: string): Promise<ActivityView | null> {
  const result = await db.query(`
    SELECT a.id AS "activityId", a.title, a.revision, a.course_version AS "courseVersion",
           c.public_content AS content, a.claimed_hints AS "claimedHints",
           CASE WHEN cardinality(a.claimed_hints) < jsonb_array_length(c.private_content->'hints')
                THEN ARRAY['view','requestHint'] ELSE ARRAY['view'] END AS "allowedActions"
    FROM activities a
    JOIN course_versions c ON c.version = a.course_version
    WHERE a.user_id = $1 AND a.id = $2
  `, [userId, activityId]);
  if (!result.rows[0]) return null;
  const { content, ...state } = result.rows[0];
  return ActivityViewSchema.parse({ ...content, ...state });
}

export async function createActivity(db: PoolClient, userId: string, courseVersion: string, seedKey?: string) {
  const created = await db.query<{ activityId: string }>(`
    INSERT INTO activities (id, user_id, title, seed_key, course_version, revision)
    SELECT $1, $2, public_content->>'title', $3, version, 1
    FROM course_versions WHERE version = $4
    ON CONFLICT (user_id, seed_key) DO NOTHING
    RETURNING id AS "activityId"
  `, [randomUUID(), userId, seedKey ?? null, courseVersion]);
  return created.rows[0] ?? null;
}

export async function lockActivity(db: PoolClient, userId: string, activityId: string): Promise<ActivityView | null> {
  const owned = await db.query("SELECT id FROM activities WHERE user_id = $1 AND id = $2 FOR UPDATE", [userId, activityId]);
  return owned.rowCount ? getActivity(db, userId, activityId) : null;
}

export type HintRefusal = "missing" | "conflict" | "exhausted";

// Claims the next hint for the revision the user saw. Runs under the command's receipt, so a replay answers with the
// hint it claimed then.
export async function claimHint(db: PoolClient, userId: string, { activityId, expectedRevision }: Omit<RequestHintCommand, "commandId" | "operation">) {
  const activity = await lockActivity(db, userId, activityId);
  if (!activity) return "missing" as const;
  if (activity.revision !== expectedRevision) return "conflict" as const;
  if (!activity.allowedActions.includes("requestHint")) return "exhausted" as const;
  const { rows: [hint] } = await db.query<{ hintText: string }>(`
    SELECT private_content->'hints'->>($2::int) AS "hintText" FROM course_versions WHERE version = $1
  `, [activity.courseVersion, activity.claimedHints.length]);
  await db.query(`
    UPDATE activities SET claimed_hints = array_append(claimed_hints, $2), revision = revision + 1 WHERE id = $1
  `, [activityId, hint!.hintText]);
  return { hintText: hint!.hintText };
}

export const hintRefusals: Record<HintRefusal, readonly [number, string]> = {
  missing: [404, "找不到这项活动。"],
  conflict: [409, "活动已更新，请查看已领提示后再试。"],
  exhausted: [409, "这项活动的提示已全部领取。"],
};

export const activityObject: ObjectDefinition<"activity", HintRefusal | "unavailable"> = {
  type: "activity",
  schema: activityCommandSchema,
  invalid: "请重新打开这项活动后再试。",
  refusals: { ...hintRefusals, unavailable: [404, "无法从这段讨论开始活动。"] },
  read: (db, userId) => listActivities(db, userId),
  async execute(db, userId, command) {
    if (command.operation === "start") {
      const started = await startDiscussionActivity(db, userId, command.requestId);
      return started ? { objectId: started.activityId, result: { activityId: started.activityId } } : "unavailable";
    }
    const claimed = await claimHint(db, userId, command);
    return typeof claimed === "string" ? claimed : { objectId: command.activityId, result: claimed };
  },
};
