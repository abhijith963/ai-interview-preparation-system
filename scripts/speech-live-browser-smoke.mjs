// Live text-to-speech with a synthetic question and isolated temporary database. May incur charges.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium, firefox } from 'playwright';
import { createServer } from 'vite';
import { createApp } from '../apps/api/src/app.js';
import { loadEnvironment } from '../apps/api/src/config/env.js';
import { createGroqClient } from '../apps/api/src/lib/groq.js';
import { createGroqAiGateway } from '../apps/api/src/modules/interviews/groq.ai.js';
import { createFakeAiGateway } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const environment = loadEnvironment();
if (!environment.GROQ_API_KEY) throw new Error('A configured provider key is required.');
const webOrigin = 'http://127.0.0.1:5185';
const browserName = process.env.SPEECH_SMOKE_BROWSER ?? 'chromium';
if (!['chromium', 'firefox'].includes(browserName)) throw new Error('Use chromium or firefox for SPEECH_SMOKE_BROWSER.');
let databaseStarted = false;
let apiServer;
let webServer;
let browser;
try {
  await startTestDatabase();
  databaseStarted = true;
  const liveGateway = createGroqAiGateway({ client: createGroqClient({ apiKey: environment.GROQ_API_KEY, timeoutMs: environment.GROQ_REQUEST_TIMEOUT_MS }), maximumRetries: environment.GROQ_MAX_RETRIES, model: environment.GROQ_MODEL });
  const aiGateway = createFakeAiGateway();
  aiGateway.synthesizeSpeech = (text) => liveGateway.synthesizeSpeech(text);
  apiServer = createApp({ aiGateway, sessionSecret: 'isolated-speech-browser-smoke-secret-value', webOrigin }).listen(0, '127.0.0.1');
  await once(apiServer, 'listening');
  const apiBase = `http://127.0.0.1:${apiServer.address().port}/api/v1`;
  process.env.VITE_API_BASE_URL = apiBase;
  webServer = await createServer({ configFile: fileURLToPath(new URL('../apps/web/vite.config.js', import.meta.url)), root: fileURLToPath(new URL('../apps/web/', import.meta.url)), server: { host: '127.0.0.1', port: 5185, strictPort: true }, logLevel: 'error' });
  await webServer.listen();
  browser = await (browserName === 'firefox' ? firefox : chromium).launch({ headless: true });
  const page = await browser.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: undefined });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, value: undefined });
  });
  await page.goto(webOrigin);
  const interviewId = await page.evaluate(async (base) => {
    const post = async (route, method, body) => {
      const response = await fetch(`${base}${route}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(`Synthetic setup failed: ${response.status}`);
      return (await response.json()).data;
    };
    await post('/auth/register', 'POST', { email: 'synthetic-speech@example.invalid', password: 'SyntheticSpeech123!', consentAccepted: true, consentVersion: 'test-v1' });
    await post('/me', 'PATCH', { selectedRoleId: 'backend-developer' });
    const created = await post('/interviews', 'POST', { roleId: 'backend-developer', useResume: false, mode: 'VOICE', mediaConsent: { microphone: true } });
    return created.session.id;
  }, apiBase);
  await page.goto(`${webOrigin}/interviews/${interviewId}`);
  await page.getByRole('button', { name: 'Play question' }).click();
  const player = page.getByLabel('Question audio');
  await player.waitFor({ timeout: 45_000 });
  await page.waitForFunction(() => {
    const audio = document.querySelector('audio[aria-label="Question audio"]');
    return audio && audio.readyState >= 2 && Number.isFinite(audio.duration) && audio.duration > 0;
  }, null, { timeout: 45_000 });
  const playback = await player.evaluate(async (audio) => {
    audio.muted = true;
    try { await audio.play(); return { started: true, duration: audio.duration }; } catch (error) { return { started: false, reason: error.name }; }
  });
  assert.equal(playback.started, true, `Browser could not play returned audio (${playback.reason}).`);
  await page.waitForFunction(() => document.querySelector('audio[aria-label="Question audio"]')?.currentTime > 0, null, { timeout: 10_000 });
  console.log(JSON.stringify({ passed: true, provider: 'live speech', interviewAi: 'simulated', database: 'isolated', browser: `headless ${browserName}`, decoded: true, playbackAdvanced: true, audibleOutput: 'not verified', durationSeconds: Math.round(playback.duration) }));
} finally {
  await browser?.close();
  await webServer?.close();
  if (apiServer) await new Promise((resolve) => apiServer.close(resolve));
  if (databaseStarted) await stopTestDatabase();
}
