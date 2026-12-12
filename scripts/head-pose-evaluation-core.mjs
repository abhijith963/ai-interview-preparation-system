// A deliberately small, aggregate-only contract for exploratory still-image tests.
export function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
      || typeof manifest.source !== 'string' || !manifest.source.trim()
      || !Array.isArray(manifest.images) || !manifest.images.length || manifest.images.length > 100) {
    throw new Error('Manifest must contain a source and 1–100 labeled images.');
  }
  for (const image of manifest.images) {
    if (!image || typeof image.path !== 'string' || !image.path.trim()
        || !['front', 'turned'].includes(image.label)) {
      throw new Error('Each image needs a path and a front or turned label.');
    }
  }
  return manifest;
}

export function summarizeObservations(samples) {
  const labels = { front: { turned: 0, notTurned: 0, unavailable: 0 }, turned: { turned: 0, notTurned: 0, unavailable: 0 } };
  for (const { label, metrics } of samples) {
    if (!Object.hasOwn(labels, label)) throw new Error('Unknown reference label.');
    const valid = Number.isInteger(metrics?.headSampleCount) && metrics.headSampleCount >= 3
      && Number.isInteger(metrics.headTurnedCount) && metrics.headTurnedCount >= 0
      && metrics.headTurnedCount <= metrics.headSampleCount;
    if (!valid) labels[label].unavailable += 1;
    else if (metrics.headTurnedCount >= 3) labels[label].turned += 1;
    else labels[label].notTurned += 1;
  }
  return labels;
}

// Counts are per still image, not per repeated frame or independent person.
export function summarizeCoverage(samples) {
  const coverage = {
    front: { faceDetectedInAtLeastThree: 0, faceDetectedInFewerThanThree: 0, faceMeasurementUnavailable: 0, headUnavailableDespiteFace: 0 },
    turned: { faceDetectedInAtLeastThree: 0, faceDetectedInFewerThanThree: 0, faceMeasurementUnavailable: 0, headUnavailableDespiteFace: 0 },
  };
  for (const { label, metrics } of samples) {
    if (!Object.hasOwn(coverage, label)) throw new Error('Unknown reference label.');
    const faceCount = metrics?.faceVisibleCount;
    const faceSamples = metrics?.faceSampleCount;
    if (!Number.isSafeInteger(faceSamples) || faceSamples < 3 || !Number.isSafeInteger(faceCount) || faceCount < 0 || faceCount > faceSamples) {
      coverage[label].faceMeasurementUnavailable += 1;
    } else if (faceCount < 3) {
      coverage[label].faceDetectedInFewerThanThree += 1;
    } else {
      coverage[label].faceDetectedInAtLeastThree += 1;
      if (!Number.isSafeInteger(metrics.headSampleCount) || metrics.headSampleCount < 3) coverage[label].headUnavailableDespiteFace += 1;
    }
  }
  return coverage;
}
