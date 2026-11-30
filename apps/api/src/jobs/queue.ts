import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { jobs } from '../db/schema.js';

export type Job = typeof jobs.$inferSelect;
const maxAttempts = 3;
const increment = 1;
const baseDelaySeconds = 1;
const leaseSeconds = 90;

const backoff = sql`now() + make_interval(secs => ${baseDelaySeconds} * power(2, ${jobs.attempts}))`;

export async function claimJob(): Promise<Job | undefined> {
  await db
    .update(jobs)
    .set({
      status: sql`CASE WHEN ${jobs.attempts} >= ${maxAttempts} THEN 'dead' ELSE 'queued' END`,
      lockedAt: null,
      runAt: backoff,
      lastError: 'Worker lease expired.',
    })
    .where(
      and(
        eq(jobs.status, 'running'),
        sql`${jobs.lockedAt} < now() - make_interval(secs => ${leaseSeconds})`
      )
    );

  const [job] = await db
    .update(jobs)
    .set({
      status: 'running',
      attempts: sql`${jobs.attempts} + ${increment}`,
      lockedAt: sql`now()`,
    })
    .where(
      sql`${jobs.id} = (
    SELECT id FROM jobs
    WHERE status = 'queued' AND run_at <= now() AND attempts < ${maxAttempts}
    ORDER BY run_at, id
    LIMIT 1 FOR UPDATE SKIP LOCKED
  )`
    )
    .returning();
  return job;
}

function ownsJob(job: Job): ReturnType<typeof and> {
  return and(
    eq(jobs.id, job.id),
    eq(jobs.status, 'running'),
    eq(jobs.attempts, job.attempts)
  );
}

export async function completeJob(job: Job): Promise<void> {
  await db
    .update(jobs)
    .set({ status: 'completed', lockedAt: null, lastError: null })
    .where(ownsJob(job));
}

export async function failJob(job: Job, error: unknown): Promise<void> {
  await db
    .update(jobs)
    .set({
      status: job.attempts >= maxAttempts ? 'dead' : 'queued',
      lockedAt: null,
      runAt: backoff,
      lastError: error instanceof Error ? error.message : 'Unknown job error',
    })
    .where(ownsJob(job));
}
