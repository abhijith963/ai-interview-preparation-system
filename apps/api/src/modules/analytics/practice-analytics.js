import { computeVoiceMetrics, summarizeVoiceMetrics } from '@ai-interview/shared';

const dimensions = ['situation', 'task', 'action', 'result'];
const statuses = ['PRESENT', 'PARTIAL', 'NOT_FOUND', 'UNAVAILABLE'];

// Input is newest first. Keep the union of each modality's recent sessions.
export const selectPracticeHistory = (sessions, limit = 10) => {
  let voiceCount = 0;
  let starCount = 0;
  return sessions.filter((session) => {
    const includeVoice = Boolean(session.voice) && voiceCount < limit;
    const includeStar = Boolean(session.star) && starCount < limit;
    if (session.voice) voiceCount += 1;
    if (session.star) starCount += 1;
    return includeVoice || includeStar;
  });
};

// Session-local practice observations only; no behavioral score or hiring prediction.
export const summarizePracticeSession = (session, conversations = []) => {
  const byQuestion = new Map(conversations.filter((conversation) => conversation.status === 'READY_TO_COMMIT').map((conversation) => [conversation.questionId.toString(), conversation]));
  const voice = [];
  const star = { answerCount: 0, rounds: {}, dimensions: Object.fromEntries(dimensions.map((dimension) => [dimension, Object.fromEntries(statuses.map((status) => [status, 0]))])) };
  for (const item of session.items) {
    if (!item.answer || (!item.evaluation && !item.starEvaluation)) continue;
    if (item.starEvaluation) {
      star.answerCount += 1;
      const round = item.roundType ?? 'BEHAVIORAL';
      star.rounds[round] = (star.rounds[round] ?? 0) + 1;
      for (const dimension of dimensions) {
        const status = item.starEvaluation[dimension]?.status;
        star.dimensions[dimension][statuses.includes(status) ? status : 'UNAVAILABLE'] += 1;
      }
    }
    if (item.answer.source !== 'CONVERSATION' && item.answer.voiceMetrics) voice.push(item.answer.voiceMetrics);
    const conversation = byQuestion.get(item._id.toString());
    if (conversation && item.answer.source === 'CONVERSATION') {
      for (const turn of conversation.turns) {
        if (turn.media?.source === 'VOICE_TRANSCRIPT' && turn.media.durationMs > 0) {
          voice.push(computeVoiceMetrics({ transcript: turn.answerText, durationMs: turn.media.durationMs, language: session.language ?? 'en' }));
        }
      }
    }
  }
  return {
    voice: summarizeVoiceMetrics(voice),
    star: star.answerCount ? star : null,
  };
};
