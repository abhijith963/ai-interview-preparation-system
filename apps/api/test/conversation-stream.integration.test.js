import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createFakeAiGateway } from './helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from './helpers/test-database.js';

before(startTestDatabase);
after(stopTestDatabase);
const secret = 'isolated-stream-test-secret-value-long-enough';
const parseStream = (response, callback) => {
  let text = '';
  response.setEncoding('utf8');
  response.on('data', (chunk) => { text += chunk; });
  response.on('end', () => callback(null, text));
  response.on('error', callback);
};
const events = (text) => text.trim().split('\n\n').map((block) => {
  const [event, data] = block.split('\n');
  return { event: event.slice(7), data: JSON.parse(data.slice(6)) };
});

test('streamed turns preserve the saved answer through failure, replay and commit', async () => {
  const gateway = createFakeAiGateway();
  let calls = 0;
  gateway.generateInterviewerTurn = async () => {
    calls += 1;
    if (calls === 1) throw new Error('private synthetic provider detail');
    return { decision: 'ACCEPT_AND_SCORE', interviewerText: null };
  };
  const app = createApp({ aiGateway: gateway, sessionSecret: secret });
  const owner = request.agent(app);
  await owner.post('/api/v1/auth/register').send({ email: 'stream@example.invalid', password: 'SyntheticStream123!', consentAccepted: true, consentVersion: 'test-v1' }).expect(201);
  await owner.patch('/api/v1/me').send({ selectedRoleId: 'backend-developer' }).expect(200);
  const created = (await owner.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false, conversationEnabled: true }).expect(201)).body.data;
  const root = `/api/v1/interviews/${created.session.id}/conversation`;
  const body = { questionId: created.currentQuestion.id, answerText: 'A synthetic answer to preserve.' };
  const send = () => owner.post(`${root}/turns/stream`).set('Idempotency-Key', 'stream-key-one').send(body).buffer(true).parse(parseStream).expect(200);
  const failed = await send();
  assert.match(failed.headers['content-type'], /^text\/event-stream/);
  assert.match(failed.headers['cache-control'], /no-store/);
  const first = events(failed.body);
  assert.deepEqual(first.map((event) => event.event), ['processing', 'error']);
  assert.equal(JSON.stringify(first).includes('private synthetic provider detail'), false);
  const state = (await owner.get(root).query({ questionId: body.questionId }).expect(200)).body.data;
  assert.equal(state.pending.answerText, body.answerText);
  const retry = events((await send()).body);
  assert.deepEqual(retry.map((event) => event.event), ['processing', 'result']);
  assert.equal(retry[1].data.data.decision, 'ACCEPT_AND_SCORE');
  const replay = events((await send()).body);
  assert.equal(replay[1].data.data.decision, 'ACCEPT_AND_SCORE');
  assert.equal(calls, 2);
  const commit = await owner.post(`${root}/commit`).send({ questionId: body.questionId }).expect(200);
  assert.equal(commit.body.data.session.answeredCount, 1);
  assert.equal(gateway.evaluationCalls.length, 1);
});

test('stream endpoint retains auth, ownership and input validation', async () => {
  const app = createApp({ aiGateway: createFakeAiGateway(), sessionSecret: secret });
  const path = '/api/v1/interviews/000000000000000000000000/conversation/turns/stream';
  await request(app).post(path).send({}).expect(401);
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/register').send({ email: 'stream-other@example.invalid', password: 'SyntheticStream123!', consentAccepted: true, consentVersion: 'test-v1' }).expect(201);
  await agent.post(path).send({}).expect(422);
  const response = await agent.post(path).set('Idempotency-Key', 'stream-foreign').send({ questionId: '000000000000000000000000', answerText: 'Synthetic answer.' }).buffer(true).parse(parseStream).expect(200);
  const records = events(response.body);
  assert.equal(records[1].event, 'error');
  assert.equal(records[1].data.error.code, 'INTERVIEW_NOT_FOUND');
});

