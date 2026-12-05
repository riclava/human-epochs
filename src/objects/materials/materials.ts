import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { materialTextLimit } from "../../contracts/conversation.js";
import type { MaterialItem, MaterialLibrary } from "../../contracts/material.js";
import { inTransaction } from "../../storage/transaction.js";
import { fingerprintOf, materialSourceId } from "../../app/conversation/materials.js";
import { createRateLimit } from "../../app/rate-limit.js";
import { checkWebAddress, fetchWebPage, WebPageError } from "./web-page-fetch.js";
import { pageText } from "./web-page-text.js";

// Turns whose saved sources include the material. Course sources never use "material:" IDs.
const readsMaterial = `material_context->'sources' @> jsonb_build_array(jsonb_build_object('id', $2::text))`;

type MaterialRow = Omit<MaterialItem, "createdAt" | "fetchedAt"> & { createdAt: Date; fetchedAt: Date | null };

// Without a material ID this lists the whole library.
async function readMaterials(db: Pool | PoolClient, userId: string, materialId: string | null = null): Promise<MaterialItem[]> {
  const { rows } = await db.query<MaterialRow>(`
    SELECT m.id, m.label, m.length, m.created_at AS "createdAt", m.source_url AS "sourceUrl", m.fetched_at AS "fetchedAt", (
      SELECT count(DISTINCT t.conversation_id)::int FROM conversation_turns t
      WHERE t.user_id = m.user_id AND t.material_context->'sources' @> jsonb_build_array(jsonb_build_object('id', 'material:' || m.id))
    ) AS conversations
    FROM materials m WHERE m.user_id = $1 AND m.deleted_at IS NULL AND ($2::uuid IS NULL OR m.id = $2)
    ORDER BY m.created_at DESC, m.id
  `, [userId, materialId]);
  return rows.map(row => ({ ...row, createdAt: row.createdAt.toISOString(), fetchedAt: row.fetchedAt?.toISOString() ?? null }));
}

export async function readMaterialLibrary(db: Pool | PoolClient, userId: string): Promise<MaterialLibrary> {
  return { materials: await readMaterials(db, userId) };
}

// Deleting a material removes everything that still shows its words: the text, the name and opening kept in
// discussion snapshots, replies written from it, and reviews built on it. The row stays, without its content,
// so a repeated delete is recognized.
async function deleteMaterial(db: PoolClient, userId: string, materialId: string) {
  const { rows: [material] } = await db.query<{ deleted: boolean }>(`
    SELECT deleted_at IS NOT NULL AS deleted FROM materials WHERE user_id = $1 AND id = $2 FOR UPDATE
  `, [userId, materialId]);
  if (!material) return false;
  if (material.deleted) return true;
  const params = [userId, materialSourceId(materialId)];
  await db.query(`
    UPDATE conversation_turns t SET reply_blocks = (
      SELECT jsonb_agg(jsonb_build_object('kind', 'unavailable', 'id', block->>'id') ORDER BY position)
      FROM jsonb_array_elements(t.reply_blocks) WITH ORDINALITY AS b(block, position)
    ) WHERE user_id = $1 AND ${readsMaterial} AND reply_blocks IS NOT NULL
  `, params);
  await db.query(`
    UPDATE conversation_turns t SET material_context = jsonb_set(material_context, '{sources}', (
      SELECT jsonb_agg(CASE WHEN source->>'id' = $2
        THEN jsonb_build_object('id', $2::text, 'label', '', 'length', 0, 'preview', '', 'deleted', true) ELSE source END ORDER BY position)
      FROM jsonb_array_elements(t.material_context->'sources') WITH ORDINALITY AS s(source, position)
    )) WHERE user_id = $1 AND ${readsMaterial}
  `, params);
  await db.query(`DELETE FROM review_invitations WHERE user_id = $1 AND proposal->'source'->>'id' = $2`, params);
  await db.query(`
    UPDATE materials SET text = NULL, fingerprint = NULL, label = '', length = 0, source_url = NULL, fetched_at = NULL,
      deleted_at = clock_timestamp()
    WHERE user_id = $1 AND id = $2
  `, [userId, materialId]);
  return true;
}

// A page whose text is already in the library returns that material instead of a copy.
async function storeWebPage(pool: Pool, userId: string, page: { url: string; title: string; text: string }) {
  const fingerprint = fingerprintOf(page.text);
  await pool.query(`
    INSERT INTO materials (user_id, id, label, text, length, fingerprint, source_url, fetched_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp())
    ON CONFLICT (user_id, fingerprint) WHERE deleted_at IS NULL DO NOTHING
  `, [userId, randomUUID(), page.title, page.text, page.text.length, fingerprint, page.url]);
  const { rows: [stored] } = await pool.query<{ id: string }>(
    "SELECT id FROM materials WHERE user_id = $1 AND fingerprint = $2 AND deleted_at IS NULL", [userId, fingerprint]);
  return (await readMaterials(pool, userId, stored!.id))[0]!;
}

export interface WebPageSettings {
  // Origins read without the public-address check, for tests with a local page.
  allowedOrigins?: readonly string[];
}

export function createMaterialLibrary(pool: Pool, { allowedOrigins = [] }: WebPageSettings = {}) {
  // Each fetch is a request this server makes for the user, so one person cannot use it as a crawler.
  const fetches = createRateLimit({ limit: 30, windowMs: 60 * 60 * 1000 });
  return {
    // Reads a web page into the library. Fails with a WebPageError saying why the page could not be used.
    async importWebPage(userId: string, address: string) {
      // An address that could never be read does not count against the hourly limit.
      checkWebAddress(address, allowedOrigins);
      if (!fetches.take(userId)) throw new WebPageError("rate_limited");
      const fetched = await fetchWebPage(address, allowedOrigins);
      const page = pageText(fetched);
      if (!page) throw new WebPageError("no_text");
      if (page.text.length > materialTextLimit) throw new WebPageError("too_long", page.text.length);
      return storeWebPage(pool, userId, { url: fetched.url, ...page });
    },
    read: (userId: string) => readMaterialLibrary(pool, userId),
    delete: (userId: string, materialId: string) => inTransaction(pool, async db => {
      await db.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
      return await deleteMaterial(db, userId, materialId) ? readMaterialLibrary(db, userId) : null;
    }),
  };
}
