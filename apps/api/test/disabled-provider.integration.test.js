import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import session from 'express-session';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createConfiguredAiGateway } from '../src/config/ai-provider.js';
import { loadEnvironment } from '../src/config/env.js';
import { createFakeAiGateway } from './helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from './helpers/test-database.js';

before(startTestDatabase);
after(stopTestDatabase);

test('disabled provider preserves existing reports and blocks provider operations in an isolated database', async () => {
  const sessionSecret = 'isolated-disabled-provider-secret-value';
  const sessionStore = new session.MemoryStore();
  const fakeApp = createApp({ aiGateway: createFakeAiGateway(), sessionSecret, sessionStore });
  const initial = await request(fakeApp).post('/api/v1/auth/register').send({ email: 'provider-off@example.invalid', password: 'SyntheticProvider123!', consentAccepted: true, consentVersion: 'test-v1' }).expect(201);
  const cookie = initial.headers['set-cookie'];
  await request(fakeApp).patch('/api/v1/me').set('Cookie', cookie).send({ selectedRoleId: 'backend-developer' }).expect(200);
  const create = () => request(fakeApp).post('/api/v1/interviews').set('Cookie', cookie).send({ roleId: 'backend-developer', useResume: false, mode: 'VOICE', mediaConsent: { microphone: true } });
  const finished = (await create().expect(201)).body.data;
  await request(fakeApp).post(`/api/v1/interviews/${finished.session.id}/answers`).set('Cookie', cookie).set('Idempotency-Key', 'provider-off-saved').send({ questionId: finished.currentQuestion.id, answerText: 'A synthetic saved answer.' }).expect(200);
  await request(fakeApp).post(`/api/v1/interviews/${finished.session.id}/complete`).set('Cookie', cookie).send({ endEarly: true }).expect(200);
  const ongoing = (await create().expect(201)).body.data;
  const environment = loadEnvironment({ SESSION_SECRET: sessionSecret, AI_PROVIDER_ENABLED: 'false', GROQ_API_KEY: 'synthetic-test-key' });
  const fail = () => { throw new Error('Provider construction is forbidden.'); };
  const disabledApp = createApp({ aiGateway: createConfiguredAiGateway(environment, { clientFactory: fail, gatewayFactory: fail }), sessionSecret, sessionStore });
  const report = await request(disabledApp).get(`/api/v1/interviews/${finished.session.id}/report`).set('Cookie', cookie).expect(200);
  assert.equal(report.body.data.report.items[0].answerText, 'A synthetic saved answer.');
  const audio = await request(disabledApp).post(`/api/v1/interviews/${ongoing.session.id}/question-audio`).set('Cookie', cookie).send({ questionId: ongoing.currentQuestion.id, part: 0 }).expect(503);
  assert.equal(audio.body.error.code, 'QUESTION_AUDIO_DISABLED');
  const transcription = await request(disabledApp).post(`/api/v1/interviews/${ongoing.session.id}/transcriptions`).set('Cookie', cookie).attach('audio', Buffer.from('synthetic'), { contentType: 'audio/webm', filename: 'answer.webm' }).expect(503);
  assert.equal(transcription.body.error.code, 'AI_PROVIDER_DISABLED');
  const answer = await request(disabledApp).post(`/api/v1/interviews/${ongoing.session.id}/answers`).set('Cookie', cookie).set('Idempotency-Key', 'provider-off-pending').send({ questionId: ongoing.currentQuestion.id, answerText: 'A synthetic pending answer.' }).expect(503);
  assert.equal(answer.body.error.code, 'AI_PROVIDER_DISABLED');
  const recovered = await request(fakeApp).post(`/api/v1/interviews/${ongoing.session.id}/retry`).set('Cookie', cookie).expect(200);
  assert.equal(recovered.body.data.session.answeredCount, 1);
});
