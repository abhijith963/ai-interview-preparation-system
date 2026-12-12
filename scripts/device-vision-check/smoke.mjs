// Synthetic devices only. This never contacts the demo, user data, or an AI provider.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium, firefox } from 'playwright';

const server = spawn(process.execPath, [new URL('./server.mjs', import.meta.url).pathname], { stdio: ['ignore', 'pipe', 'inherit'] });
try {
  const [chunk] = await once(server.stdout, 'data');
  const origin = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  if (!origin) throw new Error('Local device-check server did not report an address.');
  const results = [];
  for (const [name, engine] of [['chromium', chromium], ['firefox', firefox]]) {
    const browser = name === 'chromium'
      ? await engine.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
      : await engine.launch({ headless: true, firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true } });
    try {
      const page = await browser.newPage();
      const requests = [];
      await page.route('**/*', async (route) => {
        const request = route.request();
        requests.push({ method: request.method(), origin: new URL(request.url()).origin });
        if (new URL(request.url()).origin !== origin) return route.abort();
        return route.continue();
      });
      await page.addInitScript(() => {
        const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        window.__deviceTest = { calls: [], tracks: [] };
        navigator.mediaDevices.getUserMedia = async (constraints) => {
          window.__deviceTest.calls.push(constraints);
          const stream = await original(constraints);
          window.__deviceTest.tracks.push(...stream.getTracks());
          return stream;
        };
        window.MediaRecorder = class { constructor() { throw new Error('Device check must not create recordings.'); } };
      });
      await page.goto(origin);
      assert.equal(await page.evaluate(() => window.__deviceTest.calls.length), 0);
      await page.getByRole('button', { name: 'Start camera analysis' }).click();
      await page.getByRole('status').filter({ hasText: 'Camera analysis is running' }).waitFor({ timeout: 60000 });
      await page.waitForFunction(() => /Face visible: \d+ of [3-9]\d* samples/.test(document.querySelector('#observations').textContent), null, { timeout: 30000 });
      const devices = await page.evaluate(() => ({ calls: window.__deviceTest.calls, kinds: window.__deviceTest.tracks.map((track) => track.kind) }));
      assert.deepEqual(devices.calls, [{ video: true, audio: false }]);
      assert.deepEqual(devices.kinds, ['video']);
      await page.getByRole('button', { name: 'Stop and release camera' }).click();
      assert.deepEqual(await page.evaluate(() => window.__deviceTest.tracks.map((track) => track.readyState)), ['ended']);
      assert.equal(await page.locator('video').evaluate((video) => video.srcObject), null);
      assert.ok(requests.length > 0);
      assert.ok(requests.every((request) => request.method === 'GET' && request.origin === origin));
      results.push({ browser: name, cameraStopped: true, microphoneRequested: false, observedPageExternalRequests: false, observedPageUploads: false });
      if (name === 'chromium') {
        const stalled = await browser.newPage();
        await stalled.addInitScript(() => {
          const originalMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
          navigator.mediaDevices.getUserMedia = async (constraints) => {
            const stream = await originalMedia(constraints);
            window.__stalledTracks = stream.getTracks();
            return stream;
          };
          const originalTimeout = window.setTimeout;
          window.setTimeout = (callback, ms, ...args) => originalTimeout(callback, ms === 45000 ? 30 : ms, ...args);
          window.Worker = class { postMessage() {} terminate() {} };
        });
        await stalled.goto(origin);
        await stalled.getByRole('button', { name: 'Start camera analysis' }).click();
        await stalled.getByRole('status').filter({ hasText: 'took too long' }).waitFor();
        assert.deepEqual(await stalled.evaluate(() => window.__stalledTracks.map((track) => track.readyState)), ['ended']);
        await stalled.close();
        results.at(-1).stalledModelReleasesCamera = true;
      }
    } finally { await browser.close(); }
  }
  console.log(JSON.stringify({ passed: true, devices: 'simulated', provider: 'not used', results }));
} finally {
  const exited = once(server, 'exit');
  server.kill('SIGTERM');
  await exited;
}
