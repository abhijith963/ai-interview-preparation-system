import { useCallback, useEffect, useRef, useState } from 'react';

import { transcribeRecording } from './transcription.js';
import { createFrameMotionSampler } from './frame-motion.js';
import visionWorkerUrl from './vision-worker.js?worker&url';
import { useQuietGapAnalysis } from './useQuietGapAnalysis.jsx';
import { QuietGapConsent } from './QuietGapConsent.jsx';
import { useTranscriptionReview } from './useTranscriptionReview.js';
import { TranscriptionReview } from './TranscriptionReview.jsx';

const MAX_RECORDING_MS = 180_000;
const MODEL_INITIALIZATION_TIMEOUT_MS = 10_000;
const MODEL_SAMPLE_TIMEOUT_MS = 10_000;

const VideoPreview = ({ stream, videoRef }) => {

  useEffect(() => {
    if (!videoRef.current || !stream) return;
    const videoElement = videoRef.current;
    videoElement.srcObject = stream;
    return () => {
      videoElement.srcObject = null;
    };
  }, [stream, videoRef]);

  if (!stream) return null;

  return (
    <video
      aria-label="Live camera preview"
      autoPlay
      className="w-full rounded-xl border border-slate-200 bg-slate-50 object-cover"
      height={240}
      muted
      playsInline
      ref={videoRef}
      width={320}
    />
  );
};

