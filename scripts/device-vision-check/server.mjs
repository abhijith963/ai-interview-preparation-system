import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';

const dist = new URL('../../apps/web/dist/', import.meta.url);
const workerFiles = (await readdir(new URL('assets/', dist))).filter((name) => /^vision-worker-[\w-]+\.js$/.test(name));
if (workerFiles.length !== 1) throw new Error('Build the web app first; exactly one vision worker is required.');
const workerPath = `/assets/${workerFiles[0]}`;
const paths = new Map([
  ['/', [new URL('index.html', import.meta.url), 'text/html; charset=utf-8']],
  ['/check.js', [new URL('check.js', import.meta.url), 'text/javascript; charset=utf-8']],
  ['/style.css', [new URL('../device-check/style.css', import.meta.url), 'text/css; charset=utf-8']],
  ['/vision-worker-bootstrap.js', [new URL('vision-worker-bootstrap.js', dist), 'text/javascript; charset=utf-8']],
  [workerPath, [new URL(`assets/${workerFiles[0]}`, dist), 'text/javascript; charset=utf-8']],
  ...['face_landmarker.task', 'pose_landmarker_lite.task'].map((name) => [`/vision-models/${name}`, [new URL(`vision-models/${name}`, dist), 'application/octet-stream']]),
  ...['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_nosimd_internal.js', 'vision_wasm_nosimd_internal.wasm'].map((name) => [`/vision-wasm/${name}`, [new URL(`vision-wasm/${name}`, dist), name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript; charset=utf-8']]),
]);
createServer(async (request, response) => {
  const path = new URL(request.url, 'http://127.0.0.1').pathname;
  if (!['GET', 'HEAD'].includes(request.method) || (!paths.has(path) && path !== '/config.js')) { response.writeHead(404).end(); return; }
  try {
    const [data, contentType] = path === '/config.js'
      ? [Buffer.from(`globalThis.CHECK_WORKER_URL=${JSON.stringify(workerPath)};`), 'text/javascript; charset=utf-8']
      : [await readFile(paths.get(path)[0]), paths.get(path)[1]];
    response.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; worker-src 'self'; connect-src 'self'; media-src blob:; base-uri 'none'; form-action 'none'",
      'Permissions-Policy': 'camera=(self), microphone=()',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(request.method === 'HEAD' ? undefined : data);
  } catch { response.writeHead(500).end(); }
}).listen(0, '127.0.0.1', function () {
  console.log(`Local camera analysis: http://127.0.0.1:${this.address().port}/`);
});
