import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { apiRequest } from '../../lib/api.js';
import { ConversationPanel } from './ConversationPanel.jsx';

vi.mock('../../lib/api.js', () => ({ apiRequest: vi.fn() }));
vi.mock('../interview-media/VoiceAnswerPanel.jsx', () => ({
  VoiceAnswerPanel: ({ onTranscriptChange, onQuietMetricsChange, supportsQuietAnalysis }) => <button type="button" onClick={() => { onTranscriptChange('Recorded answer', 4000, 'VOICE_TRANSCRIPT'); if (supportsQuietAnalysis) onQuietMetricsChange({ version: 'quiet-energy-prototype-v1', analyzedMs: 3000, quietMs: 400, gapCount: 1 }); }}>Simulate voice transcript</button>,
}));
vi.mock('../interview-media/VideoAnswerPanel.jsx', () => ({
  VideoAnswerPanel: ({ onTranscriptChange, onVideoMetricsChange }) => <button type="button" onClick={() => { onTranscriptChange('Recorded answer', 4000, 'VOICE_TRANSCRIPT'); onVideoMetricsChange({ analysisVersion: 'frame-motion-v1', sampleCount: 3, motionLevel: 0.2 }); }}>Simulate video transcript</button>,
}));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it.each(['VOICE', 'VIDEO'])('preserves %s turn provenance when a submission is retried', async (mode) => {
  const requests = [];
  let succeeded = false;
  apiRequest.mockImplementation(async (path, options = {}) => {
    if (path.includes('?questionId=')) return { status: succeeded ? 'READY_TO_COMMIT' : 'READY', turns: [], pending: null };
    if (path.endsWith('/turns')) {
      requests.push(options);
      if (requests.length === 1) throw new Error('Connection interrupted');
      succeeded = true;
      return { decision: 'ACCEPT_AND_SCORE', interviewerText: null };
    }
    throw new Error('Unexpected request');
  });
  const user = userEvent.setup();
  render(<ConversationPanel interviewId="interview-1" questionId="question-1" mode={mode} onCommitted={vi.fn()} />);
  await user.click(await screen.findByRole('button', { name: `Simulate ${mode.toLowerCase()} transcript` }));
  await user.click(screen.getByRole('button', { name: 'Send answer' }));
  await screen.findByRole('alert');
  await user.click(screen.getByRole('button', { name: 'Retry answer' }));
  await screen.findByRole('button', { name: 'Evaluate answer' });
  expect(requests[0].headers['Idempotency-Key']).toBe(requests[1].headers['Idempotency-Key']);
  expect(requests[1].body).toEqual(requests[0].body);
  expect(requests[0].body).toMatchObject({ answerText: 'Recorded answer', source: 'VOICE_TRANSCRIPT', durationMs: 4000 });
  if (mode === 'VIDEO') expect(requests[0].body).toMatchObject({ videoAnalysisConsent: true, videoMetrics: { sampleCount: 3 } });
  else expect(requests[0].body).not.toHaveProperty('videoMetrics');
});

it('sends a separately consented observation and preserves it across a request retry', async () => {
  const requests = [];
  let succeeded = false;
  apiRequest.mockImplementation(async (path, options = {}) => {
    if (path.includes('?questionId=')) return { status: succeeded ? 'READY_TO_COMMIT' : 'READY', turns: [], pending: null };
    if (path.endsWith('/turns')) {
      requests.push(options);
      if (requests.length === 1) throw new Error('Connection interrupted');
      succeeded = true;
      return {};
    }
    throw new Error('Unexpected request');
  });
  const user = userEvent.setup();
  render(<ConversationPanel interviewId="interview-1" questionId="question-1" mode="VOICE" supportsQuietAnalysis onCommitted={vi.fn()} />);
  await user.click(await screen.findByRole('button', { name: 'Simulate voice transcript' }));
  await user.click(screen.getByRole('button', { name: 'Send answer' }));
  await screen.findByRole('alert');
  await user.click(screen.getByRole('button', { name: 'Retry answer' }));
  await screen.findByRole('button', { name: 'Evaluate answer' });
  expect(requests[0].body).toEqual(requests[1].body);
  expect(requests[0].body).toMatchObject({ quietAnalysisConsent: true, quietMetrics: { version: 'quiet-energy-prototype-v1', analyzedMs: 3000, quietMs: 400, gapCount: 1 } });
});

it('removes server-derived ratio from a recovered pending observation before retry', async () => {
  const media = { source: 'VOICE_TRANSCRIPT', durationMs: 4000, quietAnalysisConsent: true, quietMetrics: { version: 'quiet-energy-prototype-v1', analyzedMs: 3000, quietMs: 400, gapCount: 1, quietRatio: 0.133 } };
  let body;
  apiRequest.mockImplementation(async (path, options = {}) => {
    if (path.includes('?questionId=')) return { status: 'FAILED', turns: [], pending: { answerText: 'Saved answer', idempotencyKey: 'saved-key', media } };
    if (path.endsWith('/turns')) { body = options.body; throw new Error('Still unavailable'); }
    throw new Error('Unexpected request');
  });
  const user = userEvent.setup();
  render(<ConversationPanel interviewId="interview-1" questionId="question-1" mode="VOICE" supportsQuietAnalysis onCommitted={vi.fn()} />);
  await user.click(await screen.findByRole('button', { name: 'Retry answer' }));
  await screen.findByRole('alert');
  expect(body.quietMetrics).toEqual({ version: 'quiet-energy-prototype-v1', analyzedMs: 3000, quietMs: 400, gapCount: 1 });
  expect(body.quietAnalysisConsent).toBe(true);
});
