import { randomUUID } from "node:crypto";
import { hashPassword } from "../app/auth.js";
import { memoirCourse, publishedCourses } from "../courses/catalog.js";
import { createActivity } from "../objects/activities/activities.js";
import type { Pool } from "pg";

export async function seed(pool: Pool): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error("Demo seeding is disabled in production.");
  const accounts = await Promise.all(["Alice", "Bob"].map(async (displayName) => ({
    displayName,
    email: `${displayName.toLowerCase()}@example.test`,
    passwordHash: await hashPassword("HumanEpochs-demo-1!"),
  })));
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const { version, publicContent, privateContent } of publishedCourses) {
      await client.query(`
        INSERT INTO course_versions (version, public_content, private_content)
        VALUES ($1, $2, $3) ON CONFLICT (version) DO NOTHING
      `, [version, publicContent, privateContent]);
      const matchingVersion = await client.query(`
        SELECT 1 FROM course_versions WHERE version = $1 AND public_content = $2 AND private_content = $3
      `, [version, publicContent, privateContent]);
      if (!matchingVersion.rowCount) throw new Error(`Changed course content requires a new version: ${version}`);
    }

    for (const { displayName, email, passwordHash } of accounts) {
      await client.query(`
        INSERT INTO users (id, email, display_name, password_hash, email_verified_at)
        VALUES ($1, $2, $3, $4, now()) ON CONFLICT (email) DO NOTHING
      `, [randomUUID(), email, displayName, passwordHash]);
      const user = await client.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [email]);
      await createActivity(client, user.rows[0]!.id, memoirCourse.version, "intro-memoir");
    }
    await client.query("COMMIT");
    console.log("Demo course and users are ready.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
