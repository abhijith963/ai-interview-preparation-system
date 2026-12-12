import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { VideoAnswerPanel } from './VideoAnswerPanel.jsx';
import { createFrameMotionSampler } from './frame-motion.js';
import { transcribeRecording } from './transcription.js';

vi.mock('./frame-motion.js', () => ({ createFrameMotionSampler: vi.fn() }));
vi.mock('./transcription.js', () => ({ transcribeRecording: vi.fn().mockResolvedValue({ transcript: 'Answer' }) }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  createFrameMotionSampler.mockReset();
  vi.clearAllMocks();
});

it('previews without recording or uploading and reuses the stream for recording', async () => {
  const track = { stop: vi.fn(), readyState: 'live' };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  const start = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; start(); }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['voice']) }); this.onstop(); }
  });
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={vi.fn()} onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Preview camera' })));
  expect(screen.getByLabelText('Live camera preview')).toBeInTheDocument();
  expect(screen.getByText('Preview on; not recording')).toBeInTheDocument();
  expect(start).not.toHaveBeenCalled();
  expect(transcribeRecording).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera\/microphone recording/i })));
  expect(getUserMedia).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledOnce();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(track.stop).toHaveBeenCalled();
  expect(transcribeRecording).toHaveBeenCalledOnce();
});

it('stops the preview tracks without creating or uploading a recording', async () => {
  const track = { stop: vi.fn() };
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [track] });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={vi.fn()} onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Preview camera' })));
  fireEvent.click(screen.getByRole('button', { name: 'Stop preview' }));
  expect(track.stop).toHaveBeenCalledOnce();
  expect(screen.queryByLabelText('Live camera preview')).not.toBeInTheDocument();
  expect(transcribeRecording).not.toHaveBeenCalled();
});

it('turns the camera image off and on without muting the microphone', async () => {
  const video = { enabled: true, stop: vi.fn() };
  const audio = { enabled: true, stop: vi.fn() };
  const stream = { getTracks: () => [video, audio], getVideoTracks: () => [video] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={vi.fn()} onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Preview camera' })));
  fireEvent.click(screen.getByRole('button', { name: 'Turn camera off' }));
  expect(video.enabled).toBe(false);
  expect(audio.enabled).toBe(true);
  expect(screen.getByText(/microphone remains active/i)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Turn camera on' }));
  expect(video.enabled).toBe(true);
  expect(transcribeRecording).not.toHaveBeenCalled();
});

it('skips camera samples while the camera is off during recording', async () => {
  vi.useFakeTimers();
  const sample = vi.fn();
  const interrupt = vi.fn();
  createFrameMotionSampler.mockReturnValue({ sample, interrupt, result: () => null });
  const video = { enabled: true, stop: vi.fn() };
  const audio = { enabled: true, stop: vi.fn() };
  const stream = { getTracks: () => [video, audio], getVideoTracks: () => [video], getAudioTracks: () => [audio] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class { state = 'inactive'; start() { this.state = 'recording'; } stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['voice']) }); this.onstop(); } });
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={vi.fn()} onTranscriptChange={vi.fn()} transcript="" />);
  fireEvent.click(screen.getByRole('checkbox', { name: /analyze camera visibility/i }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera\/microphone recording/i })));
  act(() => vi.advanceTimersByTime(2000));
  expect(sample).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Turn camera off' }));
  expect(interrupt).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(3000));
  expect(sample).toHaveBeenCalledTimes(2);
  expect(audio.enabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Turn camera on' }));
  act(() => vi.advanceTimersByTime(1000));
  expect(sample).toHaveBeenCalledTimes(3);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop and transcribe' })));
});

