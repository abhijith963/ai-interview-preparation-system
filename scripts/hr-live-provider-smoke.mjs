// Explicit live-provider check: synthetic data in temporary MongoDB; provider calls may incur charges.
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../apps/api/src/app.js';
import { loadEnvironment } from '../apps/api/src/config/env.js';
import { createGroqClient } from '../apps/api/src/lib/groq.js';
import { createGroqAiGateway } from '../apps/api/src/modules/interviews/groq.ai.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const environment = loadEnvironment();
if (!environment.GROQ_API_KEY) throw new Error('Configure a provider key before running this optional check.');
let databaseStarted = false;
try {
  await startTestDatabase();
  databaseStarted = true;
  const aiGateway = createGroqAiGateway({ client: createGroqClient({ apiKey: environment.GROQ_API_KEY, timeoutMs: environment.GROQ_REQUEST_TIMEOUT_MS }), maximumRetries: environment.GROQ_MAX_RETRIES, model: environment.GROQ_MODEL });
  const agent = request.agent(createApp({ aiGateway, sessionSecret: 'isolated-hr-provider-test-secret-value' }));
  await agent.post('/api/v1/auth/register').send({ email: 'synthetic-hr@example.com', password: 'SyntheticHrSmoke123!', consentAccepted: true, consentVersion: 'test-v1' }).expect(201);
  await agent.patch('/api/v1/me').send({ selectedRoleId: 'backend-developer' }).expect(200);
  const created = (await agent.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false, roundPack: 'BEHAVIORAL' }).expect(201)).body.data;
  let question = created.currentQuestion;
  const answerText = 'Our team had a deadline and unreliable tests. I was responsible for the test plan. I automated the critical checks and asked teammates to review them. We finished on time and found three defects before release.';
  for (let index = 1; index <= 10; index += 1) {
    const response = await agent.post(`/api/v1/interviews/${created.session.id}/answers`).set('Idempotency-Key', `live-star-test-${index}`).send({ questionId: question.id, answerText });
    if (response.status !== 200) throw new Error(`Question ${index} failed with ${response.body.error?.code ?? response.status}; no private user data was used.`);
    assert.equal(response.body.data.evaluation.kind, 'STAR');
    question = response.body.data.nextQuestion;
  }
  const report = (await agent.get(`/api/v1/interviews/${created.session.id}/report`).expect(200)).body.data.report;
  assert.equal(report.result.completedQuestionCount, 10);
  assert.equal(report.result.overallSessionScore, null);
  console.log('Live provider: ten synthetic STAR answers completed and remained separate from technical scores.');
} finally {
  if (databaseStarted) await stopTestDatabase();
}
