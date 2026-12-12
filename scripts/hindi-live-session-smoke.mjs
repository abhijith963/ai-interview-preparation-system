// Live provider, synthetic answers and a temporary database. May incur provider charges.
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
  const client = createGroqClient({ apiKey: environment.GROQ_API_KEY, timeoutMs: environment.GROQ_REQUEST_TIMEOUT_MS });
  if (process.env.HINDI_SMOKE_DIAGNOSTICS === '1') {
    const send = client.chat.completions.create.bind(client.chat.completions);
    client.chat.completions.create = async (input) => {
      try { return await send(input); } catch (error) {
        const providerError = error.error?.error ?? error.error;
        console.log(JSON.stringify({ operation: input.response_format?.json_schema?.name, status: error.status, providerCode: providerError?.code ?? null }));
        throw error;
      }
    };
  }
  const aiGateway = createGroqAiGateway({ client, maximumRetries: environment.GROQ_MAX_RETRIES, model: environment.GROQ_MODEL });
  const agent = request.agent(createApp({ aiGateway, sessionSecret: 'isolated-hindi-live-session-secret' }));
  await agent.post('/api/v1/auth/register').send({ email: 'synthetic-hindi@example.com', password: 'SyntheticHindi123!', consentAccepted: true, consentVersion: 'test-v1' }).expect(201);
  await agent.patch('/api/v1/me').send({ selectedRoleId: 'backend-developer' }).expect(200);
  const created = await agent.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false, language: 'hi' });
  if (created.status !== 201) throw new Error(`Initial question failed: ${created.body.error?.code ?? created.status}`);
  let question = created.body.data.currentQuestion;
  const id = created.body.data.session.id;
  const answerText = 'मैं पहले समस्या और आवश्यकताओं की जाँच करता हूँ। फिर सुरक्षित समाधान चुनकर स्वचालित परीक्षण और त्रुटि प्रबंधन जोड़ता हूँ।';
  let retriedSteps = 0;
  for (let index = 1; index <= 10; index += 1) {
    assert.match(question.questionText, /\p{Script=Devanagari}/u);
    let response = await agent.post(`/api/v1/interviews/${id}/answers`).set('Idempotency-Key', `hindi-live-answer-${index}`).send({ questionId: question.id, answerText });
    if (response.status !== 200 && response.body.error?.details?.retryable) {
      retriedSteps += 1;
      response = await agent.post(`/api/v1/interviews/${id}/retry`).send({});
    }
    if (response.status !== 200) throw new Error(`Question ${index} failed: ${response.body.error?.code ?? response.status}`);
    assert.ok(response.body.data.evaluation);
    question = response.body.data.nextQuestion;
  }
  const report = (await agent.get(`/api/v1/interviews/${id}/report`).expect(200)).body.data.report;
  assert.equal(report.language, 'hi');
  assert.equal(report.result.completedQuestionCount, 10);
  const dashboard = (await agent.get('/api/v1/dashboard?roleId=backend-developer').expect(200)).body.data;
  assert.equal(dashboard.performanceTrend.length, 0);
  console.log(JSON.stringify({ passed: true, language: 'hi', answers: 10, retriedSteps, database: 'isolated', provider: 'live', readinessSeparation: true }));
} finally {
  if (databaseStarted) await stopTestDatabase();
}
