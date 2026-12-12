import { z } from 'zod';
import path from 'node:path';

const optionalAbsolutePath = z.preprocess(
  (value) => value === '' ? undefined : value,
  z.string().refine((value) => path.isAbsolute(value) && !value.includes('\0'), 'Must be an absolute path.').optional(),
);

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().max(65_535).default(4000),
  WEB_ORIGIN: z.url().refine((value) => {
    try { return new URL(value).origin === value; } catch { return false; }
  }, 'Must be an origin without a path or trailing slash.').default('http://localhost:5173'),
  MONGODB_URI: z
    .string()
    .min(1)
    .default('mongodb://127.0.0.1:27017/ai_interview_prep'),
  SESSION_SECRET: z.string().min(32),
  SESSION_NAME: z.string().min(1).default('ai_interview_sid'),
  SESSION_TTL_HOURS: z.coerce.number().positive().default(24),
  AI_PROVIDER_ENABLED: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
  GROQ_API_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().min(1).optional(),
  ),
  GROQ_MODEL: z.string().min(1).default('openai/gpt-oss-20b'),
  GROQ_TRANSCRIPTION_MODEL: z.string().min(1).default('whisper-large-v3-turbo'),
  GROQ_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  GROQ_MAX_RETRIES: z.coerce.number().int().min(0).max(1).default(1),
  LOCAL_SPEECH_EXECUTABLE: optionalAbsolutePath,
  LOCAL_SPEECH_LIBRARY_DIRECTORY: optionalAbsolutePath,
  MAX_AUDIO_SIZE_BYTES: z.coerce.number().int().positive().default(25_000_000),
  MAX_CONCURRENT_AUDIO_UPLOADS: z.coerce.number().int().min(1).max(64).default(4),
  MAX_RESUME_SIZE_BYTES: z.coerce.number().int().positive().default(5_242_880),
  RATE_LIMIT_AUTH_15M: z.coerce.number().int().min(1).max(100_000).default(30),
  RATE_LIMIT_PROVIDER_15M: z.coerce.number().int().min(1).max(100_000).default(240),
  RATE_LIMIT_PROVIDER_DAY: z.coerce.number().int().min(1).max(100_000).default(500),
  RATE_LIMIT_AUDIO_15M: z.coerce.number().int().min(1).max(100_000).default(60),
  RATE_LIMIT_LOCAL_SPEECH_15M: z.coerce.number().int().min(1).max(100_000).default(60),
  RATE_LIMIT_CREATE_HOUR: z.coerce.number().int().min(1).max(100_000).default(20),
  RATE_LIMIT_RESUME_HOUR: z.coerce.number().int().min(1).max(100_000).default(20),
}).superRefine((environment, context) => {
  if (environment.LOCAL_SPEECH_LIBRARY_DIRECTORY && !environment.LOCAL_SPEECH_EXECUTABLE) {
    context.addIssue({ code: 'custom', path: ['LOCAL_SPEECH_EXECUTABLE'], message: 'An executable is required when a local speech library directory is configured.' });
  }
  if (environment.NODE_ENV === 'production' && !environment.WEB_ORIGIN.startsWith('https://')) {
    context.addIssue({ code: 'custom', path: ['WEB_ORIGIN'], message: 'Production requires an HTTPS frontend origin.' });
  }
});

export const loadEnvironment = (source = process.env) => {
  const result = environmentSchema.safeParse(source);

  if (!result.success) {
    const message = result.error.issues
      .map(({ path, message: issueMessage }) => `${path.join('.')}: ${issueMessage}`)
      .join('; ');

    throw new Error(`Invalid environment configuration: ${message}`);
  }

  return Object.freeze(result.data);
};

export const rateLimitsFromEnvironment = (environment) => ({
  auth: { limit: environment.RATE_LIMIT_AUTH_15M },
  provider: { limit: environment.RATE_LIMIT_PROVIDER_15M },
  providerDay: { limit: environment.RATE_LIMIT_PROVIDER_DAY },
  audio: { limit: environment.RATE_LIMIT_AUDIO_15M },
  localSpeech: { limit: environment.RATE_LIMIT_LOCAL_SPEECH_15M },
  create: { limit: environment.RATE_LIMIT_CREATE_HOUR },
  resume: { limit: environment.RATE_LIMIT_RESUME_HOUR },
});
