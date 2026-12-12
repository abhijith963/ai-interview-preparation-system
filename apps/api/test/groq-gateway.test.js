import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createGroqAiGateway,
  GroqGatewayError,
} from '../src/modules/interviews/groq.ai.js';
import { evaluationOutputSchema } from '../src/modules/interviews/interview.ai-schemas.js';
import { createGroqClient } from '../src/lib/groq.js';

const createGateway = ({ complete = async () => ({ choices: [] }), transcribe }) =>
  createGroqAiGateway({
    client: {
      audio: { transcriptions: { create: transcribe } },
      chat: { completions: { create: complete } },
    },
    maximumRetries: 0,
    model: 'llama-test',
    transcriptionModel: 'whisper-test',
  });

test('provider rate limiting is not immediately retried or multiplied by SDK retries', async () => {
  let calls = 0;
  const client = { chat: { completions: { create: async () => { calls += 1; throw Object.assign(new Error('provider detail'), { status: 429 }); } } } };
  const gateway = createGroqAiGateway({ client, maximumRetries: 1, model: 'test' });
  await assert.rejects(gateway.generateQuestion({ role: { id: 'backend-developer' } }), { code: 'AI_RATE_LIMITED' });
  assert.equal(calls, 1);
  assert.equal(createGroqClient({ apiKey: 'test-key', timeoutMs: 1000 }).maxRetries, 0);
});

test('provider retry guidance accepts only a bounded numeric header and never leaks provider text', async () => {
  for (const [value, expected] of [['2.2', 3], ['86400', 86400], ['0', null], ['99999999999', null], ['1e3', null], ['private-provider-detail', null], [null, null]]) {
    const headers = new Headers();
    if (value !== null) headers.set('retry-after', value);
    const gateway = createGateway({ complete: async () => { throw Object.assign(new Error('private provider detail'), { status: 429, headers }); } });
    await assert.rejects(gateway.generateQuestion({}), (error) => {
      assert.equal(error.code, 'AI_RATE_LIMITED');
      assert.equal(error.retryAfterSeconds, expected);
      assert.equal(error.message.includes('private'), false);
      return true;
    });
  }
});

test('provider authorization failure is classified without exposing provider details', async () => {
  const gateway = createGateway({ transcribe: async () => { throw Object.assign(new Error('private provider content'), { status: 403 }); } });
  await assert.rejects(gateway.transcribeAudio({ buffer: Buffer.from('audio'), filename: 'test.webm', mimeType: 'audio/webm' }), (error) => {
    assert.equal(error.code, 'AI_ACCESS_DENIED');
    assert.equal(error.message.includes('private provider content'), false);
    return true;
  });
});

test('Groq gateway uploads browser audio with the configured transcription model', async () => {
  const calls = [];
  const gateway = createGateway({ transcribe: async (input) => {
    calls.push(input);
    return { text: '  A server-side transcript.  ' };
  } });

  const transcript = await gateway.transcribeAudio({
    buffer: Buffer.from('recorded audio'),
    filename: 'answer.webm',
    mimeType: 'audio/webm',
  });

  assert.equal(transcript, 'A server-side transcript.');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, 'whisper-test');
  assert.equal(calls[0].response_format, 'json');
  assert.equal(calls[0].file.name, 'answer.webm');
  assert.equal(calls[0].file.type, 'audio/webm');
});

test('opt-in transcription diagnostics request verbose metadata without exposing segment text or raw values', async () => {
  let input;
  const gateway = createGateway({ transcribe: async (request) => { input = request; return { text: '  Review this answer. ', segments: [{ avg_logprob: -0.2, text: 'private segment' }, { avg_logprob: -1.5 }] }; } });
  const result = await gateway.transcribeAudio({ buffer: Buffer.from('audio'), filename: 'sample.webm', mimeType: 'audio/webm', language: 'en', includeDiagnostics: true });
  assert.equal(input.response_format, 'verbose_json');
  assert.deepEqual(result, { transcript: 'Review this answer.', diagnostics: { version: 'whisper-logprob-review-v1', segmentCount: 2, lowLikelihoodSegments: 1 } });
  assert.equal(JSON.stringify(result).includes('private segment'), false);
});

test('an opted-in transcription remains usable if provider segment metadata is absent', async () => {
  const gateway = createGateway({ transcribe: async () => ({ text: ' Usable transcript. ' }) });
  const result = await gateway.transcribeAudio({ buffer: Buffer.from('audio'), filename: 'sample.webm', mimeType: 'audio/webm', includeDiagnostics: true });
  assert.deepEqual(result, { transcript: 'Usable transcript.', diagnostics: null });
});

