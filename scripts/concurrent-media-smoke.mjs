// Bounded local concurrency drill: synthetic users, bytes, AI and temporary DB only.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import request from 'supertest';
import { createApp } from '../apps/api/src/app.js';
import { InterviewSession } from '../apps/api/src/modules/interviews/interview.model.js';
import { createFakeAiGateway } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const userCount = 6;
const audioBytes = 2_000_000;
const gateway = createFakeAiGateway();
let inFlight = 0;
let maxInFlight = 0;
let transcriptions = 0;
gateway.transcribeAudio = async ({ buffer }) => {
  inFlight += 1;
  maxInFlight = Math.max(maxInFlight, inFlight);
  try {
    assert.equal(buffer.length, audioBytes);
    const marker = buffer[0];
    assert.ok(marker >= 1 && marker <= userCount);
    assert.equal(buffer.at(-1), marker);
    await new Promise((resolve) => setTimeout(resolve, 200));
    transcriptions += 1;
    return `Synthetic recorded answer ${marker}.`;
  } finally { inFlight -= 1; }
};
let databaseStarted = false;
try {
  await startTestDatabase();
  databaseStarted = true;
  const app = createApp({ aiGateway: gateway, maximumAudioSizeBytes: audioBytes + 64, maximumConcurrentAudioUploads: userCount, sessionSecret: 'isolated-concurrent-media-check-secret' });
  const users = await Promise.all(Array.from({ length: userCount }, async (_, index) => {
    const agent = request.agent(app);
    await agent.post('/api/v1/auth/register').send({ email: `synthetic-concurrency-${index}@example.invalid`, displayName: 'Synthetic student', password: 'SyntheticPassword123!', consentAccepted: true, consentVersion: 'test-v1' }).expect(201);
    await agent.patch('/api/v1/me').send({ selectedRoleId: 'backend-developer' }).expect(200);
    const created = await agent.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false, mode: index % 2 ? 'VIDEO' : 'VOICE', mediaConsent: { microphone: true, camera: index % 2 === 1 } }).expect(201);
    return { agent, index, session: created.body.data.session, question: created.body.data.currentQuestion };
  }));
  const beforeMemory = process.memoryUsage().rss;
  const start = performance.now();
  const transcripts = await Promise.all(users.map(async ({ agent, index, session }) => {
    const marker = index + 1;
    const response = await agent.post(`/api/v1/interviews/${session.id}/transcriptions`).attach('audio', Buffer.alloc(audioBytes, marker), { contentType: 'audio/webm', filename: 'synthetic.webm' }).expect(200);
    assert.equal(response.body.data.transcript, `Synthetic recorded answer ${marker}.`);
    return response.body.data.transcript;
  }));
  const uploadElapsedMs = Math.round(performance.now() - start);
  assert.equal(transcriptions, userCount);
  assert.ok(maxInFlight >= 2, 'Expected overlapping simulated provider operations.');
  await Promise.all(users.map(async ({ agent, index, session, question }) => {
    const response = await agent.post(`/api/v1/interviews/${session.id}/answers`).set('Idempotency-Key', `synthetic-concurrency-${index}`).send({ questionId: question.id, answerText: transcripts[index], source: 'VOICE_TRANSCRIPT', durationMs: 4000 }).expect(200);
    assert.equal(response.body.data.evaluation.answerScore, 80);
  }));
  const stored = await InterviewSession.find({ _id: { $in: users.map(({ session }) => session.id) } }).lean();
  for (const { session, index } of users) {
    const item = stored.find((entry) => entry._id.toString() === session.id);
    assert.equal(item.items[0].answer.text, `Synthetic recorded answer ${index + 1}.`);
  }
  await users[0].agent.get(`/api/v1/interviews/${users[1].session.id}`).expect(404);
  let releaseGate;
  let allStarted;
  const gate = new Promise((resolve) => { releaseGate = resolve; });
  const ready = new Promise((resolve) => { allStarted = resolve; });
  let held = 0;
  gateway.transcribeAudio = async () => {
    held += 1;
    if (held === userCount) allStarted();
    await gate;
    return 'Synthetic response after the gate.';
  };
  const heldRequests = users.map(({ agent, session }) => agent.post(`/api/v1/interviews/${session.id}/transcriptions`)
    .attach('audio', Buffer.from('synthetic audio'), { contentType: 'audio/webm', filename: 'synthetic.webm' }).then((response) => response));
  let gateTimer;
  try {
    await Promise.race([ready, new Promise((_, reject) => { gateTimer = setTimeout(() => reject(new Error('Synthetic uploads did not overlap.')), 10000); })]);
    const rejected = await users[0].agent.post(`/api/v1/interviews/${users[0].session.id}/transcriptions`)
      .attach('audio', Buffer.from('synthetic audio'), { contentType: 'audio/webm', filename: 'synthetic.webm' }).expect(503);
    assert.equal(rejected.body.error.code, 'AUDIO_UPLOAD_BUSY');
    assert.equal(rejected.headers['retry-after'], '5');
  } finally {
    clearTimeout(gateTimer);
    releaseGate();
    const responses = await Promise.all(heldRequests);
    assert.ok(responses.every((response) => response.status === 200));
  }
  await users[0].agent.post(`/api/v1/interviews/${users[0].session.id}/transcriptions`)
    .attach('audio', Buffer.alloc(audioBytes + 128), { contentType: 'audio/webm', filename: 'too-large.webm' }).expect(413);
  await users[0].agent.post(`/api/v1/interviews/${users[0].session.id}/transcriptions`)
    .attach('audio', Buffer.from('invalid'), { contentType: 'text/plain', filename: 'invalid.txt' }).expect(415);
  let failureCount = 0;
  gateway.transcribeAudio = async () => {
    if (failureCount++ < userCount) throw new Error('Synthetic transcription outage');
    return 'Synthetic transcription recovered.';
  };
  for (let index = 0; index < userCount; index += 1) {
    const failed = await users[0].agent.post(`/api/v1/interviews/${users[0].session.id}/transcriptions`)
      .attach('audio', Buffer.from('synthetic audio'), { contentType: 'audio/webm', filename: 'synthetic.webm' }).expect(503);
    assert.notEqual(failed.body.error.code, 'AUDIO_UPLOAD_BUSY');
  }
  await users[0].agent.post(`/api/v1/interviews/${users[0].session.id}/transcriptions`)
    .attach('audio', Buffer.from('synthetic audio'), { contentType: 'audio/webm', filename: 'synthetic.webm' }).expect(200);
  console.log(JSON.stringify({ passed: true, users: userCount, audioBytesPerUpload: audioBytes, maxConcurrentFakeTranscriptions: maxInFlight, uploadElapsedMs, rssChangeBytes: process.memoryUsage().rss - beforeMemory, overloadRejectedAndRecovered: true, invalidUploadsRecovered: true, repeatedProviderFailuresRecovered: true, accountIsolation: true, database: 'temporary', provider: 'simulated', capacityBenchmark: false }));
} finally {
  if (databaseStarted) await stopTestDatabase();
}
