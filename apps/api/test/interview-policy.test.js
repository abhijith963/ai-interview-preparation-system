import assert from 'node:assert/strict';
import test from 'node:test';

import { AppError } from '../src/lib/app-error.js';
import { validateEvaluation, validateGeneratedQuestion } from '../src/modules/interviews/interview.policy.js';
import { defaultEvaluation, defaultQuestion } from './helpers/fake-ai-gateway.js';

const context = {
  question: {
    resumeClaim: null,
    secondarySkillIds: [],
  },
};

test('Professional Certainty validation rejects psychological or honesty inferences', () => {
  const output = defaultEvaluation(context);
  output.dimensionEvidence.professionalCertainty =
    'The wording proves strong psychological confidence and honesty.';

  assert.throws(
    () => validateEvaluation({ context, output }),
    (error) => error instanceof AppError && error.code === 'AI_OUTPUT_INVALID',
  );
});

test('Hindi question deduplication preserves Devanagari instead of treating distinct questions as empty strings', () => {
  const questionContext = { language: 'hi', difficulty: 'MEDIUM', position: 2, role: { label: 'Backend', categories: [{ id: 'backend', skills: ['api-design'] }] }, target: { categoryId: 'backend', skillId: 'api-design', questionType: 'ROLE_DOMAIN', resumeClaim: null }, previousQuestions: [{ questionText: 'डेटाबेस लेनदेन में समवर्ती बदलाव सुरक्षित कैसे रखेंगे?' }] };
  const output = { ...defaultQuestion(questionContext), questionText: 'नेटवर्क विफलता होने पर पुनः प्रयास की नीति कैसे बनाएंगे?' };
  assert.equal(validateGeneratedQuestion({ context: questionContext, output }).questionText, output.questionText);
  assert.throws(() => validateGeneratedQuestion({ context: questionContext, output: { ...output, questionText: questionContext.previousQuestions[0].questionText } }), { code: 'AI_OUTPUT_INVALID' });
  assert.throws(() => validateGeneratedQuestion({ context: questionContext, output: { ...output, questionText: 'How would you handle network failures?' } }), { code: 'AI_OUTPUT_INVALID' });
});

test('role-only evaluations cannot invent resume consistency observations', () => {
  const output = defaultEvaluation(context);
  output.resumeConsistency = {
    claimId: 'invented-claim',
    explanation: 'An invented resume observation.',
    status: 'INCONSISTENT',
  };

  assert.throws(
    () => validateEvaluation({ context, output }),
    (error) => error instanceof AppError && error.code === 'AI_OUTPUT_INVALID',
  );
});
