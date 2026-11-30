import { z } from './zod.js';

const httpUrl = z.url({ protocol: /^https?$/v });

const minimumSecretLength = 32;
const maxWorkerDelayMs = 60_000;
const noDelay = 0;
const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  SESSION_SECRET: z.string().min(minimumSecretLength),
  WORKER_DELAY_MS: z.coerce
    .number()
    .int()
    .min(noDelay)
    .max(maxWorkerDelayMs)
    .default(noDelay),
  BEARS_CACHE_ENABLED: z.stringbool().default(true),
  WIKIPEDIA_API_URL: httpUrl.default('https://en.wikipedia.org/w/api.php'),
  DATABASE_URL: z.url({ protocol: /^postgres(?:ql)?$/v }),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:4173')
    .transform((value) => value.split(',').map((origin) => origin.trim()))
    .pipe(z.array(httpUrl)),
});

export const env = envSchema.parse(process.env);