test('Groq gateway rejects a transcription response without detected speech', async () => {
  const gateway = createGateway({ transcribe: async () => ({ text: '   ' }) });

  await assert.rejects(
    gateway.transcribeAudio({
      buffer: Buffer.from('silence'),
      filename: 'answer.webm',
      mimeType: 'audio/webm',
    }),
    (error) =>
      error instanceof GroqGatewayError && error.code === 'AI_OUTPUT_INVALID',
  );
});

test('Groq transcription receives the selected interview language', async () => {
  let call;
  const gateway = createGateway({ transcribe: async (input) => { call = input; return { text: 'एक उत्तर' }; } });
  const result = await gateway.transcribeAudio({ buffer: Buffer.from('audio'), filename: 'sample.webm', mimeType: 'audio/webm', language: 'hi' });
  assert.equal(result, 'एक उत्तर');
  assert.equal(call.language, 'hi');
});

test('Groq gateway sends strict JSON-schema requests and validates the response', async () => {
  const calls = [];
  const gateway = createGateway({
    complete: async (input) => {
      calls.push(input);
      return {
        choices: [
          {
            message: {
              content: JSON.stringify({
                difficulty: 'MEDIUM',
                primaryCategoryId: 'backend',
                primarySkillId: 'api-design',
                questionText: 'How would you design a reliable and observable API boundary?',
                questionType: 'ROLE_DOMAIN',
                resumeClaimId: null,
                rubric: {
                  acceptableAlternatives: [],
                  commonMistakes: [],
                  expectedConcepts: ['Input validation'],
                },
                secondarySkillIds: [],
              }),
            },
          },
        ],
      };
    },
    transcribe: async () => ({ text: 'unused' }),
  });

  const question = await gateway.generateQuestion({ role: { id: 'backend-developer' } });

  assert.equal(question.primarySkillId, 'api-design');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, 'llama-test');
  assert.equal(calls[0].temperature, 0);
  assert.equal(calls[0].response_format.type, 'json_schema');
  assert.equal(calls[0].response_format.json_schema.strict, true);
});

test('Groq gateway maps malformed structured output to a safe error code', async () => {
  const gateway = createGateway({
    complete: async () => ({ choices: [{ message: { content: '{not-json' } }] }),
    transcribe: async () => ({ text: 'unused' }),
  });

  await assert.rejects(
    gateway.generateQuestion({ role: { id: 'backend-developer' } }),
    (error) => error instanceof GroqGatewayError && error.code === 'AI_OUTPUT_INVALID',
  );
});

test('provider schema validation failures are reported as invalid AI output without leaking generated data', async () => {
  const gateway = createGateway({ complete: async () => { throw Object.assign(new Error('private generated text'), { status: 400, error: { code: 'json_validate_failed' } }); } });
  await assert.rejects(gateway.generateQuestion({}), (error) => error.code === 'AI_OUTPUT_INVALID' && !error.message.includes('private generated text'));
});

test('interviewer turn gateway requests a separate strict decision schema', async () => {
  const calls = [];
  const gateway = createGateway({ complete: async (input) => {
    calls.push(input);
    return { choices: [{ message: { content: JSON.stringify({ decision: 'CLARIFY', interviewerText: 'Could you give one example?' }) } }] };
  } });
  const result = await gateway.generateInterviewerTurn({ questionText: 'Explain validation.', answerText: 'I validate inputs.' });
  assert.equal(result.decision, 'CLARIFY');
  assert.equal(calls[0].response_format.json_schema.name, 'interviewer_turn');
  assert.equal(calls[0].response_format.json_schema.strict, true);
  assert.ok(calls[0].messages[1].content.includes('<UNTRUSTED_CONTEXT>'));
});

test('the evaluation contract rejects a provider refusal to score a non-empty answer', () => {
  const evaluation = {
    dimensionEvidence: {
      communicationClarity: 'The answer is too brief to demonstrate clear communication.',
      logicalStructure: 'The response does not provide a structured explanation.',
      professionalCertainty: 'The response is tentative and lacks a concrete explanation.',
      responseRelevance: 'The response does not address the displayed technical question.',
      technicalAccuracy: 'No verifiable technical explanation was provided.',
    },
    dimensionScores: {
      communicationClarity: 0,
      logicalStructure: 0,
      professionalCertainty: 0,
      responseRelevance: 0,
      technicalAccuracy: 0,
    },
    improvementAdvice: ['Explain one relevant technical mechanism.'],
    missingOrIncorrectPoints: ['The answer does not provide technical evidence.'],
    quality: {
      answerWasBlank: false,
      answerWasUnscorable: true,
      uncertaintyReason: 'The answer is too vague to score.',
    },
    resumeConsistency: {
      claimId: null,
      explanation: null,
      status: 'NOT_APPLICABLE',
    },
    skillEvidence: {
      demonstratedSecondarySkillIds: [],
      primarySkillDemonstrated: false,
    },
    strengths: [],
  };

  assert.equal(evaluationOutputSchema.safeParse(evaluation).success, false);
});
