// Isolated, local-only practice environment. Never constructs an online AI client.
import { once } from 'node:events';
import { createApp } from '../apps/api/src/app.js';
import { createFakeAiGateway } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';
import { startDemoWeb } from './preserved-demo-web.mjs';

const origin = 'http://127.0.0.1:5188';
let databaseStarted = false;
let api;
let web;
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await web?.close();
  if (api) await new Promise((resolve) => api.close(resolve));
  if (databaseStarted) await stopTestDatabase();
};

try {
  await startTestDatabase();
  databaseStarted = true;
  const aiGateway = createFakeAiGateway({ transcriptionFactory: () => 'This is a simulated transcript for local testing.' });
  api = createApp({ aiGateway, sessionSecret: 'temporary-local-video-check-secret-value', webOrigin: origin }).listen(0, '127.0.0.1');
  await once(api, 'listening');
  const base = `http://127.0.0.1:${api.address().port}/api/v1`;
  const login = { email: 'video-test@example.invalid', password: 'LocalVideoTest123!' };
  const register = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ ...login, consentAccepted: true, consentVersion: 'temporary-test' }) });
  if (!register.ok) throw new Error('Could not create the temporary test account.');
  const cookie = register.headers.get('set-cookie').split(';')[0];
  const role = await fetch(`${base}/me`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie }, body: JSON.stringify({ selectedRoleId: 'backend-developer' }) });
  if (!role.ok) throw new Error('Could not configure the temporary test account.');
  const create = await fetch(`${base}/interviews`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie }, body: JSON.stringify({ roleId: 'backend-developer', mode: 'VIDEO', mediaConsent: { camera: true, microphone: true }, useResume: false }) });
  if (!create.ok) throw new Error(`Could not create the temporary test interview: ${JSON.stringify(await create.json())}`);
  const interviewId = (await create.json()).data.session.id;
  process.env.VITE_API_BASE_URL = base;
  web = await startDemoWeb({ port: 5188 });
  console.log(`Temporary local video test ready at ${origin}; AI, transcript and feedback are simulated. No Groq connection.`);
  console.log(`Sign in as ${login.email} with password ${login.password}, then open ${origin}/interviews/${interviewId}`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void stop().then(() => process.exit(0)); });
} catch (error) {
  await stop();
  console.error(`Could not start local video test: ${error.message}`);
  process.exitCode = 1;
}
