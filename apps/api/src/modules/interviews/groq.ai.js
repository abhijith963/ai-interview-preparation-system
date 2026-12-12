import { toFile } from 'groq-sdk';
import { z } from 'zod';
import { evaluationOutputSchema, interviewerTurnOutputSchema, questionOutputSchema } from './interview.ai-schemas.js';
import { starEvaluationSchema, validateStarEvaluation } from './hr-star.contract.js';
import { summarizeTranscriptionDiagnostics } from './transcription-diagnostics.js';
import {
  ANSWER_RUBRIC,
  EVALUATION_PROMPT_VERSION,
  EVALUATION_SYSTEM_INSTRUCTIONS,
  INTERVIEWER_TURN_PROMPT_VERSION,
  INTERVIEWER_TURN_SYSTEM_INSTRUCTIONS,
  QUESTION_PROMPT_VERSION,
  QUESTION_SYSTEM_INSTRUCTIONS,
  STAR_EVALUATION_PROMPT_VERSION,
  STAR_EVALUATION_SYSTEM_INSTRUCTIONS,
  wrapUntrustedContext,
} from './interview.prompts.js';

export class GroqGatewayError extends Error {
  constructor(code, message, cause, retryAfterSeconds = null) {
    super(message, { cause });
    this.name = 'GroqGatewayError';
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

// Only accept the documented numeric delay, with a bounded size. Never pass
// raw provider headers or error text through to the client.
const retryAfterSeconds = (error) => {
  let raw;
  try { raw = error?.headers?.get?.('retry-after') ?? error?.headers?.['retry-after']; } catch { return null; }
  if (typeof raw !== 'string' || raw.length > 16 || !/^\d+(?:\.\d+)?$/.test(raw.trim())) return null;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds > 0 && seconds <= 604800 ? Math.ceil(seconds) : null;
};

const classifyProviderError = (error) => {
  if (error instanceof GroqGatewayError) return error;
  if (
    error?.name === 'APIConnectionTimeoutError' ||
    error?.code === 'ETIMEDOUT' ||
    error?.code === 'ECONNABORTED'
  ) {
    return new GroqGatewayError('AI_TIMEOUT', 'The AI provider timed out.', error);
  }
  if (error?.status === 429) {
    return new GroqGatewayError(
      'AI_RATE_LIMITED',
      'The AI provider is temporarily rate limited.',
      error,
      retryAfterSeconds(error),
    );
  }
  if (error?.status === 401 || error?.status === 403) {
    return new GroqGatewayError('AI_ACCESS_DENIED', 'The AI provider denied access.', error);
  }
  if (error?.status === 400 && (error?.error?.code === 'json_validate_failed' || error?.error?.error?.code === 'json_validate_failed')) {
    return new GroqGatewayError('AI_OUTPUT_INVALID', 'The AI provider returned invalid structured output.', error);
  }
  if (error?.status >= 500 || error?.name === 'APIConnectionError') {
    return new GroqGatewayError(
      'AI_PROVIDER_UNAVAILABLE',
      'The AI provider is temporarily unavailable.',
      error,
    );
  }
  return new GroqGatewayError('AI_PROVIDER_FAILED', 'The AI provider request failed.', error);
};

export const createGroqAiGateway = ({
  client,
  maximumRetries,
  model,
  transcriptionModel = 'whisper-large-v3-turbo',
}) => {
  const requestStructured = async ({ context, name, schema, systemInstructions }) => {
    let lastError;
    const languageInstruction = context.language === 'hi'
      ? '\n\nभाषा निर्देश: सभी प्रश्न, व्याख्याएं और सुझाव हिंदी (देवनागरी) में लिखें। केवल तय JSON कुंजियाँ, enum मान और आवश्यक तकनीकी शब्द अंग्रेज़ी में रखें। उत्तर का मूल्यांकन मूल भाषा में करें।'
      : '';
    for (let attempt = 0; attempt <= maximumRetries; attempt += 1) {
      try {
        const response = await client.chat.completions.create({
          messages: [
            { role: 'system', content: `${systemInstructions}${languageInstruction}` },
            { role: 'user', content: wrapUntrustedContext(context) },
          ],
          model,
          temperature: 0,
          response_format: {
            type: 'json_schema',
            json_schema: {
              name,
              schema: z.toJSONSchema(schema),
              strict: true,
            },
          },
        });

        let content;
        try {
          content = JSON.parse(response.choices[0].message.content);
        } catch (error) {
          throw new GroqGatewayError(
            'AI_OUTPUT_INVALID',
            'The AI provider returned malformed structured output.',
            error,
          );
        }

        const parsed = schema.safeParse(content);
        if (!parsed.success) {
          throw new GroqGatewayError(
            'AI_OUTPUT_INVALID',
            'The AI provider returned malformed structured output.',
            parsed.error,
          );
        }
        return parsed.data;
      } catch (error) {
        lastError = classifyProviderError(error);
        // Immediate retries amplify provider throttling and cannot reset its quota.
        if (attempt === maximumRetries || lastError.code === 'AI_RATE_LIMITED') throw lastError;
      }
    }
    throw lastError;
  };

  return Object.freeze({
    model,
    async synthesizeSpeech(text) {
      try {
        const response = await client.audio.speech.create({
          model: 'canopylabs/orpheus-v1-english', voice: 'diana', input: text, response_format: 'wav',
        });
        return Buffer.from(await response.arrayBuffer());
      } catch (error) {
        throw classifyProviderError(error);
      }
    },
    async transcribeAudio({ buffer, filename, mimeType, language, includeDiagnostics = false }) {
      try {
        const file = await toFile(buffer, filename, { type: mimeType });
        const response = await client.audio.transcriptions.create({
          file,
          model: transcriptionModel,
          ...(language ? { language } : {}),
          response_format: includeDiagnostics ? 'verbose_json' : 'json',
          temperature: 0,
        });
        const transcript = response.text?.trim();
        if (!transcript) {
          throw new GroqGatewayError(
            'AI_OUTPUT_INVALID',
            'The transcription provider did not detect speech.',
          );
        }
        return includeDiagnostics ? { transcript, diagnostics: summarizeTranscriptionDiagnostics(response.segments) } : transcript;
      } catch (error) {
        throw classifyProviderError(error);
      }
    },
    transcriptionModel,
    async evaluateAnswer(context) {
      return requestStructured({
        context: { ...context, dimensionRubric: ANSWER_RUBRIC },
        name: 'evaluate_answer',
        schema: evaluationOutputSchema,
        systemInstructions: EVALUATION_SYSTEM_INSTRUCTIONS,
      });
    },
    async generateInterviewerTurn(context) {
      return requestStructured({
        context,
        name: 'interviewer_turn',
        schema: interviewerTurnOutputSchema,
        systemInstructions: INTERVIEWER_TURN_SYSTEM_INSTRUCTIONS,
      });
    },
    async evaluateStarAnswer(context) {
      const output = await requestStructured({ context, name: 'evaluate_star_answer', schema: starEvaluationSchema, systemInstructions: STAR_EVALUATION_SYSTEM_INSTRUCTIONS });
      return validateStarEvaluation({ output, answerText: context.answerText, language: context.language });
    },
    async generateQuestion(context) {
      return requestStructured({
        context,
        name: 'generate_question',
        schema: questionOutputSchema,
        systemInstructions: QUESTION_SYSTEM_INSTRUCTIONS,
      });
    },
    promptVersions: Object.freeze({
      evaluation: EVALUATION_PROMPT_VERSION,
      interviewerTurn: INTERVIEWER_TURN_PROMPT_VERSION,
      question: QUESTION_PROMPT_VERSION,
      starEvaluation: STAR_EVALUATION_PROMPT_VERSION,
    }),
  });
};
