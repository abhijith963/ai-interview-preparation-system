import {
  ADAPTIVE_CONFIG,
  DEFAULT_INTERVIEW_MODE,
  DEFAULT_INTERVIEW_LANGUAGE,
  INTERVIEW_LANGUAGES,
  SCORING_CONFIG,
  computeVoiceMetrics,
} from '@ai-interview/shared';
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';

import { AppError } from '../../lib/app-error.js';
import { recomputeRoleAnalytics } from '../analytics/analytics.service.js';
import { Resume } from '../resumes/resume.model.js';
import {
  calculateAnswerScore,
  calculatePerformanceSignal,
  calculateSessionResult,
  determineNextDifficulty,
} from './interview.calculations.js';
import {
  toAnswerResult,
  toInterviewReport,
  toSessionView,
} from './interview.dto.js';
import { InterviewSession } from './interview.model.js';
import { InterviewConversation } from './interview-conversation.model.js';
import { beginConversationTurn, completeConversationTurn, failConversationTurn } from './interview-conversation.store.js';
import { conversationTurnSchema } from './interview.http-schemas.js';
import { decideInterviewerTurn } from './interviewer-turn.js';
import { validateStarEvaluation } from './hr-star.contract.js';
import { PRACTICE_STYLES, ROUND_PACKS, roundForPosition, selectHrQuestion } from './hr-rounds.js';
import { validateQuietObservation } from './quiet-observation.contract.js';
import { conversationVideoItems, summarizeVideoMetrics } from './video-metrics.js';
import {
  buildConfirmedResumeClaims,
  buildQuestionContext,
  getRoleProfile,
  selectQuestionTarget,
  validateEvaluation,
  validateGeneratedQuestion,
} from './interview.policy.js';

const notFound = () =>
  new AppError(404, 'INTERVIEW_NOT_FOUND', 'The interview session was not found.');

const splitQuestionForSpeech = (text) => {
  const chunks = [];
  let remaining = text.trim();
  while (remaining.length > 190) {
    const boundary = remaining.lastIndexOf(' ', 190);
    const cut = boundary > 0 ? boundary : 190;
    chunks.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut).trimStart();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
};

const getOwnedInterview = async (interviewId, userId) => {
  if (!mongoose.isValidObjectId(interviewId)) throw notFound();
  const interview = await InterviewSession.findOne({ _id: interviewId, userId });
  if (!interview) throw notFound();
  return interview;
};

const toHistoryItem = (interview) => ({
  answeredCount: interview.items.filter(({ evaluation, starEvaluation }) => evaluation || starEvaluation).length,
  canOpenResult: ['COMPLETED', 'ENDED_EARLY'].includes(interview.status),
  completedAt: interview.completedAt,
  createdAt: interview.createdAt,
  endedEarlyAt: interview.endedEarlyAt,
  id: interview._id.toString(),
  language: interview.language ?? DEFAULT_INTERVIEW_LANGUAGE,
  mode: interview.mode ?? 'TEXT',
  questionCount: interview.questionCount,
  roundPack: interview.roundPack ?? 'TECHNICAL',
  role: {
    domain: interview.roleDomain,
    id: interview.roleId,
    label: interview.roleLabel,
  },
  score: interview.result?.overallSessionScore ?? null,
  startedAt: interview.startedAt,
  status: interview.status,
  updatedAt: interview.updatedAt,
});

const toConversationReportTurns = (conversation, language = DEFAULT_INTERVIEW_LANGUAGE) => conversation.turns.map((turn, index) => ({
  answerText: turn.answerText,
  interviewerQuestion: index === 0 ? null : conversation.turns[index - 1].interviewerText,
  source: turn.media?.source ?? 'TYPED',
  durationMs: turn.media?.durationMs ?? null,
  videoMetrics: turn.media?.videoAnalysisConsent === true ? turn.media.videoMetrics ?? null : null,
  voiceMetrics: turn.media?.source === 'VOICE_TRANSCRIPT' && turn.media.durationMs > 0
    ? { ...computeVoiceMetrics({ durationMs: turn.media.durationMs, transcript: turn.answerText, language }), ...(turn.media.quietMetrics && turn.media.quietAnalysisConsent === true ? { quietGap: { ...turn.media.quietMetrics, consentedAt: turn.completedAt } } : {}) }
    : null,
}));

const recommendedRetryAt = (error, now = Date.now()) => {
  const seconds = error?.retryAfterSeconds;
  return error?.code === 'AI_RATE_LIMITED' && Number.isInteger(seconds) && seconds >= 1 && seconds <= 604800 ? new Date(now + seconds * 1000) : null;
};
const rateLimitGuidance = (error, now = Date.now()) => {
  const retryAt = recommendedRetryAt(error, now);
  if (!retryAt) return 'Wait before retrying.';
  const time = retryAt.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
  return `The provider suggests retrying after ${time}; availability is not guaranteed.`;
};

