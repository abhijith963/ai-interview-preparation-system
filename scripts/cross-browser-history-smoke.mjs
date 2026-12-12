// Synthetic accounts and interviews only. This never connects to the demo or Groq.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import MongoStore from 'connect-mongo';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { chromium, firefox } from 'playwright';
import { createServer } from 'vite';
import { createApp } from '../apps/api/src/app.js';
import { connectDatabase, disconnectDatabase } from '../apps/api/src/config/database.js';
import { AUTH_SESSION_COLLECTION_NAME } from '../apps/api/src/config/session.js';
import { createFakeAiGateway } from '../apps/api/test/helpers/fake-ai-gateway.js';

const origin = 'http://127.0.0.1:5185';
const secret = 'isolated-cross-browser-history-secret-value';
const exercisePagination = process.env.CROSS_BROWSER_HISTORY_PAGINATION === '1';
let database;
let store;
let api;
let web;
let chrome;
let ff;
let connected = false;
const aiGateway = createFakeAiGateway();
try {
  database = await MongoMemoryServer.create({ binary: { systemBinary: '/usr/bin/mongod' } });
  const mongoUrl = database.getUri();
  await connectDatabase(mongoUrl);
  connected = true;
  const startApi = async (port = 0) => {
    store = MongoStore.create({ mongoUrl, collectionName: AUTH_SESSION_COLLECTION_NAME, stringify: false, ttl: 3600 });
    api = createApp({ aiGateway, sessionSecret: secret, sessionStore: store, webOrigin: origin, ...(exercisePagination ? { rateLimits: { create: { limit: 50 } } } : {}) }).listen(port, '127.0.0.1');
    await once(api, 'listening');
  };
  await startApi();
  const port = api.address().port;
  const base = `http://127.0.0.1:${port}/api/v1`;
  process.env.VITE_API_BASE_URL = base;
  web = await createServer({ configFile: fileURLToPath(new URL('../apps/web/vite.config.js', import.meta.url)), root: fileURLToPath(new URL('../apps/web/', import.meta.url)), server: { host: '127.0.0.1', port: 5185, strictPort: true }, logLevel: 'error' });
  await web.listen();
  chrome = await chromium.launch({ headless: true });
  ff = await firefox.launch({ headless: true });
  const first = await (await chrome.newContext()).newPage();
  const second = await (await ff.newContext()).newPage();
  await first.goto(origin);
  const seeded = await first.evaluate(async ({ apiBase, exercisePagination }) => {
    const send = async (path, method, body) => {
      const response = await fetch(`${apiBase}${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'synthetic-browser-seed' }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(`Synthetic setup failed: ${response.status}`);
      return (await response.json()).data;
    };
    await send('/auth/register', 'POST', { email: 'cross-browser@example.invalid', password: 'SyntheticBrowser123!', consentAccepted: true, consentVersion: 'test-v1' });
    await send('/me', 'PATCH', { selectedRoleId: 'backend-developer' });
    const created = await send('/interviews', 'POST', { roleId: 'backend-developer', useResume: false });
    await send(`/interviews/${created.session.id}/answers`, 'POST', { questionId: created.currentQuestion.id, answerText: 'A synthetic answer saved for cross-browser verification.' });
    await send(`/interviews/${created.session.id}/complete`, 'POST', { endEarly: true });
    if (exercisePagination) {
      for (let index = 0; index < 20; index += 1) {
        const newer = await send('/interviews', 'POST', { roleId: 'backend-developer', useResume: false });
        await send(`/interviews/${newer.session.id}/answers`, 'POST', { questionId: newer.currentQuestion.id, answerText: `Synthetic newer answer ${index + 1}.` });
        await send(`/interviews/${newer.session.id}/complete`, 'POST', { endEarly: true });
      }
    }
    const active = await send('/interviews', 'POST', { roleId: 'backend-developer', useResume: false, mode: 'VIDEO', mediaConsent: { camera: true, microphone: true } });
    return { interviewId: created.session.id, activeInterviewId: active.session.id };
  }, { apiBase: base, exercisePagination });
  const providerCallsAfterSetup = [aiGateway.questionCalls.length, aiGateway.evaluationCalls.length, aiGateway.starEvaluationCalls.length, aiGateway.transcriptionCalls.length, aiGateway.speechCalls.length];
  await first.goto(`${origin}/interviews/${seeded.activeInterviewId}`);
  await first.getByRole('button', { name: 'Play question' }).waitFor();
  await first.reload();
  await first.getByRole('button', { name: 'Play question' }).waitFor();
  await first.goto(`${origin}/history`);
  if (exercisePagination) await first.getByRole('button', { name: 'Next' }).click();
  await first.locator(`a[href="/interviews/${seeded.interviewId}/results"]`).waitFor();
  await second.goto(`${origin}/auth`);
  await second.getByLabel('Email').fill('cross-browser@example.invalid');
  await second.getByLabel('Password').fill('SyntheticBrowser123!');
  await second.getByRole('button', { name: 'Sign in', exact: true }).last().click();
  await second.waitForURL('**/dashboard');
  await second.goto(`${origin}/history`);
  if (exercisePagination) await second.getByRole('button', { name: 'Next' }).click();
  const resultLink = second.locator(`a[href="/interviews/${seeded.interviewId}/results"]`);
  await resultLink.waitFor();
  assert.equal(await resultLink.getAttribute('href'), `/interviews/${seeded.interviewId}/results`);
  await resultLink.click();
  await second.getByRole('heading', { name: 'Session result' }).waitFor();
  await second.locator('summary').filter({ hasText: 'Question 1:' }).click();
  await second.getByText('A synthetic answer saved for cross-browser verification.').waitFor();
  await new Promise((resolve, reject) => api.close((error) => error ? reject(error) : resolve()));
  api = undefined;
  await store.close();
  store = undefined;
  await startApi(port);
  await Promise.all([first.reload(), second.reload()]);
  if (exercisePagination) await first.getByRole('button', { name: 'Next' }).click();
  await first.locator(`a[href="/interviews/${seeded.interviewId}/results"]`).waitFor();
  await second.getByRole('heading', { name: 'Session result' }).waitFor();
  assert.deepEqual([aiGateway.questionCalls.length, aiGateway.evaluationCalls.length, aiGateway.starEvaluationCalls.length, aiGateway.transcriptionCalls.length, aiGateway.speechCalls.length], providerCallsAfterSetup);
  console.log(JSON.stringify({ passed: true, browsers: ['chromium', 'firefox'], account: 'synthetic', database: 'isolated', provider: 'simulated', pagination: exercisePagination, loginAndSameReport: true, apiAndSessionStoreRestart: true, noProviderCallsForViewing: true }));
} finally {
  await chrome?.close();
  await ff?.close();
  await web?.close();
  if (api) await new Promise((resolve) => api.close(resolve));
  await store?.close();
  if (connected) await disconnectDatabase();
  await database?.stop();
}
