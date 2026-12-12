// Local, temporary manual test environment. Data disappears when this process stops.
// Run: node --env-file=apps/api/.env scripts/video-live-manual.mjs
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createApp } from '../apps/api/src/app.js';
import { loadEnvironment } from '../apps/api/src/config/env.js';
import { createGroqClient } from '../apps/api/src/lib/groq.js';
import { createGroqAiGateway } from '../apps/api/src/modules/interviews/groq.ai.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const environment = loadEnvironment();
if (!environment.GROQ_API_KEY) throw new Error('A local GROQ_API_KEY is required.');
const webOrigin = 'http://127.0.0.1:5183';
let databaseStarted = false;
let apiServer;
let webServer;
let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  await webServer?.close();
  if (apiServer) await new Promise((resolve) => apiServer.close(resolve));
  if (databaseStarted) await stopTestDatabase();
};

try {
  await startTestDatabase();
  databaseStarted = true;
  const aiGateway = createGroqAiGateway({
    client: createGroqClient({ apiKey: environment.GROQ_API_KEY, timeoutMs: environment.GROQ_REQUEST_TIMEOUT_MS }),
    maximumRetries: environment.GROQ_MAX_RETRIES,
    model: environment.GROQ_MODEL,
    transcriptionModel: environment.GROQ_TRANSCRIPTION_MODEL,
  });
  const app = createApp({ aiGateway, sessionSecret: environment.SESSION_SECRET, webOrigin });
  apiServer = app.listen(0, '127.0.0.1');
  await once(apiServer, 'listening');
  process.env.VITE_API_BASE_URL = `http://127.0.0.1:${apiServer.address().port}/api/v1`;
  webServer = await createServer({
    configFile: fileURLToPath(new URL('../apps/web/vite.config.js', import.meta.url)),
    root: fileURLToPath(new URL('../apps/web/', import.meta.url)),
    server: { host: '127.0.0.1', port: 5183, strictPort: true },
    logLevel: 'error',
  });
  await webServer.listen();
  console.log(`Manual video test is ready at ${webOrigin}. Data is temporary and real Groq calls may incur charges.`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void shutdown().then(() => process.exit(0)); });
} catch (error) {
  await shutdown();
  console.error(`Could not start manual test: ${error.message}`);
  process.exitCode = 1;
}
