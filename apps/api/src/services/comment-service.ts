import { db } from '../db/client.js';
import { jobs } from '../db/schema.js';
import { insertComment } from '../repositories/postgres-repositories.js';
import type { CommentRepository } from '../repositories/interfaces.js';

export const createCommentWithJob: CommentRepository['create'] = async (
  bearId,
  input,
  authorId
) =>
  await db.transaction(async (tx) => {
    const comment = await insertComment(tx, bearId, input, authorId);
    await tx
      .insert(jobs)
      .values({ type: 'moderate-comment', payload: { commentId: comment.id } });
    return comment;
  });
