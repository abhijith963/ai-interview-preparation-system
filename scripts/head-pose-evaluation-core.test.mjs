import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeCoverage, summarizeObservations, validateManifest } from './head-pose-evaluation-core.mjs';

test('reference manifests require a source and bounded explicitly labeled images', () => {
  assert.throws(() => validateManifest({ source: '', images: [] }));
  assert.throws(() => validateManifest({ source: 'example', images: [{ path: 'x.png', label: 'unknown' }] }));
  assert.throws(() => validateManifest({ source: 'example', images: Array(101).fill({ path: 'x.png', label: 'front' }) }));
  assert.equal(validateManifest({ source: 'example', images: [{ path: 'x.png', label: 'turned' }] }).images.length, 1);
});

test('coverage distinguishes face misses from missing head landmarks', () => {
  const result = summarizeCoverage([
    { label: 'turned', metrics: { faceSampleCount: 4, faceVisibleCount: 0 } },
    { label: 'turned', metrics: { faceSampleCount: 4, faceVisibleCount: 3 } },
    { label: 'turned', metrics: { faceSampleCount: 4, faceVisibleCount: 4, headSampleCount: 4 } },
    { label: 'turned', metrics: {} },
  ]);
  assert.deepEqual(result.turned, { faceDetectedInAtLeastThree: 2, faceDetectedInFewerThanThree: 1, faceMeasurementUnavailable: 1, headUnavailableDespiteFace: 1 });
});

test('missing or invalid head observations are unavailable, never assumed to be frontal', () => {
  assert.deepEqual(summarizeObservations([
    { label: 'front', metrics: { headSampleCount: 4, headTurnedCount: 0 } },
    { label: 'front', metrics: { headSampleCount: 4, headTurnedCount: 3 } },
    { label: 'turned', metrics: {} },
    { label: 'turned', metrics: { headSampleCount: 4, headTurnedCount: 5 } },
    { label: 'turned', metrics: { headSampleCount: 4, headTurnedCount: 4 } },
  ]), { front: { turned: 1, notTurned: 1, unavailable: 0 }, turned: { turned: 1, notTurned: 0, unavailable: 2 } });
});
