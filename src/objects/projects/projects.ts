import type { Pool, PoolClient } from "pg";
import { projectCommandSchema, projectNameLimit, type ProjectList, type ProjectLocation } from "../../contracts/project.js";
import { relocateConversations } from "../conversations/conversations.js";
import type { ObjectDefinition } from "../definition.js";

export async function readProjects(db: Pool | PoolClient, userId: string): Promise<ProjectList> {
  const { rows: locations } = await db.query<ProjectLocation>(`
    SELECT id, parent_id AS "parentId", name FROM project_locations WHERE user_id = $1 ORDER BY name, id
  `, [userId]);
  return { locations };
}

async function createLocation(db: PoolClient, userId: string, locationId: string, parentId: string | null, name: string) {
  const created = await db.query(`
    INSERT INTO project_locations (user_id, id, parent_id, name) SELECT $1, $2, $3, $4
    WHERE $3::uuid IS NULL OR EXISTS (SELECT 1 FROM project_locations WHERE user_id = $1 AND id = $3)
  `, [userId, locationId, parentId, name]);
  return created.rowCount === 1;
}

async function renameLocation(db: PoolClient, userId: string, locationId: string, name: string) {
  const renamed = await db.query("UPDATE project_locations SET name = $3 WHERE user_id = $1 AND id = $2", [userId, locationId, name]);
  return renamed.rowCount === 1;
}

async function deleteLocation(db: PoolClient, userId: string, locationId: string) {
  const { rows: [location] } = await db.query<{ parentId: string | null }>(
    'SELECT parent_id AS "parentId" FROM project_locations WHERE user_id = $1 AND id = $2', [userId, locationId]);
  if (!location) return false;
  if (location.parentId !== null) {
    await relocateConversations(db, userId, [locationId], location.parentId);
    await db.query("UPDATE project_locations SET parent_id = $3 WHERE user_id = $1 AND parent_id = $2",
      [userId, locationId, location.parentId]);
    await db.query("DELETE FROM project_locations WHERE user_id = $1 AND id = $2", [userId, locationId]);
  } else {
    await deleteProject(db, userId, locationId);
  }
  return true;
}

async function deleteProject(db: PoolClient, userId: string, locationId: string) {
  const { rows } = await db.query<{ id: string }>(`
    WITH RECURSIVE tree(id) AS (
      SELECT id FROM project_locations WHERE user_id = $1 AND id = $2
      UNION ALL
      SELECT child.id FROM project_locations child JOIN tree ON child.parent_id = tree.id WHERE child.user_id = $1
    )
    SELECT id FROM tree
  `, [userId, locationId]);
  const ids = rows.map(row => row.id);
  await relocateConversations(db, userId, ids, null);
  await db.query("DELETE FROM project_locations WHERE user_id = $1 AND id = ANY($2::uuid[])", [userId, ids]);
}

export const projectObject: ObjectDefinition<"project", "missing"> = {
  type: "project",
  schema: projectCommandSchema,
  invalid: `请输入 1 至 ${projectNameLimit} 个字的项目或目录名称。`,
  refusals: { missing: [404, "找不到这个项目或目录。请返回项目列表后重试。"] },
  read: readProjects,
  async execute(db, userId, command) {
    if (command.operation === "create") {
      const created = await createLocation(db, userId, command.commandId, command.parentId, command.name);
      return created ? { objectId: command.commandId, result: null } : "missing";
    }
    const { locationId } = command;
    const changed = command.operation === "rename"
      ? await renameLocation(db, userId, locationId, command.name) : await deleteLocation(db, userId, locationId);
    return changed ? { objectId: locationId, result: null } : "missing";
  },
};
