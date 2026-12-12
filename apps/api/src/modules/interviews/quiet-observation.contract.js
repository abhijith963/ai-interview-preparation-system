import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';

// Client-reported experimental signal, not a validated speech-pause measure.
export const quietObservationSchema = z.object({
  version: z.literal('quiet-energy-prototype-v1'),
  analyzedMs: z.number().int().min(1000).max(180_000),
  quietMs: z.number().int().min(0).max(180_000),
  gapCount: z.number().int().min(0).max(450),
}).strict().superRefine((value, context) => {
  if (value.quietMs > value.analyzedMs || value.gapCount * 400 > value.quietMs || (value.gapCount === 0 && value.quietMs !== 0)) {
    context.addIssue({ code: 'custom', message: 'Invalid quiet-gap observation.' });
  }
});

export const validateQuietObservation = ({ observation, consent, source, durationMs, mode, microphoneConsent }) => {
  if (!observation) return null;
  if (consent !== true || source !== 'VOICE_TRANSCRIPT' || !['VOICE', 'VIDEO'].includes(mode) || !microphoneConsent || !Number.isInteger(durationMs) || durationMs <= 0) {
    throw new AppError(422, 'QUIET_ANALYSIS_NOT_ALLOWED', 'Quiet-gap observations require a recorded answer, microphone permission and separate analysis consent.');
  }
  const result = quietObservationSchema.safeParse(observation);
  if (!result.success || result.data.analyzedMs > durationMs + 2000) {
    throw new AppError(422, 'QUIET_ANALYSIS_INVALID', 'The quiet-gap observation is invalid for this recording.');
  }
  return { ...result.data, quietRatio: Number((result.data.quietMs / result.data.analyzedMs).toFixed(3)) };
};
