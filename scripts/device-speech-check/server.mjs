import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/check.js': ['check.js', 'text/javascript; charset=utf-8'],
};
createServer(async (request, response) => {
  const asset = files[new URL(request.url, 'http://127.0.0.1').pathname];
  if (!['GET', 'HEAD'].includes(request.method) || !asset) { response.writeHead(404).end(); return; }
  try {
    const data = await readFile(new URL(asset[0], import.meta.url));
    response.writeHead(200, { 'Content-Type': asset[1], 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'", 'X-Content-Type-Options': 'nosniff' });
    response.end(request.method === 'HEAD' ? undefined : data);
  } catch { response.writeHead(500).end(); }
}).listen(0, '127.0.0.1', function () { console.log(`Browser voice check: http://127.0.0.1:${this.address().port}/`); });
