import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { VoiceAnswerPanel } from './VoiceAnswerPanel.jsx';
import { transcribeRecording } from './transcription.js';

vi.mock('./transcription.js', () => ({ transcribeRecording: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('suppresses duration-based metrics for a muted take, including a transcription retry, and resets for the next take', async () => {
  const tracks = [];
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockImplementation(() => {
    const track = { enabled: true, stop: vi.fn() };
    tracks.push(track);
    return Promise.resolve({ getTracks: () => [track], getAudioTracks: () => [track] });
  }) } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['voice']) }); this.onstop(); }
  });
  transcribeRecording.mockRejectedValueOnce(new Error('Provider busy'))
    .mockResolvedValueOnce({ transcript: 'Muted take' })
    .mockResolvedValueOnce({ transcript: 'New take' });
  const onTranscriptChange = vi.fn();
  render(<VoiceAnswerPanel interviewId="one" onTranscriptChange={onTranscriptChange} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start microphone/i })));
  fireEvent.click(screen.getByRole('button', { name: /^mute microphone$/i }));
  expect(tracks[0].enabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: /unmute microphone/i }));
  expect(tracks[0].enabled).toBe(true);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /retry transcription/i })));
  expect(onTranscriptChange).toHaveBeenLastCalledWith('Muted take', undefined, 'VOICE_TRANSCRIPT');
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start microphone/i })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(onTranscriptChange).toHaveBeenLastCalledWith('New take', expect.any(Number), 'VOICE_TRANSCRIPT');
});

it('retries the same captured audio after transcription fails without recording again', async () => {
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['voice']) }); this.onstop(); }
  });
  transcribeRecording.mockRejectedValueOnce(new Error('Provider busy')).mockResolvedValueOnce({ transcript: 'Recovered answer' });
  const onTranscriptChange = vi.fn();
  render(<VoiceAnswerPanel interviewId="one" onTranscriptChange={onTranscriptChange} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start microphone/i })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(screen.getByRole('textbox')).toBeEnabled();
  expect(screen.getByRole('status')).toHaveTextContent(/stays in this browser/i);
  const blob = transcribeRecording.mock.calls[0][0].blob;
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /retry transcription/i })));
  expect(transcribeRecording.mock.calls[1][0].blob).toBe(blob);
  expect(getUserMedia).toHaveBeenCalledOnce();
  expect(onTranscriptChange).toHaveBeenCalledWith('Recovered answer', expect.any(Number), 'VOICE_TRANSCRIPT');
  expect(screen.queryByRole('button', { name: /retry transcription/i })).not.toBeInTheDocument();
});

it('does not upload a retained recording twice when retry is pressed repeatedly', async () => {
  let resolveRetry;
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['voice']) }); this.onstop(); }
  });
  transcribeRecording.mockRejectedValueOnce(new Error('Provider busy')).mockImplementationOnce(() => new Promise((resolve) => { resolveRetry = resolve; }));
  render(<VoiceAnswerPanel interviewId="one" onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start microphone/i })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  const retry = screen.getByRole('button', { name: /retry transcription/i });
  act(() => { fireEvent.click(retry); fireEvent.click(retry); });
  expect(transcribeRecording).toHaveBeenCalledTimes(2);
  await act(async () => resolveRetry({ transcript: 'Recovered' }));
});

it('stops a microphone granted after the panel is closed', async () => {
  let grant;
  const getUserMedia = vi.fn(() => new Promise((resolve) => { grant = resolve; }));
  const track = { stop: vi.fn() };
  const recorder = vi.fn();
  const onBusyChange = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('MediaRecorder', recorder);
  const { unmount } = render(<VoiceAnswerPanel interviewId="one" onBusyChange={onBusyChange} onTranscriptChange={vi.fn()} transcript="" />);
  fireEvent.click(screen.getByRole('button', { name: /start microphone/i }));
  expect(screen.getByRole('button', { name: /start microphone/i })).toBeDisabled();
  expect(onBusyChange).toHaveBeenLastCalledWith(true);
  unmount();
  await act(async () => grant({ getTracks: () => [track] }));
  expect(track.stop).toHaveBeenCalledOnce();
  expect(recorder).not.toHaveBeenCalled();
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
});

