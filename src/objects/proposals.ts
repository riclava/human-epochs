import type { PoolClient } from "pg";
import type { ConversationContent } from "../contracts/conversation.js";

type Block = ConversationContent[number];
export type ProposalKind = Extract<Block["kind"], `${string}_proposal`>;
export type ProposalBlock<K extends ProposalKind> = Extract<Block, { kind: K }>;
// Where a proposal was made: the reply's request and the block's ID.
export interface ProposalReference {
  requestId: string;
  blockId: string;
}

// An Agent proposal can be acted on only from the user's own published reply that holds it. Returns the block as
// published, so the caller can check it says what the command claims.
export async function readProposal<K extends ProposalKind>(
  db: PoolClient, userId: string, kind: K, { requestId, blockId }: ProposalReference,
): Promise<ProposalBlock<K> | null> {
  const { rows: [row] } = await db.query<{ block: ProposalBlock<K> }>(`
    SELECT block FROM conversation_turns t CROSS JOIN LATERAL jsonb_array_elements(t.reply_blocks) AS block
    WHERE t.user_id = $1 AND t.request_id = $2 AND t.kind = 'user' AND t.status = 'complete'
      AND block->>'kind' = $3 AND block->>'id' = $4
  `, [userId, requestId, kind, blockId]);
  return row?.block ?? null;
}
