// Exploratory model integration check using public upstream test images, fetched
// into memory only. This is not a participant study or an accuracy/fairness test.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, firefox } from 'playwright';
import { preview } from 'vite';

const fixtures = [
  { name: 'portrait.jpg', sha256: 'a6f11efaa834706db23f275b6115058fa87fc7f14362681e6abe14e82749de3e' },
  { name: 'pose.jpg', sha256: 'c8a830ed683c0276d713dd5aeda28f415f10cd6291972084a40d0d8b934ed62b' },
];
for (const fixture of fixtures) {
  const response = await fetch(`https://storage.googleapis.com/mediapipe-assets/${fixture.name}`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Public reference sample unavailable: ${fixture.name} (${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.ok(bytes.length > 1000 && bytes.length < 2_000_000);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), fixture.sha256, `Public reference sample changed: ${fixture.name}.`);
  fixture.dataUrl = `data:image/jpeg;base64,${bytes.toString('base64')}`;
}
const buildDir = fileURLToPath(new URL('../apps/web/dist/assets/', import.meta.url));
const moduleName = (await readdir(buildDir)).find((file) => /^vision-worker-.*\.js$/.test(file));
if (!moduleName) throw new Error('Build the web app before this test.');
let server;
try {
  server = await preview({ configFile: fileURLToPath(new URL('../apps/web/vite.config.js', import.meta.url)), root: fileURLToPath(new URL('../apps/web/', import.meta.url)), preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  const port = server.httpServer.address().port;
  const outcomes = [];
  for (const [name, engine] of [['chromium', chromium], ['firefox', firefox]]) {
    const browser = await engine.launch({ headless: true });
    try {
      const page = await (await browser.newContext()).newPage();
      await page.route('**/api/v1/**', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Isolated model test' } }) }));
      await page.goto(`http://127.0.0.1:${port}/`);
      const result = await page.evaluate(async ({ modulePath, portrait, pose }) => {
        const run = async (imageData, opacity = 0) => {
          const image = new Image();
          image.src = imageData;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const context = canvas.getContext('2d');
          context.drawImage(image, 0, 0);
          if (opacity) { context.fillStyle = `rgba(0,0,0,${opacity})`; context.fillRect(0, 0, canvas.width, canvas.height); }
          return new Promise((resolve) => {
            const worker = new Worker('/vision-worker-bootstrap.js');
            let count = 0;
            const timer = setTimeout(() => { worker.terminate(); resolve({ error: 'Model timed out.' }); }, 45000);
            worker.onerror = () => { clearTimeout(timer); worker.terminate(); resolve({ error: 'Model worker failed.' }); };
            worker.onmessage = async ({ data }) => {
              if (data.type === 'ready' && data.pending) return;
              if (data.type === 'ready' && (!data.face || !data.pose)) { clearTimeout(timer); worker.terminate(); resolve({ error: 'Model initialization failed.' }); return; }
              if (data.type === 'result' && ++count === 4) { clearTimeout(timer); worker.terminate(); resolve(data.metrics); return; }
              if (data.type === 'ready' || data.type === 'result') {
                const frame = await createImageBitmap(canvas);
                worker.postMessage({ type: 'sample', frame, timestamp: 1000 + count * 1000 }, [frame]);
              }
            };
            worker.postMessage({ assetBase: `${location.origin}/`, moduleUrl: `${location.origin}${modulePath}` });
          });
        };
        return { portrait: await run(portrait), pose: await run(pose), darkPortrait: await run(portrait, 0.85), blackFrame: await run(portrait, 1) };
      }, { modulePath: `/assets/${moduleName}`, portrait: fixtures[0].dataUrl, pose: fixtures[1].dataUrl });
      assert.equal(result.portrait.faceSampleCount, 4, `${name}: portrait frames not processed`);
      assert.equal(result.portrait.faceVisibleCount, 4, `${name}: upstream portrait face not detected`);
      assert.ok(result.portrait.headSampleCount >= 3, `${name}: portrait head samples missing`);
      assert.ok(result.pose.shoulderSampleCount >= 3, `${name}: upstream pose shoulder samples missing`);
      assert.equal(result.darkPortrait.faceSampleCount, 4, `${name}: darkened frames not processed`);
      assert.equal(result.blackFrame.faceSampleCount, 4, `${name}: black frames not processed`);
      assert.equal(result.blackFrame.faceVisibleCount, 0, `${name}: unexpected face on black frames`);
      assert.equal(result.blackFrame.headSampleCount, undefined, `${name}: head observation should be unavailable on black frames`);
      outcomes.push({ browser: name, portraitFaceSamples: result.portrait.faceVisibleCount, poseShoulderComparisons: result.pose.shoulderSampleCount, darkPortraitFaceSamples: result.darkPortrait.faceVisibleCount, blackFrameFaceSamples: result.blackFrame.faceVisibleCount });
    } finally { await browser.close(); }
  }
  console.log(JSON.stringify({ passed: true, input: 'public upstream test images in memory', outcomes, noUserData: true, accuracyOrFairnessValidated: false }));
} finally { await server?.httpServer.close(); }
