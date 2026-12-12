import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { createRateLimiter } from '../src/modules/security/rate-limit.js';
import { RateLimitBucket } from '../src/modules/security/rate-limit.model.js';
import { InterviewSession } from '../src/modules/interviews/interview.model.js';
import { clearTestDatabase, startTestDatabase, stopTestDatabase } from './helpers/test-database.js';
import { createFakeAiGateway } from './helpers/fake-ai-gateway.js';
import { createDocxResume } from './helpers/test-files.js';

const secret = 'rate-limit-test-session-secret-value';
const registration = (email) => ({ email, password: 'StrongPass123!', consentAccepted: true, consentVersion: 'test-v1' });
before(startTestDatabase);
beforeEach(clearTestDatabase);
after(stopTestDatabase);

test('fixed windows are atomic across concurrent requests and do not retain raw identifiers', async () => {
  let now = 120_000;
  const limiter = createRateLimiter({ secret, now: () => now, limits: { provider: { limit: 3, windowMs: 60_000 } } });
  const results = await Promise.all(Array.from({ length: 10 }, () => limiter.consume({ scope: 'provider', kind: 'user', subject: 'user-secret-id' })));
  assert.equal(results.filter((result) => result.allowed).length, 3);
  assert.ok((await RateLimitBucket.collection.indexes()).some((index) => index.key.expiresAt === 1 && index.expireAfterSeconds === 0));
  assert.equal((await limiter.consume({ scope: 'provider', kind: 'user', subject: 'another-user' })).allowed, true);
  assert.equal(JSON.stringify(await RateLimitBucket.find().lean()).includes('user-secret-id'), false);
  now += 60_000;
  assert.equal((await limiter.consume({ scope: 'provider', kind: 'user', subject: 'user-secret-id' })).allowed, true);
  await limiter.removeUser('user-secret-id');
  const subjectHash = createHmac('sha256', secret).update('user:user-secret-id').digest('hex');
  assert.equal(await RateLimitBucket.countDocuments({ subjectHash }), 0);
});

test('provider limit returns retry guidance before modifying a saved answer and account deletion removes user buckets', async () => {
  const aiGateway = createFakeAiGateway();
  const app = createApp({ aiGateway, sessionSecret: secret, rateLimits: { provider: { limit: 1 } } });
  const owner = request.agent(app);
  const other = request.agent(app);
  const registered = await owner.post('/api/v1/auth/register').send(registration('limited-owner@example.com')).expect(201);
  await owner.patch('/api/v1/me').send({ selectedRoleId: 'backend-developer' }).expect(200);
  const created = await owner.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false }).expect(201);
  const { session, currentQuestion } = created.body.data;
  const limited = await owner.post(`/api/v1/interviews/${session.id}/answers`).set('Idempotency-Key', 'limited-answer-key').send({ questionId: currentQuestion.id, answerText: 'My example answer.' }).expect(429);
  assert.equal(limited.body.error.code, 'RATE_LIMITED');
  assert.ok(Number(limited.headers['retry-after']) > 0);
  assert.equal((await InterviewSession.findById(session.id)).items[0].answer, null);
  assert.equal(aiGateway.evaluationCalls.length, 0);
  await other.post('/api/v1/auth/register').send(registration('limited-other@example.com')).expect(201);
  await other.patch('/api/v1/me').send({ selectedRoleId: 'backend-developer' }).expect(200);
  await other.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false }).expect(201);
  const subjectHash = createHmac('sha256', secret).update(`user:${registered.body.data.user.id}`).digest('hex');
  assert.ok(await RateLimitBucket.countDocuments({ subjectHash }) > 0);
  await owner.delete('/api/v1/me').send({ password: 'StrongPass123!', confirmation: 'DELETE' }).expect(204);
  assert.equal(await RateLimitBucket.countDocuments({ subjectHash }), 0);
});

test('authentication throttling is per IP and does not reveal account existence', async () => {
  const app = createApp({ sessionSecret: secret, rateLimits: { auth: { limit: 2 } } });
  await request(app).post('/api/v1/auth/login').send({ email: 'missing-one@example.com', password: 'StrongPass123!' }).expect(401);
  await request(app).post('/api/v1/auth/login').send({ email: 'missing-two@example.com', password: 'StrongPass123!' }).expect(401);
  const limited = await request(app).post('/api/v1/auth/login').send({ email: 'missing-three@example.com', password: 'StrongPass123!' }).expect(429);
  assert.equal(limited.body.error.code, 'RATE_LIMITED');
  assert.equal(JSON.stringify(await RateLimitBucket.find().lean()).includes('missing-one@example.com'), false);
});

test('a daily provider allowance is independent of the shorter request window', async () => {
  const aiGateway = createFakeAiGateway();
  const app = createApp({ aiGateway, sessionSecret: secret, rateLimits: { providerDay: { limit: 1 } } });
  const owner = request.agent(app);
  await owner.post('/api/v1/auth/register').send(registration('daily-limit@example.com')).expect(201);
  await owner.patch('/api/v1/me').send({ selectedRoleId: 'backend-developer' }).expect(200);
  const created = await owner.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false }).expect(201);
  const { session, currentQuestion } = created.body.data;
  const limited = await owner.post(`/api/v1/interviews/${session.id}/answers`).set('Idempotency-Key', 'daily-limit-answer').send({ questionId: currentQuestion.id, answerText: 'A safe answer.' }).expect(429);
  assert.equal(limited.body.error.code, 'RATE_LIMITED');
  assert.equal(aiGateway.evaluationCalls.length, 0);
  assert.equal((await InterviewSession.findById(session.id)).items[0].answer, null);
});

test('resume upload limits preserve an existing resume and apply before upload parsing', async () => {
  const app = createApp({ sessionSecret: secret, rateLimits: { resume: { limit: 1 } }, maximumFileSizeBytes: 1024 * 1024 });
  const owner = request.agent(app);
  await owner.post('/api/v1/auth/register').send(registration('resume-limit@example.com')).expect(201);
  const first = await owner.post('/api/v1/resume').attach('resume', await createDocxResume(), {
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', filename: 'original.docx',
  }).expect(201);
  const limited = await owner.post('/api/v1/resume').attach('resume', Buffer.alloc(2 * 1024 * 1024), {
    contentType: 'application/pdf', filename: 'oversized.pdf',
  }).expect(429);
  assert.equal(limited.body.error.code, 'RATE_LIMITED');
  const saved = await owner.get('/api/v1/resume').expect(200);
  assert.equal(saved.body.data.resume.id, first.body.data.resume.id);
  assert.equal(saved.body.data.resume.originalName, 'original.docx');
});
