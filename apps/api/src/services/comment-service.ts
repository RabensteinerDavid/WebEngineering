import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { jobs, idempotencyKeys } from '../db/schema.js';
import { insertComment } from '../repositories/postgres-repositories.js';
import { commentSchema, type CreateComment } from '../models/comments.js';
import { HttpError } from '../errors.js';

const unprocessable = 422;

export const createCommentWithJob: CreateComment = async (
  bearId,
  input,
  authorId,
  key
) => {
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(['POST', bearId, input.author, input.text]))
    .digest('hex');

  return await db.transaction(async (tx) => {
    if (key !== undefined) {
      const [fresh] = await tx
        .insert(idempotencyKeys)
        .values({ userId: authorId, key, fingerprint })
        .onConflictDoNothing()
        .returning();
      if (fresh === undefined) {
        const [saved] = await tx
          .select()
          .from(idempotencyKeys)
          .where(
            and(
              eq(idempotencyKeys.userId, authorId),
              eq(idempotencyKeys.key, key)
            )
          );
        if (saved === undefined || saved.response === null)
          throw new Error('Missing idempotency response.');
        if (saved.fingerprint !== fingerprint)
          throw new HttpError(
            unprocessable,
            'Idempotency-Key was already used for a different request.'
          );
        return { comment: commentSchema.parse(saved.response), replayed: true };
      }
    }

    const comment = commentSchema.parse(
      await insertComment(tx, bearId, input, authorId)
    );
    await tx
      .insert(jobs)
      .values({ type: 'moderate-comment', payload: { commentId: comment.id } });
    if (key !== undefined) {
      await tx
        .update(idempotencyKeys)
        .set({ response: comment })
        .where(
          and(
            eq(idempotencyKeys.userId, authorId),
            eq(idempotencyKeys.key, key)
          )
        );
    }
    return { comment, replayed: false };
  });
};
