// Explicit live-provider check: synthetic answers, temporary database; calls may incur charges.
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../apps/api/src/app.js';
import { loadEnvironment } from '../apps/api/src/config/env.js';
import { createGroqClient } from '../apps/api/src/lib/groq.js';
import { createGroqAiGateway } from '../apps/api/src/modules/interviews/groq.ai.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const answers = [
  'I built a student event API with two classmates. I implemented endpoints and added tests. We delivered a working demo, and I learned to document assumptions early.',
  'I would first clarify expected behavior and constraints, then choose a straightforward implementation. I would validate inputs, handle failures, and add focused tests before optimizing.',
  'I would define a clear API boundary, use parameterized queries and least privilege, and log operational errors without storing sensitive user input. I would test failure cases and review performance.',
  'I would protect shared state with an appropriate concurrency mechanism and avoid holding locks during slow operations. I would test competing requests and measure throughput before changing the design.',
  'I would measure the actual bottleneck first, add an index if the access pattern supports it, and compare query plans. I would monitor latency and check the effect on writes.',
  'Our college project was behind schedule and tests were incomplete. I owned the release checklist, prioritized critical paths with the team, and added smoke tests. We met the deadline and caught two defects.',
  'Our documentation was missing and a new teammate was blocked. I paired with them and wrote setup steps. They were able to run the app independently the next day.',
  'A teammate and I disagreed about a design in a class project. I suggested comparing two small prototypes against our requirements. We agreed on the simpler option and completed the feature on time.',
  'I introduced a bug while changing an API. I told the team, reverted the change, reproduced the issue and added a regression test. The fix passed review and the issue did not recur in our demo.',
  'After a group project, I realized late reviews caused rework. On the next project I shared a small design earlier and requested feedback. We found a mismatch before implementation and saved time.',
];

const environment = loadEnvironment();
if (!environment.GROQ_API_KEY) throw new Error('Configure a provider key before running this optional check.');
const delayMs = Number(process.env.MIXED_SMOKE_DELAY_MS ?? 0);
if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > 60_000) throw new Error('MIXED_SMOKE_DELAY_MS must be an integer between 0 and 60000.');
let databaseStarted = false;
try {
  await startTestDatabase();
  databaseStarted = true;
  const aiGateway = createGroqAiGateway({ client: createGroqClient({ apiKey: environment.GROQ_API_KEY, timeoutMs: environment.GROQ_REQUEST_TIMEOUT_MS }), maximumRetries: environment.GROQ_MAX_RETRIES, model: environment.GROQ_MODEL });
  const agent = request.agent(createApp({ aiGateway, sessionSecret: 'isolated-mixed-live-provider-secret-value' }));
  await agent.post('/api/v1/auth/register').send({ email: 'synthetic-mixed@example.com', password: 'SyntheticMixed123!', consentAccepted: true, consentVersion: 'test-v1' }).expect(201);
  await agent.patch('/api/v1/me').send({ selectedRoleId: 'backend-developer' }).expect(200);
  const created = await agent.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false, roundPack: 'MIXED' });
  if (created.status !== 201) throw new Error(`Interview creation failed: ${created.body.error?.code ?? created.status}`);
  const id = created.body.data.session.id;
  let question = created.body.data.currentQuestion;
  let retries = 0;
  const kinds = [];
  for (let index = 0; index < answers.length; index += 1) {
    if (index > 0 && delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    assert.ok(question?.id, `Missing question ${index + 1}`);
    const roundType = question.roundType;
    let response = await agent.post(`/api/v1/interviews/${id}/answers`).set('Idempotency-Key', `mixed-live-${index}`).send({ questionId: question.id, answerText: answers[index] });
    if (response.status !== 200 && response.body.error?.details?.retryable && response.body.error.code !== 'AI_RATE_LIMITED') {
      retries += 1;
      response = await agent.post(`/api/v1/interviews/${id}/retry`).send({});
    }
    if (response.status !== 200) {
      const saved = await agent.get(`/api/v1/interviews/${id}`);
      console.log(JSON.stringify({ failedQuestion: index + 1, round: roundType, code: response.body.error?.code ?? response.status, savedStatus: saved.body.data?.session?.status ?? null, answeredCount: saved.body.data?.session?.answeredCount ?? null, failedOperation: saved.body.data?.error?.failedOperation ?? null, retries }));
      throw new Error('The live mixed interview did not complete; inspect the non-sensitive status above.');
    }
    assert.equal(response.body.data.evaluation.kind === 'STAR', roundType !== 'TECHNICAL');
    kinds.push(roundType);
    console.log(JSON.stringify({ question: index + 1, round: roundType, passed: true }));
    question = response.body.data.nextQuestion;
  }
  const report = (await agent.get(`/api/v1/interviews/${id}/report`).expect(200)).body.data.report;
  assert.equal(report.result.completedQuestionCount, 10);
  assert.equal(report.result.technicalQuestionCount, 4);
  assert.equal(report.items.filter((item) => item.evaluation?.kind === 'STAR').length, 6);
  console.log(JSON.stringify({ passed: true, database: 'isolated', provider: 'live', pack: 'MIXED', answers: 10, retries, rounds: kinds }));
} finally {
  if (databaseStarted) await stopTestDatabase();
}
