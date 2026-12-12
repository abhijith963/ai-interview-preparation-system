import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

import { apiRequest } from '../lib/api.js';
import { LiveInterviewPage } from './LiveInterviewPage.jsx';

vi.mock('../lib/api.js', () => ({ apiRequest: vi.fn() }));
vi.mock('../features/interview-media/VoiceAnswerPanel.jsx', () => ({
  VoiceAnswerPanel: ({ onTranscriptChange, onQuietMetricsChange, supportsQuietAnalysis }) => (
    <button type="button" onClick={() => { onTranscriptChange('Recorded answer', 4000, 'VOICE_TRANSCRIPT'); if (supportsQuietAnalysis) onQuietMetricsChange({ version: 'quiet-energy-prototype-v1', analyzedMs: 3000, quietMs: 400, gapCount: 1 }); }}>Simulate recording</button>
  ),
}));
vi.mock('../features/interview-media/QuestionAudio.jsx', () => ({ QuestionAudio: () => null }));
vi.mock('../features/interview-rounds/StarFeedback.jsx', () => ({ StarFeedback: () => null }));
vi.mock('../features/interview-media/speech.js', () => ({ speakInterviewQuestion: vi.fn(), stopInterviewSpeech: vi.fn() }));

afterEach(() => { cleanup(); vi.resetAllMocks(); });

it.each([true, false])('sends low-energy details only when the backend advertises support: %s', async (supports) => {
  const question = { id: 'q1', questionText: 'Question?', questionType: 'ROLE_DOMAIN', primarySkillId: 'rest', position: 1 };
  const session = { id: 'i1', mode: 'VOICE', status: 'AWAITING_ANSWER', answeredCount: 0, questionCount: 10, role: { label: 'Developer' } };
  let submitted;
  apiRequest.mockImplementation(async (path, options = {}) => {
    if (path === '/interviews/capabilities') return { quietGapAnalysis: supports };
    if (path === '/interviews/i1' && !options.method) return { currentQuestion: question, error: null, session };
    if (path === '/interviews/i1/answers') {
      submitted = options.body;
      return { evaluation: { kind: 'STAR', voiceMetrics: { quietGap: supports ? { analyzedMs: 3000, quietMs: 400, gapCount: 1 } : null }, evidence: {} }, nextQuestion: question, session };
    }
    throw new Error(`Unexpected path ${path}`);
  });
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={['/interviews/i1']}><Routes><Route path="/interviews/:interviewId" element={<LiveInterviewPage />} /></Routes></MemoryRouter>);
  await user.click(await screen.findByRole('button', { name: 'Simulate recording' }));
  await user.click(screen.getByRole('button', { name: 'Submit answer' }));
  expect(submitted).toMatchObject({ source: 'VOICE_TRANSCRIPT', durationMs: 4000 });
  if (supports) {
    expect(submitted).toMatchObject({ quietAnalysisConsent: true, quietMetrics: { version: 'quiet-energy-prototype-v1', analyzedMs: 3000, quietMs: 400, gapCount: 1 } });
  } else {
    expect(submitted.quietMetrics).toBeUndefined();
    expect(submitted.quietAnalysisConsent).toBeUndefined();
  }
});
