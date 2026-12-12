// Isolated synthetic interview; local Flite only, never calls Groq.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium, firefox } from 'playwright';
import { createServer } from 'vite';
import { createApp } from '../apps/api/src/app.js';
import { createLocalSpeech } from '../apps/api/src/modules/interviews/local-speech.js';
import { createFakeAiGateway } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const origin = 'http://127.0.0.1:5185';
const browserName = process.env.OFFLINE_SPEECH_BROWSER ?? 'chromium';
if (!['chromium', 'firefox'].includes(browserName)) throw new Error('Unsupported browser.');
const executable = fileURLToPath(new URL('../.local-tts/flite/usr/bin/flite', import.meta.url));
const libraryDirectory = fileURLToPath(new URL('../.local-tts/flite/usr/lib', import.meta.url));
let databaseStarted = false;
let api;
let web;
let browser;
try {
  await startTestDatabase();
  databaseStarted = true;
  const aiGateway = createFakeAiGateway();
  let onlineCalls = 0;
  aiGateway.synthesizeSpeech = async () => { onlineCalls += 1; throw new Error('Online voice must not be called.'); };
  const localSpeech = createLocalSpeech({ executable, libraryDirectory });
  api = createApp({ aiGateway, localSpeech, sessionSecret: 'offline-speech-isolated-test-secret-value', webOrigin: origin }).listen(0, '127.0.0.1');
  await once(api, 'listening');
  const apiBase = `http://127.0.0.1:${api.address().port}/api/v1`;
  process.env.VITE_API_BASE_URL = apiBase;
  web = await createServer({ configFile: fileURLToPath(new URL('../apps/web/vite.config.js', import.meta.url)), root: fileURLToPath(new URL('../apps/web/', import.meta.url)), server: { host: '127.0.0.1', port: 5185, strictPort: true }, logLevel: 'error' });
  await web.listen();
  browser = await (browserName === 'firefox' ? firefox : chromium).launch({ headless: true });
  const page = await browser.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: undefined });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, value: undefined });
  });
  await page.goto(origin);
  const interviewId = await page.evaluate(async (base) => {
    const send = async (route, method, body) => {
      const response = await fetch(`${base}${route}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(`Synthetic setup failed: ${response.status}`);
      return (await response.json()).data;
    };
    await send('/auth/register', 'POST', { email: 'offline-speech@example.invalid', password: 'SyntheticSpeech123!', consentAccepted: true, consentVersion: 'test-v1' });
    await send('/me', 'PATCH', { selectedRoleId: 'backend-developer' });
    return (await send('/interviews', 'POST', { roleId: 'backend-developer', useResume: false, mode: 'VOICE', mediaConsent: { microphone: true } })).session.id;
  }, apiBase);
  await page.goto(`${origin}/interviews/${interviewId}`);
  await page.getByRole('button', { name: 'Play question' }).click();
  const player = page.getByLabel('Question audio');
  await player.waitFor();
  await page.waitForFunction(() => {
    const audio = document.querySelector('audio[aria-label="Question audio"]');
    return audio && audio.readyState >= 2 && Number.isFinite(audio.duration) && audio.duration > 0;
  });
  const duration = await player.evaluate(async (audio) => { audio.muted = true; await audio.play(); return audio.duration; });
  await page.waitForFunction(() => document.querySelector('audio[aria-label="Question audio"]')?.currentTime > 0);
  assert.equal(onlineCalls, 0);
  console.log(JSON.stringify({ passed: true, browser: `headless ${browserName}`, localVoice: true, providerCalls: onlineCalls, durationSeconds: Math.round(duration), playbackAdvanced: true, audibleOutput: 'not verified' }));
} finally {
  await browser?.close();
  await web?.close();
  if (api) await new Promise((resolve) => api.close(resolve));
  if (databaseStarted) await stopTestDatabase();
}
