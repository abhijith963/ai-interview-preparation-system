// Experimental provider diagnostic, not a word-error rate or a measure of the
// speaker. Whisper uses -1.0 as a decoding fallback threshold; that threshold
// is not calibrated for predicting whether an individual transcript is correct.
const LOW_LOGPROB_THRESHOLD = -1;
const MAX_SEGMENTS = 512;

export const summarizeTranscriptionDiagnostics = (segments) => {
  if (!Array.isArray(segments) || !segments.length || segments.length > MAX_SEGMENTS) return null;
  let lowLikelihoodSegments = 0;
  for (const segment of segments) {
    const value = segment?.avg_logprob;
    // Refuse partial metadata: missing segments must not be presented as zero.
    if (!Number.isFinite(value) || value > 0 || value < -100) return null;
    if (value < LOW_LOGPROB_THRESHOLD) lowLikelihoodSegments += 1;
  }
  return {
    version: 'whisper-logprob-review-v1',
    segmentCount: segments.length,
    lowLikelihoodSegments,
  };
};
