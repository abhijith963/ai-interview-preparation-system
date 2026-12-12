// Integration drill: kill only our own child API process, using a temporary synthetic database.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import MongoStore from 'connect-mongo';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../apps/api/src/app.js';
import { connectDatabase, disconnectDatabase } from '../apps/api/src/config/database.js';
import { AUTH_SESSION_COLLECTION_NAME } from '../apps/api/src/config/session.js';
import { createFakeAiGateway, defaultEvaluation } from '../apps/api/test/helpers/fake-ai-gateway.js';

const secret = 'synthetic-crash-recovery-session-secret';
if (process.env.ISOLATED_CRASH_DRILL_CHILD === '1') {
  const uri = process.env.ISOLATED_CRASH_DRILL_URI;
  if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/(?:\?.*)?$/.test(uri ?? '') || uri.includes(':27029/')) throw new Error('Unsafe drill database URI.');
  await connectDatabase(uri);
  const store = MongoStore.create({ mongoUrl: uri, collectionName: AUTH_SESSION_COLLECTION_NAME, stringify: false, ttl: 3600 });
  const aiGateway = createFakeAiGateway({ evaluationFactory: async (context) => {
    if (process.env.ISOLATED_CRASH_DRILL_HOLD === '1') {
      process.send?.({ event: 'evaluation-started' });
      await new Promise(() => {});
    }
    return defaultEvaluation(context);
  } });
  const api = createApp({ aiGateway, sessionSecret: secret, sessionStore: store }).listen(0, '127.0.0.1');
  await once(api, 'listening');
  process.send?.({ event: 'ready', port: api.address().port });
  process.on('SIGTERM', () => api.close(async () => { await store.close(); await disconnectDatabase(); process.exit(0); }));
} else {
  let database;
  let child;
  const spawnApi = async (hold) => {
    const next = fork(fileURLToPath(import.meta.url), [], { env: { ...process.env, ISOLATED_CRASH_DRILL_CHILD: '1', ISOLATED_CRASH_DRILL_URI: database.getUri(), ISOLATED_CRASH_DRILL_HOLD: hold ? '1' : '0' }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    const [message] = await Promise.race([once(next, 'message'), once(next, 'exit').then(() => { throw new Error('Test API exited before readiness.'); })]);
    if (message.event !== 'ready') throw new Error('Test API did not start correctly.');
    return { process: next, base: `http://127.0.0.1:${message.port}/api/v1` };
  };
  const jsonRequest = async (base, route, method, body, cookie) => {
    const response = await fetch(`${base}${route}`, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { response, payload: response.status === 204 ? null : await response.json() };
  };
  try {
    database = await MongoMemoryServer.create({ binary: { systemBinary: '/usr/bin/mongod' } });
    await connectDatabase(database.getUri());
    let api = await spawnApi(true);
    child = api.process;
    const registered = await jsonRequest(api.base, '/auth/register', 'POST', { email: 'crash-drill@example.invalid', password: 'SyntheticCrash123!', consentAccepted: true, consentVersion: 'test-v1' });
    assert.equal(registered.response.status, 201);
    const cookie = registered.response.headers.get('set-cookie').split(';')[0];
    assert.equal((await jsonRequest(api.base, '/me', 'PATCH', { selectedRoleId: 'backend-developer' }, cookie)).response.status, 200);
    const created = await jsonRequest(api.base, '/interviews', 'POST', { roleId: 'backend-developer', useResume: false }, cookie);
    assert.equal(created.response.status, 201);
    const { session, currentQuestion } = created.payload.data;
    const started = once(child, 'message');
    const pending = fetch(`${api.base}/interviews/${session.id}/answers`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', 'Idempotency-Key': 'synthetic-crash-answer' }, body: JSON.stringify({ questionId: currentQuestion.id, answerText: 'Synthetic answer saved before the crash.' }) }).catch(() => null);
    assert.equal((await started)[0].event, 'evaluation-started');
    const before = await mongoose.connection.db.collection('interviewsessions').findOne({ _id: new mongoose.Types.ObjectId(session.id) });
    assert.equal(before.status, 'EVALUATING_ANSWER');
    assert.equal(before.items[0].answer.text, 'Synthetic answer saved before the crash.');
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
    await pending;
    child = null;
    await mongoose.connection.db.collection('interviewsessions').updateOne({ _id: before._id }, { $set: { updatedAt: new Date(Date.now() - 11 * 60_000) } });
    api = await spawnApi(false);
    child = api.process;
    const restored = await jsonRequest(api.base, `/interviews/${session.id}`, 'GET', null, cookie);
    assert.equal(restored.response.status, 200);
    assert.equal(restored.payload.data.session.status, 'EVALUATING_ANSWER');
    const recovered = await jsonRequest(api.base, `/interviews/${session.id}/retry`, 'POST', {}, cookie);
    assert.equal(recovered.response.status, 200);
    assert.equal(recovered.payload.data.evaluation.answerScore, 80);
    const final = await mongoose.connection.db.collection('interviewsessions').findOne({ _id: before._id });
    assert.equal(final.items[0].answer.text, before.items[0].answer.text);
    assert.equal(final.items.filter((item) => item.evaluation).length, 1);
    assert.equal(final.items.length, 2);
    console.log(JSON.stringify({ passed: true, killedApiChild: true, database: 'isolated', provider: 'simulated', sessionSurvived: true, savedAnswerRecovered: true, evaluations: 1, staleTime: 'simulated' }));
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; }
    await disconnectDatabase();
    await database?.stop();
  }
}
