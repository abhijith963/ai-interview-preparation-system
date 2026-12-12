// One optional live transcription call with public synthetic audio; may incur
// provider charges. No user recordings, transcript or provider details logged.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadEnvironment } from '../apps/api/src/config/env.js';
import { createGroqClient } from '../apps/api/src/lib/groq.js';
import { createGroqAiGateway } from '../apps/api/src/modules/interviews/groq.ai.js';

const sampleUrl = 'https://raw.githubusercontent.com/gnani-ai/text-to-speech/d7fc2c14b81b59f71b078ea4cd36a42ce674f2a4/samples/hi-in-f.wav';
const environment = loadEnvironment();
if (!environment.GROQ_API_KEY) throw new Error('A configured provider key is required.');
const response = await fetch(sampleUrl, { signal: AbortSignal.timeout(15_000) });
if (!response.ok) throw new Error(`Public sample unavailable: ${response.status}`);
const audio = Buffer.from(await response.arrayBuffer());
assert.equal(createHash('sha256').update(audio).digest('hex'), '3e9cbd53d1f6eab5eb472ba6c83418b8dc9b92bf15bcae83ab34beb880312c17');
const gateway = createGroqAiGateway({ client: createGroqClient({ apiKey: environment.GROQ_API_KEY, timeoutMs: environment.GROQ_REQUEST_TIMEOUT_MS }), maximumRetries: 0, model: environment.GROQ_MODEL, transcriptionModel: environment.GROQ_TRANSCRIPTION_MODEL });
try {
  const result = await gateway.transcribeAudio({ buffer: audio, filename: 'synthetic-hindi.wav', mimeType: 'audio/wav', language: 'hi', includeDiagnostics: true });
  assert.ok(result.transcript?.trim());
  console.log(JSON.stringify({ passed: true, input: 'public synthetic Hindi speech', provider: 'live', metadataAvailable: Boolean(result.diagnostics), ...(result.diagnostics ? { segmentCount: result.diagnostics.segmentCount, lowLikelihoodSegments: result.diagnostics.lowLikelihoodSegments } : {}), accuracyValidated: false }));
} catch (error) {
  console.error(`Live transcription diagnostic did not complete: ${typeof error.code === 'string' && /^AI_[A-Z_]+$/.test(error.code) ? error.code : 'verification failed'}.`);
  process.exitCode = 1;
}
