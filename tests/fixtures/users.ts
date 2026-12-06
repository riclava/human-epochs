import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'

export async function createTestUser(pool: Pool) {
  const id = randomUUID()
  const email = 'material-' + id + '@example.test'
  const inserted = await pool.query(`
    INSERT INTO users (id, email, display_name, password_hash, email_verified_at)
    SELECT $1, $2, 'User', password_hash, now() FROM users WHERE email = 'alice@example.test'
  `, [id, email])
  if (!inserted.rowCount) throw new Error('Seed the demo accounts before running user tests')
  return { id, email }
}

export async function removeTestUser(pool: Pool, id: string) {
  await pool.query('DELETE FROM users WHERE id = $1', [id])
}
