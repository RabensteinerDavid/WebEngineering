import { setTimeout as sleep } from 'node:timers/promises';
import { pool } from './db/client.js';
import { env } from './config/env.js';
import { claimJob, completeJob, failJob } from './jobs/queue.js';
import { moderateComment } from './jobs/moderate-comment.js';

const pollMs = 500;
const controller = new AbortController();
let timer: ReturnType<typeof setTimeout> | undefined = undefined;
let active = false;

function stopping(): boolean {
  return controller.signal.aborted;
}

function log(value: object): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

async function tick(): Promise<void> {
  active = true;
  try {
    const job = await claimJob();
    if (job === undefined || stopping()) return;
    log({ jobId: job.id, status: 'running', attempt: job.attempts });
    try {
      await sleep(env.WORKER_DELAY_MS, undefined, {
        signal: controller.signal,
      });
      await moderateComment(job);
      await completeJob(job);
      log({ jobId: job.id, status: 'completed' });
    } catch (error) {
      if (stopping()) return;
      await failJob(job, error);
      log({
        jobId: job.id,
        attempt: job.attempts,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  } catch (error) {
    log({
      error: error instanceof Error ? error.message : 'Worker database error',
    });
  } finally {
    active = false;
    if (stopping()) await pool.end();
    else
      timer = setTimeout(() => {
        void tick();
      }, pollMs);
  }
}

function stop(): void {
  if (stopping()) return;
  controller.abort();
  clearTimeout(timer);
  if (!active) void pool.end();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
process.stdout.write('Comment moderation worker started.\n');
void tick();
