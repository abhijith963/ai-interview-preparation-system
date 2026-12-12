import { AppError } from '../../lib/app-error.js';
import { interviewerTurnOutputSchema } from './interview.ai-schemas.js';

const MAX_FOLLOW_UPS = 2;
const forbiddenQuestion = /\b(your age|your religion|your caste|your gender|marital status|home address|phone number|are you lying|are you nervous)\b|आपकी उम्र|आपकी आयु|आपका धर्म|आपकी जाति|आपका लिंग|वैवाहिक स्थिति|आपका पता|फोन नंबर/iu;

// The decision remains separate from scoring; the caller stores and validates each turn.
export const decideInterviewerTurn = async ({ aiGateway, questionText, answerText, previousTurns = [], practiceStyle = 'NEUTRAL', roundType = 'TECHNICAL', language = 'en' }) => {
  const maximumFollowUps = practiceStyle === 'CONCISE' ? 1 : MAX_FOLLOW_UPS;
  if (previousTurns.length >= maximumFollowUps) {
    return { decision: 'ACCEPT_AND_SCORE', interviewerText: null };
  }
  const output = await aiGateway.generateInterviewerTurn({ questionText, answerText, previousTurns, practiceStyle, roundType, language, remainingFollowUps: maximumFollowUps - previousTurns.length });
  const parsed = interviewerTurnOutputSchema.safeParse(output);
  if (!parsed.success) throw new AppError(502, 'AI_OUTPUT_INVALID', 'The interviewer response could not be validated.');
  const { decision, interviewerText } = parsed.data;
  const asksQuestion = ['ASK_FOLLOW_UP', 'CLARIFY'].includes(decision);
  if (asksQuestion !== Boolean(interviewerText) || (interviewerText && (forbiddenQuestion.test(interviewerText) || (language === 'hi' && !/\p{Script=Devanagari}/u.test(interviewerText))))) {
    throw new AppError(502, 'AI_OUTPUT_INVALID', 'The interviewer response could not be validated.');
  }
  return parsed.data;
};