it('mutes only audio and excludes duration-based voice metrics for the muted take', async () => {
  const video = { enabled: true, stop: vi.fn() };
  const audio = { enabled: true, stop: vi.fn() };
  const stream = { getTracks: () => [video, audio], getVideoTracks: () => [video], getAudioTracks: () => [audio] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class { state = 'inactive'; start() { this.state = 'recording'; } stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['voice']) }); this.onstop(); } });
  const onTranscriptChange = vi.fn();
  const onQuietMetricsChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={vi.fn()} onQuietMetricsChange={onQuietMetricsChange} onTranscriptChange={onTranscriptChange} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera\/microphone recording/i })));
  fireEvent.click(screen.getByRole('button', { name: 'Mute microphone' }));
  expect(audio.enabled).toBe(false);
  expect(video.enabled).toBe(true);
  expect(screen.getByText(/microphone is muted/i)).toBeInTheDocument();
  expect(screen.getByText(/voice pace, filler rate and quiet-gap estimates are not calculated/i)).toBeInTheDocument();
  expect(onQuietMetricsChange).toHaveBeenLastCalledWith(null);
  fireEvent.click(screen.getByRole('button', { name: 'Unmute microphone' }));
  expect(audio.enabled).toBe(true);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop and transcribe' })));
  expect(onTranscriptChange).toHaveBeenCalledWith('Answer', undefined, 'VOICE_TRANSCRIPT');
});

it('does not restore duration-based metrics when a muted take is retried after transcription failure', async () => {
  const audio = { enabled: true, stop: vi.fn() };
  const stream = { getTracks: () => [audio], getAudioTracks: () => [audio] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class { state = 'inactive'; start() { this.state = 'recording'; } stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['voice']) }); this.onstop(); } });
  transcribeRecording.mockRejectedValueOnce(new Error('Provider busy')).mockResolvedValueOnce({ transcript: 'Recovered answer' });
  const onTranscriptChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={vi.fn()} onTranscriptChange={onTranscriptChange} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera\/microphone recording/i })));
  fireEvent.click(screen.getByRole('button', { name: 'Mute microphone' }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop and transcribe' })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry transcription' })));
  expect(onTranscriptChange).toHaveBeenCalledWith('Recovered answer', undefined, 'VOICE_TRANSCRIPT');
});

it('stops preview tracks if device permission resolves after leaving the question', async () => {
  const track = { stop: vi.fn() };
  let resolvePermission;
  const getUserMedia = vi.fn().mockReturnValue(new Promise((resolve) => { resolvePermission = resolve; }));
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  const { unmount } = render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={vi.fn()} onTranscriptChange={vi.fn()} transcript="" />);
  fireEvent.click(screen.getByRole('button', { name: 'Preview camera' }));
  unmount();
  await act(async () => resolvePermission({ getTracks: () => [track] }));
  expect(track.stop).toHaveBeenCalledOnce();
  expect(transcribeRecording).not.toHaveBeenCalled();
});

it('retries captured audio without reopening the camera after transcription fails', async () => {
  const track = { stop: vi.fn() };
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [track], getAudioTracks: () => [track] });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['voice']) }); this.onstop(); }
  });
  transcribeRecording.mockRejectedValueOnce(new Error('Provider busy')).mockResolvedValueOnce({ transcript: 'Recovered answer' });
  const onTranscriptChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={vi.fn()} onTranscriptChange={onTranscriptChange} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(screen.getByRole('textbox')).toBeEnabled();
  const blob = transcribeRecording.mock.calls[0][0].blob;
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /retry transcription/i })));
  expect(transcribeRecording.mock.calls[1][0].blob).toBe(blob);
  expect(getUserMedia).toHaveBeenCalledOnce();
  expect(onTranscriptChange).toHaveBeenCalledWith('Recovered answer', expect.any(Number), 'VOICE_TRANSCRIPT');
  expect(track.stop).toHaveBeenCalled();
});

