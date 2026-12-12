import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createAudioUploadGuard, releaseAudioUpload } from '../src/modules/interviews/audio-upload-guard.js';

const exchange = () => {
  const req = new EventEmitter();
  const res = new EventEmitter();
  res.set = (name, value) => { res[name] = value; };
  const calls = [];
  return { req, res, calls, next: (error) => calls.push(error ?? null) };
};

test('defaults to four concurrent audio uploads per process', () => {
  const guard = createAudioUploadGuard({ upload: (_req, _res, done) => done() });
  const requests = Array.from({ length: 5 }, exchange);
  for (const { req, res, next } of requests) guard(req, res, next);
  assert.ok(requests.slice(0, 4).every(({ calls }) => calls.length === 1 && calls[0] === null));
  assert.equal(requests[4].calls[0].code, 'AUDIO_UPLOAD_BUSY');
  for (const { req } of requests.slice(0, 4)) releaseAudioUpload(req);
});

test('bounds active uploads and releases a slot only once after transcription', () => {
  const callbacks = [];
  const guard = createAudioUploadGuard({ maximumConcurrent: 1, upload: (_req, _res, done) => callbacks.push(done) });
  const first = exchange();
  const second = exchange();
  guard(first.req, first.res, first.next);
  guard(second.req, second.res, second.next);
  assert.equal(second.calls[0].code, 'AUDIO_UPLOAD_BUSY');
  assert.equal(second.res['Retry-After'], '5');
  callbacks[0]();
  assert.deepEqual(first.calls, [null]);
  first.res.emit('close'); // The provider may still hold the in-memory bytes.
  const whileProcessing = exchange();
  guard(whileProcessing.req, whileProcessing.res, whileProcessing.next);
  assert.equal(whileProcessing.calls[0].code, 'AUDIO_UPLOAD_BUSY');
  releaseAudioUpload(first.req);
  releaseAudioUpload(first.req);
  const next = exchange();
  guard(next.req, next.res, next.next);
  assert.equal(callbacks.length, 2);
  callbacks[1]();
  releaseAudioUpload(next.req);
});

test('releases a slot after parse error, synchronous failure, or an interrupted upload', () => {
  const callbacks = [];
  const guard = createAudioUploadGuard({ maximumConcurrent: 1, upload: (_req, _res, done) => callbacks.push(done) });
  const bad = exchange();
  guard(bad.req, bad.res, bad.next);
  const parseError = new Error('bad multipart');
  callbacks[0](parseError);
  assert.equal(bad.calls[0], parseError);
  const aborted = exchange();
  guard(aborted.req, aborted.res, aborted.next);
  aborted.req.aborted = true;
  aborted.req.emit('aborted');
  callbacks[1]();
  assert.deepEqual(aborted.calls, []);
  const recovered = exchange();
  guard(recovered.req, recovered.res, recovered.next);
  callbacks[2]();
  assert.deepEqual(recovered.calls, [null]);
  releaseAudioUpload(recovered.req);
  const closed = exchange();
  guard(closed.req, closed.res, closed.next);
  closed.res.emit('close');
  callbacks[3]();
  assert.deepEqual(closed.calls, []);
  const afterClose = exchange();
  guard(afterClose.req, afterClose.res, afterClose.next);
  callbacks[4]();
  assert.deepEqual(afterClose.calls, [null]);
  releaseAudioUpload(afterClose.req);
  const failure = exchange();
  const throws = createAudioUploadGuard({ maximumConcurrent: 1, upload: () => { throw new Error('sync failure'); } });
  throws(failure.req, failure.res, failure.next);
  throws(failure.req, failure.res, failure.next);
  assert.equal(failure.calls.length, 2);
  assert.ok(failure.calls.every((error) => error.message === 'sync failure'));
});
