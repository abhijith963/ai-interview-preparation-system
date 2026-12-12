export function CameraMetrics({ metrics }) {
  if (!metrics) return null;
  const hasSamples = (count) => Number.isSafeInteger(count) && count > 0;
  const fraction = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
  const validPair = (count, total) => hasSamples(total) && Number.isSafeInteger(count) && count >= 0 && count <= total;
  const hasDuration = Number.isFinite(metrics.analysisDurationMs) && metrics.analysisDurationMs >= 0;
  const hasMotion = hasSamples(metrics.sampleCount) && fraction(metrics.motionLevel);
  const hasFace = validPair(metrics.faceVisibleCount, metrics.faceSampleCount);
  const hasHead = validPair(metrics.headTurnedCount, metrics.headSampleCount);
  const hasHeadDuration = Number.isFinite(metrics.lookingAwaySeconds) && metrics.lookingAwaySeconds >= 0;
  const hasShoulders = hasSamples(metrics.shoulderSampleCount) && fraction(metrics.shoulderMovement);
  return (
    <div className="space-y-1 text-sm leading-6 text-slate-700">
      {hasDuration ? <p>Recording time: {Math.round(metrics.analysisDurationMs / 1000)} seconds{metrics.durationAnswerCount != null ? ` across ${metrics.durationAnswerCount} of ${metrics.answerCount} analyzed answers` : ''}. Samples may not cover every second.</p> : <p>Recording time unavailable for these observations.</p>}
      {hasMotion ? <p>Frame change: {(metrics.motionLevel * 100).toFixed(1)}% across {metrics.sampleCount} comparisons.</p> : <p>Frame change: unavailable.</p>}
      {hasFace ? <p>Face detected in {Math.round(metrics.faceVisibleCount / metrics.faceSampleCount * 100)}% of {metrics.faceSampleCount} analyzed frames.</p> : <p>Face visibility: unavailable or not enough model samples.</p>}
      {hasHead ? <p>Possible head turn in {Math.round(metrics.headTurnedCount / metrics.headSampleCount * 100)}% of {metrics.headSampleCount} detectable face samples; {hasHeadDuration ? `approximately ${metrics.lookingAwaySeconds} seconds in sustained turns${metrics.headAnswerCount != null && metrics.headDurationAnswerCount < metrics.headAnswerCount ? ` across ${metrics.headDurationAnswerCount} of ${metrics.headAnswerCount} answers with head observations` : ''}` : 'sustained-turn time unavailable'}.</p> : <p>Head orientation: unavailable or not enough detectable face samples.</p>}
      {hasShoulders ? <p>Average shoulder-position change: {(metrics.shoulderMovement * 100).toFixed(2)}% of frame size across {metrics.shoulderSampleCount} comparisons.</p> : <p>Shoulder movement: unavailable or not enough visible pose samples.</p>}
      <p className="text-xs text-slate-500">Estimates depend on lighting, camera position and background. When the face is not detected, head turns can be missed; a low estimate does not prove you faced the camera. Head orientation is not eye contact or attention; movement does not assess personality or affect scores.</p>
    </div>
  );
}
