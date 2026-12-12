// Aggregate only comparable samples; absent observations are never treated as zero.
export const conversationVideoItems = (items, conversations) => {
  const submittedQuestionIds = new Set(items.filter((item) => item.answer).map((item) => item._id.toString()));
  return conversations.flatMap((conversation) =>
    submittedQuestionIds.has(conversation.questionId.toString()) && conversation.status === 'READY_TO_COMMIT'
      ? conversation.turns.filter((turn) => turn.media?.videoAnalysisConsent === true && turn.media?.videoMetrics)
        .map((turn) => ({ answer: { videoMetrics: turn.media.videoMetrics } }))
      : []);
};

export const summarizeVideoMetrics = (items) => {
  const metrics = items.map((item) => item.answer?.videoMetrics).filter(Boolean);
  if (!metrics.length) return null;
  const validCount = (count) => Number.isSafeInteger(count) && count > 0 && count <= 180;
  const validFraction = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
  const validPair = (sampleKey, countKey) => (item) => validCount(item[sampleKey]) && Number.isSafeInteger(item[countKey]) && item[countKey] >= 0 && item[countKey] <= item[sampleKey];
  const sum = (records, key) => records.reduce((total, item) => total + item[key], 0);
  const average = (value, count) => {
    const valid = metrics.filter((item) => validCount(item[count]) && validFraction(item[value]));
    const weight = sum(valid, count);
    return { weight, value: weight ? Number((valid.reduce((total, item) => total + item[value] * item[count], 0) / weight).toFixed(4)) : null };
  };
  const motion = average('motionLevel', 'sampleCount');
  const shoulders = average('shoulderMovement', 'shoulderSampleCount');
  const faces = metrics.filter(validPair('faceSampleCount', 'faceVisibleCount'));
  const heads = metrics.filter(validPair('headSampleCount', 'headTurnedCount'));
  const headDurations = heads.filter((item) => Number.isFinite(item.lookingAwaySeconds) && item.lookingAwaySeconds >= 0 && item.lookingAwaySeconds <= 180);
  const sustained = heads.filter((item) => Number.isSafeInteger(item.sustainedAwaySamples) && item.sustainedAwaySamples >= 0 && item.sustainedAwaySamples <= item.headTurnedCount);
  const durations = metrics.filter((item) => Number.isFinite(item.analysisDurationMs) && item.analysisDurationMs >= 0 && item.analysisDurationMs <= 180000);
  return {
    answerCount: metrics.length,
    analysisDurationMs: durations.length ? sum(durations, 'analysisDurationMs') : null,
    durationAnswerCount: durations.length,
    motionLevel: motion.value,
    sampleCount: motion.weight,
    faceSampleCount: sum(faces, 'faceSampleCount'),
    faceVisibleCount: sum(faces, 'faceVisibleCount'),
    headSampleCount: sum(heads, 'headSampleCount'),
    headTurnedCount: sum(heads, 'headTurnedCount'),
    headAnswerCount: heads.length,
    headDurationAnswerCount: headDurations.length,
    sustainedAwaySamples: sum(sustained, 'sustainedAwaySamples'),
    lookingAwaySeconds: headDurations.length ? Number(sum(headDurations, 'lookingAwaySeconds').toFixed(2)) : null,
    shoulderSampleCount: shoulders.weight,
    shoulderMovement: shoulders.value,
  };
};
