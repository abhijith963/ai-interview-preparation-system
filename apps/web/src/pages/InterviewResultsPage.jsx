import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { summarizeVoiceMetrics } from '@ai-interview/shared';

import { LoadingPanel } from '../components/LoadingPanel.jsx';
import { StatusMessage } from '../components/StatusMessage.jsx';
import { apiRequest } from '../lib/api.js';
import { CameraMetrics } from '../features/interview-media/CameraMetrics.jsx';
import { QuietGapMetrics } from '../features/interview-media/QuietGapMetrics.jsx';
import { formatRecordingDuration } from '../features/interview-media/recording-duration.js';
import { StarFeedback } from '../features/interview-rounds/StarFeedback.jsx';
import { downloadInterviewReport, downloadReadableInterview } from '../features/interview-rounds/exportInterview.js';

const consistencyLabels = {
  INCONSISTENT: 'Inconsistent',
  NEEDS_CLARIFICATION: 'Needs clarification',
  SUPPORTED: 'Supported / explained',
};

export function InterviewResultsPage() {
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [report, setReport] = useState(null);
  const [downloadError, setDownloadError] = useState('');
  const { interviewId } = useParams();

  useEffect(() => {
    apiRequest(`/interviews/${interviewId}/report`)
      .then((data) => setReport(data.report))
      .catch((requestError) => setError(requestError.message))
      .finally(() => setIsLoading(false));
  }, [interviewId]);

  if (isLoading) return <LoadingPanel label="Building your session result…" />;
  if (!report) {
    return (
      <div className="space-y-4">
        <StatusMessage tone="error">{error || 'The result could not be loaded.'}</StatusMessage>
        <Link className="button-secondary" to={`/interviews/${interviewId}`}>
          Return to interview
        </Link>
      </div>
    );
  }

  const resumeObservations = report.items
    .map(({ evaluation }) => evaluation?.resumeConsistency)
    .filter((observation) => observation && observation.status !== 'NOT_APPLICABLE');

  const voiceMetrics = report.items
    .flatMap(({ answerSource, evaluation, conversationTurns }) => evaluation ? [answerSource === 'CONVERSATION' ? null : evaluation.voiceMetrics, ...(conversationTurns ?? []).map((turn) => turn.voiceMetrics)] : [])
    .filter(Boolean);

  const averageVoiceMetrics = summarizeVoiceMetrics(voiceMetrics);
  const technicalCount = report.result.technicalQuestionCount ?? report.result.completedQuestionCount;
  const rounds = report.items.reduce((accumulator, item) => {
    if (!item.evaluation) return accumulator;
    const key = item.question.roundType ?? 'TECHNICAL';
    accumulator[key] = (accumulator[key] ?? 0) + 1;
    return accumulator;
  }, {});

  return (
    <div className="space-y-8">
      <section className="rounded-3xl bg-gradient-to-br from-indigo-700 to-violet-700 p-8 text-white sm:p-10">
        <p className="text-sm font-semibold uppercase tracking-[0.16em] text-indigo-100">
          {report.result.isComplete ? 'Interview complete' : 'Interview ended early'} · {report.role.label}{report.language === 'hi' ? ' · Hindi' : ''}
        </p>
        <div className="mt-5 flex flex-wrap items-end justify-between gap-6">
          <div>
            <h1 className="text-4xl font-semibold tracking-tight">Session result</h1>
            <p className="mt-3 max-w-2xl text-indigo-100">
              Based on {report.result.completedQuestionCount} evaluated written answer{report.result.completedQuestionCount === 1 ? '' : 's'}.
            </p>
          </div>
          <div className="rounded-2xl bg-white/15 px-6 py-4 text-center">
            <span className="block text-4xl font-bold">{report.result.overallSessionScore ?? '—'}</span>
            <span className="text-sm text-indigo-100">{report.roundPack && report.roundPack !== 'TECHNICAL' ? 'Technical score / 100' : 'Overall score / 100'}</span>
          </div>
        </div>
      </section>

      {report.language === 'hi' ? <p className="text-sm text-slate-600">Hindi interview results are kept separate from English technical readiness. Filler-word measurements are not available for Hindi.</p> : null}

      {report.roundPack && report.roundPack !== 'TECHNICAL' ? <section className="card" aria-labelledby="rounds-title"><h2 className="text-xl font-semibold" id="rounds-title">Round breakdown</h2><p className="mt-2 text-sm text-slate-600">STAR feedback is separate from technical scoring. HR, behavioral and mixed rounds do not change technical readiness.</p><ul className="mt-3 flex flex-wrap gap-3 text-sm">{Object.entries(rounds).map(([round, count]) => <li className="rounded-full bg-slate-100 px-3 py-1" key={round}>{round.replaceAll('_', ' ').toLowerCase()} · {count} answered</li>)}</ul></section> : null}

      {technicalCount > 0 ? <section aria-labelledby="dimensions-title">
        <p className="eyebrow">Five-dimension breakdown</p>
        <h2 className="mt-2 text-2xl font-semibold text-slate-950" id="dimensions-title">
          Written-answer performance
        </h2>
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {report.scoringDimensions.map(({ id, label }) => (
            <article className="card" key={id}>
              <p className="text-sm font-medium leading-5 text-slate-600">{label}</p>
              <p className="mt-3 text-3xl font-semibold text-slate-950">
                {report.result.dimensionBreakdown[id].normalizedScore}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Average {report.result.dimensionBreakdown[id].averageRaw}/5
              </p>
            </article>
          ))}
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Professional Certainty describes written presentation only, never psychology,
          emotion, personality, honesty, or voice confidence.
        </p>
      </section> : null}

      {averageVoiceMetrics ? (
        <section aria-labelledby="voice-title">
          <p className="eyebrow">Communication (voice)</p>
          <h2 className="mt-2 text-2xl font-semibold text-slate-950" id="voice-title">
            Voice practice signals
          </h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Based on {averageVoiceMetrics.recordedTurns} recorded answer turn{averageVoiceMetrics.recordedTurns === 1 ? '' : 's'}. Pace and filler rate use total recording time. Filler totals are unavailable if any turn lacks a measurement.
            Filler counts are estimates: words such as “like” can be counted even when they are not fillers.
            These are practice signals from the recordings and transcripts, not personality,
            confidence, or honesty. They never change the technical score above.
          </p>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <article className="card">
              <p className="text-sm font-medium leading-5 text-slate-600">Speaking pace</p>
              <p className="mt-3 text-3xl font-semibold text-slate-950">
                {averageVoiceMetrics.speakingPaceWpm ?? '—'}
              </p>
              <p className="mt-1 text-xs text-slate-500">words per minute</p>
            </article>
            <article className="card">
              <p className="text-sm font-medium leading-5 text-slate-600">Transcript words</p>
              <p className="mt-3 text-3xl font-semibold text-slate-950">{Math.round(averageVoiceMetrics.wordCount / averageVoiceMetrics.recordedTurns)}</p>
              <p className="mt-1 text-xs text-slate-500">average per recorded turn</p>
              <p className="mt-1 text-xs text-slate-500">Average recording: {formatRecordingDuration(averageVoiceMetrics.durationMs / averageVoiceMetrics.recordedTurns)}</p>
            </article>
            <article className="card">
              <p className="text-sm font-medium leading-5 text-slate-600">Estimated fillers</p>
              <p className="mt-3 text-3xl font-semibold text-slate-950">{averageVoiceMetrics.fillerCount ?? '—'}</p>
              <p className="mt-1 text-xs text-slate-500">total across answers</p>
            </article>
            <article className="card">
              <p className="text-sm font-medium leading-5 text-slate-600">Filler rate</p>
              <p className="mt-3 text-3xl font-semibold text-slate-950">
                {averageVoiceMetrics.fillerRatePerMinute ?? '—'}
              </p>
              <p className="mt-1 text-xs text-slate-500">per minute</p>
            </article>
          </div>
          <p className="mt-4 text-sm text-slate-600">Pace range across recorded turns: {averageVoiceMetrics.paceRangeWpm ? `${averageVoiceMetrics.paceRangeWpm.min}–${averageVoiceMetrics.paceRangeWpm.max} wpm` : 'available after at least two recorded turns'}. This is descriptive, not a score; short recordings and edited transcripts can change it.</p>
        </section>
      ) : null}

      {report.videoSummary ? (
        <section className="card" aria-labelledby="camera-summary-title">
          <h2 className="text-xl font-semibold text-slate-950" id="camera-summary-title">Camera practice summary</h2>
          <p className="mt-2 text-sm text-slate-600">Based on {report.videoSummary.answerCount} analyzed answer turn{report.videoSummary.answerCount === 1 ? '' : 's'}; averages are weighted by available samples.</p>
          <div className="mt-3"><CameraMetrics metrics={report.videoSummary} /></div>
        </section>
      ) : null}

      {technicalCount > 0 ? <section className="grid gap-5 md:grid-cols-2">
        <article className="card">
          <h2 className="text-xl font-semibold text-slate-950">Strengths observed</h2>
          <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-6 text-slate-600">
            {report.result.strengths.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </article>
        <article className="card">
          <h2 className="text-xl font-semibold text-slate-950">Areas to improve</h2>
          <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-6 text-slate-600">
            {report.result.areasToImprove.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </article>
      </section> : null}

      {resumeObservations.length ? (
        <section className="card" aria-labelledby="consistency-title">
          <h2 className="text-xl font-semibold text-slate-950" id="consistency-title">
            Resume consistency observations
          </h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            These observations compare only your confirmed claim with the related written answer.
          </p>
          <div className="mt-5 space-y-4">
            {resumeObservations.map((observation, index) => (
              <article className="rounded-xl border border-slate-200 bg-slate-50 p-4" key={`${observation.claim.claimId}-${index}`}>
                <p className="text-sm font-semibold text-slate-950">
                  {consistencyLabels[observation.status]}
                </p>
                <p className="mt-2 text-sm text-slate-600">Claim: {observation.claim.text}</p>
                <p className="mt-2 text-sm leading-6 text-slate-700" lang={report.language ?? 'en'}>{observation.explanation}</p>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      <section aria-labelledby="questions-title">
        <p className="eyebrow">Question review</p>
        <h2 className="mt-2 text-2xl font-semibold text-slate-950" id="questions-title">
          Per-question results
        </h2>
        <div className="mt-5 space-y-4">
          {report.items.map(({ answerText, conversationTurns, evaluation, question, voiceMetrics: itemVoiceMetrics, videoMetrics }) => (
            <details className="card group" key={question.id}>
              <summary className="cursor-pointer list-none font-semibold text-slate-950">
                <span className="flex flex-wrap items-center justify-between gap-3">
                  <span>Question {question.position}: <span lang={report.language ?? 'en'}>{question.questionText}</span></span>
                  <span className="status-pill bg-slate-100 text-slate-700">
                    {evaluation?.kind === 'STAR' ? 'STAR feedback' : evaluation ? `${evaluation.answerScore}/100` : answerText ? 'Not evaluated' : 'Not answered'}
                  </span>
                </span>
              </summary>
              <div className="mt-5 border-t border-slate-200 pt-5 text-sm leading-6 text-slate-600">
                {question.questionType !== 'BEHAVIORAL' ? <p><strong className="text-slate-950">Difficulty:</strong> {question.difficulty}</p> : null}
                {itemVoiceMetrics ? (
                  <p className="mt-2 text-xs text-slate-500">
                    Voice: {formatRecordingDuration(itemVoiceMetrics.durationMs)} recorded · {itemVoiceMetrics.speakingPaceWpm ?? '—'} wpm · {itemVoiceMetrics.wordCount} transcript words · {itemVoiceMetrics.fillerCount ?? '—'} fillers
                  </p>
                ) : null}
                <QuietGapMetrics metrics={itemVoiceMetrics?.quietGap} />
                {videoMetrics ? (
                  <div className="mt-2"><CameraMetrics metrics={videoMetrics} /></div>
                ) : null}
                {conversationTurns?.length ? (
                  <div className="mt-3 space-y-4" aria-label="Conversation turns">
                    {conversationTurns.map((turn, index) => (
                      <div className="rounded-xl border border-slate-200 p-3" key={index}>
                        {turn.interviewerQuestion ? <p><strong className="text-slate-950">Follow-up:</strong> <span lang={report.language ?? 'en'}>{turn.interviewerQuestion}</span></p> : null}
                        <p className="whitespace-pre-line"><strong className="text-slate-950">Your answer:</strong> <span lang={report.language ?? 'en'}>{turn.answerText}</span></p>
                        {turn.voiceMetrics ? <p className="mt-2 text-xs text-slate-500">Voice: {formatRecordingDuration(turn.voiceMetrics.durationMs)} recorded · {turn.voiceMetrics.speakingPaceWpm ?? '—'} wpm · {turn.voiceMetrics.wordCount} transcript words · {turn.voiceMetrics.fillerCount ?? '—'} fillers</p> : null}
                        <QuietGapMetrics metrics={turn.voiceMetrics?.quietGap} />
                        {turn.videoMetrics ? <div className="mt-2"><CameraMetrics metrics={turn.videoMetrics} /></div> : null}
                      </div>
                    ))}
                  </div>
                ) : <p className="mt-3 whitespace-pre-line"><strong className="text-slate-950">Your answer:</strong> {answerText ? <span lang={report.language ?? 'en'}>{answerText}</span> : 'Not answered.'}</p>}
                {evaluation?.kind === 'STAR' ? <div className="mt-4"><StarFeedback evaluation={evaluation} language={report.language ?? 'en'} /></div> : evaluation ? (
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <div>
                      <strong className="text-slate-950">Strengths</strong>
                      <ul className="mt-1 list-disc pl-5">{evaluation.strengths.map((item) => <li key={item} lang={report.language ?? 'en'}>{item}</li>)}</ul>
                    </div>
                    <div>
                      <strong className="text-slate-950">Improve</strong>
                      <ul className="mt-1 list-disc pl-5">{[...evaluation.missingOrIncorrectPoints, ...evaluation.improvementAdvice].map((item) => <li key={item} lang={report.language ?? 'en'}>{item}</li>)}</ul>
                    </div>
                  </div>
                ) : null}
              </div>
            </details>
          ))}
        </div>
      </section>

      <div className="flex flex-wrap gap-3">
        <button className="button-secondary" onClick={() => {
          setDownloadError('');
          try { downloadReadableInterview(report); } catch { setDownloadError('The report could not be downloaded. Please try again.'); }
        }} type="button">Download readable report</button>
        <button className="button-secondary" onClick={() => {
          setDownloadError('');
          try { downloadInterviewReport(report); } catch { setDownloadError('The report could not be downloaded. Please try again.'); }
        }} type="button">Download interview data</button>
        <Link className="button-primary" to="/interviews/new">Start another interview</Link>
        <Link className="button-secondary" to="/dashboard">Return to dashboard</Link>
      </div>
      <p className="text-sm text-slate-600">Both downloads contain your questions, answers and feedback. The JSON data also includes saved practice observations. Keep them private; neither contains audio or video or can restore an interview into the app.</p>
      {downloadError ? <StatusMessage tone="error">{downloadError}</StatusMessage> : null}

      <StatusMessage>
        This session score is not a probability of getting a job. Role competency and the
        Interview Preparation Readiness Score are calculated separately on your dashboard.
      </StatusMessage>
    </div>
  );
}