const safeOperationError = (error, interviewId) => {
  const code = error.code ?? 'AI_PROVIDER_FAILED';
  const status = code === 'AI_OUTPUT_INVALID' ? 502 : 503;
  return new AppError(
    status,
    code,
    code === 'AI_RATE_LIMITED'
      ? `The AI provider has reached a usage limit. ${rateLimitGuidance(error)}`
      : code === 'AI_PROVIDER_DISABLED'
      ? 'AI provider calls are disabled by the server operator. Existing interview data remains available.'
      : code === 'AI_OUTPUT_INVALID'
      ? 'The AI response could not be validated. Retry this interview step.'
      : 'The AI interview service is temporarily unavailable. Retry this interview step.',
    { interviewId: interviewId.toString(), retryable: true },
  );
};

const operationReplaced = () => new AppError(409, 'INTERVIEW_OPERATION_REPLACED', 'This interview step was replaced by a newer attempt. Refresh its status.');
const fenceOperation = (interview) => { interview.$where = { operationToken: interview.operationToken ?? null }; };
const saveOperation = async (interview) => {
  try { await interview.save(); } catch (error) {
    if (['DocumentNotFoundError', 'VersionError'].includes(error.name)) throw operationReplaced();
    throw error;
  }
};
const STALE_OPERATION_MS = 10 * 60_000;

const safeTranscriptionError = (error) => {
  if (error.code === 'AI_OUTPUT_INVALID') {
    return new AppError(
      422,
      'NO_SPEECH_DETECTED',
      'No clear speech was detected. Retry the recording or type your answer instead.',
    );
  }
  return new AppError(
    503,
    error.code ?? 'AI_PROVIDER_FAILED',
    error.code === 'AI_RATE_LIMITED'
      ? `The AI provider has reached a usage limit. ${rateLimitGuidance(error)} You can type your answer instead.`
      : error.code === 'AI_PROVIDER_DISABLED'
      ? 'Transcription is disabled by the server operator. You can type your answer instead.'
      : 'Transcription is temporarily unavailable. Retry or type your answer instead.',
    { retryable: true },
  );
};

const markError = async (interview, { error, failedOperation, resumeState }) => {
  interview.status = 'ERROR';
  interview.error = {
    code: error.code ?? 'AI_PROVIDER_FAILED',
    failedOperation,
    message:
      failedOperation === 'GENERATE_QUESTION'
        ? `Question generation did not complete. Your existing interview data is safe.${error.code === 'AI_RATE_LIMITED' ? ` The AI provider has reached a usage limit. ${rateLimitGuidance(error)}` : ''}`
        : `Answer evaluation did not complete. Your answer is saved without a score.${error.code === 'AI_RATE_LIMITED' ? ` The AI provider has reached a usage limit. ${rateLimitGuidance(error)}` : ''}`,
    occurredAt: new Date(),
    resumeState,
  };
  await saveOperation(interview);
  throw safeOperationError(error, interview._id);
};

const runPolicyValidatedOperation = async ({ operation, validate }) => {
  let lastValidationError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const output = await operation();
    try {
      return validate(output);
    } catch (error) {
      if (error.code !== 'AI_OUTPUT_INVALID') throw error;
      lastValidationError = error;
    }
  }
  throw lastValidationError;
};

const findDuplicateSubmission = (interview, { idempotencyKey, questionId }) => {
  const reusedKey = interview.items.find(
    (item) => item.answer?.idempotencyKey === idempotencyKey,
  );
  if (reusedKey && reusedKey._id.toString() !== questionId) {
    throw new AppError(
      409,
      'IDEMPOTENCY_KEY_REUSED',
      'Use a new submission key for each question.',
    );
  }
  return interview.items.find(
    (item) =>
      item._id.toString() === questionId &&
      item.answer?.idempotencyKey === idempotencyKey,
  );
};

