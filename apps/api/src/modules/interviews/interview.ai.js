import {
  EVALUATION_PROMPT_VERSION,
  QUESTION_PROMPT_VERSION,
} from './interview.prompts.js';

export class AiGatewayError extends Error {
  constructor(code, message, cause) {
    super(message, { cause });
    this.name = 'AiGatewayError';
    this.code = code;
  }
}

export const createUnavailableAiGateway = ({ disabled = false } = {}) => {
  const unavailable = async () => {
    throw new AiGatewayError(disabled ? 'AI_PROVIDER_DISABLED' : 'AI_NOT_CONFIGURED', disabled ? 'AI provider calls are disabled by the server operator.' : 'The AI interview provider is not configured.');
  };
  return (
  Object.freeze({
    model: 'unconfigured',
    promptVersions: Object.freeze({
      evaluation: EVALUATION_PROMPT_VERSION,
      question: QUESTION_PROMPT_VERSION,
    }),
    evaluateAnswer: unavailable,
    evaluateStarAnswer: unavailable,
    generateQuestion: unavailable,
    generateInterviewerTurn: unavailable,
    synthesizeSpeech: unavailable,
    transcribeAudio: unavailable,
  }));
};
