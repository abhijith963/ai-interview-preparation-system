import { SCORING_CONFIG } from '@ai-interview/shared';
import { summarizeVideoMetrics } from './video-metrics.js';

const toId = (value) => value?.toString();

export const toPublicQuestion = (item) =>
  item
    ? {
        difficulty: item.difficulty,
        id: toId(item._id),
        isResumeBased: item.questionType === 'RESUME_PROJECT',
        position: item.position,
        primaryCategoryId: item.primaryCategoryId,
        primarySkillId: item.primarySkillId,
        questionText: item.questionText,
        questionType: item.questionType,
        roundType: item.roundType ?? 'TECHNICAL',
        secondarySkillIds: item.secondarySkillIds,
      }
    : null;

export const toPublicEvaluation = (item) => {
  if (item?.starEvaluation) {
    const star = item.starEvaluation;
    return {
      kind: 'STAR',
      questionId: toId(item._id),
      questionPosition: item.position,
      roundType: item.roundType,
      questionRelevance: star.questionRelevance ? { status: star.questionRelevance.status, explanation: star.questionRelevance.explanation } : null,
      star: Object.fromEntries(['situation', 'task', 'action', 'result'].map((key) => [key, { status: star[key].status, evidenceQuote: star[key].evidenceQuote, improvement: star[key].improvement }])),
      overallAdvice: star.overallAdvice,
      voiceMetrics: item.answer?.voiceMetrics ?? null,
      videoMetrics: item.answer?.videoMetrics ?? null,
    };
  }
  if (!item?.evaluation) return null;
  const evaluation = item.evaluation;
  const dimensionScores = Object.fromEntries(
    SCORING_CONFIG.dimensions.map(({ id }) => [id, evaluation.dimensionScores[id]]),
  );
  const dimensionEvidence = Object.fromEntries(
    SCORING_CONFIG.dimensions.map(({ id }) => [id, evaluation.dimensionEvidence[id]]),
  );
  return {
    answerScore: evaluation.answerScore,
    answerSource: item.answer?.source ?? 'TYPED',
    difficultyTransition: item.difficultyTransition,
    dimensionEvidence,
    dimensionScores,
    improvementAdvice: evaluation.improvementAdvice,
    missingOrIncorrectPoints: evaluation.missingOrIncorrectPoints,
    performanceSignal: evaluation.performanceSignal,
    questionId: toId(item._id),
    questionPosition: item.position,
    resumeConsistency: {
      claim: item.resumeClaim
        ? {
            claimId: item.resumeClaim.claimId,
            section: item.resumeClaim.section,
            text: item.resumeClaim.text,
          }
        : null,
      explanation: evaluation.resumeConsistency.explanation,
      status: evaluation.resumeConsistency.status,
    },
    strengths: evaluation.strengths,
    voiceMetrics: item.answer?.voiceMetrics ?? null,
    videoMetrics: item.answer?.videoMetrics ?? null,
  };
};

export const toSessionSummary = (interview) => ({
  answeredCount: interview.items.filter(({ evaluation, starEvaluation }) => evaluation || starEvaluation).length,
  conversationEnabled: interview.conversationEnabled ?? false,
  currentDifficulty: interview.currentDifficulty,
  id: toId(interview._id),
  language: interview.language ?? 'en',
  mode: interview.mode ?? 'TEXT',
  roundPack: interview.roundPack ?? 'TECHNICAL',
  practiceStyle: interview.practiceStyle ?? 'NEUTRAL',
  questionCount: interview.questionCount,
  role: {
    domain: interview.roleDomain,
    id: interview.roleId,
    label: interview.roleLabel,
  },
  status: interview.status,
  useResume: interview.useResume,
});

const getCurrentQuestion = (interview) => {
  if (interview.status !== 'AWAITING_ANSWER') return null;
  return interview.items[interview.currentQuestionIndex] ?? null;
};

const getLastEvaluatedItem = (interview) =>
  [...interview.items].reverse().find(({ evaluation, starEvaluation }) => evaluation || starEvaluation) ?? null;

export const toSessionView = (interview) => ({
  currentQuestion: toPublicQuestion(getCurrentQuestion(interview)),
  error: interview.error
    ? {
        code: interview.error.code,
        failedOperation: interview.error.failedOperation,
        message: interview.error.message,
        retryable: true,
      }
    : null,
  lastEvaluation: toPublicEvaluation(getLastEvaluatedItem(interview)),
  session: toSessionSummary(interview),
});

export const toAnswerResult = (interview, evaluatedItem) => ({
  evaluation: toPublicEvaluation(evaluatedItem),
  nextQuestion: toPublicQuestion(getCurrentQuestion(interview)),
  session: toSessionSummary(interview),
});

export const toInterviewReport = (interview) => ({
  configVersions: {
    adaptive: interview.configVersions.adaptive,
    scoring: interview.configVersions.scoring,
  },
  completedAt: interview.completedAt,
  endedEarlyAt: interview.endedEarlyAt,
  id: toId(interview._id),
  items: interview.items.map((item) => ({
    answerSource: item.answer?.source ?? null,
    answerText: item.answer?.text ?? null,
    evaluation: toPublicEvaluation(item),
    question: toPublicQuestion(item),
    voiceMetrics: item.answer?.voiceMetrics ?? null,
    videoMetrics: item.answer?.videoMetrics ?? null,
  })),
  mode: interview.mode ?? 'TEXT',
  language: interview.language ?? 'en',
  roundPack: interview.roundPack ?? 'TECHNICAL',
  practiceStyle: interview.practiceStyle ?? 'NEUTRAL',
  result: interview.result,
  role: {
    domain: interview.roleDomain,
    id: interview.roleId,
    label: interview.roleLabel,
  },
  scoringDimensions: SCORING_CONFIG.dimensions.map(({ id, label }) => ({ id, label })),
  startedAt: interview.startedAt,
  status: interview.status,
  useResume: interview.useResume,
  videoSummary: summarizeVideoMetrics(interview.items),
});