it('releases the microphone after a recorder error without transcribing partial audio', async () => {
  const track = { stop: vi.fn() };
  let recorder;
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track] }) } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    constructor() { recorder = this; }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; }
  });
  const onBusyChange = vi.fn();
  render(<VoiceAnswerPanel interviewId="one" onBusyChange={onBusyChange} onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start microphone/i })));
  await act(async () => { recorder.onerror(); await recorder.onstop(); });
  expect(track.stop).toHaveBeenCalled();
  expect(transcribeRecording).not.toHaveBeenCalled();
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  expect(screen.getByRole('textbox')).toBeEnabled();
  expect(screen.getByText(/Recording failed/)).toBeInTheDocument();
});

it('recovers when starting the recorder fails', async () => {
  const track = { stop: vi.fn() };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track] }) } });
  vi.stubGlobal('MediaRecorder', class { start() { throw new Error('Unsupported format'); } });
  const onBusyChange = vi.fn();
  render(<VoiceAnswerPanel interviewId="one" onBusyChange={onBusyChange} onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start microphone/i })));
  expect(track.stop).toHaveBeenCalled();
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  expect(screen.getByRole('textbox')).toBeEnabled();
  expect(screen.getByText(/recording could not start/i)).toBeInTheDocument();
});

it('cleans up and transcribes when the recorder stops unexpectedly', async () => {
  const track = { stop: vi.fn() };
  let recorder;
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track] }) } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    constructor() { recorder = this; }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; }
  });
  transcribeRecording.mockResolvedValueOnce({ transcript: 'Recorded answer' });
  const onBusyChange = vi.fn();
  const onTranscriptChange = vi.fn();
  render(<VoiceAnswerPanel interviewId="one" onBusyChange={onBusyChange} onTranscriptChange={onTranscriptChange} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start microphone/i })));
  await act(async () => {
    recorder.ondataavailable({ data: new Blob(['audio']) });
    recorder.state = 'inactive';
    await recorder.onstop();
  });
  expect(track.stop).toHaveBeenCalled();
  expect(onTranscriptChange).toHaveBeenCalledWith('Recorded answer', expect.any(Number), 'VOICE_TRANSCRIPT');
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  expect(screen.getByRole('button', { name: /start microphone/i })).toBeEnabled();
});

it('releases the microphone when the recorder refuses to stop', async () => {
  const track = { stop: vi.fn() };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track] }) } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { throw new Error('Stop failed'); }
  });
  const onBusyChange = vi.fn();
  render(<VoiceAnswerPanel interviewId="one" onBusyChange={onBusyChange} onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start microphone/i })));
  fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i }));
  expect(track.stop).toHaveBeenCalled();
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  expect(screen.getByText(/could not be stopped safely/i)).toBeInTheDocument();
});

it('releases the microphone when leaving during a recorder stop failure', async () => {
  const track = { stop: vi.fn() };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track] }) } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { throw new Error('Stop failed'); }
  });
  const onBusyChange = vi.fn();
  const { unmount } = render(<VoiceAnswerPanel interviewId="one" onBusyChange={onBusyChange} onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start microphone/i })));
  expect(() => unmount()).not.toThrow();
  expect(track.stop).toHaveBeenCalled();
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
});

it('ignores late events from a failed recorder after a new take starts', async () => {
  const track = { stop: vi.fn() };
  const recorders = [];
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track] }) } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    constructor() { recorders.push(this); }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; }
  });
  const onBusyChange = vi.fn();
  render(<VoiceAnswerPanel interviewId="one" onBusyChange={onBusyChange} onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start microphone/i })));
  act(() => recorders[0].onerror());
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start microphone/i })));
  await act(async () => {
    recorders[0].ondataavailable({ data: new Blob(['stale']) });
    recorders[0].onerror();
    await recorders[0].onstop();
  });
  expect(transcribeRecording).not.toHaveBeenCalled();
  expect(onBusyChange).toHaveBeenLastCalledWith(true);
  expect(screen.getByRole('button', { name: /stop and transcribe/i })).toBeEnabled();
});
