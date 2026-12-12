import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { VoiceAnswerPanel } from './VoiceAnswerPanel.jsx';
import { VideoAnswerPanel } from './VideoAnswerPanel.jsx';
import { transcribeRecording } from './transcription.js';

vi.mock('./transcription.js', () => ({ transcribeRecording: vi.fn() }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

const setupRecording = () => {
  const track = { stop: vi.fn() };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track], getAudioTracks: () => [track] }) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['audio']) }); this.onstop(); }
  });
};

it.each([[VoiceAnswerPanel, /start microphone/i], [VideoAnswerPanel, /start camera/i]])('only requests and shows review diagnostics after opt-in: %s', async (Panel, startLabel) => {
  setupRecording();
  transcribeRecording.mockResolvedValue({ transcript: 'Answer', diagnostics: { version: 'whisper-logprob-review-v1', segmentCount: 3, lowLikelihoodSegments: 1 } });
  render(<Panel interviewId="one" supportsTranscriptionDiagnostics onVideoMetricsChange={vi.fn()} onTranscriptChange={vi.fn()} transcript="" />);
  const checkbox = screen.getByRole('checkbox', { name: /experimental transcript-review/i });
  expect(checkbox).not.toBeChecked();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: startLabel })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(transcribeRecording.mock.calls[0][0]).not.toHaveProperty('includeDiagnostics');
  expect(screen.queryByText(/crossed the experimental low-likelihood threshold/)).not.toBeInTheDocument();
  fireEvent.click(checkbox);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: startLabel })));
  expect(checkbox).toBeDisabled();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(transcribeRecording.mock.calls[1][0].includeDiagnostics).toBe(true);
  expect(screen.getByText(/1 of 3 segments crossed/)).toHaveTextContent(/not an accuracy score/i);
  fireEvent.click(checkbox);
  expect(screen.queryByText(/1 of 3 segments crossed/)).not.toBeInTheDocument();
});

it('keeps transcription usable when provider metadata is missing', async () => {
  setupRecording();
  transcribeRecording.mockResolvedValue({ transcript: 'Usable answer', diagnostics: null });
  const onTranscriptChange = vi.fn();
  render(<VoiceAnswerPanel interviewId="one" supportsTranscriptionDiagnostics onTranscriptChange={onTranscriptChange} transcript="" />);
  fireEvent.click(screen.getByRole('checkbox', { name: /experimental transcript-review/i }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start microphone/i })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(onTranscriptChange).toHaveBeenCalledWith('Usable answer', expect.any(Number), 'VOICE_TRANSCRIPT');
  expect(screen.getByText(/did not return usable review metadata/)).toBeInTheDocument();
});

it('can retry the same recording without diagnostics if the optional request fails', async () => {
  setupRecording();
  transcribeRecording.mockRejectedValueOnce(new Error('Provider unavailable')).mockResolvedValueOnce({ transcript: 'Recovered answer' });
  const onTranscriptChange = vi.fn();
  render(<VoiceAnswerPanel interviewId="one" supportsTranscriptionDiagnostics onTranscriptChange={onTranscriptChange} transcript="" />);
  const checkbox = screen.getByRole('checkbox', { name: /experimental transcript-review/i });
  fireEvent.click(checkbox);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start microphone/i })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(transcribeRecording.mock.calls[0][0].includeDiagnostics).toBe(true);
  fireEvent.click(checkbox);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /retry transcription/i })));
  expect(transcribeRecording.mock.calls[1][0]).not.toHaveProperty('includeDiagnostics');
  expect(transcribeRecording.mock.calls[1][0].blob).toBe(transcribeRecording.mock.calls[0][0].blob);
  expect(onTranscriptChange).toHaveBeenCalledWith('Recovered answer', expect.any(Number), 'VOICE_TRANSCRIPT');
});
