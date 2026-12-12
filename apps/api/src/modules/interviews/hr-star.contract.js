import { z } from 'zod';

import { AppError } from '../../lib/app-error.js';

const starDimension = z.object({
  status: z.enum(['PRESENT', 'PARTIAL', 'NOT_FOUND']),
  evidenceQuote: z.string().trim().min(1).max(300).nullable(),
  improvement: z.string().trim().min(1).max(400),
});

// This contract is intentionally separate from technical answer scores and role competency.
export const starEvaluationSchema = z.object({
  questionRelevance: z.object({ status: z.enum(['ADDRESSES', 'PARTLY_ADDRESSES', 'NOT_CLEAR']), explanation: z.string().trim().min(1).max(400) }),
  situation: starDimension,
  task: starDimension,
  action: starDimension,
  result: starDimension,
  overallAdvice: z.array(z.string().trim().min(1).max(400)).min(1).max(4),
});

const normalize = (value) => value.toLocaleLowerCase('en').replace(/\s+/g, ' ').trim();
const inappropriateInference = /\b(?:you (?:are|seem|appear) (?:nervous|dishonest|anxious|confident|untrustworthy)|your (?:personality|honesty|mental health)|you (?:lied|are lying))\b|आप(?:का|की)?\s+(?:व्यक्तित्व|ईमानदारी|मानसिक स्वास्थ्य)|आप\s+(?:घबराए|बेईमान|झूठे)/iu;

export const validateStarEvaluation = ({ output, answerText, language = 'en' }) => {
  const parsed = starEvaluationSchema.safeParse(output);
  if (!parsed.success || typeof answerText !== 'string' || !answerText.trim()) {
    throw new AppError(502, 'AI_OUTPUT_INVALID', 'STAR feedback could not be validated.');
  }
  const answer = normalize(answerText);
  const guidance = [parsed.data.questionRelevance.explanation, ...parsed.data.overallAdvice, ...['situation', 'task', 'action', 'result'].map((key) => parsed.data[key].improvement)];
  if (language === 'hi' && guidance.some((text) => !/\p{Script=Devanagari}/u.test(text))) {
    throw new AppError(502, 'AI_OUTPUT_INVALID', 'STAR feedback could not be validated in the selected language.');
  }
  for (const dimension of ['situation', 'task', 'action', 'result']) {
    const item = parsed.data[dimension];
    if ((item.status === 'NOT_FOUND') !== (item.evidenceQuote === null)
      || (item.evidenceQuote && !answer.includes(normalize(item.evidenceQuote)))
      || inappropriateInference.test(item.improvement)) {
      throw new AppError(502, 'AI_OUTPUT_INVALID', 'STAR feedback could not be validated.');
    }
  }
  if (inappropriateInference.test(parsed.data.questionRelevance.explanation) || parsed.data.overallAdvice.some((item) => inappropriateInference.test(item))) {
    throw new AppError(502, 'AI_OUTPUT_INVALID', 'STAR feedback could not be validated.');
  }
  return parsed.data;
};