it('does not attach a failed take\'s camera observations to an earlier transcript and restores them on retry', async () => {
  vi.useFakeTimers();
  const metrics = { analysisVersion: 'frame-motion-v1', sampleCount: 4, motionLevel: 0.1 };
  createFrameMotionSampler.mockReturnValue({ sample: vi.fn(), result: () => metrics });
  const track = { stop: vi.fn() };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track], getAudioTracks: () => [track] }) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['voice']) }); this.onstop(); }
  });
  transcribeRecording.mockRejectedValueOnce(new Error('Transcription failed')).mockResolvedValueOnce({ transcript: 'New answer' });
  const onVideoMetricsChange = vi.fn();
  const onTranscriptChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={onVideoMetricsChange} onTranscriptChange={onTranscriptChange} transcript="Earlier answer" />);
  fireEvent.click(screen.getByRole('checkbox', { name: /analyze camera visibility/i }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  act(() => vi.advanceTimersByTime(4000));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith(null);
  expect(onTranscriptChange).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox')).toHaveValue('Earlier answer');
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /retry transcription/i })));
  expect(onTranscriptChange).toHaveBeenCalledWith('New answer', expect.any(Number), 'VOICE_TRANSCRIPT');
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith({ ...metrics, analysisDurationMs: expect.any(Number) });
});

it('does not reattach camera observations after the user withdraws consent before retry', async () => {
  vi.useFakeTimers();
  const metrics = { analysisVersion: 'frame-motion-v1', sampleCount: 4, motionLevel: 0.1 };
  createFrameMotionSampler.mockReturnValue({ sample: vi.fn(), result: () => metrics });
  const track = { stop: vi.fn() };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track], getAudioTracks: () => [track] }) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['voice']) }); this.onstop(); }
  });
  transcribeRecording.mockRejectedValueOnce(new Error('Transcription failed')).mockResolvedValueOnce({ transcript: 'New answer' });
  const onVideoMetricsChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={onVideoMetricsChange} onTranscriptChange={vi.fn()} transcript="Earlier answer" />);
  const consent = screen.getByRole('checkbox', { name: /analyze camera visibility/i });
  fireEvent.click(consent);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  act(() => vi.advanceTimersByTime(4000));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  fireEvent.click(consent);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /retry transcription/i })));
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith(null);
});

it('clears camera observations when the recorded transcript is removed', async () => {
  vi.useFakeTimers();
  const metrics = { analysisVersion: 'frame-motion-v1', sampleCount: 4, motionLevel: 0.1 };
  createFrameMotionSampler.mockReturnValue({ sample: vi.fn(), result: () => metrics });
  const track = { stop: vi.fn() };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track], getAudioTracks: () => [track] }) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['voice']) }); this.onstop(); }
  });
  transcribeRecording.mockResolvedValue({ transcript: 'Answer' });
  const onVideoMetricsChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={onVideoMetricsChange} onTranscriptChange={vi.fn()} transcript="Recorded answer" />);
  fireEvent.click(screen.getByRole('checkbox', { name: /analyze camera visibility/i }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  act(() => vi.advanceTimersByTime(4000));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith({ ...metrics, analysisDurationMs: expect.any(Number) });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '' } });
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith(null);
});

it('discards camera observations if the recorder captures no audio', async () => {
  vi.useFakeTimers();
  createFrameMotionSampler.mockReturnValue({ sample: vi.fn(), result: () => ({ analysisVersion: 'frame-motion-v1', sampleCount: 4, motionLevel: 0.1 }) });
  const track = { stop: vi.fn() };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track], getAudioTracks: () => [track] }) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.onstop(); }
  });
  const onVideoMetricsChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={onVideoMetricsChange} onTranscriptChange={vi.fn()} transcript="Earlier answer" />);
  fireEvent.click(screen.getByRole('checkbox', { name: /analyze camera visibility/i }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  act(() => vi.advanceTimersByTime(4000));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith(null);
  expect(transcribeRecording).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox')).toHaveValue('Earlier answer');
});

