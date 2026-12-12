// Synthetic speech through live TTS and transcription; calls may incur provider charges.
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../apps/api/src/app.js';
import { loadEnvironment } from '../apps/api/src/config/env.js';
import { createGroqClient } from '../apps/api/src/lib/groq.js';
import { createGroqAiGateway } from '../apps/api/src/modules/interviews/groq.ai.js';
import { createFakeAiGateway } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const environment = loadEnvironment();
if (!environment.GROQ_API_KEY) throw new Error('A configured provider key is required.');
let started = false;
try {
  await startTestDatabase();
  started = true;
  const live = createGroqAiGateway({ client: createGroqClient({ apiKey: environment.GROQ_API_KEY, timeoutMs: environment.GROQ_REQUEST_TIMEOUT_MS }), maximumRetries: environment.GROQ_MAX_RETRIES, model: environment.GROQ_MODEL, transcriptionModel: environment.GROQ_TRANSCRIPTION_MODEL });
  const aiGateway = createFakeAiGateway();
  const seenLanguages = [];
  aiGateway.transcribeAudio = (input) => { seenLanguages.push(input.language); return live.transcribeAudio(input); };
  const app = createApp({ aiGateway, sessionSecret: 'isolated-transcription-provider-test-secret' });
  const owner = request.agent(app);
  const other = request.agent(app);
  const register = (email) => ({ email, password: 'SyntheticSpeech123!', consentAccepted: true, consentVersion: 'test-v1' });
  await owner.post('/api/v1/auth/register').send(register('transcription-owner@example.invalid')).expect(201);
  await owner.patch('/api/v1/me').send({ selectedRoleId: 'backend-developer' }).expect(200);
  await other.post('/api/v1/auth/register').send(register('transcription-other@example.invalid')).expect(201);
  const audio = await live.synthesizeSpeech('I improved our API by adding tests and validating input.');
  assert.equal(audio.subarray(0, 4).toString('ascii'), 'RIFF');
  for (const mode of ['VOICE', 'VIDEO']) {
    const created = (await owner.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false, mode, mediaConsent: { microphone: true, ...(mode === 'VIDEO' ? { camera: true } : {}) } }).expect(201)).body.data;
    const route = `/api/v1/interviews/${created.session.id}/transcriptions`;
    await other.post(route).attach('audio', audio, { filename: 'synthetic.wav', contentType: 'audio/wav' }).expect(404);
    const response = await owner.post(route).attach('audio', audio, { filename: 'synthetic.wav', contentType: 'audio/wav' }).expect(200);
    assert.equal(response.headers['cache-control'], 'no-store');
    const transcript = response.body.data.transcript;
    assert.match(transcript, /\b(api|tests|input)\b/i, `The ${mode} transcription did not recognize an expected term.`);
    assert.ok(transcript.trim().length > 10);
  }
  assert.deepEqual(seenLanguages, ['en', 'en']);
  console.log(JSON.stringify({ passed: true, provider: 'live speech and transcription', language: 'en', input: 'synthetic speech', modes: ['VOICE', 'VIDEO'], ownerIsolation: true, database: 'isolated', humanSpeechAccuracy: 'not verified' }));
} finally {
  if (started) await stopTestDatabase();
}
