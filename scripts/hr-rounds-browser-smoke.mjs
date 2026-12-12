// Isolated temporary database and simulated AI; never touches saved interviews.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { createServer } from 'vite';
import { createApp } from '../apps/api/src/app.js';
import { createFakeAiGateway } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const webOrigin = 'http://127.0.0.1:5186';
const pack = process.env.HR_SMOKE_PACK ?? 'BEHAVIORAL';
if (!['BEHAVIORAL', 'HR', 'MIXED'].includes(pack)) throw new Error('Unsupported HR smoke-test pack.');
const complete = process.env.HR_SMOKE_COMPLETE === '1';
const accessibility = process.env.HR_SMOKE_ACCESSIBILITY === '1';
const conversational = process.env.HR_SMOKE_CONVERSATION === '1';
if (conversational && !complete) throw new Error('Conversational HR smoke requires a complete session.');
let apiServer;
let webServer;
let browser;
let databaseStarted = false;
try {
  await startTestDatabase();
  databaseStarted = true;
  const aiGateway = createFakeAiGateway();
  if (conversational) aiGateway.generateInterviewerTurn = async ({ previousTurns }) => previousTurns.length === 0
    ? { decision: 'ASK_FOLLOW_UP', interviewerText: 'Can you give a concrete example?' }
    : { decision: 'ACCEPT_AND_SCORE', interviewerText: null };
  apiServer = createApp({ aiGateway, sessionSecret: 'isolated-hr-browser-smoke-test-secret', webOrigin }).listen(0, '127.0.0.1');
  await once(apiServer, 'listening');
  const apiBase = `http://127.0.0.1:${apiServer.address().port}/api/v1`;
  process.env.VITE_API_BASE_URL = apiBase;
  webServer = await createServer({ configFile: fileURLToPath(new URL('../apps/web/vite.config.js', import.meta.url)), root: fileURLToPath(new URL('../apps/web/', import.meta.url)), server: { host: '127.0.0.1', port: 5186, strictPort: true }, logLevel: 'error' });
  await webServer.listen();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  let streamRequests = 0;
  page.on('request', (request) => { if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/conversation/turns/stream')) streamRequests += 1; });
  if (accessibility) await page.setViewportSize({ width: 320, height: 800 });
  const checkPage = async (label) => {
    if (!accessibility) return;
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']).analyze();
    assert.deepEqual(result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), [], `${label}: accessibility violations`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${label}: horizontal overflow at 320px`);
  };
  await page.goto(webOrigin);
  await page.evaluate(async (base) => {
    const request = async (path, method, body) => {
      const response = await fetch(`${base}${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(`Setup failed: ${response.status}`);
    };
    await request('/auth/register', 'POST', { email: 'hr-smoke@example.com', password: 'BehavioralSmoke123!', consentAccepted: true, consentVersion: 'test-v1' });
    await request('/me', 'PATCH', { selectedRoleId: 'backend-developer' });
  }, apiBase);
  await page.goto(`${webOrigin}/interviews/new`);
  await page.getByLabel('Interview rounds').selectOption(pack);
  await page.getByLabel('Interviewer style').selectOption('SUPPORTIVE');
  await page.getByText(/Starting an interview can use AI-provider requests/).waitFor();
  await page.getByText(/Viewing saved interview results does not generate AI requests/).waitFor();
  if (conversational) await page.getByLabel('Enable conversational follow-ups').check();
  await checkPage('interview setup');
  await page.getByRole('button', { name: 'Start 10-question interview' }).click();
  await page.getByText(/Take your time\./).waitFor();
  await checkPage('behavioral question');
  const submitAnswer = async (answer) => {
    if (!conversational) {
      await page.getByLabel('Your written answer').fill(answer);
      await page.getByRole('button', { name: 'Submit answer' }).click();
      return;
    }
    await page.getByLabel('Your answer', { exact: true }).fill(answer);
    await page.getByRole('button', { name: 'Send answer' }).click();
    await page.getByText('Can you give a concrete example?', { exact: false }).waitFor();
    await page.getByLabel('Your answer', { exact: true }).fill('I checked the evidence and explained the result to the team.');
    await page.getByRole('button', { name: 'Send answer' }).click();
    await page.getByRole('button', { name: 'Evaluate answer' }).click();
  };
  await submitAnswer('I helped my team resolve a difficult issue.');
  await page.getByRole('heading', { name: 'Your STAR feedback' }).waitFor();
  await page.getByText('Use a specific example.').waitFor();
  await checkPage('STAR feedback');
  if (complete) {
    for (let question = 2; question <= 10; question += 1) {
      await page.getByRole('button', { name: 'Continue to next question' }).click();
      await submitAnswer(`Example response for question ${question}.`);
      const technical = pack === 'MIXED' && question >= 2 && question <= 5;
      await page.getByRole('heading', { name: technical ? 'Score: 80/100' : 'Your STAR feedback' }).waitFor();
    }
    await page.getByRole('button', { name: 'View final result' }).click();
    assert.equal(aiGateway.evaluationCalls.length, pack === 'MIXED' ? 4 : 0);
    assert.equal(aiGateway.starEvaluationCalls.length, pack === 'MIXED' ? 6 : 10);
    if (conversational) {
      assert.equal(streamRequests, 20);
      assert.ok(aiGateway.evaluationCalls.every((call) => call.conversationTurns.length === 2));
      assert.ok(aiGateway.starEvaluationCalls.every((call) => call.answerText.includes('I checked the evidence')));
    }
  } else {
    assert.equal(aiGateway.starEvaluationCalls.length, 1);
    assert.equal(aiGateway.evaluationCalls.length, 0);
    await page.getByRole('button', { name: 'Continue to next question' }).click();
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'End interview' }).click();
  }
  await page.getByRole('heading', { name: 'Session result' }).waitFor();
  await page.getByRole('heading', { name: 'Round breakdown' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Written-answer performance' }).count(), complete && pack === 'MIXED' ? 1 : 0);
  await page.locator('summary').filter({ hasText: 'Question 1:' }).click();
  await page.locator('details').filter({ hasText: 'Question 1:' }).getByText('Use a specific example.').waitFor();
  await checkPage('STAR report');
  const dashboard = await page.request.get(`${apiBase}/dashboard?roleId=backend-developer`);
  assert.equal((await dashboard.json()).data.performanceTrend.length, 0);
  await page.goto(`${webOrigin}/dashboard`);
  await page.getByRole('heading', { name: 'STAR practice history' }).waitFor();
  await page.getByText('No voice observations in those recent sessions.').waitFor();
  await page.locator('section[aria-labelledby="star-history-title"]').getByText(/STAR answers/).waitFor();
  await checkPage('dashboard');
  assert.equal(await page.getByText('No STAR feedback in those recent sessions.').count(), 0);
  console.log(JSON.stringify({ passed: true, database: 'isolated', provider: 'simulated', pack, complete, conversational, streamRequests, accessibility }));
} finally {
  await browser?.close();
  await webServer?.close();
  if (apiServer) await new Promise((resolve) => apiServer.close(resolve));
  if (databaseStarted) await stopTestDatabase();
}
