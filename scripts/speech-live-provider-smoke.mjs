// Optional paid provider check: one synthetic sentence, no user data or local devices.
import assert from 'node:assert/strict';
import { loadEnvironment } from '../apps/api/src/config/env.js';
import { createGroqClient } from '../apps/api/src/lib/groq.js';
import { createGroqAiGateway } from '../apps/api/src/modules/interviews/groq.ai.js';

const environment = loadEnvironment();
if (!environment.GROQ_API_KEY) throw new Error('A configured provider key is required.');
const aiGateway = createGroqAiGateway({
  client: createGroqClient({ apiKey: environment.GROQ_API_KEY, timeoutMs: environment.GROQ_REQUEST_TIMEOUT_MS }),
  maximumRetries: environment.GROQ_MAX_RETRIES,
  model: environment.GROQ_MODEL,
});
try {
  const audio = await aiGateway.synthesizeSpeech('Please describe a project you worked on.');
  assert.equal(audio.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(audio.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.ok(audio.length > 1000, 'The returned audio is unexpectedly short.');
  console.log(JSON.stringify({ passed: true, provider: 'live', content: 'synthetic', wavBytes: audio.length, browserPlayback: 'not tested' }));
} catch (error) {
  // Do not print provider payloads, headers, credentials, or generated audio.
  console.error(JSON.stringify({ passed: false, code: error.code ?? 'CHECK_FAILED', providerStatus: Number.isInteger(error.cause?.status) ? error.cause.status : null }));
  process.exitCode = 1;
}
