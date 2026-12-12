import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectPracticeHistory, summarizePracticeSession } from '../src/modules/analytics/practice-analytics.js';

test('practice analytics uses submitted turns, weights pace by duration and never returns answer text', () => {
  const session = { language: 'en', items: [
    { _id: 'one', answer: { source: 'VOICE_TRANSCRIPT', voiceMetrics: { durationMs: 30000, wordCount: 40, fillerCount: 2 } }, evaluation: {} },
    { _id: 'two', answer: { source: 'CONVERSATION' }, starEvaluation: { situation: { status: 'PRESENT' }, task: { status: 'PARTIAL' }, action: { status: 'NOT_FOUND' }, result: { status: 'PRESENT' } }, roundType: 'BEHAVIORAL' },
    { _id: 'three', answer: null, starEvaluation: { situation: { status: 'PRESENT' } } },
  ] };
  const conversation = { questionId: 'two', status: 'READY_TO_COMMIT', turns: [{ answerText: 'Um private example', media: { source: 'VOICE_TRANSCRIPT', durationMs: 30000 } }, { answerText: 'typed response', media: null }] };
  const result = summarizePracticeSession(session, [conversation]);
  assert.equal(result.voice.recordedTurns, 2);
  assert.equal(result.voice.wordCount, 43);
  assert.equal(result.voice.speakingPaceWpm, 43);
  assert.deepEqual(result.voice.paceRangeWpm, { min: 6, max: 80 });
  assert.equal(result.voice.fillerCount, 3);
  assert.equal(result.star.answerCount, 1);
  assert.equal(result.star.rounds.BEHAVIORAL, 1);
  assert.equal(result.star.dimensions.situation.PRESENT, 1);
  assert.equal(result.star.dimensions.task.PARTIAL, 1);
  assert.equal(JSON.stringify(result).includes('private example'), false);
});

test('voice and STAR history have independent limits and preserve newest-first order', () => {
  const sessions = [
    ...Array.from({ length: 12 }, (_, index) => ({ id: `star-${index}`, star: {}, voice: null })),
    ...Array.from({ length: 12 }, (_, index) => ({ id: `voice-${index}`, star: null, voice: {} })),
  ];
  const result = selectPracticeHistory(sessions);
  assert.equal(result.filter((entry) => entry.voice).length, 10);
  assert.equal(result.filter((entry) => entry.star).length, 10);
  assert.equal(result[0].id, 'star-0');
  assert.equal(result[10].id, 'voice-0');
  assert.equal(result.some((entry) => entry.id === 'star-10' || entry.id === 'voice-10'), false);
});

test('conversation voice observations are not counted twice when legacy data also contains an aggregate', () => {
  const session = { language: 'en', items: [{ _id: 'one', answer: { source: 'CONVERSATION', voiceMetrics: { durationMs: 1000, wordCount: 1, fillerCount: 0 } }, evaluation: {} }] };
  const conversation = { questionId: 'one', status: 'READY_TO_COMMIT', turns: [{ answerText: 'one two', media: { source: 'VOICE_TRANSCRIPT', durationMs: 1000 } }] };
  const result = summarizePracticeSession(session, [conversation]);
  assert.equal(result.voice.recordedTurns, 1);
  assert.equal(result.voice.wordCount, 2);
});

test('Hindi and incomplete filler counts remain unavailable rather than becoming zero', () => {
  const session = { language: 'hi', items: [{ _id: 'one', answer: { source: 'CONVERSATION' }, evaluation: {} }] };
  const conversation = { questionId: 'one', status: 'READY_TO_COMMIT', turns: [{ answerText: 'मैं अपनी टीम के साथ काम करता हूँ', media: { source: 'VOICE_TRANSCRIPT', durationMs: 10000 } }] };
  const result = summarizePracticeSession(session, [conversation]);
  assert.equal(result.voice.recordedTurns, 1);
  assert.equal(result.voice.fillerMeasuredTurns, 0);
  assert.equal(result.voice.fillerCount, null);
  assert.equal(result.voice.fillerRatePerMinute, null);
  assert.equal(result.star, null);
});
