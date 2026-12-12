import { useCallback, useEffect, useRef, useState } from 'react';

import { apiRequest } from '../../lib/api.js';
import { VoiceAnswerPanel } from '../interview-media/VoiceAnswerPanel.jsx';
import { VideoAnswerPanel } from '../interview-media/VideoAnswerPanel.jsx';
import { QuestionAudio } from '../interview-media/QuestionAudio.jsx';
import { streamConversationTurn } from './conversation-stream.js';

const newKey = () => globalThis.crypto?.randomUUID?.() ?? `turn-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export function ConversationPanel({ interviewId, questionId, mode = 'TEXT', language = 'en', onCommitted, onCommitFailure, onBusyChange, supportsQuietAnalysis = false, supportsTranscriptionDiagnostics = false, supportsConversationStream = false }) {
  return <ConversationQuestion key={`${interviewId}:${questionId}`} interviewId={interviewId} questionId={questionId} mode={mode} language={language} onCommitted={onCommitted} onCommitFailure={onCommitFailure} onBusyChange={onBusyChange} supportsQuietAnalysis={supportsQuietAnalysis} supportsTranscriptionDiagnostics={supportsTranscriptionDiagnostics} supportsConversationStream={supportsConversationStream} />;
}

const mediaPayload = (media) => media ? {
  source: media.source,
  ...(media.durationMs != null ? { durationMs: media.durationMs } : {}),
  ...(media.videoMetrics ? { videoMetrics: media.videoMetrics, videoAnalysisConsent: true } : {}),
  ...(media.source === 'VOICE_TRANSCRIPT' && media.quietMetrics && media.quietAnalysisConsent ? { quietMetrics: (({ version, analyzedMs, quietMs, gapCount }) => ({ version, analyzedMs, quietMs, gapCount }))(media.quietMetrics), quietAnalysisConsent: true } : {}),
} : {};

function ConversationQuestion({ interviewId, questionId, mode, language, onCommitted, onCommitFailure, onBusyChange, supportsQuietAnalysis, supportsTranscriptionDiagnostics, supportsConversationStream }) {
  const [state, setState] = useState(null);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [localPending, setLocalPending] = useState(null);
  const [streamProcessing, setStreamProcessing] = useState(false);
  const submission = useRef(null);
  const requestBusy = useRef(false);
  const recordingBusy = useRef(false);
  const answerMedia = useRef({ source: 'TYPED', durationMs: null, videoMetrics: null });
  const mounted = useRef(false);
  const root = `/interviews/${interviewId}/conversation`;

  const refresh = useCallback(async () => {
    const next = await apiRequest(`${root}?questionId=${encodeURIComponent(questionId)}`);
    setState(next);
    if (next.pending) {
      submission.current = { answerText: next.pending.answerText, key: next.pending.idempotencyKey, media: next.pending.media ?? null };
      setLocalPending(next.pending.answerText);
    }
    return next;
  }, [root, questionId]);

  useEffect(() => {
    let active = true;
    mounted.current = true;
    apiRequest(`${root}?questionId=${encodeURIComponent(questionId)}`)
      .then((next) => {
        if (!active) return;
        setState(next);
        if (next.pending) {
          submission.current = { answerText: next.pending.answerText, key: next.pending.idempotencyKey, media: next.pending.media ?? null };
          setLocalPending(next.pending.answerText);
        }
      })
      .catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; mounted.current = false; };
  }, [root, questionId]);

  const handleTranscript = useCallback((text, durationMs, source) => {
    setAnswer(text);
    if (source === 'VOICE_TRANSCRIPT') {
      answerMedia.current = { ...answerMedia.current, source, durationMs };
    } else if (!text) {
      answerMedia.current = { ...answerMedia.current, source: 'TYPED', durationMs: null, quietMetrics: null, quietAnalysisConsent: false };
    }
  }, []);
  const handleVideoMetrics = useCallback((videoMetrics) => { answerMedia.current = { ...answerMedia.current, videoMetrics }; }, []);
  const handleQuietMetrics = useCallback((quietMetrics) => { answerMedia.current = { ...answerMedia.current, quietMetrics, quietAnalysisConsent: Boolean(quietMetrics) }; }, []);
  const handleMediaBusy = useCallback((value) => { recordingBusy.current = value; setMediaBusy(value); onBusyChange?.(value || requestBusy.current); }, [onBusyChange]);
  const setRequestBusy = (value) => { requestBusy.current = value; setBusy(value); onBusyChange?.(value || recordingBusy.current); };

  const submit = async (event) => {
    event.preventDefault();
    const text = submission.current?.answerText ?? answer.trim();
    if (!text || mediaBusy || recordingBusy.current || requestBusy.current) return;
    const current = submission.current ?? { answerText: text, key: newKey(), media: answerMedia.current };
    submission.current = current;
    setLocalPending(current.answerText);
    setRequestBusy(true);
    setError('');
    try {
      const body = { questionId, answerText: current.answerText, ...mediaPayload(current.media) };
      if (supportsConversationStream && typeof ReadableStream === 'function' && typeof TextDecoder === 'function' && typeof AbortController === 'function') {
        await streamConversationTurn(`${root}/turns/stream`, { body, idempotencyKey: current.key, onProcessing: () => { if (mounted.current) setStreamProcessing(true); } });
      } else {
        await apiRequest(`${root}/turns`, { method: 'POST', headers: { 'Idempotency-Key': current.key }, body });
      }
      await refresh();
      submission.current = null;
      setLocalPending(null);
      setAnswer('');
      answerMedia.current = { source: 'TYPED', durationMs: null, videoMetrics: null };
    } catch (requestError) {
      setError(requestError.message);
      try { await refresh(); } catch { /* Retain the original error and submission for retry. */ }
    } finally { if (mounted.current) setStreamProcessing(false); setRequestBusy(false); }
  };

  const commit = async () => {
    if (requestBusy.current || recordingBusy.current) return;
    setRequestBusy(true);
    setError('');
    try {
      const result = await apiRequest(`${root}/commit`, { method: 'POST', body: { questionId } });
      if (mounted.current) onCommitted(result);
    } catch (requestError) {
      if (mounted.current) { setError(requestError.message); onCommitFailure?.(); }
    } finally { requestBusy.current = false; if (mounted.current) setBusy(false); onBusyChange?.(recordingBusy.current); }
  };

  if (!state) {
    if (!error) return <p role="status">Loading conversation…</p>;
    return <div><p role="alert">{error}</p><button type="button" onClick={() => { setError(''); refresh().catch((requestError) => setError(requestError.message)); }}>Retry loading conversation</button></div>;
  }
  const pendingAnswer = state.pending?.answerText ?? localPending;
  return (
    <section aria-label="Conversation" className="space-y-4">
      {state.turns.map((turn, index) => (
        <div key={index}>
          <p><strong>Your answer:</strong> <span lang={language}>{turn.answerText}</span></p>
          {turn.interviewerText ? <p><strong>Interviewer:</strong> <span lang={language}>{turn.interviewerText}</span></p> : null}
          {turn.interviewerText && mode !== 'TEXT' ? <QuestionAudio interviewId={interviewId} question={{ id: questionId, questionText: turn.interviewerText }} followUpIndex={index} language={language} /> : null}
        </div>
      ))}
      {error ? <p role="alert">{error}</p> : null}
      {streamProcessing ? <p role="status">Processing your answer…</p> : null}
      {!error && pendingAnswer && state.status === 'FAILED' ? <p role="status">Your answer is saved. {state.retryAt && Number.isFinite(Date.parse(state.retryAt)) ? `The provider suggests retrying after ${new Date(state.retryAt).toLocaleString()}; availability is not guaranteed.` : 'Retry when the interview service is available.'}</p> : null}
      {!error && pendingAnswer && state.status === 'PROCESSING' ? <p role="status">Your answer is saved and may still be processing. If a previous request was interrupted, retrying can take up to 10 minutes to become available.</p> : null}
      {state.status === 'READY_TO_COMMIT' ? (
        <button className="button-primary" disabled={busy} onClick={commit} type="button">Evaluate answer</button>
      ) : (
        <form className="space-y-3" onSubmit={submit}>
          {pendingAnswer || mode === 'TEXT' ? (
            <><label className="block" htmlFor="conversation-answer">{pendingAnswer ? 'Answer awaiting confirmation' : 'Your answer'}</label><textarea className="w-full rounded-xl border border-slate-300 p-3" disabled={busy || Boolean(pendingAnswer)} id="conversation-answer" lang={language} maxLength={2800} onChange={(event) => setAnswer(event.target.value)} value={pendingAnswer ?? answer} /></>
          ) : mode === 'VIDEO' ? (
            <VideoAnswerPanel key={`${questionId}:${state.turns.length}`} disabled={busy} interviewId={interviewId} language={language} onBusyChange={handleMediaBusy} onTranscriptChange={handleTranscript} onVideoMetricsChange={handleVideoMetrics} onQuietMetricsChange={handleQuietMetrics} supportsQuietAnalysis={supportsQuietAnalysis} supportsTranscriptionDiagnostics={supportsTranscriptionDiagnostics} transcript={answer} />
          ) : (
            <VoiceAnswerPanel key={`${questionId}:${state.turns.length}`} disabled={busy} interviewId={interviewId} language={language} onBusyChange={handleMediaBusy} onTranscriptChange={handleTranscript} onQuietMetricsChange={handleQuietMetrics} supportsQuietAnalysis={supportsQuietAnalysis} supportsTranscriptionDiagnostics={supportsTranscriptionDiagnostics} transcript={answer} />
          )}
          {answer.length > 2800 && !pendingAnswer ? <p role="alert">Keep each conversational answer within 2,800 characters.</p> : null}
          <button className="button-primary" disabled={busy || mediaBusy || answer.length > 2800 || (!pendingAnswer && !answer.trim())} type="submit">{pendingAnswer ? 'Retry answer' : 'Send answer'}</button>
        </form>
      )}
    </section>
  );
}
