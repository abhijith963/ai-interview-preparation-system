import {
  ANSWER_SOURCES,
  AVAILABLE_INTERVIEW_MODES,
  DEFAULT_INTERVIEW_MODE,
  INTERVIEW_SESSION_STATES,
  INTERVIEW_LANGUAGES,
  DEFAULT_INTERVIEW_LANGUAGE,
  ROLE_PROFILES,
} from '@ai-interview/shared';
import { z } from 'zod';
import { PRACTICE_STYLES, ROUND_PACKS } from './hr-rounds.js';
import { quietObservationSchema } from './quiet-observation.contract.js';

const roleIds = ROLE_PROFILES.map(({ id }) => id);

export const createInterviewSchema = z.object({
  conversationEnabled: z.boolean().default(false),
  language: z.enum(INTERVIEW_LANGUAGES).default(DEFAULT_INTERVIEW_LANGUAGE),
  roundPack: z.enum(ROUND_PACKS).default('TECHNICAL'),
  practiceStyle: z.enum(PRACTICE_STYLES).default('NEUTRAL'),
  mediaConsent: z
    .object({
      camera: z.boolean().optional(),
      microphone: z.boolean().optional(),
    })
    .optional(),
  mode: z.enum(AVAILABLE_INTERVIEW_MODES).default(DEFAULT_INTERVIEW_MODE),
  roleId: z.enum(roleIds),
  useResume: z.boolean(),
});

export const createVideoInterviewSchema = z.object({
  mediaConsent: z
    .object({
      camera: z.boolean().optional(),
      microphone: z.boolean().optional(),
    })
    .optional(),
  mode: z.literal('VIDEO'),
  roleId: z.enum(roleIds),
  useResume: z.boolean(),
});

export const submitAnswerSchema = z.object({
  answerText: z.string().trim().min(1).max(10_000),
  durationMs: z.number().int().min(0).max(600_000).optional(),
  questionId: z.string().trim().min(1).max(80),
  source: z.enum(ANSWER_SOURCES).default('TYPED'),
  quietMetrics: quietObservationSchema.optional(),
  quietAnalysisConsent: z.boolean().optional(),
  videoMetrics: z.object({
    analysisVersion: z.enum(['frame-motion-v1', 'camera-observations-v1']),
    analysisDurationMs: z.number().int().min(0).max(180_000).optional(),
    motionLevel: z.number().finite().min(0).max(1).optional(),
    sampleCount: z.number().int().min(3).max(180).optional(),
    faceSampleCount: z.number().int().min(3).max(180).optional(),
    faceVisibleCount: z.number().int().min(0).max(180).optional(),
    headSampleCount: z.number().int().min(3).max(180).optional(),
    headTurnedCount: z.number().int().min(0).max(180).optional(),
    sustainedAwaySamples: z.number().int().min(0).max(180).optional(),
    lookingAwaySeconds: z.number().finite().min(0).max(180).optional(),
    shoulderSampleCount: z.number().int().min(3).max(180).optional(),
    shoulderMovement: z.number().finite().min(0).max(1).optional(),
  }).strict().superRefine((value, ctx) => {
    const invalid = (value.motionLevel === undefined) !== (value.sampleCount === undefined)
      || (value.motionLevel === undefined && value.faceSampleCount === undefined && value.shoulderSampleCount === undefined)
      || (value.analysisVersion === 'frame-motion-v1' && value.motionLevel === undefined)
      || (value.faceSampleCount === undefined) !== (value.faceVisibleCount === undefined)
      || (value.faceVisibleCount ?? 0) > (value.faceSampleCount ?? 0)
      || (value.headSampleCount === undefined) !== (value.headTurnedCount === undefined)
      || (value.headSampleCount === undefined) !== (value.sustainedAwaySamples === undefined)
      || (value.headSampleCount === undefined) !== (value.lookingAwaySeconds === undefined)
      || (value.headTurnedCount ?? 0) > (value.headSampleCount ?? 0)
      || (value.sustainedAwaySamples ?? 0) > (value.headTurnedCount ?? 0)
      || ((value.sustainedAwaySamples ?? 0) > 0 && value.sustainedAwaySamples < 3)
      || ((value.sustainedAwaySamples ?? 0) === 0 && (value.lookingAwaySeconds ?? 0) > 0)
      // Client durations are rounded to hundredths of a second.
      || (value.analysisDurationMs !== undefined && (value.lookingAwaySeconds ?? 0) > value.analysisDurationMs / 1000 + 0.01)
      || (value.shoulderSampleCount === undefined) !== (value.shoulderMovement === undefined)
      || (value.headSampleCount ?? 0) > (value.faceVisibleCount ?? 0)
      || (value.analysisVersion === 'frame-motion-v1' && (value.faceSampleCount !== undefined || value.headSampleCount !== undefined || value.shoulderSampleCount !== undefined));
    if (invalid) ctx.addIssue({ code: 'custom', message: 'Invalid camera observation counts.' });
  }).optional(),
  videoAnalysisConsent: z.boolean().optional(),
});

export const idempotencyKeySchema = z.string().trim().min(8).max(120);

export const conversationQuestionSchema = z.object({
  questionId: z.string().trim().min(1).max(80),
}).strict();

export const conversationTurnSchema = conversationQuestionSchema.extend({
  answerText: z.string().trim().min(1).max(2800),
  durationMs: submitAnswerSchema.shape.durationMs,
  source: submitAnswerSchema.shape.source,
  quietMetrics: submitAnswerSchema.shape.quietMetrics,
  quietAnalysisConsent: submitAnswerSchema.shape.quietAnalysisConsent,
  videoMetrics: submitAnswerSchema.shape.videoMetrics,
  videoAnalysisConsent: submitAnswerSchema.shape.videoAnalysisConsent,
}).strict();

export const endInterviewSchema = z.object({ endEarly: z.literal(true) });

export const interviewHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  roleId: z.enum(roleIds).optional(),
  status: z.enum(INTERVIEW_SESSION_STATES).optional(),
});

export const deleteInterviewSchema = z.object({
  confirmation: z.literal('DELETE'),
});
