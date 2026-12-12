// Run against the local Vite preview. The interview API and media devices are simulated;
// the browser executes the real local face/pose models and camera pipeline.
import assert from 'node:assert/strict';
import { chromium, firefox } from 'playwright';

const base = process.env.VIDEO_SMOKE_BASE_URL ?? 'http://127.0.0.1:5180';
const browserName = process.env.VIDEO_SMOKE_BROWSER ?? 'chromium';
if (!['chromium', 'firefox'].includes(browserName)) throw new Error('Use chromium or firefox for VIDEO_SMOKE_BROWSER.');
const browser = browserName === 'firefox'
  ? await firefox.launch({ headless: true, firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true } })
  : await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const page = await browser.newPage();
const external = [];
let submitted;
page.on('request', (request) => {
  const url = new URL(request.url());
  if (![new URL(base).host, 'localhost:4000'].includes(url.host)) external.push(url.origin);
});
const role = { id: 'backend-developer', label: 'Backend Developer', domain: 'Backend' };
const question = { id: 'q1', position: 1, questionText: 'Explain an API.', difficulty: 'MEDIUM', primarySkillId: 'rest', questionType: 'ROLE_DOMAIN' };
const session = { id: 'i1', mode: 'VIDEO', status: 'AWAITING_ANSWER', role, answeredCount: 0, questionCount: 10, currentDifficulty: 'MEDIUM' };
await page.route('**/api/v1/**', async (route) => {
  if (route.request().method() === 'OPTIONS') {
    await route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'content-type,idempotency-key' } });
    return;
  }
  const path = new URL(route.request().url()).pathname;
  let data;
  if (path.endsWith('/me')) data = { user: { id: 'u1', displayName: 'Tester', selectedRoleId: role.id } };
  else if (path.endsWith('/transcriptions')) data = { transcript: 'An API validates and processes requests.' };
  else if (path.endsWith('/answers')) {
    submitted = route.request().postDataJSON();
    data = { session: { ...session, answeredCount: 1 }, nextQuestion: { ...question, id: 'q2', position: 2 }, evaluation: { answerScore: 80, difficultyTransition: { decision: 'HOLD' }, dimensionScores: { technicalAccuracy: 4 }, strengths: [], missingOrIncorrectPoints: [], improvementAdvice: [], resumeConsistency: { status: 'NOT_APPLICABLE' }, videoMetrics: submitted.videoMetrics } };
  } else data = { session, currentQuestion: question, error: null, lastEvaluation: null };
  await route.fulfill({ json: { data }, headers: { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true' } });
});
try {
  await page.goto(`${base}/interviews/i1`);
  await page.getByRole('checkbox', { name: /analyze camera visibility/i }).check();
  await page.getByRole('button', { name: /start camera\/microphone recording/i }).click();
  await page.waitForTimeout(12000);
  await page.getByRole('button', { name: /stop and transcribe/i }).click();
  await page.waitForFunction(() => document.querySelector('textarea')?.value === 'An API validates and processes requests.');
  await page.getByRole('button', { name: 'Submit answer' }).click();
  await page.getByRole('heading', { name: 'Camera movement' }).waitFor();
  if (process.env.VIDEO_SMOKE_SCREENSHOT) await page.screenshot({ path: process.env.VIDEO_SMOKE_SCREENSHOT, fullPage: true });
  assert.equal(submitted.videoAnalysisConsent, true);
  assert.ok(submitted.videoMetrics.sampleCount >= 3);
  assert.ok(submitted.videoMetrics.faceSampleCount >= 3, 'Face model must collect samples');
  assert.deepEqual(external, []);
  console.log(JSON.stringify({ browser: browserName, passed: true, metrics: submitted.videoMetrics, externalRequests: external }));
} finally {
  await browser.close();
}
