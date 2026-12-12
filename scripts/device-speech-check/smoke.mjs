// Simulated browser speech only; no audio, camera, microphone, app or Groq.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const server = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], { stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
try {
  const [chunk] = await once(server.stdout, 'data');
  const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+\//);
  assert.ok(match, 'Local check did not provide an address.');
  const origin = new URL(match[0]).origin;
  browser = await chromium.launch({ headless: true, args: ['--mute-audio'] });
  const page = await (await browser.newContext()).newPage();
  const unexpected = [];
  page.on('request', (request) => { if (new URL(request.url()).origin !== origin) unexpected.push(request.url()); });
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', { configurable: true, value: class { constructor(text) { this.text = text; } } });
    Object.defineProperty(globalThis, 'speechSynthesis', { configurable: true, value: {
      cancel() {},
      speak(utterance) { setTimeout(() => { utterance.onstart(); utterance.onend(); }, 0); },
    } });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia() { throw new Error('Unexpected device request'); } } });
  });
  await page.goto(origin);
  await page.getByRole('button', { name: 'Play sample' }).focus();
  await page.keyboard.press('Enter');
  await page.getByText(/browser says playback finished/i).waitFor();
  assert.deepEqual(unexpected, []);
  assert.equal((await page.request.post(origin)).status(), 404);
  assert.match((await page.request.get(origin)).headers()['content-security-policy'], /connect-src 'none'/);
  console.log(JSON.stringify({ passed: true, browserSpeech: 'simulated', appOrGroqCalls: false, deviceRequests: false, audiblePlaybackVerified: false }));
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill('SIGTERM');
    await exited;
  }
}
