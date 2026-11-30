import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from '../config/zod.js';
import { db } from '../db/client.js';
import { comments } from '../db/schema.js';
import type { Job } from './queue.js';

const payloadSchema = z.strictObject({ commentId: z.uuid() });
const blockedWords = /\b(?:spam|scam)\b/iv;

export async function moderateComment(job: Job): Promise<void> {
  if (job.type !== 'moderate-comment')
    throw new Error(`Unknown job type: ${job.type}`);
  const { commentId } = payloadSchema.parse(job.payload);
  const [comment] = await db
    .select()
    .from(comments)
    .where(eq(comments.id, commentId));

  if (comment === undefined) return;
  if (comment.hiddenAt !== null || !blockedWords.test(comment.text)) return;

  await db.transaction(async (tx) => {
    const [hidden] = await tx
      .update(comments)
      .set({ hiddenAt: sql`now()` })
      .where(and(eq(comments.id, commentId), isNull(comments.hiddenAt)))
      .returning();
    if (hidden === undefined) return;
    const payload = JSON.stringify({ bearId: hidden.bearId, commentId });
    await tx.execute(sql`SELECT pg_notify('comment_hidden', ${payload})`);
  });
}
