// Present an observed recording duration; this is not a target or quality score.
export function formatRecordingDuration(durationMs) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 'unavailable';
  const seconds = Math.round(durationMs / 1000);
  if (seconds === 0) return 'under 1 sec';
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;
  return minutes ? `${minutes} min ${remaining} sec` : `${seconds} sec`;
}
