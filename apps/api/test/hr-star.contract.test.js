import assert from 'node:assert/strict';
import { test } from 'node:test';

import { validateStarEvaluation } from '../src/modules/interviews/hr-star.contract.js';
import { createGroqAiGateway } from '../src/modules/interviews/groq.ai.js';

const answerText = 'Our team faced a deadline. I owned the testing plan. I automated the checks. We shipped on time.';
const feedback = () => ({
  questionRelevance: { status: 'ADDRESSES', explanation: 'The example describes a team deadline.' },
  situation: { status: 'PRESENT', evidenceQuote: 'team faced a deadline', improvement: 'Give a little more context.' },
  task: { status: 'PRESENT', evidenceQuote: 'I owned the testing plan', improvement: 'Clarify the goal.' },
  action: { status: 'PRESENT', evidenceQuote: 'I automated the checks', improvement: 'Explain your approach.' },
  result: { status: 'PARTIAL', evidenceQuote: 'We shipped on time', improvement: 'Quantify the outcome if possible.' },
  overallAdvice: ['Connect your action to the outcome.'],
});

test('STAR feedback requires evidence in the candidate answer without calculating a score', () => {
  const result = validateStarEvaluation({ output: feedback(), answerText });
  assert.equal(result.situation.status, 'PRESENT');
  assert.equal(Object.hasOwn(result, 'score'), false);
  const fabricated = feedback();
  fabricated.result.evidenceQuote = 'Revenue doubled';
  assert.throws(() => validateStarEvaluation({ output: fabricated, answerText }), { code: 'AI_OUTPUT_INVALID' });
  const missingQuote = feedback();
  missingQuote.result.evidenceQuote = null;
  assert.throws(() => validateStarEvaluation({ output: missingQuote, answerText }), { code: 'AI_OUTPUT_INVALID' });
  const unsupportedQuote = feedback();
  unsupportedQuote.result.status = 'NOT_FOUND';
  assert.throws(() => validateStarEvaluation({ output: unsupportedQuote, answerText }), { code: 'AI_OUTPUT_INVALID' });
});

test('STAR feedback rejects psychological and dishonesty inferences', () => {
  const result = feedback();
  result.overallAdvice = ['You are nervous.'];
  assert.throws(() => validateStarEvaluation({ output: result, answerText }), { code: 'AI_OUTPUT_INVALID' });
});

test('Hindi feedback must contain Hindi guidance while quotes remain grounded in the original answer', () => {
  const output = feedback();
  assert.throws(() => validateStarEvaluation({ output, answerText, language: 'hi' }), { code: 'AI_OUTPUT_INVALID' });
  output.overallAdvice = ['अपने उदाहरण को प्रश्न से जोड़ें।'];
  output.questionRelevance.explanation = 'उत्तर में एक समय सीमा का उदाहरण है।';
  for (const key of ['situation', 'task', 'action', 'result']) output[key].improvement = 'इस भाग में विस्तार दें।';
  assert.equal(validateStarEvaluation({ output, answerText, language: 'hi' }).action.evidenceQuote, 'I automated the checks');
});

test('provider uses an independent strict STAR contract with untrusted answer data', async () => {
  let request;
  const client = { chat: { completions: { create: async (input) => { request = input; return { choices: [{ message: { content: JSON.stringify(feedback()) } }] }; } } } };
  const gateway = createGroqAiGateway({ client, maximumRetries: 0, model: 'test-model' });
  const result = await gateway.evaluateStarAnswer({ questionText: 'Tell me about a deadline.', answerText });
  assert.equal(result.action.evidenceQuote, 'I automated the checks');
  assert.equal(request.response_format.json_schema.name, 'evaluate_star_answer');
  assert.equal(request.response_format.json_schema.strict, true);
  assert.match(request.messages[1].content, /UNTRUSTED_CONTEXT/);
  assert.equal(request.messages[1].content.includes('dimensionRubric'), false);
});
