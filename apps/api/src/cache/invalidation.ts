import { z } from '../config/zod.js';
import { commentEvents } from '../realtime/comment-events.js';
import { pool } from '../db/client.js';
import { onBearsChanged } from './bears-cache.js';

const failureExitCode = 1;
const hiddenPayload = z.strictObject({
  bearId: z.string(),
  commentId: z.uuid(),
});

// Seed and refresh run in different processes, so use PostgreSQL to signal changes.
export async function listenForDatabaseChanges(): Promise<void> {
  const connection = await pool.connect();
  connection.on('notification', (message) => {
    if (message.channel === 'bears_changed') onBearsChanged();
    if (message.channel === 'comment_hidden') {
      try {
        const { bearId, commentId } = hiddenPayload.parse(
          JSON.parse(message.payload ?? '')
        );
        commentEvents.publish(bearId, 'comment.deleted', commentId);
      } catch {
        process.stderr.write('Invalid comment_hidden notification.\n');
      }
    }
  });
  connection.on('error', (error) => {
    onBearsChanged();
    process.stderr.write(
      `Cache invalidation connection lost: ${error.message}\n`
    );
    // Restart rather than serving cached data without invalidation notifications.
    process.exit(failureExitCode);
  });
  await connection.query('LISTEN bears_changed; LISTEN comment_hidden');
}