export function VideoAnswerPanel({
  disabled,
  interviewId,
  language = 'en',
  onBusyChange,
  onQuietMetricsChange,
  onTranscriptChange,
  onVideoMetricsChange,
  supportsQuietAnalysis = false,
  supportsTranscriptionDiagnostics = false,
  transcript,
}) {
  const quietAnalysis = useQuietGapAnalysis(onQuietMetricsChange);
  const review = useTranscriptionReview();
  const [activeStream, setActiveStream] = useState(null);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [microphoneMuted, setMicrophoneMuted] = useState(false);
  const [takeHadMute, setTakeHadMute] = useState(false);
  const [error, setError] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [permissionState, setPermissionState] = useState('unknown');
  const [recordingMs, setRecordingMs] = useState(0);
  const [retryAvailable, setRetryAvailable] = useState(false);
  const [analysisEnabled, setAnalysisEnabled] = useState(false);
  const [analysisStatus, setAnalysisStatus] = useState('');
  const videoRef = useRef(null);
  const sampler = useRef(null);
  const analysisTimer = useRef(null);
  const visionWorker = useRef(null);
  const visionObservations = useRef({});
  const chunks = useRef([]);
  const retryAudio = useRef(null);
  const takeVideoMetrics = useRef(null);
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
  const cameraActive = useRef(true);
  const cameraGeneration = useRef(0);
  const muted = useRef(false);
  const mutedDuringTake = useRef(false);

  const stopTracks = useCallback(() => {
    cameraGeneration.current += 1;
    cameraActive.current = true;
    setCameraEnabled(true);
    muted.current = false;
    setMicrophoneMuted(false);
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    setActiveStream(null);
  }, []);

  const toggleCamera = () => {
    const tracks = stream.current?.getVideoTracks() ?? [];
    if (!tracks.length) return;
    const next = !cameraActive.current;
    cameraGeneration.current += 1;
    cameraActive.current = next;
    tracks.forEach((track) => { track.enabled = next; });
    if (!next) {
      sampler.current?.interrupt?.();
      try { visionWorker.current?.postMessage({ type: 'interrupt' }); } catch {
        visionWorker.current?.terminate();
        visionWorker.current = null;
        setAnalysisStatus('Camera model analysis stopped. Recording can continue.');
      }
    }
    setCameraEnabled(next);
  };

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
    clearInterval(analysisTimer.current);
    visionWorker.current?.terminate();
    visionWorker.current = null;
    recordingDuration.current = Math.max(0, Math.min(
      Date.now() - startedAt.current,
      MAX_RECORDING_MS,
    ));
    let result = null;
    try {
      result = sampler.current?.result() ?? null;
    } catch {
      // A failed optional summary must not prevent recording cleanup or transcription.
    }
    const hasVision = Object.keys(visionObservations.current).length > 0;
    const rawMetrics = !analysisEnabled ? null : hasVision
      ? { ...result, ...visionObservations.current, analysisVersion: 'camera-observations-v1' }
      : result;
    const metrics = rawMetrics ? { ...rawMetrics, analysisDurationMs: recordingDuration.current } : null;
    takeVideoMetrics.current = metrics;
    onVideoMetricsChange(metrics);
    if (analysisEnabled) setAnalysisStatus(metrics ? 'Camera analysis complete. Some observations may be unavailable when the model did not collect enough samples.' : 'Not enough camera samples were available for analysis.');
    sampler.current = null;
    visionObservations.current = {};
    setRecordingMs(recordingDuration.current);
    if (mediaRecorder.current?.state === 'recording') {
      setIsTranscribing(true);
      try {
        mediaRecorder.current.stop();
      } catch {
        shouldTranscribe.current = false;
        mediaRecorder.current = null;
        setIsTranscribing(false);
        onVideoMetricsChange(null);
        setAnalysisStatus('Camera observations were discarded because recording failed.');
        setError('Recording could not be stopped safely. Retry or type your answer instead.');
      }
    }
    stopTracks();
    setIsRecording(false);
  }, [analysisEnabled, onVideoMetricsChange, stopTracks]);

  useEffect(() => {
    if (!isRecording || !activeStream || !analysisEnabled) return undefined;
    let active = true;
    let ready = false;
    let initialized = false;
    let busy = false;
    let motionAvailable = true;
    let frameFailed = false;
    let lastVisionTime = null;
    let modelInitTimer;
    let modelSampleTimer;
    let pendingStatus = '';
    visionObservations.current = {};
    try {
      if (typeof Worker === 'function' && typeof createImageBitmap === 'function') {
        const assetBase = new URL(import.meta.env.BASE_URL, window.location.origin).href;
        const worker = new Worker(`${assetBase}vision-worker-bootstrap.js`);
        visionWorker.current = worker;
        worker.onmessage = ({ data }) => {
          if (!active || visionWorker.current !== worker) return;
          if (data.type === 'ready') {
            initialized = data.face || data.pose || !data.pending;
            if (initialized) clearTimeout(modelInitTimer);
            ready = data.face || data.pose;
            if (!data.pending && (!data.face || !data.pose)) setAnalysisStatus('Some camera models are unavailable. Recording and frame movement analysis can continue.');
          }
          if (data.type === 'result') {
            clearTimeout(modelSampleTimer);
            busy = false;
            ready = data.face || data.pose;
            visionObservations.current = data.metrics;
            if (frameFailed) {
              frameFailed = false;
              setAnalysisStatus('Camera model analysis resumed.');
            }
            if (!data.pending && (!data.face || !data.pose)) setAnalysisStatus('Some camera models stopped. Recording and available analysis can continue.');
          }
        };
        worker.onerror = () => {
          if (!active || visionWorker.current !== worker) return;
          clearTimeout(modelInitTimer);
          clearTimeout(modelSampleTimer);
          ready = false;
          worker.terminate();
          visionWorker.current = null;
          setAnalysisStatus('Camera models are unavailable. Recording and frame movement analysis can continue.');
        };
        worker.postMessage({ type: 'init', assetBase, moduleUrl: new URL(visionWorkerUrl, window.location.href).href });
        modelInitTimer = setTimeout(() => {
          if (!active || visionWorker.current !== worker || initialized) return;
          worker.terminate();
          visionWorker.current = null;
          setAnalysisStatus('Camera models took too long to start. Recording and frame movement analysis can continue.');
        }, MODEL_INITIALIZATION_TIMEOUT_MS);
      } else {
        pendingStatus = 'Camera models are not supported on this device. Recording and frame movement analysis can continue.';
      }
    } catch {
      visionWorker.current?.terminate();
      visionWorker.current = null;
      pendingStatus = 'Camera models are unavailable. Recording and frame movement analysis can continue.';
    }
    analysisTimer.current = setInterval(() => {
      if (!cameraActive.current) return;
      if (pendingStatus) {
        setAnalysisStatus(pendingStatus);
        pendingStatus = '';
      }
      if (motionAvailable) {
        try {
          sampler.current ??= createFrameMotionSampler(videoRef.current);
          sampler.current.sample();
        } catch {
          motionAvailable = false;
          sampler.current = null;
          setAnalysisStatus('Frame movement is unavailable; other camera analysis and recording can continue.');
        }
      }
      if (ready && !busy && videoRef.current?.readyState >= 2 && videoRef.current.currentTime !== lastVisionTime) {
        lastVisionTime = videoRef.current.currentTime;
        busy = true;
        const worker = visionWorker.current;
        const capturedGeneration = cameraGeneration.current;
        modelSampleTimer = setTimeout(() => {
          if (!active || visionWorker.current !== worker) return;
          ready = false;
          busy = false;
          worker?.terminate();
          visionWorker.current = null;
          setAnalysisStatus('Camera models stopped responding. Recording and frame movement analysis can continue.');
        }, MODEL_SAMPLE_TIMEOUT_MS);
        createImageBitmap(videoRef.current).then((frame) => {
          if (!active || visionWorker.current !== worker || capturedGeneration !== cameraGeneration.current) { clearTimeout(modelSampleTimer); frame.close(); busy = false; return; }
          try {
            worker.postMessage({ type: 'sample', frame, timestamp: performance.now() }, [frame]);
          } catch {
            clearTimeout(modelSampleTimer);
            frame.close();
            busy = false;
            ready = false;
            visionWorker.current?.terminate();
            visionWorker.current = null;
            if (active) setAnalysisStatus('Camera models are unavailable. Recording and frame movement analysis can continue.');
          }
        }).catch(() => {
          clearTimeout(modelSampleTimer);
          busy = false;
          if (active && visionWorker.current === worker) {
            frameFailed = true;
            setAnalysisStatus('A camera frame could not be analyzed. Recording and frame movement analysis can continue.');
          }
        });
      }
    }, 1000);
    return () => {
      active = false;
      clearTimeout(modelInitTimer);
      clearTimeout(modelSampleTimer);
      clearInterval(analysisTimer.current);
      visionWorker.current?.terminate();
      visionWorker.current = null;
    };
  }, [activeStream, analysisEnabled, isRecording]);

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
        clearInterval(analysisTimer.current);
        sampler.current = null;
        visionWorker.current?.terminate();
        visionWorker.current = null;
        try {
          if (mediaRecorder.current?.state === 'recording') mediaRecorder.current.stop();
        } catch {
          // Device cleanup must still run if the browser cannot stop its recorder.
        }
        stream.current?.getTracks().forEach((track) => track.stop());
        onBusyChange?.(false);
      };
    },
    [onBusyChange],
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
        // With muted intervals, elapsed time cannot safely represent speaking
        // duration or a quiet-gap measurement. Preserve the transcript but do
        // not submit a duration from which voice metrics could be inferred.
        onTranscriptChange(data.transcript, mutedDuringTake.current ? undefined : recordingDuration.current, 'VOICE_TRANSCRIPT');
        review.complete(data.diagnostics);
        onVideoMetricsChange(takeVideoMetrics.current);
        onQuietMetricsChange?.(quiet);
      }
    } catch (requestError) {
      if (isCurrentTake()) {
        quietAnalysis.reset();
        onVideoMetricsChange(null);
        if (takeVideoMetrics.current) setAnalysisStatus('Camera observations will be attached only if transcription of this recording succeeds.');
        retryAudio.current = blob;
        setRetryAvailable(true);
        setError(`${requestError.message} You can retry this recording or type instead. Audio stays in this browser until transcription succeeds, you start another recording, or you leave this question.`);
      }
    } finally {
      transcriptionInProgress.current = false;
      if (isCurrentTake()) setIsTranscribing(false);
    }
  };

  const startPreview = async () => {
    if (starting.current || stream.current) return;
    starting.current = true;
    setIsStarting(true);
    setError('');
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      if (!mounted.current) {
        nextStream.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = nextStream;
      setActiveStream(nextStream);
      setPermissionState('granted');
    } catch (requestError) {
      if (!mounted.current) return;
      setPermissionState('denied');
      setError(`Camera/microphone access failed: ${requestError.message}. You can type instead.`);
    } finally {
      starting.current = false;
      if (mounted.current) setIsStarting(false);
    }
  };

  const startRecording = async (audioOnly = false) => {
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
    setAnalysisStatus('');
    takeVideoMetrics.current = null;
    sampler.current = null;
    visionObservations.current = {};
    onVideoMetricsChange(null);
    try {
      const reusablePreview = !audioOnly && activeStream && stream.current === activeStream && activeStream.getTracks().every((track) => track.readyState !== 'ended');
      if (stream.current && !reusablePreview) stopTracks();
      const nextStream = reusablePreview ? activeStream : await navigator.mediaDevices.getUserMedia(audioOnly ? { audio: true } : { video: true, audio: true });
      if (!mounted.current) {
        nextStream.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = nextStream;
      setActiveStream(audioOnly ? null : nextStream);
      setPermissionState('granted');

      const audioStream = new MediaStream(nextStream.getAudioTracks());
      chunks.current = [];
      recordingDuration.current = 0;
      shouldTranscribe.current = true;
      stopRequested.current = false;
      const recorder = new MediaRecorder(audioStream);
      mediaRecorder.current = recorder;
      recorder.ondataavailable = (event) => {
        if (mediaRecorder.current === recorder && shouldTranscribe.current && event.data?.size) chunks.current.push(event.data);
      };
      recorder.onerror = () => {
        if (!mounted.current || mediaRecorder.current !== recorder) return;
        shouldTranscribe.current = false;
        mediaRecorder.current = null;
        clearInterval(timer.current);
        clearInterval(analysisTimer.current);
        visionWorker.current?.terminate();
        visionWorker.current = null;
        sampler.current = null;
        takeVideoMetrics.current = null;
        onVideoMetricsChange(null);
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
          takeVideoMetrics.current = null;
          onVideoMetricsChange(null);
          setAnalysisStatus('Camera observations were discarded because no audio was captured.');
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
    } catch (requestError) {
      if (!mounted.current) return;
      shouldTranscribe.current = false;
      clearInterval(timer.current);
      clearInterval(analysisTimer.current);
      setIsRecording(false);
      setIsTranscribing(false);
      stopTracks();
      setPermissionState('denied');
      setError(
        `${audioOnly ? 'Microphone' : 'Camera/microphone'} access failed: ${requestError.message}. You can type instead.`,
      );
    } finally {
      starting.current = false;
      if (mounted.current) setIsStarting(false);
    }
  };

  return (
    <div className="space-y-4 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-slate-950">Video answer</p>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            Preview opens the camera and microphone without recording. Only the microphone audio is sent for transcription after recording;
            video is not uploaded or stored. If transcription fails, the audio is kept temporarily in this browser for retry. Edit the transcript before submitting.
          </p>
        </div>
        <span aria-live="polite" className="text-xs font-medium text-indigo-800">
          {isStarting ? 'Waiting for device access…' : isRecording
            ? `Recording ${Math.round(recordingMs / 1000)}s`
            : isTranscribing
              ? 'Transcribing recording…'
              : activeStream ? (cameraEnabled ? 'Preview on; not recording' : 'Camera off; not recording') : 'Camera/microphone ready'}
        </span>
      </div>

      {activeStream ? (
        <VideoPreview stream={activeStream} videoRef={videoRef} />
      ) : (
        <div className="flex h-60 items-center justify-center rounded-xl border border-slate-200 bg-slate-50">
          <p className="text-sm text-slate-500">Camera preview will appear here</p>
        </div>
      )}
      {activeStream && !cameraEnabled ? <p className="text-sm text-slate-600" role="status">Camera image is off. {microphoneMuted ? 'The microphone is muted' : 'The microphone remains active'}, and the camera device may remain in use.</p> : null}
      {isRecording && microphoneMuted ? <p className="text-sm text-slate-600" role="status">Microphone is muted. The camera may still be on, and the microphone device may remain in use.</p> : null}
      {takeHadMute ? <p className="text-xs text-slate-600">Voice pace, filler rate and quiet-gap estimates are not calculated for a take that included muting.</p> : null}

      <div className="flex flex-wrap gap-3">
        {isRecording ? <button className="button-secondary" disabled={disabled} onClick={toggleMicrophone} type="button">{microphoneMuted ? 'Unmute microphone' : 'Mute microphone'}</button> : null}
        {activeStream ? <button className="button-secondary" disabled={disabled || isStarting || isTranscribing} onClick={toggleCamera} type="button">{cameraEnabled ? 'Turn camera off' : 'Turn camera on'}</button> : null}
        {!isRecording && activeStream ? (
          <button className="button-secondary" disabled={disabled || isStarting || isTranscribing} onClick={stopTracks} type="button">Stop preview</button>
        ) : !isRecording ? (
          <button className="button-secondary" disabled={disabled || isStarting || isTranscribing} onClick={startPreview} type="button">Preview camera</button>
        ) : null}
        {isRecording ? (
          <button className="button-secondary" disabled={disabled} onClick={stopRecording} type="button">
            Stop and transcribe
          </button>
        ) : (
          <button
            className="button-secondary"
            disabled={disabled || isStarting || isTranscribing}
            onClick={() => startRecording(false)}
            type="button"
          >
            {permissionState === 'denied'
              ? 'Retry camera/microphone'
              : 'Start camera/microphone recording'}
          </button>
        )}
        {!isRecording && permissionState === 'denied' ? (
          <button className="button-secondary" disabled={disabled || isStarting || isTranscribing} onClick={() => startRecording(true)} type="button">Try microphone only</button>
        ) : null}
      </div>

      <label className="flex items-start gap-3 text-sm text-slate-700">
        <input
          checked={analysisEnabled}
          disabled={disabled || isStarting || isRecording || isTranscribing}
          onChange={(event) => {
            setAnalysisEnabled(event.target.checked);
            if (!event.target.checked) {
              sampler.current = null;
              visionObservations.current = {};
              takeVideoMetrics.current = null;
              onVideoMetricsChange(null);
              setAnalysisStatus('');
            }
          }}
          type="checkbox"
        />
        <span>Analyze camera visibility, head position and movement for this answer. Video stays on your device; summary measurements are saved with the answer. Results are estimates.</span>
      </label>
      <p className="text-xs leading-5 text-slate-600">Camera analysis uses Google MediaPipe. Google says its APIs may send usage and performance data. <a className="text-indigo-700 underline" href="https://developers.google.com/edge/mediapipe/legal/tos" target="_blank" rel="noreferrer">Read MediaPipe privacy terms</a>.</p>
      {analysisStatus ? <p className="text-sm text-slate-600" role="status">{analysisStatus}</p> : null}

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
        onChange={(event) => {
          if (!event.target.value) {
            review.clear();
            takeVideoMetrics.current = null;
            onVideoMetricsChange(null);
            setAnalysisStatus('');
          }
          onTranscriptChange(event.target.value, recordingMs);
        }}
        placeholder="Record your answer, then review the transcript—or type your answer here…"
        value={transcript}
      />
    </div>
  );
}
