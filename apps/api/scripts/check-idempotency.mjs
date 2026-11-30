import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { eq, and, sql } from 'drizzle-orm';
import { db, pool } from '../src/db/client.ts';
import { comments, idempotencyKeys, jobs } from '../src/db/schema.ts';
import { moderateComment } from '../src/jobs/moderate-comment.ts';

// Read command-line arguments or use default values.
const cookieFile = process.argv[2] ?? '/tmp/bears-cookies.txt';
const base = new URL(process.argv[3] ?? 'http://localhost:3000');

// Read the session cookie from the curl cookie jar.
const jar = await readFile(cookieFile, 'utf8');

const cookie = jar
  .split('\n')
  // Ignore empty lines and comments, but keep HttpOnly cookies.
  .filter(
    (line) =>
      line !== '' && (!line.startsWith('#') || line.startsWith('#HttpOnly_'))
  )
  // Remove the HttpOnly prefix and extract cookie fields.
  .map((line) => line.replace(/^#HttpOnly_/, '').split('\t'))
  // Select the session cookie matching the API hostname.
  .filter(
    (fields) =>
      fields[0]?.replace(/^\./, '') === base.hostname &&
      fields[5] === 'bears.sid'
  )
  // Convert the cookie into HTTP header format.
  .map((fields) => `${fields[5]}=${fields[6]}`)
  .join('; ');

// Ensure an authentication cookie is available.
assert.ok(cookie, 'No bears.sid cookie found. Log in with curl -c first.');

// Generate a unique idempotency key for this user intent.
const key = randomUUID();

// Use unique comment text containing spam to trigger moderation.
const body = {
  author: 'Demo',
  text: `spam idempotency demonstration ${key}`,
};

const url = new URL('/api/bears/u-arctos/comments', base);

// All requests use the same session and idempotency key.
const headers = {
  'Content-Type': 'application/json',
  Cookie: cookie,
  'Idempotency-Key': key,
};

try {
  // 1. Send 20 concurrent POST requests with the same key and body.
  const results = await Promise.all(
    Array.from({ length: 20 }, async () => {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });

      // Collect the response for comparison.
      return {
        status: response.status,
        location: response.headers.get('location'),
        body: await response.json(),
      };
    })
  );

  // Verify that all requests return the same successful response.
  const first = results[0];

  assert.equal(first.status, 201, 'Log in again if the session has expired.');

  for (const result of results) assert.deepEqual(result, first);

  // 2. Verify that exactly one comment exists in the database.
  const rows = await db
    .select()
    .from(comments)
    .where(
      and(
        eq(comments.text, body.text),
        eq(comments.authorId, first.body.authorId)
      )
    );

  assert.equal(rows.length, 1);

  // Verify that exactly one idempotency key was stored for this user.
  const savedKeys = await db
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.key, key),
        eq(idempotencyKeys.userId, first.body.authorId)
      )
    );

  assert.equal(savedKeys.length, 1);

  // Verify that duplicate requests did not enqueue duplicate jobs.
  const matchingJobs = await db
    .select()
    .from(jobs)
    .where(sql`${jobs.payload}->>'commentId' = ${first.body.id}`);

  assert.equal(matchingJobs.length, 1);

  console.log(
    '20 concurrent requests: identical 201 responses, exactly 1 comment, 1 key and 1 job.'
  );
  console.log(`Idempotency-Key: ${key}`);
  console.log(`Comment ID: ${first.body.id}`);

  // 3. Reuse the same idempotency key with a different request body.
  const mismatch = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...body, text: 'Different content' }),
  });

  // A different request fingerprint must result in HTTP 422.
  assert.equal(mismatch.status, 422);
  console.log('Same key with a different body: 422.');

  // 4. Wait for the worker to complete the moderation job.
  let job = matchingJobs[0];

  // Limit the waiting time to 15 seconds.
  const deadline = Date.now() + 15_000;

  while (job.status !== 'completed') {
    assert.ok(
      Date.now() < deadline,
      'Start the worker with WORKER_DELAY_MS=0 and repeat the demo.'
    );

    // Poll the database every 200 milliseconds.
    await new Promise((resolve) => setTimeout(resolve, 200));

    [job] = await db.select().from(jobs).where(eq(jobs.id, job.id));
  }

  // Read the comment state after successful moderation.
  const [before] = await db
    .select()
    .from(comments)
    .where(eq(comments.id, first.body.id));

  // Verify that the moderation job has hidden the spam comment.
  assert.ok(
    before.hiddenAt,
    'The moderation job should hide this spam demo comment.'
  );

  // 5. Execute the completed job handler twice to simulate duplicate delivery.
  await moderateComment(job);
  await moderateComment(job);

  // Read the comment again after repeated job execution.
  const [after] = await db
    .select()
    .from(comments)
    .where(eq(comments.id, first.body.id));

  // Verify that repeated execution has no additional effect.
  assert.deepEqual(after, before);

  // Verify that the job record itself also remains unchanged.
  const [unchangedJob] = await db
    .select()
    .from(jobs)
    .where(eq(jobs.id, job.id));

  assert.deepEqual(unchangedJob, job);

  // 6. Replay the original POST request after moderation.
  const replay = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  // Verify that the stored original response is returned,
  // even though the comment's database state has changed.
  assert.equal(replay.status, 201);
  assert.deepEqual(await replay.json(), first.body);

  console.log(
    'Completed moderation handler replayed twice: comment and job unchanged.'
  );
  console.log(
    'Replay after moderation still returns the original 201 response.'
  );
  console.log('Demo rows remain in the database for inspection.');
} finally {
  // Always close the database connection pool, even if a test fails.
  await pool.end();
}
