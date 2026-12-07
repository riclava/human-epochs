import { randomUUID } from "node:crypto";
import { hashPassword } from "../app/auth.js";
import type { Pool } from "pg";

export async function seed(pool: Pool): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error("Demo seeding is disabled in production.");
  const accounts = await Promise.all(["Alice", "Bob"].map(async (displayName) => ({
    displayName,
    email: `${displayName.toLowerCase()}@example.test`,
    passwordHash: await hashPassword("Throughline-demo-1!"),
  })));
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const { displayName, email, passwordHash } of accounts) {
      await client.query(`
        INSERT INTO users (id, email, display_name, password_hash, email_verified_at)
        VALUES ($1, $2, $3, $4, now()) ON CONFLICT (email) DO NOTHING
      `, [randomUUID(), email, displayName, passwordHash]);
    }
    await client.query("COMMIT");
    console.log("Demo users are ready.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
