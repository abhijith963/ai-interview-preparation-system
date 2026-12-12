const FILLER_PATTERNS = Object.freeze([
  /\bum+\b/gi,
  /\buh+\b/gi,
  /\ber+\b/gi,
  /\bhm+\b/gi,
  /\byou know\b/gi,
  /\bkind of\b/gi,
  /\bsort of\b/gi,
  /\bbasically\b/gi,
  /\blike\b/gi,
]);

const tokenize = (transcript) =>
  String(transcript ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

const countFillers = (transcript) => {
  const text = String(transcript ?? '');
  return FILLER_PATTERNS.reduce((total, pattern) => {
    const matches = text.match(pattern);
    return total + (matches?.length ?? 0);
  }, 0);
};

export const computeVoiceMetrics = ({ durationMs, transcript, language = 'en' }) => {
  const wordCount = tokenize(transcript).length;
  const durationSeconds = Math.max(0, Number(durationMs) || 0) / 1000;
  const durationMinutes = durationSeconds / 60;
  // English filler patterns are not valid evidence for other languages.
  const fillerCount = language === 'en' ? countFillers(transcript) : null;

  return Object.freeze({
    durationMs: Math.round(durationSeconds * 1000),
    fillerCount,
    fillerRatePerMinute:
      durationMinutes > 0 && fillerCount !== null ? Number((fillerCount / durationMinutes).toFixed(2)) : null,
    speakingPaceWpm:
      durationMinutes > 0 ? Math.round(wordCount / durationMinutes) : null,
    wordCount,
  });
};

// Weight pace and filler rate by recording duration. Missing filler observations
// must not be silently interpreted as zero or as a complete session total.
export const summarizeVoiceMetrics = (metrics) => {
  const usable = metrics.filter((metric) => Number.isFinite(metric?.durationMs) && metric.durationMs > 0 && Number.isFinite(metric.wordCount) && metric.wordCount >= 0);
  if (!usable.length) return null;
  const durationMs = usable.reduce((sum, metric) => sum + metric.durationMs, 0);
  const wordCount = usable.reduce((sum, metric) => sum + metric.wordCount, 0);
  const measuredFillers = usable.filter((metric) => Number.isFinite(metric.fillerCount) && metric.fillerCount >= 0);
  const fillerCount = measuredFillers.length === usable.length ? measuredFillers.reduce((sum, metric) => sum + metric.fillerCount, 0) : null;
  const turnPaces = usable.map((metric) => Math.round(metric.wordCount * 60_000 / metric.durationMs));
  return {
    recordedTurns: usable.length,
    durationMs,
    wordCount,
    speakingPaceWpm: Math.round(wordCount * 60_000 / durationMs),
    paceRangeWpm: usable.length >= 2 ? { min: Math.min(...turnPaces), max: Math.max(...turnPaces) } : null,
    fillerCount,
    fillerMeasuredTurns: measuredFillers.length,
    fillerRatePerMinute: fillerCount === null ? null : Number((fillerCount * 60_000 / durationMs).toFixed(2)),
  };
};
