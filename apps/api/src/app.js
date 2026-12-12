import cors from 'cors';
import express from 'express';
import helmet from 'helmet';

import { createSessionMiddleware } from './config/session.js';
import { createUnavailableAiGateway } from './modules/interviews/interview.ai.js';
import { errorHandler } from './middleware/error-handler.js';
import { notFound } from './middleware/not-found.js';
import { checkMutationOrigin } from './middleware/check-mutation-origin.js';
import { requestObservability } from './middleware/request-observability.js';
import { createApiRouter } from './routes/index.js';
import { createRateLimiter } from './modules/security/rate-limit.js';

export const createApp = ({
  aiGateway = createUnavailableAiGateway(),
  localSpeech,
  maximumAudioSizeBytes = 25_000_000,
  maximumConcurrentAudioUploads = 4,
  maximumResumeSizeBytes = 5_242_880,
  rateLimits,
  requestLogger,
  secureCookies = false,
  sessionName = 'ai_interview_sid',
  sessionSecret,
  sessionStore,
  sessionTtlHours = 24,
  webOrigin = 'http://localhost:5173',
}) => {
  if (!sessionSecret || sessionSecret.length < 32) {
    throw new Error('A session secret of at least 32 characters is required.');
  }

  const app = express();

  app.disable('x-powered-by');
  if (secureCookies) app.set('trust proxy', 1);
  app.locals.secureCookies = secureCookies;
  app.locals.sessionName = sessionName;
  app.locals.rateLimiter = createRateLimiter({ secret: sessionSecret, ...(rateLimits ? { limits: rateLimits } : {}) });
  if (requestLogger) app.use(requestObservability(requestLogger));
  app.use(helmet());
  app.use(
    cors({
      credentials: true,
      origin: webOrigin,
    }),
  );
  app.use(checkMutationOrigin({ webOrigin, requireOrigin: secureCookies }));
  app.use(express.json({ limit: '1mb' }));
  app.use(
    createSessionMiddleware({
      name: sessionName,
      secret: sessionSecret,
      secureCookies,
      store: sessionStore,
      ttlHours: sessionTtlHours,
    }),
  );

  // Interview, account and résumé responses can contain private material.
  app.use('/api/v1', (_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });

  app.use(
    '/api/v1',
    createApiRouter({ aiGateway, localSpeech, maximumAudioSizeBytes, maximumConcurrentAudioUploads, maximumResumeSizeBytes }),
  );
  app.use(notFound);
  app.use(errorHandler);

  return app;
};
