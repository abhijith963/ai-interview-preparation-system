import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { VideoAnswerPanel } from '../features/interview-media/VideoAnswerPanel.jsx';
import { VoiceAnswerPanel } from '../features/interview-media/VoiceAnswerPanel.jsx';
import { CameraMetrics } from '../features/interview-media/CameraMetrics.jsx';
import { QuietGapMetrics } from '../features/interview-media/QuietGapMetrics.jsx';
import { QuestionAudio } from '../features/interview-media/QuestionAudio.jsx';
import { ConversationPanel } from '../features/interview-conversation/ConversationPanel.jsx';
import { StarFeedback } from '../features/interview-rounds/StarFeedback.jsx';
import {
  speakInterviewQuestion,
  stopInterviewSpeech,
} from '../features/interview-media/speech.js';
import { LoadingPanel } from '../components/LoadingPanel.jsx';
import { StatusMessage } from '../components/StatusMessage.jsx';
import { apiRequest } from '../lib/api.js';

const dimensionLabels = {
  communicationClarity: 'Communication Clarity',
  logicalStructure: 'Logical Structure',
  professionalCertainty: 'Professional Certainty',
  responseRelevance: 'Response Relevance',
  technicalAccuracy: 'Technical / Content Accuracy',
};

const newIdempotencyKey = () =>
  globalThis.crypto?.randomUUID?.() ??
  `answer-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export function LiveInterviewPage() {
  const [answerText, setAnswerText] = useState('');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isMediaBusy, setIsMediaBusy] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [supportsQuietAnalysis, setSupportsQuietAnalysis] = useState(false);
  const [supportsTranscriptionDiagnostics, setSupportsTranscriptionDiagnostics] = useState(false);
  const [supportsConversationStream, setSupportsConversationStream] = useState(false);
  const [view, setView] = useState(null);
  const durationMs = useRef(0);
  const answerSource = useRef('TYPED');
  const videoMetrics = useRef(null);
  const quietMetrics = useRef(null);
  const spokenQuestionId = useRef(null);
  const submission = useRef({ key: null, questionId: null });
  const { interviewId } = useParams();
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    apiRequest('/interviews/capabilities').then((data) => { if (active) { setSupportsQuietAnalysis(data.quietGapAnalysis === true); setSupportsTranscriptionDiagnostics(data.transcriptionDiagnostics === true); setSupportsConversationStream(data.conversationTurnStream === true); } }).catch(() => {});
    return () => { active = false; };
  }, []);

  const loadSession = useCallback(async () => {
    try {
      const data = await apiRequest(`/interviews/${interviewId}`);
      if (['COMPLETED', 'ENDED_EARLY'].includes(data.session.status)) {
        navigate(`/interviews/${interviewId}/results`, { replace: true });
        return;
      }
      setView(data);
      if (data.error && data.lastEvaluation) setFeedback(data.lastEvaluation);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setIsLoading(false);
    }
  }, [interviewId, navigate]);

  useEffect(() => {
    let active = true;
    apiRequest(`/interviews/${interviewId}`)
      .then((data) => {
        if (!active) return;
        if (['COMPLETED', 'ENDED_EARLY'].includes(data.session.status)) {
          navigate(`/interviews/${interviewId}/results`, { replace: true });
          return;
        }
        setView(data);
        if (data.error && data.lastEvaluation) setFeedback(data.lastEvaluation);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [interviewId, navigate]);

  const applyOperationResult = (data) => {
    setView({
      currentQuestion: data.nextQuestion,
      error: null,
      lastEvaluation: data.evaluation,
      session: data.session,
    });
    setFeedback(data.evaluation);
    setError('');
  };

  const handleTranscriptChange = (text, elapsed, source) => {
    setAnswerText(text);
    if (source === 'VOICE_TRANSCRIPT') {
      answerSource.current = source;
      durationMs.current = elapsed;
    } else if (!text) {
      answerSource.current = 'TYPED';
      durationMs.current = 0;
      quietMetrics.current = null;
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const trimmedAnswer = answerText.trim();
    if (!trimmedAnswer) {
      setError('Write an answer before submitting.');
      return;
    }

    const question = view.currentQuestion;
    if (isMediaBusy) {
      setError('Stop the recording and wait for transcription before submitting.');
      return;
    }
    if (submission.current.questionId !== question.id) {
      submission.current = { key: newIdempotencyKey(), questionId: question.id };
    }
    setError('');
    setIsProcessing(true);
    try {
      const data = await apiRequest(`/interviews/${interviewId}/answers`, {
        body: {
          answerText: trimmedAnswer,
          durationMs: answerSource.current === 'VOICE_TRANSCRIPT'
            ? durationMs.current
            : undefined,
          questionId: question.id,
          source: answerSource.current,
          quietMetrics: answerSource.current === 'VOICE_TRANSCRIPT' ? quietMetrics.current ?? undefined : undefined,
          quietAnalysisConsent: answerSource.current === 'VOICE_TRANSCRIPT' && quietMetrics.current ? true : undefined,
          videoMetrics: isVideo ? videoMetrics.current ?? undefined : undefined,
          videoAnalysisConsent: isVideo && videoMetrics.current ? true : undefined,
        },
        headers: { 'Idempotency-Key': submission.current.key },
        method: 'POST',
      });
      applyOperationResult(data);
    } catch (requestError) {
      setError(requestError.message);
      try {
        const latest = await apiRequest(`/interviews/${interviewId}`);
        setView(latest);
        if (latest.lastEvaluation) setFeedback(latest.lastEvaluation);
      } catch {
        // Keep the original actionable request error when status refresh also fails.
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRetry = async () => {
    setError('');
    setIsProcessing(true);
    try {
      const data = await apiRequest(`/interviews/${interviewId}/retry`, {
        method: 'POST',
      });
      applyOperationResult(data);
    } catch (requestError) {
      setError(requestError.message);
      await loadSession();
    } finally {
      setIsProcessing(false);
    }
  };

  const handleContinue = () => {
    if (view.session.status === 'COMPLETED') {
      navigate(`/interviews/${interviewId}/results`);
      return;
    }
    setAnswerText('');
    setFeedback(null);
    durationMs.current = 0;
    answerSource.current = 'TYPED';
    videoMetrics.current = null;
    quietMetrics.current = null;
    submission.current = { key: null, questionId: null };
  };

  const handleEndEarly = async () => {
    if (!window.confirm('End this interview before all 10 questions are complete?')) return;
    setError('');
    setIsProcessing(true);
    try {
      await apiRequest(`/interviews/${interviewId}/complete`, {
        body: { endEarly: true },
        method: 'POST',
      });
      navigate(`/interviews/${interviewId}/results`);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setIsProcessing(false);
    }
  };

  const { currentQuestion, session } = view ?? {};
  const isVoice = session?.mode === 'VOICE';
  const isVideo = session?.mode === 'VIDEO';

  useEffect(() => {
    if ((!isVoice && !isVideo) || !currentQuestion || feedback || view?.error) return;
    if (spokenQuestionId.current === currentQuestion.id) return;
    spokenQuestionId.current = currentQuestion.id;
    speakInterviewQuestion(currentQuestion.questionText, undefined, session?.language ?? 'en');
    return () => stopInterviewSpeech();
  }, [currentQuestion, feedback, isVoice, isVideo, session?.language, view?.error]);

  if (isLoading) return <LoadingPanel label="Restoring your interview…" />;
  if (!view) {
    return <StatusMessage tone="error">{error || 'The interview could not be loaded.'}</StatusMessage>;
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">
            Live interview · {session.role.label}
            {isVoice ? ' · Voice' : isVideo ? ' · Video' : ' · Text'}
            {session.language === 'hi' ? ' · Hindi' : ''}
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">
            Question {currentQuestion?.position ?? session.answeredCount} of {session.questionCount}
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <span className="status-pill bg-indigo-100 text-indigo-800">
              {currentQuestion?.questionType === 'BEHAVIORAL' ? 'STAR practice' : currentQuestion?.difficulty ?? session.currentDifficulty}
          </span>
          <span className="text-sm text-slate-500">{session.answeredCount} evaluated</span>
        </div>
      </section>

      <div
        aria-label={`${session.answeredCount} of ${session.questionCount} questions evaluated`}
        className="h-2 overflow-hidden rounded-full bg-slate-200"
        role="progressbar"
        aria-valuemax={session.questionCount}
        aria-valuemin="0"
        aria-valuenow={session.answeredCount}
      >
        <div
          className="h-full rounded-full bg-indigo-600 transition-all"
          style={{ width: `${(session.answeredCount / session.questionCount) * 100}%` }}
        />
      </div>

      {error ? <StatusMessage tone="error">{error}</StatusMessage> : null}

      {view.error ? (
        <section className="card border-amber-200 bg-amber-50" aria-labelledby="retry-title">
          <p className="eyebrow">Recoverable interruption</p>
          <h2 className="mt-2 text-lg font-semibold text-slate-950" id="retry-title">
            This interview step needs to be retried.
          </h2>
          <p className="mt-2 text-sm leading-6 text-slate-700">{view.error.message}</p>
          <div className="mt-5 flex flex-wrap gap-3">
            <button className="button-primary" disabled={isProcessing} onClick={handleRetry} type="button">
              {isProcessing ? 'Retrying…' : 'Retry AI step'}
            </button>
            <button className="button-secondary" disabled={isProcessing} onClick={handleEndEarly} type="button">
              End interview
            </button>
          </div>
        </section>
      ) : null}

      {feedback ? feedback.kind === 'STAR' ? (
        <section className="card" aria-labelledby="star-feedback-title">
          <p className="eyebrow">Behavioral answer feedback</p>
          <h2 className="mt-2 mb-5 text-2xl font-semibold text-slate-950" id="star-feedback-title">Your STAR feedback</h2>
          <StarFeedback evaluation={feedback} language={session.language ?? 'en'} />
          {feedback.voiceMetrics ? <p className="mt-4 text-sm text-slate-600">Voice: {feedback.voiceMetrics.speakingPaceWpm ?? '—'} wpm · {feedback.voiceMetrics.wordCount} words · {feedback.voiceMetrics.fillerCount ?? '—'} fillers</p> : null}
          <QuietGapMetrics metrics={feedback.voiceMetrics?.quietGap} />
          {feedback.videoMetrics ? <div className="mt-4"><CameraMetrics metrics={feedback.videoMetrics} /></div> : null}
          {feedback.conversationTurns?.some((turn) => turn.voiceMetrics || turn.videoMetrics) ? <div className="mt-5 space-y-3"><h3 className="font-semibold">Communication by conversation turn</h3>{feedback.conversationTurns.map((turn, index) => turn.voiceMetrics || turn.videoMetrics ? <div key={index}><p className="text-sm font-semibold">Answer {index + 1}</p>{turn.voiceMetrics ? <p className="text-sm text-slate-600">Voice: {turn.voiceMetrics.speakingPaceWpm ?? '—'} wpm · {turn.voiceMetrics.wordCount} words · {turn.voiceMetrics.fillerCount ?? '—'} fillers</p> : null}<QuietGapMetrics metrics={turn.voiceMetrics?.quietGap} />{turn.videoMetrics ? <CameraMetrics metrics={turn.videoMetrics} /> : null}</div> : null)}</div> : null}
          {!view.error ? <button className="button-primary mt-6" onClick={handleContinue} type="button">{session.status === 'COMPLETED' ? 'View final result' : 'Continue to next question'}</button> : null}
        </section>
      ) : (
        <section className="card" aria-labelledby="feedback-title">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="eyebrow">Answer feedback</p>
              <h2 className="mt-2 text-2xl font-semibold text-slate-950" id="feedback-title">
                Score: {feedback.answerScore}/100
              </h2>
            </div>
            <span className="status-pill status-ready">
              {feedback.difficultyTransition.decision === 'HOLD'
                ? 'Difficulty held'
                : `Difficulty ${feedback.difficultyTransition.decision.toLowerCase()}d`}
            </span>
          </div>

          <dl className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {Object.entries(feedback.dimensionScores).map(([dimension, score]) => (
              <div className="rounded-xl bg-slate-50 p-3" key={dimension}>
                <dt className="text-xs font-medium text-slate-500">{dimensionLabels[dimension]}</dt>
                <dd className="mt-1 text-xl font-semibold text-slate-950">{score}/5</dd>
              </div>
            ))}
          </dl>

          <div className="mt-6 grid gap-5 sm:grid-cols-2">
            <div>
              <h3 className="font-semibold text-slate-950">What worked</h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-slate-600">
                {feedback.strengths.map((item) => <li key={item} lang={session.language ?? 'en'}>{item}</li>)}
              </ul>
            </div>
            <div>
              <h3 className="font-semibold text-slate-950">Improve next</h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-slate-600">
                {[...feedback.missingOrIncorrectPoints, ...feedback.improvementAdvice].map(
                  (item) => <li key={item} lang={session.language ?? 'en'}>{item}</li>,
                )}
              </ul>
            </div>
          </div>

          {feedback.voiceMetrics ? (
            <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <h3 className="font-semibold text-slate-950">Communication (voice)</h3>
              <p className="mt-1 text-xs leading-5 text-slate-500">
                Separate from the technical score. These are practice signals from the transcript
                and recording length, not personality or confidence.
              </p>
              <dl className="mt-3 grid gap-3 sm:grid-cols-4">
                <div>
                  <dt className="text-xs text-slate-500">Pace</dt>
                  <dd className="font-semibold text-slate-950">
                    {feedback.voiceMetrics.speakingPaceWpm ?? '—'} wpm
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Words</dt>
                  <dd className="font-semibold text-slate-950">{feedback.voiceMetrics.wordCount}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Fillers</dt>
                  <dd className="font-semibold text-slate-950">{feedback.voiceMetrics.fillerCount ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Filler rate</dt>
                  <dd className="font-semibold text-slate-950">
                    {feedback.voiceMetrics.fillerRatePerMinute ?? '—'} / min
                  </dd>
                </div>
              </dl>
              <QuietGapMetrics metrics={feedback.voiceMetrics.quietGap} />
            </div>
          ) : null}

          {feedback.videoMetrics ? (
            <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <h3 className="font-semibold text-slate-950">Camera movement</h3>
              <div className="mt-2"><CameraMetrics metrics={feedback.videoMetrics} /></div>
            </div>
          ) : null}

          {feedback.conversationTurns?.some((turn) => turn.voiceMetrics || turn.videoMetrics) ? (
            <div className="mt-6 space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <h3 className="font-semibold text-slate-950">Communication by conversation turn</h3>
              <p className="text-xs text-slate-500">Recorded practice signals are separate from the answer score; typed or unavailable measurements are not treated as zero.</p>
              {feedback.conversationTurns.map((turn, index) => turn.voiceMetrics || turn.videoMetrics ? (
                <div key={index}>
                  <p className="text-sm font-semibold text-slate-700">Answer {index + 1}</p>
                  {turn.voiceMetrics ? <p className="mt-1 text-xs text-slate-500">Voice: {turn.voiceMetrics.speakingPaceWpm ?? '—'} wpm · {turn.voiceMetrics.wordCount} words · {turn.voiceMetrics.fillerCount ?? '—'} fillers</p> : null}
                  <QuietGapMetrics metrics={turn.voiceMetrics?.quietGap} />
                  {turn.videoMetrics ? <div className="mt-2"><CameraMetrics metrics={turn.videoMetrics} /></div> : null}
                </div>
              ) : null)}
            </div>
          ) : null}

          {feedback.resumeConsistency.status !== 'NOT_APPLICABLE' ? (
            <StatusMessage>
              <strong>Resume consistency — {feedback.resumeConsistency.status.replaceAll('_', ' ')}:</strong>{' '}
              <span lang={session.language ?? 'en'}>{feedback.resumeConsistency.explanation}</span>
            </StatusMessage>
          ) : null}

          {!view.error ? (
            <button className="button-primary mt-6" onClick={handleContinue} type="button">
              {session.status === 'COMPLETED' ? 'View final result' : 'Continue to next question'}
            </button>
          ) : null}
        </section>
      ) : currentQuestion && !view.error ? (
        <section className="card">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <span>{currentQuestion.primarySkillId.replaceAll('-', ' ')}</span>
            <span aria-hidden="true">·</span>
            <span>{currentQuestion.questionType === 'BEHAVIORAL' ? currentQuestion.roundType.replaceAll('_', ' ') : currentQuestion.questionType === 'RESUME_PROJECT' ? 'Resume based' : 'Role based'}</span>
          </div>
          <h2 className="mt-4 text-xl font-semibold leading-8 text-slate-950" lang={session.language ?? 'en'}>
            {currentQuestion.questionText}
          </h2>
          {isVoice || isVideo ? (
            <QuestionAudio interviewId={interviewId} key={currentQuestion.id} question={currentQuestion} language={session.language ?? 'en'} />
          ) : null}
          {session.conversationEnabled ? (
            <div className="mt-7 space-y-5">
              <ConversationPanel interviewId={interviewId} questionId={currentQuestion.id} mode={session.mode} language={session.language ?? 'en'} onCommitted={applyOperationResult} onCommitFailure={loadSession} onBusyChange={setIsProcessing} supportsQuietAnalysis={supportsQuietAnalysis} supportsTranscriptionDiagnostics={supportsTranscriptionDiagnostics} supportsConversationStream={supportsConversationStream} />
              <button className="button-secondary" disabled={isProcessing} onClick={handleEndEarly} type="button">End interview</button>
            </div>
          ) : <form className="mt-7" onSubmit={handleSubmit}>
            {isVideo ? (
              <VideoAnswerPanel
                disabled={isProcessing}
                interviewId={interviewId}
                language={session.language ?? 'en'}
                onBusyChange={setIsMediaBusy}
                onQuietMetricsChange={(metrics) => { quietMetrics.current = metrics; }}
                supportsQuietAnalysis={supportsQuietAnalysis}
                supportsTranscriptionDiagnostics={supportsTranscriptionDiagnostics}
                onVideoMetricsChange={(metrics) => { videoMetrics.current = metrics; }}
                onTranscriptChange={handleTranscriptChange}
                transcript={answerText}
              />
            ) : isVoice ? (
              <VoiceAnswerPanel
                disabled={isProcessing}
                interviewId={interviewId}
                language={session.language ?? 'en'}
                onBusyChange={setIsMediaBusy}
                onQuietMetricsChange={(metrics) => { quietMetrics.current = metrics; }}
                supportsQuietAnalysis={supportsQuietAnalysis}
                supportsTranscriptionDiagnostics={supportsTranscriptionDiagnostics}
                onTranscriptChange={handleTranscriptChange}
                transcript={answerText}
              />
            ) : (
              <>
                <label className="field-label" htmlFor="interview-answer">
                  Your written answer
                </label>
                <textarea
                  className="field-input min-h-56 resize-y"
                  disabled={isProcessing}
                  id="interview-answer"
                  lang={session.language ?? 'en'}
                  maxLength={10_000}
                  onChange={(event) => setAnswerText(event.target.value)}
                  placeholder="Explain your reasoning, relevant concepts, and trade-offs…"
                  value={answerText}
                />
              </>
            )}
            <div className="mt-2 flex justify-between gap-4 text-xs text-slate-500">
              <span>
                {isVoice || isVideo
                  ? 'Technical scoring uses the transcript. Communication metrics stay separate.'
                  : 'Evaluation considers only this written response.'}
              </span>
              <span>{answerText.length}/10,000</span>
            </div>
            <div className="mt-6 flex flex-wrap gap-3">
              <button className="button-primary" disabled={isProcessing || isMediaBusy} type="submit">
                {isProcessing
                  ? 'Evaluating and preparing next question…'
                  : isMediaBusy
                    ? 'Finish transcription to submit'
                    : 'Submit answer'}
              </button>
              <button className="button-secondary" disabled={isProcessing} onClick={handleEndEarly} type="button">
                End interview
              </button>
            </div>
          </form>}
        </section>
      ) : !view.error ? (
        <section className="card text-center">
          <h2 className="font-semibold text-slate-950">Interview operation in progress</h2>
          <p className="mt-2 text-sm text-slate-600">
            Refresh the saved session state if this page was opened during processing. If the server was interrupted, you can recover the saved step after 10 minutes.
          </p>
          <button className="button-secondary mt-5" disabled={isProcessing} onClick={loadSession} type="button">
            Refresh status
          </button>
          <button className="button-secondary mt-5 ml-3" disabled={isProcessing} onClick={handleRetry} type="button">{isProcessing ? 'Recovering…' : 'Recover interrupted step'}</button>
        </section>
      ) : null}

      <p className="text-xs leading-5 text-slate-500">
        Professional Certainty evaluates written-answer presentation only. It does not measure
        psychological confidence, emotion, personality, honesty, or voice confidence.
      </p>
    </div>
  );
}
