import assert from 'node:assert/strict';
import test from 'node:test';
import { createConfiguredAiGateway } from '../src/config/ai-provider.js';
import { loadEnvironment } from '../src/config/env.js';

const secret = 'test-session-secret-that-is-long-enough';
const methods = ['evaluateAnswer', 'evaluateStarAnswer', 'generateQuestion', 'generateInterviewerTurn', 'synthesizeSpeech', 'transcribeAudio'];

test('disabled provider never constructs a client, even when a key is configured', async () => {
  const environment = loadEnvironment({ SESSION_SECRET: secret, AI_PROVIDER_ENABLED: 'false', GROQ_API_KEY: 'synthetic-test-key' });
  const fail = () => { throw new Error('Provider factory must not run.'); };
  const gateway = createConfiguredAiGateway(environment, { clientFactory: fail, gatewayFactory: fail });
  for (const method of methods) await assert.rejects(gateway[method](), { code: 'AI_PROVIDER_DISABLED' });
});

test('enabled provider retains existing configured behavior', () => {
  const environment = loadEnvironment({ SESSION_SECRET: secret, GROQ_API_KEY: 'synthetic-test-key' });
  const client = {};
  const sentinel = {};
  const gateway = createConfiguredAiGateway(environment, {
    clientFactory: (input) => { assert.equal(input.apiKey, 'synthetic-test-key'); return client; },
    gatewayFactory: (input) => { assert.equal(input.client, client); assert.equal(input.model, environment.GROQ_MODEL); return sentinel; },
  });
  assert.equal(gateway, sentinel);
});

test('a missing key keeps all provider methods unavailable', async () => {
  const gateway = createConfiguredAiGateway(loadEnvironment({ SESSION_SECRET: secret }));
  for (const method of methods) await assert.rejects(gateway[method](), { code: 'AI_NOT_CONFIGURED' });
});
