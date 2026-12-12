import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import MongoStore from 'connect-mongo';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { AUTH_SESSION_COLLECTION_NAME } from '../src/config/session.js';
import { createFakeAiGateway } from './helpers/fake-ai-gateway.js';

let server;
let store;
const secret = 'isolated-persistent-session-secret-value';
const makeStore = () => MongoStore.create({ mongoUrl: server.getUri(), collectionName: AUTH_SESSION_COLLECTION_NAME, stringify: false, ttl: 3600 });
const makeApp = () => createApp({ aiGateway: createFakeAiGateway(), sessionSecret: secret, sessionStore: store });
before(async () => { server = await MongoMemoryServer.create({ binary: { systemBinary: '/usr/bin/mongod' } }); await connectDatabase(server.getUri()); });
after(async () => { await store?.close(); await disconnectDatabase(); await server?.stop(); });

test('a session survives a store restart, a second login sees the same history, and logout revokes only its session', async () => {
  store = makeStore();
  const initial = await request(makeApp()).post('/api/v1/auth/register').send({ email: 'session-restart@example.invalid', password: 'SyntheticSession123!', consentAccepted: true, consentVersion: 'test-v1' }).expect(201);
  const cookie = initial.headers['set-cookie'];
  assert.ok(cookie?.length);
  await store.close();
  store = makeStore();
  const app = makeApp();
  const restored = await request(app).get('/api/v1/me').set('Cookie', cookie).expect(200);
  assert.equal(restored.body.data.user.id, initial.body.data.user.id);
  await request(app).patch('/api/v1/me').set('Cookie', cookie).send({ selectedRoleId: 'backend-developer' }).expect(200);
  const interview = await request(app).post('/api/v1/interviews').set('Cookie', cookie).send({ roleId: 'backend-developer', useResume: false }).expect(201);
  const otherBrowser = request.agent(app);
  await otherBrowser.post('/api/v1/auth/login').send({ email: 'session-restart@example.invalid', password: 'SyntheticSession123!' }).expect(200);
  const history = await otherBrowser.get('/api/v1/interviews').expect(200);
  assert.ok(history.body.data.items.some((item) => item.id === interview.body.data.session.id));
  await request(app).post('/api/v1/auth/logout').set('Cookie', cookie).expect(204);
  await request(app).get('/api/v1/me').set('Cookie', cookie).expect(401);
  await otherBrowser.get('/api/v1/me').expect(200);
});
