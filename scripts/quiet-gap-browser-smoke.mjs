// Isolated browser/worker probe. Synthesizes audio in memory; no API or user data.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, firefox } from 'playwright';
import { createServer } from 'vite';

let server;
try {
  server = await createServer({
    configFile: fileURLToPath(new URL('../apps/web/vite.config.js', import.meta.url)),
    root: fileURLToPath(new URL('../apps/web/', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  });
  await server.listen();
  const address = server.httpServer.address();
  const outcomes = [];
  for (const [name, engine] of [['chromium', chromium], ['firefox', firefox]]) {
    const browser = await engine.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.route('**/api/v1/**', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Isolated audio test' } }) }));
      await page.goto(`http://127.0.0.1:${address.port}/`);
      const result = await page.evaluate(async () => {
        const { analyzeQuietRecording } = await import('/src/features/interview-media/quiet-gap-decode.js');
        const rate = 16000;
        const sampleCount = rate * 5;
        const bytes = new ArrayBuffer(44 + sampleCount * 2);
        const view = new DataView(bytes);
        const write = (offset, value) => [...value].forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)));
        write(0, 'RIFF'); view.setUint32(4, 36 + sampleCount * 2, true); write(8, 'WAVE'); write(12, 'fmt ');
        view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
        view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
        write(36, 'data'); view.setUint32(40, sampleCount * 2, true);
        for (let index = 0; index < sampleCount; index += 1) {
          const sound = index < rate * 2 || index >= rate * 3;
          view.setInt16(44 + index * 2, sound ? Math.round(8000 * Math.sin(index * 2 * Math.PI * 440 / rate)) : 0, true);
        }
        return analyzeQuietRecording(new Blob([bytes], { type: 'audio/wav' }));
      });
      assert.equal(result?.version, 'quiet-energy-prototype-v1');
      assert.equal(result.gapCount, 1);
      assert.ok(result.quietMs >= 950 && result.quietMs <= 1050, JSON.stringify(result));
      outcomes.push({ browser: name, gapCount: result.gapCount, quietMs: result.quietMs });
    } finally {
      await browser.close();
    }
  }
  console.log(JSON.stringify({ passed: true, outcomes, audio: 'synthetic WAV, in memory', evidence: 'browser decoding and worker integration, not real-speech accuracy' }));
} finally {
  await server?.close();
}