it('only analyzes after opt-in and lets the user remove the summary before submission', async () => {
  vi.useFakeTimers();
  const result = { analysisVersion: 'frame-motion-v1', motionLevel: 0.1, sampleCount: 4 };
  const sample = vi.fn();
  createFrameMotionSampler.mockReturnValue({ sample, result: () => result });
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    mimeType = 'audio/webm';
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.ondataavailable({ data: new Blob(['audio']) });
      this.onstop();
    }
  });
  const onVideoMetricsChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={onVideoMetricsChange} onTranscriptChange={vi.fn()} transcript="" />);
  const checkbox = screen.getByRole('checkbox', { name: /analyze camera visibility/i });
  expect(screen.getByText(/Google says its APIs may send usage and performance data/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /MediaPipe privacy terms/i })).toHaveAttribute('href', 'https://developers.google.com/edge/mediapipe/legal/tos');
  fireEvent.click(checkbox);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  expect(checkbox).toBeDisabled();
  act(() => vi.advanceTimersByTime(4000));
  expect(sample).toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith({ ...result, analysisDurationMs: 4000 });
  fireEvent.click(checkbox);
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith(null);
});

it('does not carry model observations into a new take after consent is withdrawn', async () => {
  vi.useFakeTimers();
  createFrameMotionSampler.mockReturnValue({ sample: vi.fn(), result: () => null });
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(2);
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['audio']) }); this.onstop(); }
  });
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close: vi.fn() }));
  vi.stubGlobal('Worker', class {
    postMessage(message) {
      if (message.type === 'init') this.onmessage({ data: { type: 'ready', face: true, pose: true } });
      if (message.type === 'sample') this.onmessage({ data: { type: 'result', face: true, pose: true, metrics: { faceSampleCount: 4, faceVisibleCount: 3 } } });
    }
    terminate() {}
  });
  const onVideoMetricsChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={onVideoMetricsChange} onTranscriptChange={vi.fn()} transcript="" />);
  const checkbox = screen.getByRole('checkbox', { name: /analyze camera visibility/i });
  fireEvent.click(checkbox);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  await act(async () => { vi.advanceTimersByTime(1000); await Promise.resolve(); });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith(expect.objectContaining({ faceSampleCount: 4 }));
  fireEvent.click(checkbox);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith(null);
});

it('offers microphone-only recording after camera access fails', async () => {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const getUserMedia = vi.fn().mockRejectedValueOnce(new Error('Camera denied')).mockResolvedValueOnce(stream);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class { state = 'inactive'; start() { this.state = 'recording'; } stop() { this.state = 'inactive'; } });
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={vi.fn()} onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  expect(screen.getByText(/Camera denied/)).toBeInTheDocument();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /try microphone only/i })));
  expect(getUserMedia).toHaveBeenLastCalledWith({ audio: true });
  expect(screen.getByRole('button', { name: /stop and transcribe/i })).toBeInTheDocument();
  expect(createFrameMotionSampler).not.toHaveBeenCalled();
});

it('stops the camera and transcribes if the frame summary fails', async () => {
  vi.useFakeTimers();
  createFrameMotionSampler.mockReturnValue({ sample: vi.fn(), result: () => { throw new Error('Summary failed'); } });
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['audio']) }); this.onstop(); }
  });
  const onVideoMetricsChange = vi.fn();
  const onTranscriptChange = vi.fn();
  const onBusyChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onBusyChange={onBusyChange} onVideoMetricsChange={onVideoMetricsChange} onTranscriptChange={onTranscriptChange} transcript="" />);
  fireEvent.click(screen.getByRole('checkbox', { name: /analyze camera visibility/i }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  act(() => vi.advanceTimersByTime(1000));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(track.stop).toHaveBeenCalled();
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith(null);
  expect(onTranscriptChange).toHaveBeenCalledWith('Answer', 1000, 'VOICE_TRANSCRIPT');
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
});

it('cleans up and transcribes when the recorder stops unexpectedly', async () => {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  let recorder;
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    constructor() { recorder = this; }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; }
  });
  const onBusyChange = vi.fn();
  const onTranscriptChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onBusyChange={onBusyChange} onVideoMetricsChange={vi.fn()} onTranscriptChange={onTranscriptChange} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  await act(async () => {
    recorder.ondataavailable({ data: new Blob(['audio']) });
    recorder.state = 'inactive';
    await recorder.onstop();
  });
  expect(track.stop).toHaveBeenCalled();
  expect(onTranscriptChange).toHaveBeenCalledWith('Answer', expect.any(Number), 'VOICE_TRANSCRIPT');
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  expect(screen.getByRole('button', { name: /start camera/i })).toBeEnabled();
});