test('a disconnected stream can recover and replay the saved answer without a second provider call', async () => {
  const gateway = createFakeAiGateway();
  let signalStarted;
  let release;
  const started = new Promise((resolve) => { signalStarted = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  gateway.generateInterviewerTurn = async () => {
    calls += 1;
    signalStarted();
    await gate;
    return { decision: 'ACCEPT_AND_SCORE', interviewerText: null };
  };
  const app = createApp({ aiGateway: gateway, sessionSecret: secret });
  const registration = await request(app).post('/api/v1/auth/register').send({ email: 'stream-disconnect@example.invalid', password: 'SyntheticStream123!', consentAccepted: true, consentVersion: 'test-v1' }).expect(201);
  const cookie = registration.headers['set-cookie'];
  await request(app).patch('/api/v1/me').set('Cookie', cookie).send({ selectedRoleId: 'backend-developer' }).expect(200);
  const created = (await request(app).post('/api/v1/interviews').set('Cookie', cookie).send({ roleId: 'backend-developer', useResume: false, conversationEnabled: true }).expect(201)).body.data;
  const root = `/api/v1/interviews/${created.session.id}/conversation`;
  const body = { questionId: created.currentQuestion.id, answerText: 'A synthetic answer saved across disconnect.' };
  const server = app.listen(0, '127.0.0.1');
  const controller = new AbortController();
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}${root}/turns/stream`, {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Cookie: cookie.map((value) => value.split(';')[0]).join('; '), 'Idempotency-Key': 'stream-disconnect-key' },
      body: JSON.stringify(body),
    });
    const first = await response.body.getReader().read();
    assert.match(new TextDecoder().decode(first.value), /event: processing/);
    await started;
    controller.abort();
    release();
    let state;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      state = (await request(app).get(root).set('Cookie', cookie).query({ questionId: body.questionId }).expect(200)).body.data;
      if (state.status === 'READY_TO_COMMIT') break;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    assert.equal(state.status, 'READY_TO_COMMIT');
    assert.equal(state.turns[0].answerText, body.answerText);
    const replay = await request(app).post(`${root}/turns/stream`).set('Cookie', cookie).set('Idempotency-Key', 'stream-disconnect-key').send(body).buffer(true).parse(parseStream).expect(200);
    assert.equal(events(replay.body)[1].data.data.decision, 'ACCEPT_AND_SCORE');
    assert.equal(calls, 1);
  } finally {
    controller.abort();
    release();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('a concurrent JSON retry cannot duplicate an in-flight streamed turn', async () => {
  const gateway = createFakeAiGateway();
  let signalStarted;
  let release;
  const started = new Promise((resolve) => { signalStarted = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  gateway.generateInterviewerTurn = async () => {
    calls += 1;
    signalStarted();
    await gate;
    return { decision: 'ACCEPT_AND_SCORE', interviewerText: null };
  };
  const app = createApp({ aiGateway: gateway, sessionSecret: secret });
  const registration = await request(app).post('/api/v1/auth/register').send({ email: 'stream-concurrent@example.invalid', password: 'SyntheticStream123!', consentAccepted: true, consentVersion: 'test-v1' }).expect(201);
  const cookie = registration.headers['set-cookie'];
  await request(app).patch('/api/v1/me').set('Cookie', cookie).send({ selectedRoleId: 'backend-developer' }).expect(200);
  const created = (await request(app).post('/api/v1/interviews').set('Cookie', cookie).send({ roleId: 'backend-developer', useResume: false, conversationEnabled: true }).expect(201)).body.data;
  const root = `/api/v1/interviews/${created.session.id}/conversation`;
  const body = { questionId: created.currentQuestion.id, answerText: 'A synthetic concurrent answer.' };
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}${root}/turns/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie.map((value) => value.split(';')[0]).join('; '), 'Idempotency-Key': 'stream-concurrent-key' },
      body: JSON.stringify(body),
    });
    const reader = response.body.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value), /event: processing/);
    await started;
    const competing = await request(app).post(`${root}/turns`).set('Cookie', cookie).set('Idempotency-Key', 'stream-concurrent-key').send(body).expect(409);
    assert.equal(competing.body.error.code, 'CONVERSATION_CONFLICT');
    const pending = (await request(app).get(root).set('Cookie', cookie).query({ questionId: body.questionId }).expect(200)).body.data;
    assert.equal(pending.pending.answerText, body.answerText);
    release();
    let output = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      output += new TextDecoder().decode(value);
    }
    assert.equal(events(output)[0].data.data.decision, 'ACCEPT_AND_SCORE');
    assert.equal(calls, 1);
    const committed = await request(app).post(`${root}/commit`).set('Cookie', cookie).send({ questionId: body.questionId }).expect(200);
    assert.equal(committed.body.data.session.answeredCount, 1);
    assert.equal(gateway.evaluationCalls.length, 1);
  } finally {
    release();
    await new Promise((resolve) => server.close(resolve));
  }
});
