import { createServer as createHttpServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';

// Middleware mode leaves process shutdown under the launcher's control.
export const startDemoWeb = async ({ host = '127.0.0.1', port = 5184 } = {}) => {
  let vite;
  const http = createHttpServer((request, response) => vite.middlewares(request, response));
  try {
    vite = await createViteServer({
      configFile: fileURLToPath(new URL('../apps/web/vite.config.js', import.meta.url)),
      root: fileURLToPath(new URL('../apps/web/', import.meta.url)),
      server: { middlewareMode: true, ws: { server: http } },
      logLevel: 'error',
    });
    http.listen(port, host);
    await once(http, 'listening');
    return {
      address: () => http.address(),
      async close() {
        await vite.close();
        await new Promise((resolve, reject) => http.close((error) => error ? reject(error) : resolve()));
      },
    };
  } catch (error) {
    await vite?.close();
    if (http.listening) await new Promise((resolve) => http.close(resolve));
    throw error;
  }
};
