// Exploratory still-image check. Images are read locally and never written by this tool.
// Run only with appropriately licensed or consented reference images and reliable labels.
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { summarizeCoverage, summarizeObservations, validateManifest } from './head-pose-evaluation-core.mjs';

if (process.argv.length !== 3) throw new Error('Usage: node scripts/head-pose-reference-evaluation.mjs /absolute/path/to/manifest.json');
const manifestPath = resolve(process.argv[2]);
if ((await stat(manifestPath)).size > 100_000) throw new Error('Manifest is too large.');
const manifest = validateManifest(JSON.parse(await readFile(manifestPath, 'utf8')));
const buildDir = fileURLToPath(new URL('../apps/web/dist/assets/', import.meta.url));
const workerModule = (await readdir(buildDir)).find((name) => /^vision-worker-.*\.js$/.test(name));
if (!workerModule) throw new Error('Build the web app before running this check.');

let server;
let browser;
try {
  server = await preview({ configFile: fileURLToPath(new URL('../apps/web/vite.config.js', import.meta.url)), root: fileURLToPath(new URL('../apps/web/', import.meta.url)), preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    return route.abort();
  });
  const page = await context.newPage();
  // A static asset establishes the local origin without loading the application or its API.
  await page.goto(`${origin}/vision-worker-bootstrap.js`);
  const samples = [];
  for (const item of manifest.images) {
    const path = resolve(dirname(manifestPath), item.path);
    const metadata = await stat(path);
    if (!metadata.isFile() || metadata.size < 1 || metadata.size > 2_000_000) throw new Error('Each image must be a file of at most 2 MB.');
    const bytes = await readFile(path);
    const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    if (!png && !jpeg) throw new Error('Only PNG and JPEG images are supported.');
    const dataUrl = `data:image/${png ? 'png' : 'jpeg'};base64,${bytes.toString('base64')}`;
    const metrics = await page.evaluate(async ({ dataUrl: imageData, modulePath }) => {
      const image = new Image();
      image.src = imageData;
      await image.decode();
      if (image.width * image.height > 16_000_000) throw new Error('Image dimensions are too large.');
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext('2d').drawImage(image, 0, 0);
      return new Promise((resolveResult, reject) => {
        const worker = new Worker('/vision-worker-bootstrap.js');
        let count = 0;
        const stop = (error, result) => { clearTimeout(timer); worker.terminate(); error ? reject(new Error(error)) : resolveResult(result); };
        const timer = setTimeout(() => stop('Model timed out.'), 45000);
        worker.onerror = () => stop('Model worker failed.');
        worker.onmessage = async ({ data }) => {
          if (data.type === 'ready' && data.pending) return;
          if (data.type === 'ready' && !data.face) { stop('Face model initialization failed.'); return; }
          if (data.type === 'result' && !data.face) { stop('Face model failed while processing.'); return; }
          if (data.type === 'result' && ++count === 4) { stop(null, data.metrics); return; }
          if (data.type === 'ready' || data.type === 'result') {
            try {
              const frame = await createImageBitmap(canvas);
              worker.postMessage({ type: 'sample', frame, timestamp: 1000 + count * 1000 }, [frame]);
            } catch { stop('Image processing failed.'); }
          }
        };
        worker.postMessage({ assetBase: `${location.origin}/`, moduleUrl: `${location.origin}${modulePath}` });
      });
    }, { dataUrl, modulePath: `/assets/${workerModule}` });
    samples.push({ label: item.label, metrics });
  }
  console.log(JSON.stringify({ images: samples.length, results: summarizeObservations(samples), coverage: summarizeCoverage(samples), interpretation: 'Exploratory still-image proxy only; repeated frames are not a live-video, accuracy, fairness, or attention validation.' }, null, 2));
} finally {
  await browser?.close();
  await server?.httpServer.close();
}
