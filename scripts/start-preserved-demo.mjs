// Start the preserved local interview demo. Its MongoDB files remain on disk.
// Run: node --env-file=apps/api/.env scripts/start-preserved-demo.mjs
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access } from 'node:fs/promises';
import path from 'node:path';
import MongoStore from 'connect-mongo';
import { createApp } from '../apps/api/src/app.js';
import { connectDatabase, disconnectDatabase } from '../apps/api/src/config/database.js';
import { loadEnvironment, rateLimitsFromEnvironment } from '../apps/api/src/config/env.js';
import { createConfiguredAiGateway } from '../apps/api/src/config/ai-provider.js';
import { AUTH_SESSION_COLLECTION_NAME } from '../apps/api/src/config/session.js';
import { assertOwnedDatabase } from './preserved-demo-ownership.mjs';
import { createLocalSpeech } from '../apps/api/src/modules/interviews/local-speech.js';
import { startDemoWeb } from './preserved-demo-web.mjs';

const environment = loadEnvironment();
if (environment.AI_PROVIDER_ENABLED && !environment.GROQ_API_KEY) throw new Error('Configure the local Groq key first, or explicitly disable provider calls to review saved interviews.');
const databasePath = path.resolve('.mongodb/manual-sample');
await access(path.join(databasePath, 'WiredTiger'));
const database = spawn('mongod', ['--dbpath', databasePath, '--port', '27029', '--bind_ip', '127.0.0.1', '--quiet', '--logpath', path.join(databasePath, 'mongod.log'), '--logappend'], { stdio: 'ignore' });
let apiServer;
let webServer;
let sessionStore;
let connected = false;
let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  await webServer?.close();
  if (apiServer) await new Promise((resolve) => apiServer.close(resolve));
  if (sessionStore) await sessionStore.close();
  if (connected) await disconnectDatabase();
  if (database.pid && database.exitCode === null && database.signalCode === null) {
    const ended = once(database, 'exit').catch(() => {});
    database.kill('SIGTERM');
    await ended;
  }
};

try {
  await once(database, 'spawn');
  await assertOwnedDatabase('mongodb://127.0.0.1:27029/interview_demo', database.pid);
  await connectDatabase('mongodb://127.0.0.1:27029/interview_demo');
  connected = true;
  sessionStore = MongoStore.create({
    collectionName: AUTH_SESSION_COLLECTION_NAME,
    mongoUrl: 'mongodb://127.0.0.1:27029/interview_demo',
    stringify: false,
    ttl: environment.SESSION_TTL_HOURS * 60 * 60,
  });
  const aiGateway = createConfiguredAiGateway(environment);
  const voiceRoot = path.resolve('.local-tts/flite/usr');
  let localSpeech;
  try {
    await access(path.join(voiceRoot, 'bin/flite'));
    localSpeech = createLocalSpeech({ executable: path.join(voiceRoot, 'bin/flite'), libraryDirectory: path.join(voiceRoot, 'lib') });
  } catch {
    console.log('Optional offline voice is not installed.');
  }
  const webOrigin = 'http://127.0.0.1:5184';
  apiServer = createApp({ aiGateway, localSpeech, maximumAudioSizeBytes: environment.MAX_AUDIO_SIZE_BYTES, maximumConcurrentAudioUploads: environment.MAX_CONCURRENT_AUDIO_UPLOADS, sessionSecret: environment.SESSION_SECRET, sessionName: environment.SESSION_NAME, sessionTtlHours: environment.SESSION_TTL_HOURS, sessionStore, rateLimits: rateLimitsFromEnvironment(environment), webOrigin }).listen(0, '127.0.0.1');
  await once(apiServer, 'listening');
  process.env.VITE_API_BASE_URL = `http://127.0.0.1:${apiServer.address().port}/api/v1`;
  webServer = await startDemoWeb();
  console.log(`Preserved demo ready at ${webOrigin}. Interview data persists locally.`);
  if (!environment.AI_PROVIDER_ENABLED) console.log('AI provider calls are disabled; saved interviews can still be reviewed.');
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void shutdown().then(() => process.exit(0)); });
} catch (error) {
  await shutdown();
  console.error(`Could not start preserved demo: ${error.message}`);
  process.exitCode = 1;
}
