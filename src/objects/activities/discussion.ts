import type { PoolClient } from "pg";
import { publishedDiscussions } from "../../courses/catalog.js";
import { readPublishedMaterialContext } from "../../app/conversation/materials.js";
import { readDiscussion } from "../../app/conversation/turns.js";
import { createActivity } from "./activities.js";

// The practice that follows a finished course discussion. One discussion starts one activity; asking again returns it.
export async function startDiscussionActivity(db: PoolClient, userId: string, requestId: string) {
  const materialContext = await readPublishedMaterialContext(db, userId, requestId);
  if (!materialContext) return null;
  const practiceCourseVersion = publishedDiscussions.find(item => item.discussionVersion === materialContext.discussionVersion)?.practiceCourseVersion;
  if (!practiceCourseVersion) return null;
  const { discussionId } = materialContext;
  const prior = (await db.query<{ activityId: string }>(`
    SELECT activity_id AS "activityId" FROM discussion_activities WHERE user_id = $1 AND discussion_id = $2
  `, [userId, discussionId])).rows[0];
  if (prior) return prior;
  const created = await createActivity(db, userId, practiceCourseVersion);
  if (!created) return null;
  await db.query(`
    INSERT INTO discussion_activities (user_id, discussion_id, source_request_id, activity_id)
    VALUES ($1, $2, $3, $4)
  `, [userId, discussionId, requestId, created.activityId]);
  return created;
}

export async function readDiscussionOrigin(db: PoolClient, userId: string, activityId: string) {
  const link = (await db.query<{ id: string }>(`
    SELECT source_request_id AS id FROM discussion_activities WHERE user_id = $1 AND activity_id = $2
  `, [userId, activityId])).rows[0];
  return link ? { turns: await readDiscussion(db, userId, link.id) } : null;
}
