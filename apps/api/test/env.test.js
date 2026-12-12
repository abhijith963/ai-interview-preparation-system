import assert from 'node:assert/strict';
import test from 'node:test';

import { loadEnvironment } from '../src/config/env.js';

test('environment loader applies safe development defaults', () => {
  const environment = loadEnvironment({
    SESSION_SECRET: 'test-session-secret-that-is-long-enough',
  });

  assert.equal(environment.API_PORT, 4000);
  assert.equal(environment.GROQ_MODEL, 'openai/gpt-oss-20b');
  assert.equal(environment.GROQ_TRANSCRIPTION_MODEL, 'whisper-large-v3-turbo');
  assert.equal(environment.GROQ_REQUEST_TIMEOUT_MS, 30_000);
  assert.equal(environment.GROQ_MAX_RETRIES, 1);
  assert.equal(environment.AI_PROVIDER_ENABLED, true);
  assert.equal(environment.MAX_AUDIO_SIZE_BYTES, 25_000_000);
  assert.equal(environment.MAX_CONCURRENT_AUDIO_UPLOADS, 4);
  assert.equal(environment.MAX_RESUME_SIZE_BYTES, 5_242_880);
  assert.equal(environment.RATE_LIMIT_PROVIDER_DAY, 500);
  assert.equal(environment.RATE_LIMIT_AUTH_15M, 30);
  assert.equal(environment.RATE_LIMIT_LOCAL_SPEECH_15M, 60);
});

test('provider switch accepts only explicit true or false strings', () => {
  const SESSION_SECRET = 'test-session-secret-that-is-long-enough';
  assert.equal(loadEnvironment({ SESSION_SECRET, AI_PROVIDER_ENABLED: 'false' }).AI_PROVIDER_ENABLED, false);
  assert.equal(loadEnvironment({ SESSION_SECRET, AI_PROVIDER_ENABLED: 'true' }).AI_PROVIDER_ENABLED, true);
  assert.throws(() => loadEnvironment({ SESSION_SECRET, AI_PROVIDER_ENABLED: '0' }), /AI_PROVIDER_ENABLED/);
});

test('optional local voice paths must be absolute and its libraries require an executable', () => {
  const SESSION_SECRET = 'test-session-secret-that-is-long-enough';
  const defaults = loadEnvironment({ SESSION_SECRET, LOCAL_SPEECH_EXECUTABLE: '', LOCAL_SPEECH_LIBRARY_DIRECTORY: '' });
  assert.equal(defaults.LOCAL_SPEECH_EXECUTABLE, undefined);
  assert.throws(() => loadEnvironment({ SESSION_SECRET, LOCAL_SPEECH_EXECUTABLE: 'flite' }), /LOCAL_SPEECH_EXECUTABLE/);
  assert.throws(() => loadEnvironment({ SESSION_SECRET, LOCAL_SPEECH_LIBRARY_DIRECTORY: '/voice/lib' }), /LOCAL_SPEECH_EXECUTABLE/);
  assert.throws(() => loadEnvironment({ SESSION_SECRET, LOCAL_SPEECH_EXECUTABLE: '/voice/flite', LOCAL_SPEECH_LIBRARY_DIRECTORY: 'lib' }), /LOCAL_SPEECH_LIBRARY_DIRECTORY/);
  const configured = loadEnvironment({ SESSION_SECRET, LOCAL_SPEECH_EXECUTABLE: '/voice/flite', LOCAL_SPEECH_LIBRARY_DIRECTORY: '/voice/lib' });
  assert.equal(configured.LOCAL_SPEECH_EXECUTABLE, '/voice/flite');
});

test('environment loader rejects nonpositive rate limits', () => {
  assert.throws(() => loadEnvironment({ SESSION_SECRET: 'test-session-secret-that-is-long-enough', RATE_LIMIT_PROVIDER_DAY: '0' }), /Invalid environment configuration/);
  assert.throws(() => loadEnvironment({ SESSION_SECRET: 'test-session-secret-that-is-long-enough', RATE_LIMIT_LOCAL_SPEECH_15M: '0' }), /Invalid environment configuration/);
});

test('audio concurrency accepts a bounded positive integer', () => {
  const SESSION_SECRET = 'test-session-secret-that-is-long-enough';
  assert.equal(loadEnvironment({ SESSION_SECRET, MAX_CONCURRENT_AUDIO_UPLOADS: '6' }).MAX_CONCURRENT_AUDIO_UPLOADS, 6);
  for (const value of ['0', '65', '1.5', 'invalid']) assert.throws(() => loadEnvironment({ SESSION_SECRET, MAX_CONCURRENT_AUDIO_UPLOADS: value }), /MAX_CONCURRENT_AUDIO_UPLOADS/);
});

test('frontend origin is exact and production requires HTTPS', () => {
  const sessionSecret = 'test-session-secret-that-is-long-enough';
  assert.throws(() => loadEnvironment({ SESSION_SECRET: sessionSecret, WEB_ORIGIN: 'https://example.test/path' }), /WEB_ORIGIN/);
  assert.throws(() => loadEnvironment({ SESSION_SECRET: sessionSecret, NODE_ENV: 'production', WEB_ORIGIN: 'http://example.test' }), /HTTPS/);
  assert.equal(loadEnvironment({ SESSION_SECRET: sessionSecret, NODE_ENV: 'production', WEB_ORIGIN: 'https://example.test' }).WEB_ORIGIN, 'https://example.test');
});

test('environment loader rejects an invalid API port', () => {
  assert.throws(
    () => loadEnvironment({ API_PORT: '70000' }),
    /Invalid environment configuration/,
  );
});
