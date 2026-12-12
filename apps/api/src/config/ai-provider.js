import { createGroqClient } from '../lib/groq.js';
import { createGroqAiGateway } from '../modules/interviews/groq.ai.js';
import { createUnavailableAiGateway } from '../modules/interviews/interview.ai.js';

// Disabling is checked before constructing any provider client.
export const createConfiguredAiGateway = (environment, { clientFactory = createGroqClient, gatewayFactory = createGroqAiGateway } = {}) => {
  if (!environment.AI_PROVIDER_ENABLED) return createUnavailableAiGateway({ disabled: true });
  if (!environment.GROQ_API_KEY) return createUnavailableAiGateway();
  return gatewayFactory({
    client: clientFactory({ apiKey: environment.GROQ_API_KEY, timeoutMs: environment.GROQ_REQUEST_TIMEOUT_MS }),
    maximumRetries: environment.GROQ_MAX_RETRIES,
    model: environment.GROQ_MODEL,
    transcriptionModel: environment.GROQ_TRANSCRIPTION_MODEL,
  });
};
