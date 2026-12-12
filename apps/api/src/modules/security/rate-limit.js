import { createHmac } from 'node:crypto';

import { AppError } from '../../lib/app-error.js';
import { RateLimitBucket } from './rate-limit.model.js';

export const DEFAULT_RATE_LIMITS = Object.freeze({
  auth: Object.freeze({ limit: 30, windowMs: 15 * 60_000 }),
  provider: Object.freeze({ limit: 240, windowMs: 15 * 60_000 }),
  providerDay: Object.freeze({ limit: 500, windowMs: 24 * 60 * 60_000 }),
  audio: Object.freeze({ limit: 60, windowMs: 15 * 60_000 }),
  localSpeech: Object.freeze({ limit: 60, windowMs: 15 * 60_000 }),
  create: Object.freeze({ limit: 20, windowMs: 60 * 60_000 }),
  resume: Object.freeze({ limit: 20, windowMs: 60 * 60_000 }),
});

export const createRateLimiter = ({ secret, limits = DEFAULT_RATE_LIMITS, now = () => Date.now() }) => {
  const hash = (value) => createHmac('sha256', secret).update(value).digest('hex');
  const subjectHash = (kind, value) => hash(`${kind}:${value}`);
  const policies = Object.fromEntries(Object.entries(DEFAULT_RATE_LIMITS).map(([scope, fallback]) => {
    const policy = { ...fallback, ...limits[scope] };
    if (!Number.isSafeInteger(policy.limit) || policy.limit < 1 || !Number.isSafeInteger(policy.windowMs) || policy.windowMs < 1000) throw new Error(`Invalid ${scope} rate limit.`);
    return [scope, policy];
  }));

  const consume = async ({ scope, kind, subject }) => {
    const policy = policies[scope];
    if (!policy || !subject || !['ip', 'user'].includes(kind)) throw new Error('Invalid rate-limit request.');
    const time = now();
    const windowStart = Math.floor(time / policy.windowMs) * policy.windowMs;
    const expiresAt = new Date(windowStart + policy.windowMs);
    const subjectKey = subjectHash(kind, String(subject));
    const id = hash(`${scope}:${subjectKey}:${windowStart}`);
    const update = { $inc: { count: 1 }, $setOnInsert: { subjectHash: subjectKey, expiresAt } };
    let bucket;
    try {
      bucket = await RateLimitBucket.findOneAndUpdate({ _id: id }, update, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
    } catch (error) {
      if (error.code !== 11000) throw error;
      bucket = await RateLimitBucket.findOneAndUpdate({ _id: id }, { $inc: { count: 1 } }, { returnDocument: 'after' });
    }
    if (!bucket) throw new Error('Rate-limit bucket unavailable.');
    return { allowed: bucket.count <= policy.limit, limit: policy.limit, remaining: Math.max(0, policy.limit - bucket.count), retryAfterSeconds: Math.max(1, Math.ceil((expiresAt.getTime() - time) / 1000)) };
  };

  return Object.freeze({
    consume,
    async removeUser(userId) { await RateLimitBucket.deleteMany({ subjectHash: subjectHash('user', String(userId)) }); },
  });
};

export const rateLimit = (scope, kind) => async (request, response, next) => {
  try {
    const subject = kind === 'user' ? request.auth?.user?._id : request.ip;
    const result = await request.app.locals.rateLimiter.consume({ scope, kind, subject });
    response.set('RateLimit-Limit', String(result.limit));
    response.set('RateLimit-Remaining', String(result.remaining));
    if (!result.allowed) {
      response.set('Retry-After', String(result.retryAfterSeconds));
      return next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait before trying again.', { retryAfterSeconds: result.retryAfterSeconds }));
    }
    return next();
  } catch {
    return next(new AppError(503, 'RATE_LIMIT_UNAVAILABLE', 'The request cannot be safely processed right now. Please retry.'));
  }
};
