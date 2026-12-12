// Opt-in live-provider check. Uses synthetic content and an isolated temporary database.
// Run: node --env-file=apps/api/.env scripts/video-live-provider-smoke.mjs
import assert from 'node:assert/strict';
import { Groq } from 'groq-sdk';
import request from 'supertest';

import { createApp } from '../apps/api/src/app.js';
import { loadEnvironment } from '../apps/api/src/config/env.js';
import { createGroqAiGateway } from '../apps/api/src/modules/interviews/groq.ai.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const config = loadEnvironment();
if (!config.GROQ_API_KEY) throw new Error('Configure GROQ_API_KEY locally before running this test.');
const client = new Groq({ apiKey: config.GROQ_API_KEY, timeout: config.GROQ_REQUEST_TIMEOUT_MS, maxRetries: 0 });
const aiGateway = createGroqAiGateway({
  client,
  maximumRetries: config.GROQ_MAX_RETRIES,
  model: config.GROQ_MODEL,
  transcriptionModel: config.GROQ_TRANSCRIPTION_MODEL,
});
let started = false;
try {
  await startTestDatabase();
  started = true;
  const agent = request.agent(createApp({ aiGateway, sessionSecret: 'isolated-live-smoke-secret-at-least-32-characters' }));
  await agent.post('/api/v1/auth/register').send({ displayName: 'Test Student', email: 'live-smoke@example.com', password: 'LiveSmoke123!', consentAccepted: true, consentVersion: 'test-v1' }).expect(201);
  await agent.patch('/api/v1/me').send({ selectedRoleId: 'backend-developer' }).expect(200);
  const created = await agent.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false, mode: 'VIDEO', mediaConsent: { camera: true, microphone: true } }).expect(201);
  const { currentQuestion, session } = created.body.data;
  const firstAudio = await agent.post(`/api/v1/interviews/${session.id}/question-audio`)
    .send({ questionId: currentQuestion.id, part: 0 }).expect(200);
  assert.equal(Buffer.from(firstAudio.body.data.audio, 'base64').subarray(0, 4).toString(), 'RIFF');
  for (let part = 1; part < firstAudio.body.data.total; part += 1) {
    const nextAudio = await agent.post(`/api/v1/interviews/${session.id}/question-audio`)
      .send({ questionId: currentQuestion.id, part }).expect(200);
    assert.equal(Buffer.from(nextAudio.body.data.audio, 'base64').subarray(0, 4).toString(), 'RIFF');
  }
  // Groq publishes this sample for API examples. No user's microphone is accessed.
  const sample = await fetch('https://console.groq.com/audio/batch/sample-zh.wav');
  assert.ok(sample.ok, 'Public transcription sample was unavailable.');
  const audio = Buffer.from(await sample.arrayBuffer());
  assert.ok(audio.length > 0 && audio.length < 2_000_000, 'Unexpected sample size.');
  const transcription = await agent.post(`/api/v1/interviews/${session.id}/transcriptions`)
    .attach('audio', audio, { contentType: 'audio/wav', filename: 'public-sample.wav' }).expect(200);
  assert.ok(transcription.body.data.transcript?.trim(), 'Live transcription returned no speech.');
  const answer = await agent.post(`/api/v1/interviews/${session.id}/answers`).set('Idempotency-Key', 'isolated-live-video-answer').send({
    questionId: currentQuestion.id,
    answerText: 'I would clarify the requirements, validate inputs at the API boundary, handle errors consistently, and add automated tests for normal and failure cases.',
    source: 'TYPED',
    videoAnalysisConsent: true,
    videoMetrics: { analysisVersion: 'frame-motion-v1', analysisDurationMs: 6000, motionLevel: 0.05, sampleCount: 5 },
  }).expect(200);
  assert.equal(answer.body.data.evaluation.answerSource, 'TYPED');
  assert.equal(answer.body.data.evaluation.videoMetrics.sampleCount, 5);
  assert.equal(answer.body.data.evaluation.voiceMetrics, null);
  assert.ok(Number.isFinite(answer.body.data.evaluation.answerScore));
  await agent.post(`/api/v1/interviews/${session.id}/complete`).send({ endEarly: true }).expect(200);
  const report = await agent.get(`/api/v1/interviews/${session.id}/report`).expect(200);
  assert.equal(report.body.data.report.videoSummary.sampleCount, 5);
  console.log(JSON.stringify({ passed: true, provider: 'live-groq', questionAndEvaluation: true, questionAudioSegments: firstAudio.body.data.total, typedVideoAnswer: true, cameraMeasurements: 'synthetic', database: 'isolated-temporary', transcription: 'public-speech-sample' }));
} finally {
  if (started) await stopTestDatabase();
}
