import type { Request, Response } from 'express';
import { z } from '../config/zod.js';
import { validate } from '../middleware/validate.js';
import type { createCommentEvents } from './comment-events.js';

const maxLastIdLength = 100;
const heartbeatMs = 15_000;
const maxBufferedBytes = 1_048_576;
const lastIdSchema = z
  .string()
  .max(maxLastIdLength)
  .regex(/^[a-f0-9\-]+:\d+$/v)
  .optional();

export function streamComments(
  request: Request,
  response: Response,
  bearId: string,
  events: ReturnType<typeof createCommentEvents>
): void {
  const lastId = validate(lastIdSchema, request.get('Last-Event-ID'));
  response.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'private, no-cache, no-transform',
    'X-Accel-Buffering': 'no',
    Connection: 'keep-alive',
  });
  response.flushHeaders();

  function write(frame: string): void {
    if (response.destroyed) return;
    if (!response.write(frame) && response.writableLength > maxBufferedBytes)
      response.destroy();
  }

  write('retry: 3000\n\n');
  const unsubscribe = events.subscribe(bearId, lastId, (event) => {
    write(
      `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`
    );
  });
  const heartbeat = setInterval(() => {
    write(': heartbeat\n\n');
  }, heartbeatMs);
  const cleanup = (): void => {
    clearInterval(heartbeat);
    unsubscribe();
  };
  response.on('close', cleanup);
  if (response.destroyed) cleanup();
}
