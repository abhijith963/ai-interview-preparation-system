import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { VoiceAnswerPanel } from './VoiceAnswerPanel.jsx';
import { VideoAnswerPanel } from './VideoAnswerPanel.jsx';
import { analyzeQuietRecording } from './quiet-gap-decode.js';
import { transcribeRecording } from './transcription.js';

vi.mock('./quiet-gap-decode.js', () => ({ analyzeQuietRecording: vi.fn() }));
vi.mock('./transcription.js', () => ({ transcribeRecording: vi.fn() }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

it.each([[VoiceAnswerPanel, /start microphone/i], [VideoAnswerPanel, /start camera/i]])('requires explicit opt-in and allows withdrawal for %s', async (Panel, startLabel) => {
  const stream = { getTracks: () => [{ stop: vi.fn() }], getAudioTracks: () => [] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['voice']) }); this.onstop(); }
  });
  transcribeRecording.mockResolvedValue({ transcript: 'Answer' });
  analyzeQuietRecording.mockResolvedValue({ version: 'quiet-energy-prototype-v1', analyzedMs: 3000, quietMs: 400, gapCount: 1, quietRatio: 0.133 });
  const onQuietMetricsChange = vi.fn();
  render(<Panel interviewId="one" supportsQuietAnalysis onQuietMetricsChange={onQuietMetricsChange} onVideoMetricsChange={vi.fn()} onTranscriptChange={vi.fn()} transcript="" />);
  const checkbox = screen.getByRole('checkbox', { name: /experimental low-energy/i });
  expect(checkbox).not.toBeChecked();
  fireEvent.click(checkbox);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: startLabel })));
  expect(checkbox).toBeDisabled();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(analyzeQuietRecording).toHaveBeenCalledOnce();
  expect(onQuietMetricsChange).toHaveBeenLastCalledWith({ version: 'quiet-energy-prototype-v1', analyzedMs: 3000, quietMs: 400, gapCount: 1 });
  fireEvent.click(checkbox);
  expect(onQuietMetricsChange).toHaveBeenLastCalledWith(null);
});

it('does not show or run the experimental feature without server support', async () => {
  const stream = { getTracks: () => [{ stop: vi.fn() }] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['voice']) }); this.onstop(); }
  });
  transcribeRecording.mockResolvedValue({ transcript: 'Answer' });
  render(<VoiceAnswerPanel interviewId="one" onTranscriptChange={vi.fn()} transcript="" />);
  expect(screen.queryByRole('checkbox', { name: /experimental low-energy/i })).not.toBeInTheDocument();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start microphone/i })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(analyzeQuietRecording).not.toHaveBeenCalled();
});

it('does not analyze when support exists but the user has not opted in', async () => {
  const stream = { getTracks: () => [{ stop: vi.fn() }] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['voice']) }); this.onstop(); }
  });
  transcribeRecording.mockResolvedValue({ transcript: 'Answer' });
  render(<VoiceAnswerPanel interviewId="one" supportsQuietAnalysis onTranscriptChange={vi.fn()} transcript="" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /start microphone/i })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /stop and transcribe/i })));
  expect(transcribeRecording).toHaveBeenCalledOnce();
  expect(analyzeQuietRecording).not.toHaveBeenCalled();
});
