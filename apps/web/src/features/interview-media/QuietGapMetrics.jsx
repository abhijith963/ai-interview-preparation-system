export function QuietGapMetrics({ metrics }) {
  if (!metrics) return null;
  return (
    <p className="mt-2 text-xs leading-5 text-slate-600">
      Experimental low-energy estimate: {metrics.gapCount} gaps, {(metrics.quietMs / 1000).toFixed(1)} seconds across {(metrics.analyzedMs / 1000).toFixed(1)} seconds analyzed. Low energy is not necessarily a speech pause; noise and microphone settings affect this estimate. It is not a score.
    </p>
  );
}
