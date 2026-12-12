import { Router } from 'express';
import multer from 'multer';

import { AppError } from '../../lib/app-error.js';
import { requireAuth } from '../../middleware/require-auth.js';
import {
  conversationQuestionSchema,
  conversationTurnSchema,
  createInterviewSchema,
  deleteInterviewSchema,
  endInterviewSchema,
  idempotencyKeySchema,
  interviewHistoryQuerySchema,
  submitAnswerSchema,
} from './interview.http-schemas.js';
import { validateInterviewAudioFile } from './interview-audio.js';
import { createAudioUploadGuard, releaseAudioUpload } from './audio-upload-guard.js';
import { createInterviewService } from './interview.service.js';
import { rateLimit } from '../security/rate-limit.js';

const parse = (schema, value) => {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Please check the submitted fields.', {
      fields: result.error.flatten().fieldErrors,
    });
  }
  return result.data;
};

export const createInterviewRouter = ({
  aiGateway,
  localSpeech,
  maximumAudioSizeBytes = 25_000_000,
  maximumConcurrentAudioUploads = 4,
}) => {
  const router = Router();
  const upload = multer({
    limits: { fileSize: maximumAudioSizeBytes, files: 1 },
    storage: multer.memoryStorage(),
  });
  const service = createInterviewService({ aiGateway, localSpeech });
  const guardedAudioUpload = createAudioUploadGuard({ upload: upload.single('audio'), maximumConcurrent: maximumConcurrentAudioUploads });
  const aiGuards = [rateLimit('providerDay', 'user'), rateLimit('provider', 'user')];
  router.use(requireAuth);

  router.post('/', rateLimit('create', 'user'), ...aiGuards, async (request, response) => {
    const input = parse(createInterviewSchema, request.body);
    const data = await service.createInterview({ ...input, user: request.auth.user });
    response.status(201).json({ data });
  });

  router.get('/', async (request, response) => {
    const input = parse(interviewHistoryQuerySchema, request.query);
    const data = await service.listInterviews({
      ...input,
      userId: request.auth.user._id,
    });
    response.status(200).json({ data });
  });

  router.get('/capabilities', async (_request, response) => {
    response.set('Cache-Control', 'no-store').status(200).json({ data: { textConversation: true, recordedConversation: true, conversationTurnStream: true, roundPacks: true, transcriptionDiagnostics: true, languages: ['en', 'hi'], analyticsLanguages: ['en', 'hi'] } });
  });

  router.get('/:interviewId', async (request, response) => {
    const data = await service.getInterview({
      interviewId: request.params.interviewId,
      userId: request.auth.user._id,
    });
    response.status(200).json({ data });
  });

  router.post(
    '/:interviewId/transcriptions',
    rateLimit('audio', 'user'),
    ...aiGuards,
    guardedAudioUpload,
    async (request, response) => {
      try {
        const diagnosticsValue = request.body?.includeDiagnostics;
        if (diagnosticsValue !== undefined && diagnosticsValue !== 'true') {
          throw new AppError(422, 'VALIDATION_ERROR', 'Please check the transcription options.');
        }
        const file = validateInterviewAudioFile(request.file);
        const data = await service.transcribeAnswer({
          file,
          includeDiagnostics: diagnosticsValue === 'true',
          interviewId: request.params.interviewId,
          userId: request.auth.user._id,
        });
        response.status(200).json({ data });
      } finally { releaseAudioUpload(request); }
    },
  );

  const questionAudio = (engine) => async (request, response) => {
    const { questionId, part, followUpIndex } = request.body ?? {};
    if (typeof questionId !== 'string' || questionId.length > 80 || !Number.isInteger(part) || part < 0 || part > 10 || (followUpIndex !== undefined && (!Number.isInteger(followUpIndex) || followUpIndex < 0 || followUpIndex > 1))) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Please check the requested question audio.');
    }
    const data = await service.getQuestionAudio({ interviewId: request.params.interviewId, userId: request.auth.user._id, questionId, part, followUpIndex, engine });
    response.set('Cache-Control', 'no-store').status(200).json({ data });
  };
  router.post('/:interviewId/question-audio', ...aiGuards, questionAudio('provider'));
  router.post('/:interviewId/question-audio-local', rateLimit('localSpeech', 'user'), questionAudio('local'));

  router.post('/:interviewId/answers', ...aiGuards, async (request, response) => {
    const input = parse(submitAnswerSchema, request.body);
    const idempotencyKey = parse(
      idempotencyKeySchema,
      request.get('Idempotency-Key'),
    );
    const data = await service.submitAnswer({
      ...input,
      idempotencyKey,
      interviewId: request.params.interviewId,
      userId: request.auth.user._id,
    });
    response.status(200).json({ data });
  });

  // Only explicitly enabled conversational sessions can use these routes.
  router.get('/:interviewId/conversation', async (request, response) => {
    const input = parse(conversationQuestionSchema, request.query);
    const data = await service.getConversationState({ ...input, interviewId: request.params.interviewId, userId: request.auth.user._id });
    response.set('Cache-Control', 'no-store').status(200).json({ data });
  });

  router.post('/:interviewId/conversation/turns', ...aiGuards, async (request, response) => {
    const input = parse(conversationTurnSchema, request.body);
    const idempotencyKey = parse(idempotencyKeySchema, request.get('Idempotency-Key'));
    const data = await service.processConversationTurn({ ...input, idempotencyKey, interviewId: request.params.interviewId, userId: request.auth.user._id });
    response.set('Cache-Control', 'no-store').status(200).json({ data });
  });

  // Optional SSE transport for the same durable, idempotent turn operation.
  // A disconnect does not cancel accepted work; clients recover via GET state.
  router.post('/:interviewId/conversation/turns/stream', ...aiGuards, async (request, response) => {
    const input = parse(conversationTurnSchema, request.body);
    const idempotencyKey = parse(idempotencyKeySchema, request.get('Idempotency-Key'));
    response.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    response.flushHeaders();
    const send = (event, data) => {
      if (!response.destroyed && !response.writableEnded) response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    // This is not an acknowledgement that the answer has been saved.
    send('processing', { message: 'Processing answer.' });
    try {
      const data = await service.processConversationTurn({ ...input, idempotencyKey, interviewId: request.params.interviewId, userId: request.auth.user._id });
      send('result', { data });
    } catch (error) {
      const safe = error instanceof AppError;
      send('error', { error: { code: safe ? error.code : 'INTERNAL_SERVER_ERROR', message: safe ? error.message : 'An unexpected error occurred.', ...(safe && error.details ? { details: error.details } : {}) } });
    } finally {
      if (!response.destroyed && !response.writableEnded) response.end();
    }
  });

  router.post('/:interviewId/conversation/commit', ...aiGuards, async (request, response) => {
    const input = parse(conversationQuestionSchema, request.body);
    const data = await service.commitConversationTurn({ ...input, interviewId: request.params.interviewId, userId: request.auth.user._id });
    response.set('Cache-Control', 'no-store').status(200).json({ data });
  });

  router.post('/:interviewId/retry', ...aiGuards, async (request, response) => {
    const data = await service.retryInterview({
      interviewId: request.params.interviewId,
      userId: request.auth.user._id,
    });
    response.status(200).json({ data });
  });

  router.post('/:interviewId/complete', async (request, response) => {
    parse(endInterviewSchema, request.body);
    const report = await service.endInterviewEarly({
      interviewId: request.params.interviewId,
      userId: request.auth.user._id,
    });
    response.status(200).json({ data: { report } });
  });

  router.get('/:interviewId/report', async (request, response) => {
    const report = await service.getReport({
      interviewId: request.params.interviewId,
      userId: request.auth.user._id,
    });
    response.status(200).json({ data: { report } });
  });

  router.delete('/:interviewId', async (request, response) => {
    parse(deleteInterviewSchema, request.body);
    const data = await service.deleteInterview({
      interviewId: request.params.interviewId,
      userId: request.auth.user._id,
    });
    response.status(200).json({ data });
  });

  return router;
};
