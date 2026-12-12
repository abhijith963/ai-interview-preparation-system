// Temporary database and simulated AI. Never uses the preserved sample or Groq.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { createApp } from '../apps/api/src/app.js';
import { createFakeAiGateway } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';
import { startDemoWeb } from './preserved-demo-web.mjs';

const origin = 'http://127.0.0.1:5186';
let databaseStarted = false;
let api;
let web;
let browser;
try {
  await startTestDatabase();
  databaseStarted = true;
  const ai = createFakeAiGateway();
  api = createApp({ aiGateway: ai, sessionSecret: 'isolated-early-camera-dashboard-secret', webOrigin: origin }).listen(0, '127.0.0.1');
  await once(api, 'listening');
  const base = `http://127.0.0.1:${api.address().port}/api/v1`;
  process.env.VITE_API_BASE_URL = base;
  web = await startDemoWeb({ port: 5186 });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 320, height: 800 } });
  const page = await context.newPage();
  await page.goto(origin);
  const id = await page.evaluate(async (apiBase) => {
    const send = async (route, method, body) => {
      const response = await fetch(`${apiBase}${route}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'early-camera-smoke' }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(`Synthetic ${route} failed: ${response.status}`);
      return (await response.json()).data;
    };
    await send('/auth/register', 'POST', { email: 'early-camera@example.invalid', password: 'SyntheticCamera123!', consentAccepted: true, consentVersion: 'test-v1' });
    await send('/me', 'PATCH', { selectedRoleId: 'backend-developer' });
    const created = await send('/interviews', 'POST', { roleId: 'backend-developer', mode: 'VIDEO', roundPack: 'BEHAVIORAL', mediaConsent: { camera: true, microphone: true }, useResume: false });
    await send(`/interviews/${created.session.id}/answers`, 'POST', { questionId: created.currentQuestion.id, answerText: 'A synthetic teamwork example.', source: 'VOICE_TRANSCRIPT', durationMs: 5000, videoAnalysisConsent: true, videoMetrics: { analysisVersion: 'frame-motion-v1', sampleCount: 4, motionLevel: 0.2 } });
    await send(`/interviews/${created.session.id}/complete`, 'POST', { endEarly: true });
    return created.session.id;
  }, base);
  await page.goto(`${origin}/dashboard`);
  const section = page.locator('section[aria-labelledby="camera-trend-title"]');
  await section.getByText(/ended early/).waitFor();
  assert.equal(await section.locator(`a[href="/interviews/${id}/results"]`).count(), 1);
  assert.match(await section.innerText(), /1 analyzed answer turns/);
  const axe = await new AxeBuilder({ page }).include('section[aria-labelledby="camera-trend-title"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  assert.deepEqual(axe.violations.map(({ id: rule }) => rule), []);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  console.log(JSON.stringify({ passed: true, browser: 'headless Chromium', viewport: 320, database: 'isolated', provider: 'simulated', camera: 'synthetic metrics', endedEarly: true }));
} finally {
  await browser?.close();
  await web?.close();
  if (api) await new Promise((resolve) => api.close(resolve));
  if (databaseStarted) await stopTestDatabase();
}
