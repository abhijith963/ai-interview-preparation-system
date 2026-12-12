import 'dotenv/config';

import MongoStore from 'connect-mongo';

import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { loadEnvironment, rateLimitsFromEnvironment } from './config/env.js';
import { createConfiguredAiGateway } from './config/ai-provider.js';
import { AUTH_SESSION_COLLECTION_NAME } from './config/session.js';
import { createConfiguredLocalSpeech } from './modules/interviews/local-speech.js';

const environment = loadEnvironment();
const localSpeech = await createConfiguredLocalSpeech(environment);
await connectDatabase(environment.MONGODB_URI);

const sessionStore = MongoStore.create({
  collectionName: AUTH_SESSION_COLLECTION_NAME,
  mongoUrl: environment.MONGODB_URI,
  stringify: false,
  ttl: environment.SESSION_TTL_HOURS * 60 * 60,
});
const aiGateway = createConfiguredAiGateway(environment);
const app = createApp({
  aiGateway,
  localSpeech,
  maximumAudioSizeBytes: environment.MAX_AUDIO_SIZE_BYTES,
  maximumConcurrentAudioUploads: environment.MAX_CONCURRENT_AUDIO_UPLOADS,
  maximumResumeSizeBytes: environment.MAX_RESUME_SIZE_BYTES,
  rateLimits: rateLimitsFromEnvironment(environment),
  requestLogger: (event) => console.log(JSON.stringify(event)),
  secureCookies: environment.NODE_ENV === 'production',
  sessionName: environment.SESSION_NAME,
  sessionSecret: environment.SESSION_SECRET,
  sessionStore,
  sessionTtlHours: environment.SESSION_TTL_HOURS,
  webOrigin: environment.WEB_ORIGIN,
});

const server = app.listen(environment.API_PORT, () => {
  console.log(`API listening on http://localhost:${environment.API_PORT}`);
});

const shutdown = async (signal) => {
  console.log(`${signal} received; shutting down.`);
  server.close(async () => {
    await sessionStore.close();
    await disconnectDatabase();
    process.exit(0);
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
