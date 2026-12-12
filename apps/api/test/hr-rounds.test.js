import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRACTICE_STYLES, ROUND_PACKS, roundForPosition, selectHrQuestion } from '../src/modules/interviews/hr-rounds.js';

test('all round packs provide ten deterministic positions without repeated HR questions', () => {
  for (const pack of ROUND_PACKS) {
    for (const practiceStyle of PRACTICE_STYLES) {
      const items = [];
      for (let position = 1; position <= 10; position += 1) {
        const roundType = roundForPosition(pack, position);
        const question = selectHrQuestion({ pack, position, previousItems: items, practiceStyle });
        if (roundType === 'TECHNICAL') assert.equal(question, null);
        else {
          assert.ok(question.questionText.length > 15);
          assert.equal(items.some((item) => item.questionText === question.questionText), false);
          items.push(question);
        }
      }
    }
  }
  assert.throws(() => roundForPosition('UNKNOWN', 1), RangeError);
});

test('styles change question wording without changing round assignments', () => {
  const neutral = selectHrQuestion({ pack: 'BEHAVIORAL', position: 1, previousItems: [] });
  const supportive = selectHrQuestion({ pack: 'BEHAVIORAL', position: 1, previousItems: [], practiceStyle: 'SUPPORTIVE' });
  assert.equal(neutral.roundType, supportive.roundType);
  assert.match(supportive.questionText, /^Take your time\./);
  assert.ok(supportive.questionText.endsWith(neutral.questionText));
});

test('every nontechnical pack has distinct Hindi prompts for every position', () => {
  for (const pack of ['HR', 'BEHAVIORAL', 'MIXED']) {
    const previousItems = [];
    for (let position = 1; position <= 10; position += 1) {
      const question = selectHrQuestion({ pack, position, previousItems, language: 'hi', practiceStyle: 'SUPPORTIVE' });
      if (!question) continue;
      assert.match(question.questionText, /\p{Script=Devanagari}/u);
      assert.equal(previousItems.some((item) => item.questionText === question.questionText), false);
      previousItems.push(question);
    }
  }
});
