// Public synthetic Hindi TTS sample by Gnani AI, used in memory only for a live STT check.
// Source and reference sentence: https://github.com/gnani-ai/text-to-speech#single-speaker-text-to-speech
// Sends the public sample to Groq; may incur provider charges. No user media or data is used.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../apps/api/src/app.js';
import { loadEnvironment } from '../apps/api/src/config/env.js';
import { createGroqClient } from '../apps/api/src/lib/groq.js';
import { createGroqAiGateway } from '../apps/api/src/modules/interviews/groq.ai.js';
import { createFakeAiGateway } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const sampleUrl = 'https://raw.githubusercontent.com/gnani-ai/text-to-speech/d7fc2c14b81b59f71b078ea4cd36a42ce674f2a4/samples/hi-in-f.wav';
const environment = loadEnvironment();
if (!environment.GROQ_API_KEY) throw new Error('A configured provider key is required.');
let started = false;
try {
  const sample = await fetch(sampleUrl, { signal: AbortSignal.timeout(15_000) });
  if (!sample.ok) throw new Error(`Public sample unavailable: ${sample.status}`);
  const buffer = Buffer.from(await sample.arrayBuffer());
  assert.ok(buffer.length > 1000 && buffer.length < 1_000_000);
  assert.equal(buffer.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(createHash('sha256').update(buffer).digest('hex'), '3e9cbd53d1f6eab5eb472ba6c83418b8dc9b92bf15bcae83ab34beb880312c17');
  await startTestDatabase();
  started = true;
  const live = createGroqAiGateway({ client: createGroqClient({ apiKey: environment.GROQ_API_KEY, timeoutMs: environment.GROQ_REQUEST_TIMEOUT_MS }), maximumRetries: environment.GROQ_MAX_RETRIES, model: environment.GROQ_MODEL, transcriptionModel: environment.GROQ_TRANSCRIPTION_MODEL });
  const gateway = createFakeAiGateway();
  const languages = [];
  gateway.transcribeAudio = (input) => { languages.push(input.language); return live.transcribeAudio(input); };
  const agent = request.agent(createApp({ aiGateway: gateway, sessionSecret: 'isolated-hindi-transcription-secret-value' }));
  await agent.post('/api/v1/auth/register').send({ email: 'hindi-synthetic@example.invalid', password: 'SyntheticHindi123!', consentAccepted: true, consentVersion: 'test-v1' }).expect(201);
  await agent.patch('/api/v1/me').send({ selectedRoleId: 'backend-developer' }).expect(200);
  for (const mode of ['VOICE', 'VIDEO']) {
    const created = (await agent.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false, roundPack: 'BEHAVIORAL', language: 'hi', mode, mediaConsent: { microphone: true, ...(mode === 'VIDEO' ? { camera: true } : {}) } }).expect(201)).body.data;
    const transcript = (await agent.post(`/api/v1/interviews/${created.session.id}/transcriptions`).attach('audio', buffer, { filename: 'synthetic-hindi.wav', contentType: 'audio/wav' }).expect(200)).body.data.transcript;
    assert.match(transcript, /\p{Script=Devanagari}/u, `${mode} did not return Devanagari text.`);
    assert.match(transcript, /बात/u, `${mode} did not recognize a reference word.`);
    assert.match(transcript, /रहा/u, `${mode} did not recognize a second reference word.`);
  }
  assert.deepEqual(languages, ['hi', 'hi']);
  console.log(JSON.stringify({ passed: true, language: 'hi', modes: ['VOICE', 'VIDEO'], provider: 'live transcription', input: 'public synthetic speech by Gnani AI', database: 'isolated', recognitionScope: 'one reference utterance; not an accuracy benchmark' }));
} finally {
  if (started) await stopTestDatabase();
}