it('discards observations and releases devices when the recorder refuses to stop', async () => {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { throw new Error('Stop failed'); }
  });
  const onBusyChange = vi.fn();
  const onVideoMetricsChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onBusyChange={onBusyChange} onVideoMetricsChange={onVideoMetricsChange} onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i }));
  expect(track.stop).toHaveBeenCalled();
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith(null);
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  expect(screen.getByText(/could not be stopped safely/i)).toBeInTheDocument();
});

it('releases camera and microphone when leaving during a recorder stop failure', async () => {
  const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
  const stream = { getTracks: () => tracks, getAudioTracks: () => [tracks[0]] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { throw new Error('Stop failed'); }
  });
  const onBusyChange = vi.fn();
  const { unmount } = render(<VideoAnswerPanel interviewId="one" onBusyChange={onBusyChange} onVideoMetricsChange={vi.fn()} onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  expect(() => unmount()).not.toThrow();
  expect(tracks.every((track) => track.stop.mock.calls.length > 0)).toBe(true);
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
});

it('ignores late events from a failed recorder after a new take starts', async () => {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const recorders = [];
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    constructor() { recorders.push(this); }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; }
  });
  const onBusyChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onBusyChange={onBusyChange} onVideoMetricsChange={vi.fn()} onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  act(() => recorders[0].onerror());
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  await act(async () => {
    recorders[0].ondataavailable({ data: new Blob(['stale']) });
    recorders[0].onerror();
    await recorders[0].onstop();
  });
  expect(transcribeRecording).not.toHaveBeenCalled();
  expect(onBusyChange).toHaveBeenLastCalledWith(true);
  expect(screen.getByRole('button', { name: /stop and transcribe/i })).toBeEnabled();
});

it('saves face observations even when the frame-change sampler fails', async () => {
  vi.useFakeTimers();
  createFrameMotionSampler.mockImplementation(() => { throw new Error('Canvas unavailable'); });
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(2);
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['audio']) }); this.onstop(); }
  });
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close: vi.fn() }));
  vi.stubGlobal('Worker', class {
    postMessage(message) {
      if (message.type === 'init') this.onmessage({ data: { type: 'ready', face: true, pose: false } });
      if (message.type === 'sample') this.onmessage({ data: { type: 'result', face: true, pose: false, metrics: { faceSampleCount: 4, faceVisibleCount: 3 } } });
    }
    terminate() {}
  });
  const onVideoMetricsChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={onVideoMetricsChange} onTranscriptChange={vi.fn()} transcript="" />);
  fireEvent.click(screen.getByRole('checkbox', { name: /analyze camera visibility/i }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  await act(async () => { vi.advanceTimersByTime(1000); await Promise.resolve(); });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith({ analysisVersion: 'camera-observations-v1', analysisDurationMs: 1000, faceSampleCount: 4, faceVisibleCount: 3 });
});

it('continues recording and preserves frame results if the model worker hangs', async () => {
  vi.useFakeTimers();
  const result = { analysisVersion: 'frame-motion-v1', motionLevel: 0.1, sampleCount: 8 };
  createFrameMotionSampler.mockReturnValue({ sample: vi.fn(), result: () => result });
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['audio']) }); this.onstop(); }
  });
  vi.stubGlobal('createImageBitmap', vi.fn());
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class { postMessage() {} terminate() { terminate(); } });
  const onVideoMetricsChange = vi.fn();
  const onBusyChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onBusyChange={onBusyChange} onVideoMetricsChange={onVideoMetricsChange} onTranscriptChange={vi.fn()} transcript="" />);
  fireEvent.click(screen.getByRole('checkbox', { name: /analyze camera visibility/i }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  act(() => vi.advanceTimersByTime(11000));
  expect(screen.getByText(/models took too long/i)).toBeInTheDocument();
  expect(terminate).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: /stop and transcribe/i })).toBeEnabled();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith({ ...result, analysisDurationMs: 11000 });
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
});

