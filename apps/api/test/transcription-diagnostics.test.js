import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeTranscriptionDiagnostics } from '../src/modules/interviews/transcription-diagnostics.js';

test('summarizes provider likelihood metadata without retaining segment text or raw scores', () => {
  const result = summarizeTranscriptionDiagnostics([{ avg_logprob: -0.2, text: 'private text' }, { avg_logprob: -1.2, text: 'other text' }, { avg_logprob: -1 }]);
  assert.deepEqual(result, { version: 'whisper-logprob-review-v1', segmentCount: 3, lowLikelihoodSegments: 1 });
  assert.equal(JSON.stringify(result).includes('private'), false);
});

test('returns unavailable for missing, partial or invalid provider metadata', () => {
  for (const segments of [null, [], [{}], [{ avg_logprob: null }], [{ avg_logprob: Number.NaN }], [{ avg_logprob: 0.1 }], [{ avg_logprob: -101 }], [{ avg_logprob: -0.1 }, {}], Array.from({ length: 513 }, () => ({ avg_logprob: -0.1 }))]) {
    assert.equal(summarizeTranscriptionDiagnostics(segments), null);
  }
});
