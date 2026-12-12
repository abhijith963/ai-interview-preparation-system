import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { requestObservability } from '../src/middleware/request-observability.js';

const sessionSecret = 'request-observability-test-secret-at-least-32-characters';

test('request logs contain bounded metadata but never URL, body, headers or identifiers', async () => {
  const events = [];
  const app = createApp({ sessionSecret, requestLogger: (event) => events.push(event) });
  const response = await request(app).post('/api/v1/interviews/private-id?token=secret-query')
    .set('Authorization', 'Bearer secret-header')
    .send({ answer: 'private-answer' }).expect(401);
  assert.equal(events.length, 1);
  assert.deepEqual(Object.keys(events[0]).sort(), ['category', 'durationMs', 'event', 'method', 'outcome', 'requestId', 'status'].sort());
  assert.equal(events[0].requestId, response.headers['x-request-id']);
  assert.equal(events[0].category, 'interview');
  assert.equal(events[0].status, 401);
  assert.equal(events[0].outcome, 'completed');
  assert.equal(typeof events[0].durationMs, 'number');
  for (const secret of ['private-id', 'secret-query', 'secret-header', 'private-answer']) {
    assert.equal(JSON.stringify(events).includes(secret), false);
  }
});

test('logging failures do not interrupt a request', async () => {
  const app = createApp({ sessionSecret, requestLogger: () => { throw new Error('logger unavailable'); } });
  await request(app).get('/api/v1/health').expect(200);
});

test('an interrupted response emits one bounded event without a misleading status', () => {
  const events = [];
  const response = new EventEmitter();
  response.setHeader = () => {};
  response.writableFinished = false;
  response.statusCode = 200;
  let continued = false;
  requestObservability((event) => events.push(event))(
    { method: 'CUSTOM_SECRET', originalUrl: '/unknown/private?token=secret' },
    response,
    () => { continued = true; },
  );
  response.emit('close');
  response.emit('finish');
  assert.equal(continued, true);
  assert.equal(events.length, 1);
  assert.equal(events[0].outcome, 'aborted');
  assert.equal(events[0].status, null);
  assert.equal(events[0].method, 'OTHER');
  assert.equal(events[0].category, 'other');
  assert.equal(JSON.stringify(events).includes('secret'), false);
});
