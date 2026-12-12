import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { apiRequest } from '../../lib/api.js';
import { QuestionAudio } from './QuestionAudio.jsx';

vi.mock('../../lib/api.js', () => ({ apiRequest: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('uses the existing fallback when browser speech silently fails to start', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text; } });
  vi.stubGlobal('speechSynthesis', { cancel: vi.fn(), speak: vi.fn() });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  apiRequest.mockResolvedValue({ audio: 'YQ==', part: 0, total: 1 });
  render(<QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'Explain the API.' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Play question' }));
  expect(apiRequest).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(6000);
  expect(apiRequest).toHaveBeenCalledOnce();
});

it('does not start provider audio after navigating away while browser speech is pending', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text; } });
  vi.stubGlobal('speechSynthesis', { cancel: vi.fn(), speak: vi.fn() });
  const { unmount } = render(<QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'Explain the API.' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Play question' }));
  unmount();
  await vi.advanceTimersByTimeAsync(6000);
  expect(apiRequest).not.toHaveBeenCalled();
});

it('does not fall back if browser speech starts, even after six seconds', async () => {
  vi.useFakeTimers();
  const speak = vi.fn();
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text; } });
  vi.stubGlobal('speechSynthesis', { cancel: vi.fn(), speak });
  render(<QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'Explain the API.' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Play question' }));
  speak.mock.calls[0][0].onstart();
  await vi.advanceTimersByTimeAsync(6000);
  expect(apiRequest).not.toHaveBeenCalled();
});

it('ignores a delayed error from an earlier utterance', async () => {
  vi.useFakeTimers();
  const speak = vi.fn();
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text; } });
  vi.stubGlobal('speechSynthesis', { cancel: vi.fn(), speak });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  apiRequest.mockResolvedValue({ audio: 'YQ==', part: 0, total: 1 });
  render(<QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'Explain the API.' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Play question' }));
  fireEvent.click(screen.getByRole('button', { name: 'Play question' }));
  speak.mock.calls[0][0].onerror({ error: 'synthesis-failed' });
  expect(apiRequest).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(6000);
  expect(apiRequest).toHaveBeenCalledOnce();
});

