import { useCallback, useEffect, useRef, useState } from 'react';

import { transcribeRecording } from './transcription.js';
import { useQuietGapAnalysis } from './useQuietGapAnalysis.jsx';
import { QuietGapConsent } from './QuietGapConsent.jsx';
import { useTranscriptionReview } from './useTranscriptionReview.js';
import { TranscriptionReview } from './TranscriptionReview.jsx';

const MAX_RECORDING_MS = 180_000;

export function VoiceAnswerPanel({
  disabled,
  interviewId,
  language = 'en',
  onBusyChange,
  onQuietMetricsChange,
  onTranscriptChange,
  supportsQuietAnalysis = false,
  supportsTranscriptionDiagnostics = false,
  transcript,
}) {
  const quietAnalysis = useQuietGapAnalysis(onQuietMetricsChange);
  const review = useTranscriptionReview();
  const [error, setError] = useState('');
  const [microphoneMuted, setMicrophoneMuted] = useState(false);
  const [takeHadMute, setTakeHadMute] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [permissionState, setPermissionState] = useState('unknown');
  const [recordingMs, setRecordingMs] = useState(0);
  const [retryAvailable, setRetryAvailable] = useState(false);
  const chunks = useRef([]);
  const retryAudio = useRef(null);
  const quietForTake = useRef(false);
  const transcriptionInProgress = useRef(false);
  const mediaRecorder = useRef(null);
  const recordingDuration = useRef(0);
  const shouldTranscribe = useRef(false);
  const stream = useRef(null);
  const startedAt = useRef(0);
  const timer = useRef(null);
  const mounted = useRef(false);
  const starting = useRef(false);
  const stopRequested = useRef(false);
  const muted = useRef(false);
  const mutedDuringTake = useRef(false);

  const stopTracks = useCallback(() => {
    muted.current = false;
    if (mounted.current) setMicrophoneMuted(false);
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  }, []);

  const toggleMicrophone = () => {
    const tracks = stream.current?.getAudioTracks() ?? [];
    if (!tracks.length) return;
    const next = !muted.current;
    tracks.forEach((track) => { track.enabled = !next; });
    muted.current = next;
    if (next) {
      mutedDuringTake.current = true;
      setTakeHadMute(true);
      quietForTake.current = false;
      quietAnalysis.reset();
    }
    setMicrophoneMuted(next);
  };

  const stopRecording = useCallback(() => {
    stopRequested.current = true;
    clearInterval(timer.current);
    recordingDuration.current = Math.min(
      Date.now() - startedAt.current,
      MAX_RECORDING_MS,
    );
    setRecordingMs(recordingDuration.current);
    if (mediaRecorder.current?.state === 'recording') {
      setIsTranscribing(true);
      try {
        mediaRecorder.current.stop();
      } catch {
        shouldTranscribe.current = false;
        mediaRecorder.current = null;
        setIsTranscribing(false);
        setError('Recording could not be stopped safely. Retry or type your answer instead.');
      }
    }
    stopTracks();
    setIsRecording(false);
  }, [stopTracks]);

  useEffect(() => {
    onBusyChange?.(isStarting || isRecording || isTranscribing);
  }, [isStarting, isRecording, isTranscribing, onBusyChange]);

  useEffect(
    () => {
      mounted.current = true;
      return () => {
        mounted.current = false;
        shouldTranscribe.current = false;
        retryAudio.current = null;
        chunks.current = [];
        clearInterval(timer.current);
        try {
          if (mediaRecorder.current?.state === 'recording') mediaRecorder.current.stop();
        } catch {
          // Device cleanup must still run if the browser cannot stop its recorder.
        }
        stopTracks();
        onBusyChange?.(false);
      };
    },
    [onBusyChange, stopTracks],
  );

  const transcribeTake = async (blob, recorder) => {
    if (transcriptionInProgress.current) return;
    transcriptionInProgress.current = true;
    const isCurrentTake = () => mounted.current && mediaRecorder.current === recorder && shouldTranscribe.current;
    setIsTranscribing(true);
    setError('');
    try {
      const [data, quiet] = await Promise.all([
        transcribeRecording({ blob, interviewId, ...(supportsTranscriptionDiagnostics && review.requested() ? { includeDiagnostics: true } : {}) }),
        supportsQuietAnalysis && quietForTake.current ? quietAnalysis.analyze(blob) : null,
      ]);
      if (isCurrentTake()) {
        retryAudio.current = null;
        setRetryAvailable(false);
        onTranscriptChange(data.transcript, mutedDuringTake.current ? undefined : recordingDuration.current, 'VOICE_TRANSCRIPT');
        review.complete(data.diagnostics);
        onQuietMetricsChange?.(quiet);
      }
    } catch (requestError) {
      if (isCurrentTake()) {
        quietAnalysis.reset();
        retryAudio.current = blob;
        setRetryAvailable(true);
        setError(`${requestError.message} You can retry this recording or type instead. Audio stays in this browser until transcription succeeds, you start another recording, or you leave this question.`);
      }
    } finally {
      transcriptionInProgress.current = false;
      if (isCurrentTake()) setIsTranscribing(false);
    }
  };

  const startRecording = async () => {
    if (starting.current) return;
    starting.current = true;
    muted.current = false;
    mutedDuringTake.current = false;
    setMicrophoneMuted(false);
    setTakeHadMute(false);
    review.begin();
    quietAnalysis.reset();
    quietForTake.current = quietAnalysis.enabled;
    retryAudio.current = null;
    setRetryAvailable(false);
    setIsStarting(true);
    setError('');
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        nextStream.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = nextStream;
      setPermissionState('granted');

      chunks.current = [];
      recordingDuration.current = 0;
      shouldTranscribe.current = true;
      stopRequested.current = false;
      const recorder = new MediaRecorder(nextStream);
      mediaRecorder.current = recorder;
      recorder.ondataavailable = (event) => {
        if (mediaRecorder.current === recorder && shouldTranscribe.current && event.data?.size) chunks.current.push(event.data);
      };
      recorder.onerror = () => {
        if (!mounted.current || mediaRecorder.current !== recorder) return;
        shouldTranscribe.current = false;
        mediaRecorder.current = null;
        clearInterval(timer.current);
        stopTracks();
        setIsRecording(false);
        setIsTranscribing(false);
        setError('Recording failed. You can still type your answer in the transcript box.');
      };
      recorder.onstop = async () => {
        if (mediaRecorder.current !== recorder || !shouldTranscribe.current) return;
        if (!stopRequested.current) stopRecording();
        setIsTranscribing(true);
        const blob = new Blob(chunks.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (!blob.size) {
          setError('No audio was captured. Retry the recording or type your answer instead.');
          setIsTranscribing(false);
          return;
        }
        chunks.current = [];
        await transcribeTake(blob, recorder);
      };

      startedAt.current = Date.now();
      setRecordingMs(0);
      setIsRecording(true);
      recorder.start();
      timer.current = setInterval(() => {
        const elapsed = Date.now() - startedAt.current;
        setRecordingMs(elapsed);
        if (elapsed >= MAX_RECORDING_MS) stopRecording();
      }, 250);
    } catch {
      if (!mounted.current) return;
      shouldTranscribe.current = false;
      clearInterval(timer.current);
      setIsRecording(false);
      setIsTranscribing(false);
      stopTracks();
      setPermissionState('denied');
      setError('Microphone recording could not start. You can retry or type instead.');
    } finally {
      starting.current = false;
      if (mounted.current) setIsStarting(false);
    }
  };

  return (
    <div className="space-y-4 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-slate-950">Voice answer</p>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            Record with your microphone. When you stop, the audio is sent to the server for
            transcription. If it fails, you can retry while the audio remains temporarily in this browser. Edit the transcript before submitting.
          </p>
        </div>
        <span aria-live="polite" className="text-xs font-medium text-indigo-800">
          {isStarting ? 'Waiting for microphone access…' : isRecording
            ? `Recording ${Math.round(recordingMs / 1000)}s`
            : isTranscribing
              ? 'Transcribing recording…'
              : 'Microphone ready'}
        </span>
      </div>
      {isRecording && microphoneMuted ? <p className="text-sm text-slate-600" role="status">Microphone is muted; the device may remain in use.</p> : null}
      {takeHadMute ? <p className="text-xs text-slate-600">Voice pace, filler rate and quiet-gap estimates are not calculated for a take that included muting.</p> : null}
      <div className="flex flex-wrap gap-3">
        {isRecording ? <button className="button-secondary" disabled={disabled} onClick={toggleMicrophone} type="button">{microphoneMuted ? 'Unmute microphone' : 'Mute microphone'}</button> : null}
        {isRecording ? (
          <button className="button-secondary" disabled={disabled} onClick={stopRecording} type="button">
            Stop and transcribe
          </button>
        ) : (
          <button
            className="button-secondary"
            disabled={disabled || isStarting || isTranscribing}
            onClick={startRecording}
            type="button"
          >
            {permissionState === 'denied' ? 'Retry microphone' : 'Start microphone recording'}
          </button>
        )}
      </div>
      {supportsQuietAnalysis ? <QuietGapConsent analysis={quietAnalysis} disabled={disabled || isStarting || isRecording || isTranscribing} /> : null}
      {supportsTranscriptionDiagnostics ? <TranscriptionReview review={review} disabled={disabled || isStarting || isRecording || isTranscribing} /> : null}
      {retryAvailable && !isRecording ? <button className="button-secondary" disabled={disabled || isStarting || isTranscribing} onClick={() => { if (retryAudio.current && mediaRecorder.current) void transcribeTake(retryAudio.current, mediaRecorder.current); }} type="button">Retry transcription</button> : null}
      {error ? <p className="text-sm text-amber-800" role="status">{error}</p> : null}
      <label className="field-label" htmlFor="interview-answer">
        Answer transcript
      </label>
      <textarea
        className="field-input min-h-56 resize-y bg-white"
        disabled={disabled || isTranscribing}
        id="interview-answer"
        lang={language}
        maxLength={10_000}
        onChange={(event) => { if (!event.target.value) review.clear(); onTranscriptChange(event.target.value, recordingMs); }}
        placeholder="Record your answer, then review the transcript—or type your answer here…"
        value={transcript}
      />
    </div>
  );
}
