// Bounded live-provider check with synthetic text and a temporary database.
// It may incur charges. No user data, audio, or saved demo is accessed.
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../apps/api/src/app.js';
import { loadEnvironment } from '../apps/api/src/config/env.js';
import { createGroqClient } from '../apps/api/src/lib/groq.js';
import { createGroqAiGateway } from '../apps/api/src/modules/interviews/groq.ai.js';
import { createFakeAiGateway, defaultQuestion } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const environment = loadEnvironment();
if (!environment.GROQ_API_KEY) throw new Error('A configured provider key is required.');
let started = false;
try {
  await startTestDatabase();
  started = true;
  const real = createGroqAiGateway({ client: createGroqClient({ apiKey: environment.GROQ_API_KEY, timeoutMs: environment.GROQ_REQUEST_TIMEOUT_MS }), maximumRetries: 0, model: environment.GROQ_MODEL });
  const fake = createFakeAiGateway({ questionFactory: (context) => ({ ...defaultQuestion(context), questionText: context.language === 'hi' ? (context.position === 1 ? 'साझा स्थिति को सुरक्षित रखने के लिए आप क्या करेंगे?' : 'डेटाबेस में धीमी क्वेरी का निदान कैसे करेंगे?') : (context.position === 1 ? 'How would you protect shared state from race conditions?' : 'How would you investigate a slow database query?') }) });
  let decisionCalls = 0;
  fake.generateInterviewerTurn = async (context) => {
    decisionCalls += 1;
    if (decisionCalls === 1) throw Object.assign(new Error('Simulated transient outage'), { code: 'AI_PROVIDER_UNAVAILABLE' });
    return real.generateInterviewerTurn(context);
  };
  fake.evaluateAnswer = (context) => real.evaluateAnswer(context);
  const agent = request.agent(createApp({ aiGateway: fake, sessionSecret: 'isolated-live-conversation-secret-value' }));
  await agent.post('/api/v1/auth/register').send({ email: 'live-conversation@example.invalid', password: 'SyntheticConversation123!', consentAccepted: true, consentVersion: 'test-v1' }).expect(201);
  await agent.patch('/api/v1/me').send({ selectedRoleId: 'backend-developer' }).expect(200);
  const outcomes = [];
  for (const language of ['en', 'hi']) {
    const created = await agent.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false, language, conversationEnabled: true, practiceStyle: 'CONCISE' });
    if (created.status !== 201) throw new Error(`SETUP_${created.body.error?.code ?? created.status}`);
    const { currentQuestion, session } = created.body.data;
    const root = `/api/v1/interviews/${session.id}/conversation`;
    const firstAnswer = language === 'hi' ? 'मैं पहले एक लॉक लगाऊंगा।' : 'I would use a lock.';
    const payload = { questionId: currentQuestion.id, answerText: firstAnswer };
    if (language === 'en') {
      const failed = await agent.post(`${root}/turns`).set('Idempotency-Key', `live-${language}-first`).send(payload);
      assert.equal(failed.status, 503);
      const pending = await agent.get(root).query({ questionId: currentQuestion.id }).expect(200);
      assert.equal(pending.body.data.pending.answerText, firstAnswer);
    }
    const turn = await agent.post(`${root}/turns`).set('Idempotency-Key', `live-${language}-first`).send(payload);
    if (turn.status !== 200) throw new Error(`TURN_${turn.body.error?.code ?? turn.status}`);
    const decision = turn.body.data.decision;
    if (['ASK_FOLLOW_UP', 'CLARIFY'].includes(decision)) {
      const answer = language === 'hi' ? 'मैं परीक्षण करूँगा और आवश्यक होने पर साझा स्थिति को सुरक्षित रखूँगा।' : 'I would test concurrent requests and protect shared updates.';
      const followUp = await agent.post(`${root}/turns`).set('Idempotency-Key', `live-${language}-second`).send({ questionId: currentQuestion.id, answerText: answer });
      if (followUp.status !== 200) throw new Error(`FOLLOWUP_${followUp.body.error?.code ?? followUp.status}`);
      assert.equal(followUp.body.data.decision, 'ACCEPT_AND_SCORE');
    }
    const committed = await agent.post(`${root}/commit`).send({ questionId: currentQuestion.id });
    if (committed.status !== 200) throw new Error(`COMMIT_${committed.body.error?.code ?? committed.status}`);
    assert.equal(committed.body.data.session.answeredCount, 1);
    const saved = await agent.get(`/api/v1/interviews/${session.id}`).expect(200);
    assert.equal(saved.body.data.session.answeredCount, 1);
    outcomes.push({ language, decision, savedAnswers: saved.body.data.session.answeredCount });
  }
  console.log(JSON.stringify({ passed: true, synthetic: true, database: 'isolated', provider: 'live interviewer and evaluation; simulated questions', transientFailureRecovered: true, outcomes, fullInterviewValidated: false }));
} catch (error) {
  const code = typeof error.message === 'string' && /^(SETUP|TURN|FOLLOWUP|COMMIT)_[A-Z0-9_]+$/.test(error.message) ? error.message : 'VALIDATION_OR_TRANSPORT_FAILURE';
  console.error(`Live conversation check did not complete: ${code}.`);
  process.exitCode = 1;
} finally {
  if (started) await stopTestDatabase();
}