it('uses offline audio in parts when browser speech is unavailable', async () => {
  vi.stubGlobal('speechSynthesis', undefined);
  vi.stubGlobal('SpeechSynthesisUtterance', undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  apiRequest.mockResolvedValueOnce({ audio: 'YQ==', part: 0, total: 2 }).mockResolvedValueOnce({ audio: 'Yg==', part: 1, total: 2 });
  render(<QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'Explain the API.' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Play question' }));
  const player = await screen.findByLabelText('Question audio');
  expect(apiRequest).toHaveBeenCalledWith('/interviews/interview/question-audio-local', { method: 'POST', body: { questionId: 'question', part: 0 } });
  await waitFor(() => expect(player).toHaveAttribute('src', 'data:audio/wav;base64,YQ=='));
  fireEvent.ended(player);
  await waitFor(() => expect(player).toHaveAttribute('src', 'data:audio/wav;base64,Yg=='));
  expect(apiRequest).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Play question' }));
  await waitFor(() => expect(screen.getByLabelText('Question audio')).toHaveAttribute('src', 'data:audio/wav;base64,YQ=='));
  expect(screen.getByLabelText('Question audio')).not.toBe(player);
  expect(apiRequest).toHaveBeenCalledTimes(2);
});

it('explains provider failure instead of silently doing nothing', async () => {
  vi.stubGlobal('speechSynthesis', undefined);
  vi.stubGlobal('SpeechSynthesisUtterance', undefined);
  apiRequest.mockRejectedValueOnce(Object.assign(new Error('Question audio is unavailable. Check Groq text-to-speech model access and accepted terms, or read the question on screen.'), { code: 'QUESTION_AUDIO_UNAVAILABLE' }));
  render(<QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'Explain the API.' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Use online Groq voice' }));
  expect(await screen.findByRole('status')).toHaveTextContent(/accepted terms/i);
  expect(screen.getByRole('link', { name: /review Groq voice model access/i })).toHaveAttribute('href', expect.stringContaining('console.groq.com'));
});

it('advises waiting on a speech-provider limit without suggesting terms acceptance', async () => {
  vi.stubGlobal('speechSynthesis', undefined);
  vi.stubGlobal('SpeechSynthesisUtterance', undefined);
  apiRequest.mockRejectedValueOnce(Object.assign(new Error('The speech provider has reached a usage limit. Wait before trying Play question again, or read the question on screen.'), { code: 'QUESTION_AUDIO_RATE_LIMITED' }));
  render(<QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'Explain the API.' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Use online Groq voice' }));
  expect(await screen.findByRole('status')).toHaveTextContent(/usage limit.*wait/i);
  expect(screen.queryByRole('link', { name: /review Groq voice model access/i })).not.toBeInTheDocument();
});

it('does not call Groq when offline speech fails', async () => {
  vi.stubGlobal('speechSynthesis', undefined);
  vi.stubGlobal('SpeechSynthesisUtterance', undefined);
  apiRequest.mockRejectedValueOnce(Object.assign(new Error('Offline voice is unavailable.'), { code: 'LOCAL_AUDIO_UNAVAILABLE' }));
  render(<QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'Explain the API.' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Play question' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Offline voice is unavailable');
  expect(apiRequest).toHaveBeenCalledTimes(1);
  expect(apiRequest.mock.calls[0][0]).toMatch(/question-audio-local$/);
});

it('falls back to provider audio when browser speech exists but fails', async () => {
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text; } });
  vi.stubGlobal('speechSynthesis', { cancel: vi.fn(), speak: (utterance) => utterance.onerror({ error: 'synthesis-failed' }) });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  apiRequest.mockResolvedValueOnce({ audio: 'YQ==', part: 0, total: 1 });
  render(<QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'Explain the API.' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Play question' }));
  expect(await screen.findByLabelText('Question audio')).toHaveAttribute('src', 'data:audio/wav;base64,YQ==');
  expect(apiRequest).toHaveBeenCalledOnce();
});

it('stops old provider audio and ignores its late playback error when replaying with browser speech', async () => {
  const speak = vi.fn()
    .mockImplementationOnce((utterance) => utterance.onerror({ error: 'synthesis-failed' }))
    .mockImplementationOnce((utterance) => utterance.onstart());
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text; } });
  vi.stubGlobal('speechSynthesis', { cancel: vi.fn(), speak });
  let rejectPlayback;
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => new Promise((resolve, reject) => { rejectPlayback = reject; }));
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  apiRequest.mockResolvedValue({ audio: 'YQ==', part: 0, total: 1 });
  render(<QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'Explain the API.' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Play question' }));
  await screen.findByLabelText('Question audio');
  await waitFor(() => expect(rejectPlayback).toBeTypeOf('function'));
  fireEvent.click(screen.getByRole('button', { name: 'Play question' }));
  expect(pause).toHaveBeenCalled();
  expect(screen.queryByLabelText('Question audio')).not.toBeInTheDocument();
  await act(async () => rejectPlayback(new Error('old playback rejected')));
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(speak).toHaveBeenCalledTimes(2);
  expect(apiRequest).toHaveBeenCalledTimes(1);
});

it('cancels the older pending follow-up when another question starts', async () => {
  vi.stubGlobal('speechSynthesis', undefined);
  vi.stubGlobal('SpeechSynthesisUtterance', undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  let finishFirst;
  apiRequest.mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
    .mockResolvedValueOnce({ audio: 'Yg==', part: 0, total: 1 });
  render(<><div data-testid="first"><QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'First.' }} followUpIndex={0} /></div><div data-testid="second"><QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'Second.' }} followUpIndex={1} /></div></>);
  const first = within(screen.getByTestId('first'));
  const second = within(screen.getByTestId('second'));
  fireEvent.click(first.getByRole('button', { name: 'Play follow-up' }));
  fireEvent.click(second.getByRole('button', { name: 'Play follow-up' }));
  expect(await second.findByLabelText('Question audio')).toHaveAttribute('src', 'data:audio/wav;base64,Yg==');
  await act(async () => finishFirst({ audio: 'YQ==', part: 0, total: 1 }));
  expect(first.queryByLabelText('Question audio')).not.toBeInTheDocument();
  expect(first.getByRole('button', { name: 'Play follow-up' })).toBeEnabled();
});

