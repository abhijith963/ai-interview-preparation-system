import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { VideoAnswerPanel } from './VideoAnswerPanel.jsx';
import { VoiceAnswerPanel } from './VoiceAnswerPanel.jsx';
import { transcribeRecording } from './transcription.js';

vi.mock('./transcription.js', () => ({ transcribeRecording: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each([
  ['voice', VoiceAnswerPanel, /start microphone/i],
  ['video', VideoAnswerPanel, /start camera/i],
])('ignores an old %s transcription after a new recording starts', async (_mode, Panel, startName) => {
  let resolveTranscription;
  transcribeRecording.mockImplementationOnce(() => new Promise((resolve) => { resolveTranscription = resolve; }));
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const recorders = [];
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    constructor() { recorders.push(this); }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.ondataavailable({ data: new Blob(['audio']) });
      this.onstop();
    }
  });
  const onBusyChange = vi.fn();
  const onTranscriptChange = vi.fn();
  render(<Panel interviewId="one" onBusyChange={onBusyChange} onVideoMetricsChange={vi.fn()} onTranscriptChange={onTranscriptChange} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: startName })));
  fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i }));
  expect(transcribeRecording).toHaveBeenCalledOnce();
  act(() => recorders[0].onerror());
  await act(async () => fireEvent.click(screen.getByRole('button', { name: startName })));
  await act(async () => resolveTranscription({ transcript: 'Old answer' }));
  expect(onTranscriptChange).not.toHaveBeenCalled();
  expect(onBusyChange).toHaveBeenLastCalledWith(true);
  expect(screen.getByRole('button', { name: /stop and transcribe/i })).toBeEnabled();
});
