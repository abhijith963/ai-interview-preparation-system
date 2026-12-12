import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { clearTestDatabase, startTestDatabase, stopTestDatabase } from './helpers/test-database.js';

const secret = 'origin-check-test-session-secret-value';
before(startTestDatabase);
beforeEach(clearTestDatabase);
after(stopTestDatabase);

test('mutations reject a mismatched or opaque browser origin', async () => {
  const app = createApp({ sessionSecret: secret, webOrigin: 'https://app.example.test' });
  for (const origin of ['https://evil.example.test', 'null']) {
    const response = await request(app).post('/api/v1/auth/login').set('Origin', origin).send({}).expect(403);
    assert.equal(response.body.error.code, 'ORIGIN_NOT_ALLOWED');
  }
  await request(app).post('/api/v1/auth/login').set('Origin', 'https://app.example.test').send({}).expect(422);
  await request(app).patch('/api/v1/me').set('Origin', 'https://evil.example.test').send({}).expect(403);
  await request(app).delete('/api/v1/me').set('Origin', 'https://evil.example.test').send({}).expect(403);
  await request(app).post('/api/v1/auth/login').send({}).expect(422);
  await request(app).get('/api/v1/health').expect(200);
});

test('production cookie mode requires an explicit allowed origin for mutations', async () => {
  const app = createApp({ sessionSecret: secret, webOrigin: 'https://app.example.test', secureCookies: true });
  await request(app).post('/api/v1/auth/login').send({}).expect(403);
  await request(app).post('/api/v1/auth/login').set('Origin', 'https://app.example.test').send({}).expect(422);
  await request(app).get('/api/v1/health').expect(200);
});
