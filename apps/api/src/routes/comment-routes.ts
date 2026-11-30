import { createCommentEvents } from '../realtime/comment-events.js';
import { streamComments } from '../realtime/comment-stream.js';
import { bearSchema } from '../models/bears.js';
import { commentSchema } from '../models/comments.js';
import { validate, emptyInput } from '../middleware/validate.js';
import { requireUser, requireCommentOwner } from '../policies/comments.js';
import { reportComment } from '../services/report-service.js';
import { decodeCursor, pageQuery } from '../models/pagination.js';
import { Router } from 'express';
import {
  newCommentSchema,
  idempotencyKeySchema,
  type CreateComment,
} from '../models/comments.js';
import { NotFoundError, ValidationError } from '../errors.js';
import type {
  BearRepository,
  CommentRepository,
  UserRepository,
} from '../repositories/interfaces.js';

const created = 201;
const noContent = 204;

export function createCommentRoutes(
  bears: BearRepository,
  comments: CommentRepository,
  users: UserRepository,
  options: {
    createComment?: CreateComment;
    events?: ReturnType<typeof createCommentEvents>;
  } = {}
): Router {
  const createComment: CreateComment =
    options.createComment ??
    (async (bearId, input, authorId) => ({
      comment: await comments.create(bearId, input, authorId),
      replayed: false,
    }));
  const events = options.events ?? createCommentEvents();
  const commentRoutes = Router();
  commentRoutes.param('id', (_request, _response, next, value: unknown) => {
    validate(bearSchema.shape.id, value);
    next();
  });
  commentRoutes.param(
    'commentId',
    (_request, _response, next, value: unknown) => {
      validate(commentSchema.shape.id, value);
      next();
    }
  );
  commentRoutes.get('/bears/:id/comments/stream', async (request, response) => {
    validate(emptyInput, request.query);
    const {
      params: { id },
    } = request;
    if ((await bears.findById(id)) === undefined)
      throw new NotFoundError('Bear not found.');
    streamComments(request, response, id, events);
  });

  commentRoutes.get('/bears/:id/comments', async (request, response) => {
    const {
      params: { id },
    } = request;
    if ((await bears.findById(id)) === undefined) {
      throw new NotFoundError('Bear not found.');
    }

    const query = pageQuery.safeParse(request.query);
    if (!query.success)
      throw new ValidationError(
        'Invalid pagination parameters.',
        query.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        }))
      );
    const {
      data: { limit, cursor },
    } = query;
    const page = await comments.listByBear(
      id,
      limit,
      cursor === undefined ? undefined : decodeCursor(cursor)
    );
    response.set('Cache-Control', 'private, no-cache');
    response.json(page);
  });

  commentRoutes.post('/bears/:id/comments', async (request, response) => {
    validate(emptyInput, request.query);
    const user = await requireUser(users, request.session.userId);
    const result = newCommentSchema.safeParse(request.body);
    if (!result.success) {
      throw new ValidationError(
        'Author or text is invalid.',
        result.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        }))
      );
    }

    const {
      params: { id },
    } = request;
    if ((await bears.findById(id)) === undefined) {
      throw new NotFoundError('Bear not found.');
    }

    const key = validate(idempotencyKeySchema, request.get('Idempotency-Key'));
    const { comment, replayed } = await createComment(
      id,
      result.data,
      user.id,
      key
    );
    if (!replayed) events.publish(id, 'comment.created', comment.id);

    response
      .status(created)
      .location(`/api/comments/${comment.id}`)
      .json(comment);
  });

  commentRoutes.get('/comments/:commentId', async (request, response) => {
    validate(emptyInput, request.query);
    const comment = await comments.findById(request.params.commentId);

    if (comment === undefined) {
      throw new NotFoundError('Comment not found.');
    }

    response.set('Cache-Control', 'private, no-cache');
    response.json(comment);
  });

  commentRoutes.post(
    '/comments/:commentId/report',
    async (request, response) => {
      validate(emptyInput, request.query);
      validate(emptyInput, request.body ?? {});
      const comment = await reportComment(comments, request.params.commentId);
      if (comment.hiddenAt !== null)
        events.publish(comment.bearId, 'comment.deleted', comment.id);
      response.json(comment);
    }
  );

  commentRoutes.delete('/comments/:commentId', async (request, response) => {
    validate(emptyInput, request.query);
    const user = await requireUser(users, request.session.userId);
    const comment = await comments.findById(request.params.commentId);
    if (comment === undefined) throw new NotFoundError('Comment not found.');
    requireCommentOwner(user, comment);
    const deleted = await comments.remove(request.params.commentId, user);
    if (!deleted) {
      throw new NotFoundError('Comment not found.');
    }

    events.publish(comment.bearId, 'comment.deleted', comment.id);
    response.status(noContent).end();
  });
  return commentRoutes;
}
