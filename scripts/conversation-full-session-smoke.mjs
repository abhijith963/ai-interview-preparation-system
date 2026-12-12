// Isolated synthetic-text full-session drill. Live mode is explicitly gated,
// may incur charges, and never uses the user's saved database or media.
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../apps/api/src/app.js';
import { loadEnvironment } from '../apps/api/src/config/env.js';
import { createGroqClient } from '../apps/api/src/lib/groq.js';
import { createGroqAiGateway } from '../apps/api/src/modules/interviews/groq.ai.js';
import { createFakeAiGateway, defaultQuestion } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const provider = process.env.CONVERSATION_FULL_SMOKE_PROVIDER;
if (!['simulated', 'live'].includes(provider)) throw new Error('Select CONVERSATION_FULL_SMOKE_PROVIDER=simulated or explicitly approved live.');
if (provider === 'live' && process.env.CONVERSATION_FULL_LIVE_APPROVED !== '1') throw new Error('Live mode requires explicit approval and CONVERSATION_FULL_LIVE_APPROVED=1.');
const environment = provider === 'live' ? loadEnvironment() : null;
if (provider === 'live' && !environment.GROQ_API_KEY) throw new Error('A configured provider key is required.');
const questions = [
  'How would you design input validation for a web API?',
  'What steps would you take to diagnose a slow database query?',
  'How can concurrent requests safely update shared account balances?',
  'Explain how you would design a secure password storage process.',
  'What trade-offs would you consider when introducing a cache?',
  'How would you handle a third-party service timing out?',
  'Describe a strategy for evolving a schema without downtime.',
  'How would you find the cause of increasing memory usage?',
  'What tests would you add for an authorization boundary?',
  'Explain how you would monitor reliability after deployment.',
];
const answers = [
  'I would start with the requirements and identify the inputs. I would validate them at the boundary and test both accepted and rejected cases.',
  'I would measure the query latency and inspect its execution plan, then test indexing changes and compare the impact on reads and writes.',
  'I would use a transaction or a suitable atomic operation, and test competing updates as well as rollback behavior.',
  'I would use a modern password hashing algorithm with unique salts, avoid logging credentials, and limit repeated login attempts.',
  'I would define expiration and invalidation rules, measure hit rates, and consider how stale results affect users.',
  'I would use explicit timeouts, bounded retries where safe, and a clear fallback. I would prevent repeated operations from causing duplicates.',
  'I would make a backward-compatible change, migrate existing records, verify both application versions, and remove the old shape only after rollout.',
  'I would compare memory and traffic over time, capture a safe profile in a test environment, and investigate retained objects and resource cleanup.',
  'I would test the owner, another user, an unauthenticated request, and malformed identifiers, ensuring private data is never returned.',
  'I would monitor latency, failures, saturation and service health, set useful alerts, and review logs without recording sensitive input.',
];
let started = false;
let calls = 0;
const maximumCalls = 35;
try {
  await startTestDatabase();
  started = true;
  const fake = createFakeAiGateway({ questionFactory: (context) => ({ ...defaultQuestion(context), questionText: questions[context.position - 1] }) });
  fake.generateInterviewerTurn = async () => ({ decision: 'ASK_FOLLOW_UP', interviewerText: 'Can you give a concrete example?' });
  const underlying = provider === 'live'
    ? createGroqAiGateway({ client: createGroqClient({ apiKey: environment.GROQ_API_KEY, timeoutMs: environment.GROQ_REQUEST_TIMEOUT_MS }), maximumRetries: 0, model: environment.GROQ_MODEL })
    : fake;
  const gateway = { ...underlying };
  for (const name of ['generateQuestion', 'generateInterviewerTurn', 'evaluateAnswer']) {
    gateway[name] = async (...args) => {
      calls += 1;
      if (calls > maximumCalls) throw Object.assign(new Error('Synthetic safety cap'), { code: 'AI_RATE_LIMITED' });
      return underlying[name](...args);
    };
  }
  const agent = request.agent(createApp({ aiGateway: gateway, sessionSecret: 'isolated-full-conversation-secret-value' }));
  await agent.post('/api/v1/auth/register').send({ email: 'full-conversation@example.invalid', password: 'SyntheticConversation123!', consentAccepted: true, consentVersion: 'test-v1' }).expect(201);
  await agent.patch('/api/v1/me').send({ selectedRoleId: 'backend-developer' }).expect(200);
  const created = await agent.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false, conversationEnabled: true, practiceStyle: 'CONCISE' });
  if (created.status !== 201) throw new Error(`SETUP_${created.body.error?.code ?? created.status}`);
  const interviewId = created.body.data.session.id;
  let question = created.body.data.currentQuestion;
  let followUps = 0;
  for (let index = 0; index < 10; index += 1) {
    assert.ok(question?.id);
    const root = `/api/v1/interviews/${interviewId}/conversation`;
    const turn = await agent.post(`${root}/turns`).set('Idempotency-Key', `full-${index}-first`).send({ questionId: question.id, answerText: answers[index] });
    if (turn.status !== 200) throw new Error(`TURN_${turn.body.error?.code ?? turn.status}`);
    if (['ASK_FOLLOW_UP', 'CLARIFY'].includes(turn.body.data.decision)) {
      followUps += 1;
      const followUp = await agent.post(`${root}/turns`).set('Idempotency-Key', `full-${index}-second`).send({ questionId: question.id, answerText: 'For example, I would test a failure case, verify the result, and document the decision for the team.' });
      if (followUp.status !== 200) throw new Error(`FOLLOWUP_${followUp.body.error?.code ?? followUp.status}`);
      assert.equal(followUp.body.data.decision, 'ACCEPT_AND_SCORE');
    }
    const committed = await agent.post(`${root}/commit`).send({ questionId: question.id });
    if (committed.status !== 200) throw new Error(`COMMIT_${committed.body.error?.code ?? committed.status}`);
    assert.equal(committed.body.data.session.answeredCount, index + 1);
    question = committed.body.data.nextQuestion;
    console.log(JSON.stringify({ completedQuestions: index + 1, provider, providerCalls: calls }));
  }
  const report = (await agent.get(`/api/v1/interviews/${interviewId}/report`).expect(200)).body.data.report;
  assert.equal(report.result.completedQuestionCount, 10);
  assert.equal(report.items.filter((item) => item.evaluation).length, 10);
  assert.ok(report.items.every((item) => item.conversationTurns?.length >= 1));
  console.log(JSON.stringify({ passed: true, provider, synthetic: true, database: 'isolated', questions: 10, followUps, providerCalls: calls, realDevices: false }));
} catch (error) {
  const code = typeof error.message === 'string' && /^(SETUP|TURN|FOLLOWUP|COMMIT)_[A-Z0-9_]+$/.test(error.message) ? error.message : 'VALIDATION_OR_TRANSPORT_FAILURE';
  console.error(JSON.stringify({ passed: false, provider, providerCalls: calls, reason: code }));
  process.exitCode = 1;
} finally { if (started) await stopTestDatabase(); }