it('continues recording and frame analysis if a ready model stops responding', async () => {
  vi.useFakeTimers();
  const result = { analysisVersion: 'frame-motion-v1', motionLevel: 0.1, sampleCount: 8 };
  createFrameMotionSampler.mockReturnValue({ sample: vi.fn(), result: () => result });
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(2);
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['audio']) }); this.onstop(); }
  });
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close: vi.fn() }));
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class {
    postMessage(message) { if (message.type === 'init') this.onmessage({ data: { type: 'ready', face: true, pose: true } }); }
    terminate() { terminate(); }
  });
  const onVideoMetricsChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={onVideoMetricsChange} onTranscriptChange={vi.fn()} transcript="" />);
  fireEvent.click(screen.getByRole('checkbox', { name: /analyze camera visibility/i }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  await act(async () => { vi.advanceTimersByTime(1000); await Promise.resolve(); });
  act(() => vi.advanceTimersByTime(10000));
  expect(screen.getByText(/models stopped responding/i)).toBeInTheDocument();
  expect(terminate).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: /stop and transcribe/i })).toBeEnabled();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith({ ...result, analysisDurationMs: 11000 });
});

it('ignores an old worker error after a new recording begins', async () => {
  vi.useFakeTimers();
  createFrameMotionSampler.mockReturnValue({ sample: vi.fn(), result: () => null });
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(2);
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['audio']) }); this.onstop(); }
  });
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close: vi.fn() }));
  const workers = [];
  vi.stubGlobal('Worker', class {
    constructor() { this.terminate = vi.fn(); workers.push(this); }
    postMessage(message) {
      if (message.type === 'init') this.onmessage({ data: { type: 'ready', face: true, pose: true } });
      if (message.type === 'sample') this.onmessage({ data: { type: 'result', face: true, pose: true, metrics: { faceSampleCount: 4, faceVisibleCount: 3 } } });
    }
  });
  const onVideoMetricsChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={onVideoMetricsChange} onTranscriptChange={vi.fn()} transcript="" />);
  fireEvent.click(screen.getByRole('checkbox', { name: /analyze camera visibility/i }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  act(() => workers[0].onerror());
  await act(async () => { vi.advanceTimersByTime(1000); await Promise.resolve(); });
  expect(workers[1].terminate).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith(expect.objectContaining({ faceSampleCount: 4 }));
});

it('uses a ready face model while pose initialization is still pending', async () => {
  vi.useFakeTimers();
  createFrameMotionSampler.mockReturnValue({ sample: vi.fn(), result: () => null });
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(2);
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['audio']) }); this.onstop(); }
  });
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close: vi.fn() }));
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class {
    postMessage(message) {
      if (message.type === 'init') this.onmessage({ data: { type: 'ready', face: true, pose: false, pending: true } });
      if (message.type === 'sample') this.onmessage({ data: { type: 'result', face: true, pose: false, pending: true, metrics: { faceSampleCount: 4, faceVisibleCount: 3 } } });
    }
    terminate() { terminate(); }
  });
  const onVideoMetricsChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={onVideoMetricsChange} onTranscriptChange={vi.fn()} transcript="" />);
  fireEvent.click(screen.getByRole('checkbox', { name: /analyze camera visibility/i }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  await act(async () => { await vi.advanceTimersByTimeAsync(11000); });
  expect(terminate).not.toHaveBeenCalled();
  expect(screen.queryByText(/models took too long/i)).not.toBeInTheDocument();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(onVideoMetricsChange).toHaveBeenLastCalledWith({ analysisVersion: 'camera-observations-v1', analysisDurationMs: 11000, faceSampleCount: 4, faceVisibleCount: 3 });
  expect(terminate).toHaveBeenCalledOnce();
});

