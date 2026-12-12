// Checks local model loading and inference in each installed Playwright browser.
// Uses synthetic images, not a camera, Groq, or user data.
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';

const base = process.env.VIDEO_SMOKE_BASE_URL ?? 'http://127.0.0.1:5180';
const assets = new URL('../apps/web/dist/assets/', import.meta.url);
const worker = (await readdir(fileURLToPath(assets))).find((file) => /^vision-worker-.*\.js$/.test(file));
if (!worker) throw new Error('Build the web application before running this check.');

let failed = false;
for (const [name, engine] of Object.entries({ chromium, firefox, webkit })) {
  let browser;
  try {
    browser = await engine.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto(base);
    const result = await page.evaluate(async (modulePath) => new Promise((resolve) => {
      if (typeof Worker !== 'function' || typeof createImageBitmap !== 'function') {
        resolve({ error: 'Required worker or image bitmap API is unavailable.' });
        return;
      }
      const worker = new Worker('/vision-worker-bootstrap.js');
      const timeout = setTimeout(() => { worker.terminate(); resolve({ error: 'Model initialization or inference timed out.' }); }, 30000);
      let count = 0;
      worker.onerror = (event) => { clearTimeout(timeout); worker.terminate(); resolve({ error: event.message }); };
      worker.onmessage = async ({ data }) => {
        if (data.type === 'ready' && data.pending) return;
        if (data.type === 'ready' && (!data.face || !data.pose)) {
          clearTimeout(timeout); worker.terminate(); resolve({ error: 'A model could not initialize.', details: data.errors });
          return;
        }
        if (data.type === 'result' && ++count === 4) {
          clearTimeout(timeout); worker.terminate(); resolve({ face: data.face, pose: data.pose, metrics: data.metrics });
          return;
        }
        if (data.type === 'ready' || data.type === 'result') {
          const canvas = document.createElement('canvas');
          canvas.width = 320;
          canvas.height = 240;
          const frame = await createImageBitmap(canvas);
          worker.postMessage({ type: 'sample', frame, timestamp: 1000 + count * 1000 }, [frame]);
        }
      };
      worker.postMessage({ assetBase: `${location.origin}/`, moduleUrl: `${location.origin}${modulePath}` });
    }), `/assets/${worker}`);
    const ok = result.face && result.pose && result.metrics?.faceSampleCount === 4;
    if (!ok) failed = true;
    console.log(JSON.stringify({ browser: name, passed: Boolean(ok), ...result }));
  } catch (error) {
    failed = true;
    console.log(JSON.stringify({ browser: name, passed: false, error: error.message }));
  } finally {
    await browser?.close();
  }
}
if (failed) process.exitCode = 1;