export const createInterviewService = ({ aiGateway, localSpeech }) => {
  const generateQuestion = async (interview) => {
    fenceOperation(interview);
    try {
      const position = interview.items.length + 1;
      const roundType = roundForPosition(interview.roundPack ?? 'TECHNICAL', position);
      if (roundType !== 'TECHNICAL') {
        const selected = selectHrQuestion({ pack: interview.roundPack, position, previousItems: interview.items, practiceStyle: interview.practiceStyle, language: interview.language });
        interview.items.push({ position, roundType, questionText: selected.questionText, questionType: 'BEHAVIORAL', difficulty: interview.currentDifficulty, primaryCategoryId: 'behavioral-practice', primarySkillId: roundType.toLowerCase().replaceAll('_', '-'), secondarySkillIds: [], rubric: { expectedConcepts: [], acceptableAlternatives: [], commonMistakes: [] }, resumeClaim: null });
        interview.currentQuestionIndex = interview.items.length - 1;
        interview.status = 'AWAITING_ANSWER';
        interview.error = null;
        await saveOperation(interview);
        return interview;
      }
      const role = getRoleProfile(interview.roleId);
      const target = selectQuestionTarget({ interview, role });
      const context = buildQuestionContext({ interview, role, target });
      const question = await runPolicyValidatedOperation({
        operation: () => aiGateway.generateQuestion(context),
        validate: (output) => validateGeneratedQuestion({ context, output }),
      });
      interview.items.push({
        ...question,
        roundType,
        position: context.position,
        resumeClaim: target.resumeClaim
          ? {
              claimId: target.resumeClaim.claimId,
              section: target.resumeClaim.section,
              text: target.resumeClaim.text,
            }
          : null,
      });
      interview.currentQuestionIndex = interview.items.length - 1;
      interview.status = 'AWAITING_ANSWER';
      interview.error = null;
      await saveOperation(interview);
      return interview;
    } catch (error) {
      if (error.code === 'INTERVIEW_OPERATION_REPLACED') throw error;
      return markError(interview, {
        error,
        failedOperation: 'GENERATE_QUESTION',
        resumeState: 'GENERATING_QUESTION',
      });
    }
  };

  const advanceInterview = async (interview, item) => {
    const finishedCount = interview.items.filter(({ evaluation, starEvaluation }) => evaluation || starEvaluation).length;
    if (finishedCount === interview.questionCount) {
      interview.result = calculateSessionResult(interview.items, { isComplete: true });
      interview.status = 'COMPLETED';
      interview.completedAt = new Date();
      interview.error = null;
      await saveOperation(interview);
      if ((interview.roundPack ?? 'TECHNICAL') === 'TECHNICAL' && (interview.language ?? DEFAULT_INTERVIEW_LANGUAGE) === 'en') {
        await recomputeRoleAnalytics({ roleId: interview.roleId, userId: interview.userId });
      }
      return { interview, item };
    }
    interview.status = 'GENERATING_QUESTION';
    interview.error = null;
    await saveOperation(interview);
    await generateQuestion(interview);
    return { interview, item };
  };

  const evaluateCurrentAnswer = async (interview) => {
    fenceOperation(interview);
    const item = interview.items[interview.currentQuestionIndex];
    const role = getRoleProfile(interview.roleId);
    const conversation = interview.conversationEnabled
      ? await InterviewConversation.findOne({ interviewId: interview._id, questionId: item._id, userId: interview.userId, status: 'READY_TO_COMMIT' })
      : null;
    if (item.questionType === 'BEHAVIORAL') {
      const answerText = conversation ? conversation.turns.map((turn) => turn.answerText).join('\n') : item.answer.text;
      let star;
      try {
        const context = { answerText, questionText: item.questionText, roundType: item.roundType, language: interview.language ?? DEFAULT_INTERVIEW_LANGUAGE };
        star = await runPolicyValidatedOperation({ operation: () => aiGateway.evaluateStarAnswer(context), validate: (output) => validateStarEvaluation({ output, answerText, language: context.language }) });
      } catch (error) {
        return markError(interview, { error, failedOperation: 'EVALUATE_ANSWER', resumeState: 'EVALUATING_ANSWER' });
      }
      item.starEvaluation = { ...star, evaluatedAt: new Date(), promptVersion: aiGateway.promptVersions.starEvaluation, providerModel: aiGateway.model };
      return advanceInterview(interview, item);
    }
    const context = {
      answerText: item.answer.text,
      language: interview.language ?? DEFAULT_INTERVIEW_LANGUAGE,
      ...(conversation ? {
        conversationTurns: conversation.turns.map((turn, index) => ({
          candidateAnswer: turn.answerText,
          interviewerQuestion: index === 0 ? item.questionText : conversation.turns[index - 1].interviewerText,
        })),
      } : {}),
      question: {
        difficulty: item.difficulty,
        primaryCategoryId: item.primaryCategoryId,
        primarySkillId: item.primarySkillId,
        questionText: item.questionText,
        questionType: item.questionType,
        resumeClaim: item.resumeClaim,
        rubric: item.rubric,
        secondarySkillIds: item.secondarySkillIds,
      },
      role: {
        domain: role.domain,
        id: role.id,
        label: role.label,
      },
    };

    let validatedEvaluation;
    try {
      validatedEvaluation = await runPolicyValidatedOperation({
        operation: () => aiGateway.evaluateAnswer(context),
        validate: (output) => validateEvaluation({ context, output }),
      });
    } catch (error) {
      return markError(interview, {
        error,
        failedOperation: 'EVALUATE_ANSWER',
        resumeState: 'EVALUATING_ANSWER',
      });
    }

    const answerScore = calculateAnswerScore(validatedEvaluation.dimensionScores);
    const performanceSignal = calculatePerformanceSignal({
      answerScore,
      technicalAccuracy: validatedEvaluation.dimensionScores.technicalAccuracy,
    });
    item.evaluation = {
      ...validatedEvaluation,
      answerScore,
      evaluatedAt: new Date(),
      performanceSignal,
      promptVersion: aiGateway.promptVersions.evaluation,
      providerModel: aiGateway.model,
    };
    const evaluatedItems = interview.items.filter(({ evaluation }) => evaluation);
    const transition = determineNextDifficulty({
      currentDifficulty: item.difficulty,
      evaluatedItems,
      primarySkillId: item.primarySkillId,
    });
    item.difficultyTransition = transition;
    interview.currentDifficulty = transition.to;

    return advanceInterview(interview, item);
  };

  const conversationCommitToken = Symbol('conversationCommit');
  const detailedAnswerResult = async (interview, item) => {
    const result = toAnswerResult(interview, item);
    if (interview.conversationEnabled && result.evaluation) {
      const conversation = await InterviewConversation.findOne({ interviewId: interview._id, questionId: item._id, userId: interview.userId, status: 'READY_TO_COMMIT' });
      if (conversation) result.evaluation.conversationTurns = toConversationReportTurns(conversation, interview.language);
    }
    return result;
  };
  const service = Object.freeze({
    async createInterview({ conversationEnabled = false, language = DEFAULT_INTERVIEW_LANGUAGE, mediaConsent, mode = DEFAULT_INTERVIEW_MODE, roundPack = 'TECHNICAL', practiceStyle = 'NEUTRAL', roleId, useResume, user }) {
      if (!INTERVIEW_LANGUAGES.includes(language)) throw new AppError(422, 'VALIDATION_ERROR', 'Choose a supported interview language.');
      if (!ROUND_PACKS.includes(roundPack) || !PRACTICE_STYLES.includes(practiceStyle)) throw new AppError(422, 'VALIDATION_ERROR', 'Choose a valid interview round and practice style.');
      if (!user.selectedRoleId) {
        throw new AppError(
          422,
          'ROLE_REQUIRED',
          'Select and save a target role before starting an interview.',
        );
      }
      if (user.selectedRoleId !== roleId) {
        throw new AppError(
          409,
          'ROLE_SELECTION_CHANGED',
          'Save the selected role before starting the interview.',
        );
      }
      const role = getRoleProfile(roleId);
      if (!role) {
        throw new AppError(422, 'ROLE_INVALID', 'Select one of the approved roles.');
      }

      const resume = useResume
        ? await Resume.findOne({ userId: user._id, status: 'CONFIRMED' })
        : null;
      if (useResume && !resume) {
        throw new AppError(
          422,
          'CONFIRMED_RESUME_REQUIRED',
          'Confirm an active resume or start a role-only interview.',
        );
      }
      const resumeClaims = buildConfirmedResumeClaims(resume);
      if (useResume && !resumeClaims.length) {
        throw new AppError(
          422,
          'RESUME_CLAIMS_REQUIRED',
          'The confirmed resume has no suitable project, experience, skill, education, or certification details.',
        );
      }

      if (mode === 'VOICE' && !mediaConsent?.microphone) {
        throw new AppError(
          422,
          'MICROPHONE_CONSENT_REQUIRED',
          'Voice interviews need microphone consent. You can still start a text interview.',
        );
      }

      if (mode === 'VIDEO' && (!mediaConsent?.camera || !mediaConsent?.microphone)) {
        throw new AppError(
          422,
          'CAMERA_AND_MICROPHONE_CONSENT_REQUIRED',
          'Video interviews need camera and microphone consent. You can still start a text or voice interview.',
        );
      }

      const interview = await InterviewSession.create({
        conversationEnabled,
        language,
        roundPack,
        practiceStyle,
        configVersions: {
          adaptive: ADAPTIVE_CONFIG.version,
          evaluationPrompt: aiGateway.promptVersions.evaluation,
          questionPrompt: aiGateway.promptVersions.question,
          scoring: SCORING_CONFIG.version,
        },
        currentDifficulty: ADAPTIVE_CONFIG.initialDifficulty,
        mediaConsent: {
          camera: Boolean(mediaConsent?.camera),
          microphone: Boolean(mediaConsent?.microphone),
        },
        mode,
        resumeClaims,
        resumeId: resume?._id ?? null,
        roleDomain: role.domain,
        roleId: role.id,
        roleLabel: role.label,
        roleProfileVersion: role.version,
        status: 'CREATED',
        useResume,
        userId: user._id,
      });
      // A creation interrupted before this transition may later be reclaimed.
      fenceOperation(interview);
      interview.status = 'GENERATING_QUESTION';
      interview.operationToken = randomUUID();
      interview.startedAt = new Date();
      await saveOperation(interview);
      await generateQuestion(interview);
      return toSessionView(interview);
    },

    async endInterviewEarly({ interviewId, userId }) {
      const interview = await getOwnedInterview(interviewId, userId);
      if (['COMPLETED', 'ENDED_EARLY'].includes(interview.status)) {
        throw new AppError(409, 'INTERVIEW_TERMINAL', 'This interview has already ended.');
      }
      if (['GENERATING_QUESTION', 'EVALUATING_ANSWER'].includes(interview.status)) {
        throw new AppError(
          409,
          'INTERVIEW_PROCESSING',
          'Wait for the current interview operation before ending the session.',
        );
      }
      interview.result = calculateSessionResult(interview.items, { isComplete: false });
      interview.status = 'ENDED_EARLY';
      interview.endedEarlyAt = new Date();
      interview.error = null;
      await interview.save();
      return service.getReport({ interviewId: interview._id.toString(), userId });
    },

    async getInterview({ interviewId, userId }) {
      const interview = await getOwnedInterview(interviewId, userId);
      return toSessionView(interview);
    },

    async processConversationTurn({ interviewId, questionId, userId, answerText, idempotencyKey, source, durationMs, videoMetrics, videoAnalysisConsent, quietMetrics, quietAnalysisConsent }) {
      const interview = await getOwnedInterview(interviewId, userId);
      const item = interview.items[interview.currentQuestionIndex];
      if (!interview.conversationEnabled || interview.status !== 'AWAITING_ANSWER' || !item || item._id.toString() !== questionId) {
        throw new AppError(409, 'CONVERSATION_NOT_AVAILABLE', 'A conversational answer is not available for this question.');
      }
      const parsed = conversationTurnSchema.safeParse({ questionId, answerText, source, durationMs, videoMetrics, videoAnalysisConsent, quietMetrics, quietAnalysisConsent });
      if (!parsed.success) throw new AppError(422, 'VALIDATION_ERROR', 'Please check the conversational answer.');
      const turn = parsed.data;
      if (turn.source === 'VOICE_TRANSCRIPT' && (!['VOICE', 'VIDEO'].includes(interview.mode) || !interview.mediaConsent?.microphone)) {
        throw new AppError(422, 'ANSWER_SOURCE_INVALID', 'Microphone consent and a voice or video interview are required for a recorded answer.');
      }
      if (turn.videoMetrics && (interview.mode !== 'VIDEO' || turn.videoAnalysisConsent !== true || !interview.mediaConsent?.camera)) {
        throw new AppError(422, 'VIDEO_ANALYSIS_NOT_ALLOWED', 'Camera observations require a video interview and separate consent.');
      }
      if (turn.source === 'TYPED' && turn.durationMs != null) {
        throw new AppError(422, 'ANSWER_SOURCE_INVALID', 'Typed answers cannot include a recorded speaking duration.');
      }
      const quietGap = validateQuietObservation({ observation: turn.quietMetrics, consent: turn.quietAnalysisConsent, source: turn.source, durationMs: turn.durationMs, mode: interview.mode, microphoneConsent: interview.mediaConsent?.microphone });
      const media = turn.source === 'VOICE_TRANSCRIPT' || turn.videoMetrics
        ? { source: turn.source, durationMs: turn.durationMs ?? null, videoMetrics: turn.videoMetrics ?? null, videoAnalysisConsent: Boolean(turn.videoMetrics && turn.videoAnalysisConsent), ...(quietGap ? { quietMetrics: quietGap, quietAnalysisConsent: true } : {}) }
        : null;
      const attempt = await beginConversationTurn({ userId, interviewId: interview._id, questionId: item._id, answerText: turn.answerText, idempotencyKey, media });
      if (!attempt.acquired) return { decision: attempt.replay.decision, interviewerText: attempt.replay.interviewerText, replayed: true };
      try {
        const decision = await decideInterviewerTurn({
          aiGateway,
          questionText: item.questionText,
          answerText: turn.answerText,
          previousTurns: attempt.conversation.turns.map((turn) => ({ answerText: turn.answerText, interviewerText: turn.interviewerText })),
          practiceStyle: interview.practiceStyle ?? 'NEUTRAL',
          roundType: item.roundType ?? 'TECHNICAL',
          language: interview.language ?? DEFAULT_INTERVIEW_LANGUAGE,
        });
        await completeConversationTurn({ conversationId: attempt.conversation._id, leaseId: attempt.leaseId, ...decision });
        return { ...decision, replayed: false };
      } catch (error) {
        // A replaced lease must never let an older worker change the newer attempt.
        try { await failConversationTurn({ conversationId: attempt.conversation._id, leaseId: attempt.leaseId, retryAt: recommendedRetryAt(error) }); } catch (failure) {
          if (failure.code !== 'CONVERSATION_CONFLICT') throw failure;
        }
        if (error instanceof AppError && error.code === 'CONVERSATION_CONFLICT') throw error;
        throw new AppError(503, 'CONVERSATION_RETRY_REQUIRED', error.code === 'AI_RATE_LIMITED'
          ? `Your answer is saved. The AI provider has reached a usage limit. ${rateLimitGuidance(error)}`
          : 'Your answer is saved. Retry the interviewer step.', { retryable: true });
      }
    },

    async getConversationState({ interviewId, questionId, userId }) {
      const interview = await getOwnedInterview(interviewId, userId);
      const item = interview.items[interview.currentQuestionIndex];
      if (!interview.conversationEnabled || !item || item._id.toString() !== questionId) {
        throw new AppError(409, 'CONVERSATION_NOT_AVAILABLE', 'A conversational answer is not available for this question.');
      }
      const conversation = await InterviewConversation.findOne({ interviewId: interview._id, questionId: item._id, userId });
      return {
        status: conversation?.status ?? 'READY',
        retryAt: conversation?.status === 'FAILED' ? conversation.retryAt ?? null : null,
        turns: (conversation?.turns ?? []).map((turn) => ({ answerText: turn.answerText, decision: turn.decision, interviewerText: turn.interviewerText, ...(turn.media ? { media: turn.media } : {}) })),
        pending: conversation?.pending ? { answerText: conversation.pending.answerText, idempotencyKey: conversation.pending.idempotencyKey, ...(conversation.pending.media ? { media: conversation.pending.media } : {}) } : null,
      };
    },

    // Internal only until the complete conversational workflow is exposed.
    async commitConversationTurn({ interviewId, questionId, userId }) {
      const interview = await getOwnedInterview(interviewId, userId);
      if (!interview.conversationEnabled || !mongoose.isValidObjectId(questionId)) {
        throw new AppError(409, 'CONVERSATION_NOT_AVAILABLE', 'A conversational answer is not available for this question.');
      }
      const conversation = await InterviewConversation.findOne({ interviewId: interview._id, questionId, userId });
      if (!conversation || conversation.status !== 'READY_TO_COMMIT') {
        throw new AppError(409, 'CONVERSATION_NOT_READY', 'Complete the interviewer follow-ups before submitting.');
      }
      const answerText = conversation.turns.map((turn, index) => {
        const prompt = index > 0 ? `Interviewer follow-up: ${conversation.turns[index - 1].interviewerText}\n` : '';
        return `${prompt}Candidate answer ${index + 1}: ${turn.answerText}`;
      }).join('\n\n');
      if (answerText.length > 10000) {
        throw new AppError(422, 'CONVERSATION_TOO_LONG', 'The combined answer is too long to submit.');
      }
      return service.submitAnswer({ answerText, idempotencyKey: `conversation-${conversation._id}`, interviewId, questionId, userId, source: 'CONVERSATION', internalToken: conversationCommitToken });
    },

    async getQuestionAudio({ interviewId, questionId, part, followUpIndex, userId, engine = 'provider' }) {
      const interview = await getOwnedInterview(interviewId, userId);
      const item = interview.items[interview.currentQuestionIndex];
      if (!['VOICE', 'VIDEO'].includes(interview.mode) || interview.status !== 'AWAITING_ANSWER' || !item || item._id.toString() !== questionId) {
        throw new AppError(404, 'QUESTION_NOT_AVAILABLE', 'This question is not available for audio playback.');
      }
      if ((interview.language ?? DEFAULT_INTERVIEW_LANGUAGE) !== 'en') {
        throw new AppError(422, 'QUESTION_AUDIO_LANGUAGE_UNAVAILABLE', 'Server speech is not available for this language. Use a supported browser voice or read the question on screen.');
      }
      let questionText = item.questionText;
      if (followUpIndex !== undefined) {
        const conversation = interview.conversationEnabled && await InterviewConversation.findOne({ interviewId: interview._id, questionId: item._id, userId });
        questionText = conversation?.turns[followUpIndex]?.interviewerText;
        if (!questionText) throw new AppError(404, 'QUESTION_NOT_AVAILABLE', 'This follow-up is not available for audio playback.');
      }
      const chunks = splitQuestionForSpeech(questionText);
      if (part >= chunks.length) throw new AppError(422, 'INVALID_AUDIO_PART', 'The requested audio part does not exist.');
      try {
        if (engine === 'local' && !localSpeech) throw new AppError(503, 'LOCAL_AUDIO_UNAVAILABLE', 'Offline voice is not installed on this server. Use a browser voice or choose the online voice.');
        const audio = await (engine === 'local' ? localSpeech : aiGateway).synthesizeSpeech(chunks[part]);
        return { audio: audio.toString('base64'), part, total: chunks.length };
      } catch (error) {
        if (engine === 'local') throw new AppError(503, 'LOCAL_AUDIO_UNAVAILABLE', 'Offline voice is unavailable. Try again, use a browser voice, or choose the online voice.');
        if (error?.code === 'AI_PROVIDER_DISABLED') {
          throw new AppError(503, 'QUESTION_AUDIO_DISABLED', 'Server audio is disabled by the server operator. Use a browser voice or read the question on screen.');
        }
        if (error?.code === 'AI_RATE_LIMITED') {
          throw new AppError(503, 'QUESTION_AUDIO_RATE_LIMITED', `The speech provider has reached a usage limit. ${rateLimitGuidance(error)} You can read the question on screen.`);
        }
        if (['AI_TIMEOUT', 'AI_PROVIDER_UNAVAILABLE'].includes(error?.code)) {
          throw new AppError(503, 'QUESTION_AUDIO_TEMPORARILY_UNAVAILABLE', 'The speech provider is temporarily unavailable. Try again later, or read the question on screen.');
        }
        throw new AppError(503, 'QUESTION_AUDIO_UNAVAILABLE', 'Question audio is unavailable. Check Groq text-to-speech model access and accepted terms, or read the question on screen.');
      }
    },

    async listInterviews({ page, pageSize, roleId, status, userId }) {
      const filter = { userId };
      if (roleId) filter.roleId = roleId;
      if (status) filter.status = status;
      const [interviews, totalItems] = await Promise.all([
        InterviewSession.find(filter)
          .sort({ createdAt: -1, _id: -1 })
          .skip((page - 1) * pageSize)
          .limit(pageSize),
        InterviewSession.countDocuments(filter),
      ]);
      return {
        items: interviews.map(toHistoryItem),
        pagination: {
          page,
          pageSize,
          totalItems,
          totalPages: Math.max(1, Math.ceil(totalItems / pageSize)),
        },
      };
    },

    async deleteInterview({ interviewId, userId }) {
      const interview = await getOwnedInterview(interviewId, userId);
      const roleId = interview.roleId;
      const roleLabel = interview.roleLabel;
      const recalculated = interview.status === 'COMPLETED' && (interview.roundPack ?? 'TECHNICAL') === 'TECHNICAL' && (interview.language ?? DEFAULT_INTERVIEW_LANGUAGE) === 'en';
      await InterviewConversation.deleteMany({ interviewId: interview._id, userId });
      await InterviewSession.deleteOne({ _id: interview._id, userId });
      if (recalculated) {
        await recomputeRoleAnalytics({ roleId, userId });
      }
      return {
        deletedInterviewId: interview._id.toString(),
        recalculated,
        role: { id: roleId, label: roleLabel },
      };
    },

    async getReport({ interviewId, userId }) {
      const interview = await getOwnedInterview(interviewId, userId);
      if (!['COMPLETED', 'ENDED_EARLY'].includes(interview.status)) {
        throw new AppError(
          409,
          'INTERVIEW_NOT_FINISHED',
          'Complete or end the interview before opening its result.',
        );
      }
      const report = toInterviewReport(interview);
      if (interview.conversationEnabled) {
        const conversations = await InterviewConversation.find({ interviewId: interview._id, userId, status: 'READY_TO_COMMIT' });
        report.videoSummary = summarizeVideoMetrics([...interview.items, ...conversationVideoItems(interview.items, conversations)]);
        const byQuestion = new Map(conversations.map((conversation) => [conversation.questionId.toString(), conversation]));
        for (const item of report.items) {
          const conversation = byQuestion.get(item.question.id);
          if (item.answerText && conversation) item.conversationTurns = toConversationReportTurns(conversation, interview.language);
        }
      }
      return report;
    },

    async retryInterview({ interviewId, userId }) {
      const existing = await getOwnedInterview(interviewId, userId);
      const processing = ['CREATED', 'GENERATING_QUESTION', 'EVALUATING_ANSWER'].includes(existing.status);
      if (processing && (!existing.updatedAt || Date.now() - existing.updatedAt.getTime() < STALE_OPERATION_MS)) {
        throw new AppError(409, 'INTERVIEW_PROCESSING', 'This step may still be processing. Try recovery after 10 minutes.');
      }
      if (existing.status !== 'ERROR' && !processing) {
        throw new AppError(
          409,
          'INTERVIEW_NOT_RETRYABLE',
          'This interview does not have a failed operation to retry.',
        );
      }
      const failedOperation = processing
        ? existing.status === 'EVALUATING_ANSWER' ? 'EVALUATE_ANSWER' : 'GENERATE_QUESTION'
        : existing.error.failedOperation;
      const selector = processing
        ? { _id: existing._id, status: existing.status, userId, updatedAt: { $lte: new Date(Date.now() - STALE_OPERATION_MS) }, operationToken: existing.operationToken ?? null }
        : { _id: existing._id, status: 'ERROR', userId };
      const resumed = await InterviewSession.findOneAndUpdate(
        selector,
        { $set: { error: null, status: processing ? existing.status === 'CREATED' ? 'GENERATING_QUESTION' : existing.status : existing.error.resumeState, operationToken: randomUUID(), ...(existing.status === 'CREATED' ? { startedAt: existing.startedAt ?? new Date() } : {}) } },
        { returnDocument: 'after', runValidators: true },
      );
      if (!resumed) {
        throw new AppError(
          409,
          'INTERVIEW_RETRY_CONFLICT',
          'This interview operation is already being retried.',
        );
      }
      if (failedOperation === 'GENERATE_QUESTION') {
        await generateQuestion(resumed);
        const view = toSessionView(resumed);
        return {
          evaluation: view.lastEvaluation,
          nextQuestion: view.currentQuestion,
          session: view.session,
        };
      }
      const { interview, item } = await evaluateCurrentAnswer(resumed);
      return detailedAnswerResult(interview, item);
    },

    async submitAnswer({
      answerText,
      durationMs,
      idempotencyKey,
      interviewId,
      questionId,
      source = 'TYPED',
      quietMetrics,
      quietAnalysisConsent,
      videoAnalysisConsent,
      videoMetrics,
      userId,
      internalToken,
    }) {
      const existing = await getOwnedInterview(interviewId, userId);
      if (existing.conversationEnabled && internalToken !== conversationCommitToken) {
        throw new AppError(409, 'CONVERSATION_REQUIRED', 'Complete the conversational answer before submitting.');
      }
      const duplicate = findDuplicateSubmission(existing, { idempotencyKey, questionId });
      if (duplicate?.evaluation || duplicate?.starEvaluation) return detailedAnswerResult(existing, duplicate);
      if (duplicate) {
        throw new AppError(
          409,
          existing.status === 'ERROR' ? 'ANSWER_RETRY_REQUIRED' : 'ANSWER_PROCESSING',
          existing.status === 'ERROR'
            ? 'The saved answer is awaiting an evaluation retry.'
            : 'This answer submission is still being processed.',
          { retryable: true },
        );
      }
      if (existing.status !== 'AWAITING_ANSWER') {
        throw new AppError(
          409,
          'INTERVIEW_NOT_ACCEPTING_ANSWER',
          'This interview is not currently accepting an answer.',
        );
      }
      if (videoMetrics && (existing.mode !== 'VIDEO' || videoAnalysisConsent !== true)) {
        throw new AppError(422, 'VIDEO_ANALYSIS_NOT_ALLOWED', 'Video analysis requires a video interview and separate consent.');
      }
      if (existing.mode === 'TEXT' && source === 'VOICE_TRANSCRIPT') {
        throw new AppError(
          422,
          'ANSWER_SOURCE_INVALID',
          'Text interviews require a typed answer.',
        );
      }
      const quietGap = validateQuietObservation({ observation: quietMetrics, consent: quietAnalysisConsent, source, durationMs, mode: existing.mode, microphoneConsent: existing.mediaConsent?.microphone });
      const itemIndex = existing.currentQuestionIndex;
      const currentItem = existing.items[itemIndex];
      if (currentItem._id.toString() !== questionId) {
        throw new AppError(
          409,
          'QUESTION_MISMATCH',
          'The submitted answer does not match the current question.',
        );
      }

      const accepted = await InterviewSession.findOneAndUpdate(
        {
          _id: existing._id,
          [`items.${itemIndex}._id`]: currentItem._id,
          [`items.${itemIndex}.answer`]: null,
          status: 'AWAITING_ANSWER',
          userId,
        },
        {
          $set: {
            [`items.${itemIndex}.answer`]: {
              durationMs: durationMs ?? null,
              idempotencyKey,
              source,
              submittedAt: new Date(),
              text: answerText,
              videoMetrics: videoMetrics ? { ...videoMetrics, consentedAt: new Date() } : null,
              voiceMetrics:
                source === 'VOICE_TRANSCRIPT' && durationMs > 0
                  ? { ...computeVoiceMetrics({ durationMs: durationMs ?? 0, transcript: answerText, language: existing.language ?? DEFAULT_INTERVIEW_LANGUAGE }), ...(quietGap ? { quietGap: { ...quietGap, consentedAt: new Date() } } : {}) }
                  : null,
            },
            status: 'EVALUATING_ANSWER',
            operationToken: randomUUID(),
          },
        },
        { returnDocument: 'after', runValidators: true },
      );
      if (!accepted) {
        const concurrent = await getOwnedInterview(interviewId, userId);
        const concurrentDuplicate = findDuplicateSubmission(concurrent, {
          idempotencyKey,
          questionId,
        });
        if (concurrentDuplicate?.evaluation || concurrentDuplicate?.starEvaluation) {
          return detailedAnswerResult(concurrent, concurrentDuplicate);
        }
        throw new AppError(
          409,
          'ANSWER_PROCESSING',
          'The answer was already accepted and is being processed.',
          { retryable: true },
        );
      }

      const { interview, item } = await evaluateCurrentAnswer(accepted);
      return detailedAnswerResult(interview, item);
    },

    async transcribeAnswer({ file, interviewId, userId, includeDiagnostics = false }) {
      const interview = await getOwnedInterview(interviewId, userId);
      if (!['VOICE', 'VIDEO'].includes(interview.mode)) {
        throw new AppError(
          409,
          'TRANSCRIPTION_NOT_AVAILABLE',
          'Transcription is available only for voice and video interviews.',
        );
      }
      if (!interview.mediaConsent?.microphone) {
        throw new AppError(
          409,
          'MICROPHONE_CONSENT_REQUIRED',
          'Microphone consent is required before transcribing an answer.',
        );
      }
      if (interview.status !== 'AWAITING_ANSWER') {
        throw new AppError(
          409,
          'INTERVIEW_NOT_ACCEPTING_ANSWER',
          'This interview is not currently accepting an answer.',
        );
      }
      try {
        const result = await aiGateway.transcribeAudio({
          buffer: file.buffer,
          filename: file.originalname,
          mimeType: file.mimetype,
          language: interview.language ?? DEFAULT_INTERVIEW_LANGUAGE,
          ...(includeDiagnostics ? { includeDiagnostics: true } : {}),
        });
        if (!includeDiagnostics) return { transcript: result };
        return typeof result === 'string'
          ? { transcript: result, diagnostics: null }
          : { transcript: result.transcript, diagnostics: result.diagnostics ?? null };
      } catch (error) {
        throw safeTranscriptionError(error);
      }
    },
  });
  return service;
};
