// Real browser, API and isolated in-memory MongoDB; AI provider and media devices are simulated.
// This creates no data in the user's database and makes no provider calls.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium, firefox } from 'playwright';
import { createServer } from 'vite';
import AxeBuilder from '@axe-core/playwright';
import express from 'express';
import multer from 'multer';
import { Groq } from 'groq-sdk';
import { createApp } from '../apps/api/src/app.js';
import { createGroqAiGateway } from '../apps/api/src/modules/interviews/groq.ai.js';
import { InterviewSession } from '../apps/api/src/modules/interviews/interview.model.js';
import { createFakeAiGateway, defaultEvaluation, defaultQuestion } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const webOrigin = 'http://127.0.0.1:5182';
const browserName = process.env.VIDEO_SMOKE_BROWSER ?? 'chromium';
if (!['chromium', 'firefox'].includes(browserName)) throw new Error('Use chromium or firefox for VIDEO_SMOKE_BROWSER.');
const realGateway = process.env.VIDEO_SMOKE_REAL_GATEWAY === '1';
const retryEvaluation = process.env.VIDEO_SMOKE_RETRY_EVALUATION === '1';
const retryTranscription = process.env.VIDEO_SMOKE_RETRY_TRANSCRIPTION === '1';
if (realGateway && (retryEvaluation || retryTranscription)) throw new Error('Run gateway and simulated failure checks separately.');
const calls = { transcriptions: 0, evaluations: 0, questions: 0 };
let aiGateway;
let databaseStarted = false;
let apiServer;
let webServer;
let browser;
let providerServer;
try {
  if (realGateway) {
    const provider = express();
    provider.use(express.json());
    provider.post('/openai/v1/audio/transcriptions', multer({ storage: multer.memoryStorage() }).single('file'), (req, res) => {
      assert.ok(req.file?.size > 0);
      assert.match(req.file.mimetype, /^audio\//);
      assert.equal(req.body.model, 'whisper-test');
      calls.transcriptions += 1;
      res.json({ text: 'A transcribed technical answer.' });
    });
    provider.post('/openai/v1/chat/completions', (req, res) => {
      const operation = req.body.response_format?.json_schema?.name;
      const contextMatch = req.body.messages?.[1]?.content?.match(/<UNTRUSTED_CONTEXT>\s*([\s\S]*?)\s*<\/UNTRUSTED_CONTEXT>/);
      assert.ok(contextMatch);
      const context = JSON.parse(contextMatch[1]);
      assert.equal(JSON.stringify(context).includes('videoMetrics'), false);
      let output;
      if (operation === 'generate_question') { calls.questions += 1; output = defaultQuestion(context); }
      else if (operation === 'evaluate_answer') { calls.evaluations += 1; output = defaultEvaluation(context); }
      else throw new Error('Unexpected structured operation.');
      res.json({ id: 'local-test', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(output) } }] });
    });
    providerServer = provider.listen(0, '127.0.0.1');
    await once(providerServer, 'listening');
    const client = new Groq({ apiKey: 'local-test-only', baseURL: `http://127.0.0.1:${providerServer.address().port}`, maxRetries: 0 });
    aiGateway = createGroqAiGateway({ client, maximumRetries: 0, model: 'llama-test', transcriptionModel: 'whisper-test' });
  } else aiGateway = createFakeAiGateway({
    ...(retryEvaluation ? { evaluationFactory: (context, callNumber) => callNumber <= 2 ? { invalid: true } : defaultEvaluation(context) } : {}),
    ...(retryTranscription ? { transcriptionFactory: (_input, callNumber) => { if (callNumber === 1) throw new Error('Simulated transcription failure'); return 'A transcribed technical answer.'; } } : {}),
  });
  await startTestDatabase();
  databaseStarted = true;
  const app = createApp({ aiGateway, sessionSecret: 'local-integration-smoke-secret-at-least-32-chars', webOrigin });
  apiServer = app.listen(0, '127.0.0.1');
  await once(apiServer, 'listening');
  const apiBase = `http://127.0.0.1:${apiServer.address().port}/api/v1`;
  process.env.VITE_API_BASE_URL = apiBase;
  webServer = await createServer({
    configFile: fileURLToPath(new URL('../apps/web/vite.config.js', import.meta.url)),
    root: fileURLToPath(new URL('../apps/web/', import.meta.url)),
    server: { host: '127.0.0.1', port: 5182, strictPort: true },
    logLevel: 'error',
  });
  await webServer.listen();
  browser = browserName === 'firefox'
    ? await firefox.launch({ headless: true, firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true } })
    : await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const context = await browser.newContext();
  const page = await context.newPage();
  const unexpectedOrigins = new Set();
  const answerPayloads = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (![webOrigin, new URL(apiBase).origin].includes(url.origin)) unexpectedOrigins.add(url.origin);
    if (url.origin === new URL(apiBase).origin && url.pathname.endsWith('/answers') && request.method() === 'POST') {
      answerPayloads.push(request.postDataJSON());
    }
  });
  const accessibility = process.env.VIDEO_SMOKE_ACCESSIBILITY === '1';
  if (accessibility) await page.setViewportSize({ width: 320, height: 800 });
  const checkAccessibility = async (selector) => {
    if (!accessibility) return;
    const result = await new AxeBuilder({ page }).include(selector).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    assert.deepEqual(result.violations.map(({ id, description }) => ({ id, description })), []);
    const overflows = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(overflows, false, `Page overflows horizontally at 320px while checking ${selector}`);
  };
  await page.addInitScript(() => { window.speechSynthesis?.cancel(); window.speechSynthesis?.pause(); });
  await page.goto(webOrigin);
  const interviewId = await page.evaluate(async (base) => {
    const request = async (path, method, body) => {
      const response = await fetch(`${base}${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const payload = await response.json();
      if (!response.ok) throw new Error(`${path}: ${JSON.stringify(payload.error)}`);
      return payload.data;
    };
    await request('/auth/register', 'POST', { email: 'video-smoke@example.com', password: 'VideoSmoke123!', consentAccepted: true, consentVersion: 'test-v1' });
    await request('/me', 'PATCH', { selectedRoleId: 'backend-developer' });
    const created = await request('/interviews', 'POST', { mode: 'VIDEO', roleId: 'backend-developer', useResume: false, mediaConsent: { camera: true, microphone: true } });
    return created.session.id;
  }, apiBase);
  await page.goto(`${webOrigin}/interviews/${interviewId}`);
  const analysisCheckbox = page.getByRole('checkbox', { name: /analyze camera visibility/i });
  await analysisCheckbox.waitFor();
  await checkAccessibility('form');
  if (accessibility) {
    await analysisCheckbox.focus();
    await page.keyboard.press('Space');
    assert.equal(await analysisCheckbox.isChecked(), true, 'Analysis opt-in must work from the keyboard.');
  } else await analysisCheckbox.check();
  await page.getByRole('button', { name: /start camera\/microphone recording/i }).click();
  await page.waitForTimeout(12000);
  await page.getByRole('button', { name: /stop and transcribe/i }).click();
  if (retryTranscription) {
    await page.getByText(/Camera observations will be attached only if transcription/).waitFor();
    await page.getByRole('button', { name: 'Retry transcription' }).click();
  }
  await page.waitForFunction(() => document.querySelector('textarea')?.value === 'A transcribed technical answer.');
  await page.getByRole('button', { name: 'Submit answer' }).click();
  if (retryEvaluation) {
    await page.getByRole('heading', { name: /interview step needs to be retried/i }).waitFor();
    const failed = await InterviewSession.findById(interviewId).lean();
    assert.equal(failed.status, 'ERROR');
    assert.ok(failed.items[0].answer.videoMetrics.sampleCount >= 3);
    assert.equal(failed.items[0].evaluation, null);
    await page.reload();
    await page.getByRole('button', { name: 'Retry AI step' }).click();
  }
  await page.getByRole('heading', { name: 'Camera movement' }).waitFor();
  await page.getByText(/Recording time: \d+ seconds/).first().waitFor();
  await checkAccessibility('section[aria-labelledby="feedback-title"]');
  const saved = await InterviewSession.findById(interviewId).lean();
  assert.ok(saved.items[0].answer.videoMetrics.sampleCount >= 3);
  assert.ok(saved.items[0].answer.videoMetrics.analysisDurationMs >= 9000);
  assert.ok(saved.items[0].answer.videoMetrics.consentedAt);
  assert.equal(saved.items[0].answer.text, 'A transcribed technical answer.');
  assert.equal(realGateway ? calls.transcriptions : aiGateway.transcriptionCalls.length, retryTranscription ? 2 : 1);
  if (retryTranscription) assert.deepEqual(aiGateway.transcriptionCalls[0].buffer, aiGateway.transcriptionCalls[1].buffer);
  assert.equal(saved.items[0].evaluation.answerScore, 80);
  for (let question = 2; question <= 10; question += 1) {
    await page.getByRole('button', { name: 'Continue to next question' }).click();
    if (question === 2) {
      // Withdraw consent after a take with observations, then record again and submit.
      await analysisCheckbox.check();
      await page.getByRole('button', { name: /start camera\/microphone recording/i }).click();
      await page.waitForTimeout(6000);
      await page.getByRole('button', { name: /stop and transcribe/i }).click();
      await page.getByText(/Camera analysis complete/).waitFor();
      await page.waitForFunction(() => !document.querySelector('textarea')?.disabled);
      await analysisCheckbox.uncheck();
      await page.getByRole('button', { name: /start camera\/microphone recording/i }).click();
      await page.waitForTimeout(1000);
      await page.getByRole('button', { name: /stop and transcribe/i }).click();
      await page.getByRole('button', { name: 'Submit answer' }).waitFor({ state: 'visible' });
      await page.waitForFunction(() => !document.querySelector('textarea')?.disabled);
    }
    await page.getByRole('textbox', { name: 'Answer transcript' }).fill(`A typed answer for question ${question}.`);
    await page.getByRole('button', { name: 'Submit answer' }).click();
    await page.getByRole('heading', { name: 'Score: 80/100' }).waitFor();
  }
  await page.getByRole('button', { name: 'View final result' }).click();
  await page.getByRole('heading', { name: 'Camera practice summary' }).waitFor();
  await page.getByText(/Recording time: \d+ seconds across 1 of 1 analyzed answers/).waitFor();
  await checkAccessibility('section[aria-labelledby="camera-summary-title"]');
  await page.getByRole('link', { name: 'Return to dashboard' }).click();
  await page.getByRole('heading', { name: 'Camera practice history' }).waitFor();
  await checkAccessibility('section[aria-labelledby="camera-trend-title"]');
  const trend = page.getByRole('list', { name: 'Recent performance scores' });
  await trend.getByText(/Video/).waitFor();
  await page.getByLabel('Performance mode').selectOption('TEXT');
  await page.getByText(/no completed technical sessions in the recent window match this mode/i).waitFor();
  await page.getByLabel('Performance mode').selectOption('VIDEO');
  await trend.getByText(/Video/).waitFor();
  assert.match(await page.locator('section[aria-labelledby="camera-trend-title"]').innerText(), /Video · technical/);
  await checkAccessibility('article[aria-labelledby="performance-title"]');
  const afterCompletion = await InterviewSession.findById(interviewId).lean();
  assert.equal(afterCompletion.items.length, 10);
  assert.equal(afterCompletion.status, 'COMPLETED');
  assert.ok(afterCompletion.items.slice(1).every((item) => item.answer.videoMetrics == null));
  assert.deepEqual([...unexpectedOrigins], [], 'The browser made an unexpected external request.');
  assert.equal(answerPayloads.length, 10);
  for (const payload of answerPayloads) {
    assert.ok(Object.keys(payload).every((key) => ['answerText', 'durationMs', 'questionId', 'source', 'videoMetrics', 'videoAnalysisConsent'].includes(key)), 'Answer payload contains an unexpected field.');
  }
  assert.equal(answerPayloads[1].videoMetrics, undefined);
  assert.equal(answerPayloads[1].videoAnalysisConsent, undefined);
  assert.equal(realGateway ? calls.evaluations : aiGateway.evaluationCalls.length, retryEvaluation ? 12 : 10);
  if (realGateway) assert.equal(calls.questions, 10);
  const history = await page.evaluate(async ({ base, interviewId: id }) => {
    const read = async () => (await (await fetch(`${base}/dashboard?roleId=backend-developer`, { credentials: 'include' })).json()).data.videoTrend;
    const before = await read();
    const deletion = await fetch(`${base}/interviews/${id}`, { method: 'DELETE', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmation: 'DELETE' }) });
    if (!deletion.ok) throw new Error('Interview deletion failed.');
    return { before, after: await read() };
  }, { base: apiBase, interviewId });
  assert.equal(history.before.length, 1);
  assert.equal(history.before[0].id, interviewId);
  assert.equal(history.after.length, 0);
  assert.equal(await InterviewSession.findById(interviewId), null);
  console.log(JSON.stringify({ browser: browserName, passed: true, questions: 10, videoSamples: saved.items[0].answer.videoMetrics.sampleCount, consentWithdrawnOnRetry: true, unexpectedBrowserOrigins: [...unexpectedOrigins], dashboardAndDeletion: true, accessibility, retryEvaluation, retryTranscription, gateway: realGateway ? 'real-sdk-local-stub' : 'fake' }));
} finally {
  await browser?.close();
  await webServer?.close();
  if (apiServer) await new Promise((resolve, reject) => apiServer.close((error) => error ? reject(error) : resolve()));
  if (databaseStarted) await stopTestDatabase();
  if (providerServer) await new Promise((resolve, reject) => providerServer.close((error) => error ? reject(error) : resolve()));
}