it('closes a frame and continues the recording if transfer to the worker fails', async () => {
  vi.useFakeTimers();
  createFrameMotionSampler.mockReturnValue({ sample: vi.fn(), result: () => null });
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(2);
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class { state = 'inactive'; start() { this.state = 'recording'; } stop() { this.state = 'inactive'; } });
  const frame = { close: vi.fn() };
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(frame));
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class {
    postMessage(message) {
      if (message.type === 'init') this.onmessage({ data: { type: 'ready', face: true, pose: true } });
      if (message.type === 'sample') throw new Error('Transfer failed');
    }
    terminate() { terminate(); }
  });
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={vi.fn()} onTranscriptChange={vi.fn()} transcript="" />);
  fireEvent.click(screen.getByRole('checkbox', { name: /analyze camera visibility/i }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  await act(async () => { vi.advanceTimersByTime(1000); await Promise.resolve(); });
  expect(frame.close).toHaveBeenCalledOnce();
  expect(terminate).toHaveBeenCalledOnce();
  expect(screen.getByText(/Camera models are unavailable/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /stop and transcribe/i })).toBeEnabled();
});

it('reports a failed frame conversion and resumes when a later frame succeeds', async () => {
  vi.useFakeTimers();
  createFrameMotionSampler.mockReturnValue({ sample: vi.fn(), result: () => null });
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(2);
  let videoTime = 0;
  vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockImplementation(() => videoTime);
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class { state = 'inactive'; start() { this.state = 'recording'; } stop() { this.state = 'inactive'; } });
  vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValueOnce(new Error('Frame unavailable')).mockResolvedValue({ close: vi.fn() }));
  vi.stubGlobal('Worker', class {
    postMessage(message) {
      if (message.type === 'init') this.onmessage({ data: { type: 'ready', face: true, pose: true } });
      if (message.type === 'sample') this.onmessage({ data: { type: 'result', face: true, pose: true, metrics: {} } });
    }
    terminate() {}
  });
  render(<VideoAnswerPanel interviewId="one" onVideoMetricsChange={vi.fn()} onTranscriptChange={vi.fn()} transcript="" />);
  fireEvent.click(screen.getByRole('checkbox', { name: /analyze camera visibility/i }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(screen.getByText(/frame could not be analyzed/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /stop and transcribe/i })).toBeEnabled();
  videoTime = 1;
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(screen.getByText(/model analysis resumed/i)).toBeInTheDocument();
});

it('stops a stream granted after the panel is closed and does not start recording', async () => {
  let grantAccess;
  const getUserMedia = vi.fn(() => new Promise((resolve) => { grantAccess = resolve; }));
  const track = { stop: vi.fn() };
  const onBusyChange = vi.fn();
  const recorder = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('MediaRecorder', recorder);
  const { unmount } = render(<VideoAnswerPanel interviewId="one" onBusyChange={onBusyChange} onVideoMetricsChange={vi.fn()} onTranscriptChange={vi.fn()} transcript="" />);
  fireEvent.click(screen.getByRole('button', { name: /start camera/i }));
  expect(screen.getByRole('button', { name: /start camera/i })).toBeDisabled();
  expect(onBusyChange).toHaveBeenLastCalledWith(true);
  unmount();
  await act(async () => grantAccess({ getTracks: () => [track] }));
  expect(track.stop).toHaveBeenCalledOnce();
  expect(recorder).not.toHaveBeenCalled();
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
});

it('releases recording resources and permits typing when the recorder fails', async () => {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  let recorder;
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    constructor() { recorder = this; }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; }
  });
  const onBusyChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onBusyChange={onBusyChange} onVideoMetricsChange={vi.fn()} onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  act(() => recorder.onerror());
  expect(track.stop).toHaveBeenCalled();
  expect(screen.getByRole('textbox', { name: /answer transcript/i })).toBeEnabled();
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  expect(screen.getByText(/Recording failed/)).toBeInTheDocument();
});

it('recovers if starting the media recorder throws', async () => {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class { start() { throw new Error('Unsupported format'); } });
  const onBusyChange = vi.fn();
  render(<VideoAnswerPanel interviewId="one" onBusyChange={onBusyChange} onVideoMetricsChange={vi.fn()} onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start camera/i })));
  expect(track.stop).toHaveBeenCalled();
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  expect(screen.getByRole('textbox', { name: /answer transcript/i })).toBeEnabled();
});
