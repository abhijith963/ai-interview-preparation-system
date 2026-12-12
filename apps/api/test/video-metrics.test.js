import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conversationVideoItems, summarizeVideoMetrics } from '../src/modules/interviews/video-metrics.js';
import { submitAnswerSchema } from '../src/modules/interviews/interview.http-schemas.js';

test('valid sustained head observations are accepted with or without legacy duration', () => {
  const observations = { analysisVersion: 'camera-observations-v1', faceSampleCount: 3, faceVisibleCount: 3, headSampleCount: 3, headTurnedCount: 3, sustainedAwaySamples: 3, lookingAwaySeconds: 2.01 };
  const answer = { answerText: 'Answer', questionId: 'question', videoAnalysisConsent: true };
  assert.equal(submitAnswerSchema.safeParse({ ...answer, videoMetrics: observations }).success, true);
  assert.equal(submitAnswerSchema.safeParse({ ...answer, videoMetrics: { ...observations, analysisDurationMs: 2000 } }).success, true);
  assert.equal(submitAnswerSchema.safeParse({ ...answer, videoMetrics: { ...observations, analysisDurationMs: 1900 } }).success, false);
});

test('conversation camera summaries include only submitted turns with recorded consent', () => {
  const metrics = { analysisVersion: 'frame-motion-v1', sampleCount: 4, motionLevel: 0.25 };
  const items = [{ _id: 'answered', answer: {} }, { _id: 'unanswered', answer: null }];
  const conversations = [
    { questionId: 'answered', status: 'READY_TO_COMMIT', turns: [{ media: { videoAnalysisConsent: true, videoMetrics: metrics } }, { media: { videoAnalysisConsent: false, videoMetrics: metrics } }, { media: { videoAnalysisConsent: 'true', videoMetrics: metrics } }] },
    { questionId: 'unanswered', status: 'READY_TO_COMMIT', turns: [{ media: { videoAnalysisConsent: true, videoMetrics: metrics } }] },
    { questionId: 'answered', status: 'FAILED', turns: [{ media: { videoAnalysisConsent: true, videoMetrics: metrics } }] },
  ];
  const summary = summarizeVideoMetrics(conversationVideoItems(items, conversations));
  assert.equal(summary.answerCount, 1);
  assert.equal(summary.sampleCount, 4);
});

test('video summaries weight valid samples and do not turn missing measurements into zeros', () => {
  const summary = summarizeVideoMetrics([
    { answer: { videoMetrics: { motionLevel: 0.1, sampleCount: 10, faceVisibleCount: 8, faceSampleCount: 10, analysisDurationMs: 12000 } } },
    { answer: { videoMetrics: { motionLevel: 0.3, sampleCount: 30 } } },
    { answer: null },
  ]);
  assert.equal(summary.answerCount, 2);
  assert.equal(summary.motionLevel, 0.25);
  assert.equal(summary.faceVisibleCount, 8);
  assert.equal(summary.faceSampleCount, 10);
  assert.equal(summary.analysisDurationMs, 12000);
  assert.equal(summary.durationAnswerCount, 1);
  assert.equal(summary.shoulderMovement, null);
  assert.equal(summarizeVideoMetrics([{ answer: null }]), null);
  const faceOnly = summarizeVideoMetrics([{ answer: { videoMetrics: { faceSampleCount: 4, faceVisibleCount: 3 } } }]);
  assert.equal(faceOnly.motionLevel, null);
  assert.equal(faceOnly.sampleCount, 0);
  assert.equal(faceOnly.analysisDurationMs, null);
  assert.equal(faceOnly.faceVisibleCount, 3);
  assert.equal(faceOnly.lookingAwaySeconds, null);
});

test('ignores incomplete legacy measurements instead of treating them as zeros', () => {
  const summary = summarizeVideoMetrics([
    { answer: { videoMetrics: { sampleCount: 10, faceSampleCount: 5, headSampleCount: 4, headTurnedCount: 2, shoulderSampleCount: 3 } } },
    { answer: { videoMetrics: { sampleCount: 5, motionLevel: 0.4, faceSampleCount: 5, faceVisibleCount: 3, headSampleCount: 4, headTurnedCount: 1, lookingAwaySeconds: 1.2, shoulderSampleCount: 3, shoulderMovement: 0.2 } } },
    { answer: { videoMetrics: { sampleCount: 5, motionLevel: 2, faceSampleCount: 4, faceVisibleCount: 8, analysisDurationMs: -1 } } },
  ]);
  assert.equal(summary.answerCount, 3);
  assert.equal(summary.sampleCount, 5);
  assert.equal(summary.motionLevel, 0.4);
  assert.equal(summary.faceSampleCount, 5);
  assert.equal(summary.faceVisibleCount, 3);
  assert.equal(summary.headSampleCount, 8);
  assert.equal(summary.headTurnedCount, 3);
  assert.equal(summary.headAnswerCount, 2);
  assert.equal(summary.headDurationAnswerCount, 1);
  assert.equal(summary.lookingAwaySeconds, 1.2);
  assert.equal(summary.shoulderSampleCount, 3);
  assert.equal(summary.shoulderMovement, 0.2);
  assert.equal(summary.analysisDurationMs, null);
});