it('stops the previous generated clip when another follow-up starts', async () => {
  vi.stubGlobal('speechSynthesis', undefined);
  vi.stubGlobal('SpeechSynthesisUtterance', undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  apiRequest.mockResolvedValueOnce({ audio: 'YQ==', part: 0, total: 2 })
    .mockResolvedValueOnce({ audio: 'Yg==', part: 0, total: 1 });
  render(<><div data-testid="first"><QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'First.' }} followUpIndex={0} /></div><div data-testid="second"><QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'Second.' }} followUpIndex={1} /></div></>);
  const first = within(screen.getByTestId('first'));
  const second = within(screen.getByTestId('second'));
  fireEvent.click(first.getByRole('button', { name: 'Play follow-up' }));
  const oldPlayer = await first.findByLabelText('Question audio');
  fireEvent.click(second.getByRole('button', { name: 'Play follow-up' }));
  expect(await second.findByLabelText('Question audio')).toHaveAttribute('src', 'data:audio/wav;base64,Yg==');
  expect(pause.mock.instances).toContain(oldPlayer);
  expect(first.queryByLabelText('Question audio')).not.toBeInTheDocument();
  fireEvent.ended(oldPlayer);
  expect(apiRequest).toHaveBeenCalledTimes(2);
});

it('does not stop another question speaking when an inactive control unmounts', () => {
  const cancel = vi.fn();
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text; } });
  vi.stubGlobal('speechSynthesis', { cancel, speak: (utterance) => utterance.onstart() });
  const first = <QuestionAudio interviewId="interview" question={{ id: 'one', questionText: 'First.' }} />;
  const second = <QuestionAudio interviewId="interview" question={{ id: 'two', questionText: 'Second.' }} />;
  const { rerender } = render(<><div key="first">{first}</div><div key="second">{second}</div></>);
  fireEvent.click(screen.getAllByRole('button', { name: 'Play question' })[1]);
  const callsBeforeUnmount = cancel.mock.calls.length;
  rerender(<div key="second">{second}</div>);
  expect(cancel).toHaveBeenCalledTimes(callsBeforeUnmount);
});

it('never sends Hindi text to the English-only provider when no Hindi voice is available', async () => {
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text; } });
  vi.stubGlobal('speechSynthesis', { cancel: vi.fn(), getVoices: () => [{ lang: 'en-US' }], speak: vi.fn() });
  render(<QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'अपना उदाहरण बताइए।' }} language="hi" />);
  fireEvent.click(screen.getByRole('button', { name: 'Play question' }));
  expect(await screen.findByRole('status')).toHaveTextContent(/Hindi browser voice is unavailable/);
  expect(apiRequest).not.toHaveBeenCalled();
});

it('uses a matching Hindi browser voice when one is available', () => {
  const voice = { lang: 'hi-IN', name: 'Hindi' };
  const speak = vi.fn();
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text; } });
  vi.stubGlobal('speechSynthesis', { cancel: vi.fn(), getVoices: () => [voice], speak });
  render(<QuestionAudio interviewId="interview" question={{ id: 'question', questionText: 'अपना उदाहरण बताइए।' }} language="hi" />);
  fireEvent.click(screen.getByRole('button', { name: 'Play question' }));
  expect(speak).toHaveBeenCalledWith(expect.objectContaining({ lang: 'hi-IN', voice }));
  expect(apiRequest).not.toHaveBeenCalled();
});
