import { DEFAULT_INTERVIEW_LANGUAGE, INTERVIEW_LANGUAGES, ROLE_PROFILES } from '@ai-interview/shared';
import { Router } from 'express';
import { z } from 'zod';

import { AppError } from '../../lib/app-error.js';
import { requireAuth } from '../../middleware/require-auth.js';
import {
  getCompetencyAnalytics,
  getDashboardAnalytics,
  getReadinessAnalytics,
  getWeakTopicAnalytics,
} from './analytics.service.js';

const roleQuerySchema = z.object({
  roleId: z.enum(ROLE_PROFILES.map(({ id }) => id)),
  language: z.enum(INTERVIEW_LANGUAGES).default(DEFAULT_INTERVIEW_LANGUAGE),
});

const parseQuery = (request) => {
  const result = roleQuerySchema.safeParse(request.query);
  if (!result.success) {
    const languageInvalid = Boolean(result.error.flatten().fieldErrors.language);
    throw new AppError(422, languageInvalid ? 'LANGUAGE_INVALID' : 'ROLE_INVALID', languageInvalid ? 'Select a supported interview language.' : 'Select one of the approved roles.', {
      fields: result.error.flatten().fieldErrors,
    });
  }
  return result.data;
};

export const analyticsRouter = Router();

analyticsRouter.get('/competencies', requireAuth, async (request, response) => {
  const data = await getCompetencyAnalytics({
    ...parseQuery(request),
    userId: request.auth.user._id,
  });
  response.status(200).json({ data });
});

analyticsRouter.get('/weak-topics', requireAuth, async (request, response) => {
  const data = await getWeakTopicAnalytics({
    ...parseQuery(request),
    userId: request.auth.user._id,
  });
  response.status(200).json({ data });
});

analyticsRouter.get('/readiness', requireAuth, async (request, response) => {
  const data = await getReadinessAnalytics({
    ...parseQuery(request),
    userId: request.auth.user._id,
  });
  response.status(200).json({ data });
});

analyticsRouter.get('/dashboard', requireAuth, async (request, response) => {
  const data = await getDashboardAnalytics({
    ...parseQuery(request),
    userId: request.auth.user._id,
  });
  response.status(200).json({ data });
});
