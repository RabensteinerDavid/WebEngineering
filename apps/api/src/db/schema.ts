import type { Comment } from '../models/comments.js';
import {
  check,
  index,
  integer,
  json,
  jsonb,
  varchar,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const timestampPrecision = 6;
const initialReportCount = 0;
const initialAttempts = 0;
const maxIdempotencyKeyLength = 64;

export const bears = pgTable('bears', {
  id: text().primaryKey(),
  name: text().notNull(),
  binomial: text().notNull().unique(),
  image: text('image_url').notNull(),
  range: text().notNull(),
  position: integer().notNull(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: text({ enum: ['user', 'moderator'] })
    .notNull()
    .default('user'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const comments = pgTable(
  'comments',
  {
    id: uuid().primaryKey().defaultRandom(),
    bearId: text('bear_id')
      .notNull()
      .references(() => bears.id, { onDelete: 'cascade' }),
    reportCount: integer('report_count').notNull().default(initialReportCount),
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    authorId: uuid('author_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    author: text().notNull(),
    text: text().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('comments_bear_created_idx').on(
      table.bearId,
      table.createdAt,
      table.id
    ),
    check('report_count_nonnegative', sql`${table.reportCount} >= 0`),
    check('author_length', sql`char_length(${table.author}) between 1 and 80`),
    check('text_length', sql`char_length(${table.text}) between 1 and 2000`),
  ]
);

export const sessions = pgTable(
  'sessions',
  {
    sid: varchar().primaryKey(),
    sess: json().notNull(),
    expire: timestamp({ precision: timestampPrecision }).notNull(),
  },
  (table) => [index('sessions_expire_idx').on(table.expire)]
);

export const jobs = pgTable(
  'jobs',
  {
    id: uuid().primaryKey().defaultRandom(),
    type: text().notNull(),
    payload: jsonb().$type<unknown>().notNull(),
    status: text({ enum: ['queued', 'running', 'completed', 'dead'] })
      .notNull()
      .default('queued'),
    attempts: integer().notNull().default(initialAttempts),
    runAt: timestamp('run_at', { withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    lastError: text('last_error'),
  },
  (table) => [
    index('jobs_status_run_at_idx').on(table.status, table.runAt),
    check(
      'jobs_status_valid',
      sql`${table.status} IN ('queued', 'running', 'completed', 'dead')`
    ),
    check('jobs_attempts_valid', sql`${table.attempts} BETWEEN 0 AND 3`),
  ]
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: varchar({ length: maxIdempotencyKeyLength }).notNull(),
    fingerprint: text().notNull(),
    response: jsonb().$type<Comment>(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.key] })]
);
