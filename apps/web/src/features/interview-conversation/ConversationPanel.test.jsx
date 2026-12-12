import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { apiRequest } from '../../lib/api.js';
import { ConversationPanel } from './ConversationPanel.jsx';
import { streamConversationTurn } from './conversation-stream.js';

vi.mock('../../lib/api.js', () => ({ apiRequest: vi.fn() }));
vi.mock('./conversation-stream.js', () => ({ streamConversationTurn: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it.each([false, true])('does not send overlapping submissions (streaming: %s)', async (streaming) => {
  let resolveTurn;
  let ready = false;
  const pending = new Promise((resolve) => { resolveTurn = () => { ready = true; resolve({ decision: 'ACCEPT_AND_SCORE' }); }; });
  apiRequest.mockImplementation((path) => {
    if (path.includes('?questionId=')) return Promise.resolve({ status: ready ? 'READY_TO_COMMIT' : 'READY', turns: [], pending: null });
    if (path.endsWith('/turns')) return pending;
    throw new Error('Unexpected request');
  });
  streamConversationTurn.mockReturnValue(pending);
  render(<ConversationPanel interviewId="interview-1" questionId="question-1" supportsConversationStream={streaming} onCommitted={vi.fn()} />);
  const field = await screen.findByLabelText('Your answer');
  fireEvent.change(field, { target: { value: 'A sample answer' } });
  const form = field.closest('form');
  act(() => { fireEvent.submit(form); fireEvent.submit(form); });
  if (streaming) expect(streamConversationTurn).toHaveBeenCalledOnce();
  else expect(apiRequest.mock.calls.filter(([path]) => path.endsWith('/turns'))).toHaveLength(1);
  await act(async () => resolveTurn());
  expect(await screen.findByRole('button', { name: 'Evaluate answer' })).toBeInTheDocument();
});

it('does not send overlapping evaluation requests', async () => {
  let resolveCommit;
  const pending = new Promise((resolve) => { resolveCommit = resolve; });
  apiRequest.mockImplementation((path) => {
    if (path.includes('?questionId=')) return Promise.resolve({ status: 'READY_TO_COMMIT', turns: [], pending: null });
    if (path.endsWith('/commit')) return pending;
    throw new Error('Unexpected request');
  });
  const onCommitted = vi.fn();
  render(<ConversationPanel interviewId="interview-1" questionId="question-1" onCommitted={onCommitted} />);
  const button = await screen.findByRole('button', { name: 'Evaluate answer' });
  act(() => { fireEvent.click(button); fireEvent.click(button); });
  expect(apiRequest.mock.calls.filter(([path]) => path.endsWith('/commit'))).toHaveLength(1);
  await act(async () => resolveCommit({ evaluation: { answerScore: 80 } }));
  expect(onCommitted).toHaveBeenCalledOnce();
});

it('uses the stream when supported and retries an interrupted answer only on user action with the same key', async () => {
  let ready = false;
  apiRequest.mockImplementation(async (path) => {
    if (path.includes('?questionId=')) return { status: ready ? 'READY_TO_COMMIT' : 'READY', turns: [], pending: null };
    throw new Error('Unexpected JSON submission');
  });
  streamConversationTurn.mockImplementationOnce(async (_path, options) => { options.onProcessing(); throw new Error('Connection interrupted'); }).mockImplementationOnce(async () => { ready = true; return { decision: 'ACCEPT_AND_SCORE' }; });
  const user = userEvent.setup();
  render(<ConversationPanel interviewId="interview-1" questionId="question-1" supportsConversationStream onCommitted={vi.fn()} />);
  await user.type(await screen.findByLabelText('Your answer'), 'A sample answer');
  await user.click(screen.getByRole('button', { name: 'Send answer' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection interrupted');
  expect(streamConversationTurn).toHaveBeenCalledOnce();
  expect(screen.getByLabelText('Answer awaiting confirmation')).toHaveValue('A sample answer');
  await user.click(screen.getByRole('button', { name: 'Retry answer' }));
  await screen.findByRole('button', { name: 'Evaluate answer' });
  expect(streamConversationTurn).toHaveBeenCalledTimes(2);
  expect(streamConversationTurn.mock.calls[0][1].idempotencyKey).toBe(streamConversationTurn.mock.calls[1][1].idempotencyKey);
});

it('retries an uncertain submission with the same key before evaluating', async () => {
  let attempts = 0;
  let ready = false;
  const keys = [];
  apiRequest.mockImplementation(async (path, options = {}) => {
    if (path.includes('?questionId=')) return { status: ready ? 'READY_TO_COMMIT' : 'READY', turns: [], pending: null };
    if (path.endsWith('/turns')) {
      keys.push(options.headers['Idempotency-Key']);
      attempts += 1;
      if (attempts === 1) throw new Error('Connection interrupted');
      ready = true;
      return { decision: 'ACCEPT_AND_SCORE', interviewerText: null };
    }
    if (path.endsWith('/commit')) return { evaluation: { answerScore: 80 } };
    throw new Error('Unexpected request');
  });
  const onCommitted = vi.fn();
  const user = userEvent.setup();
  render(<ConversationPanel interviewId="interview-1" questionId="question-1" onCommitted={onCommitted} />);
  await user.type(await screen.findByLabelText('Your answer'), 'A sample answer');
  await user.click(screen.getByRole('button', { name: 'Send answer' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection interrupted');
  expect(screen.getByLabelText('Answer awaiting confirmation')).toHaveValue('A sample answer');
  await user.click(screen.getByRole('button', { name: 'Retry answer' }));
  await user.click(await screen.findByRole('button', { name: 'Evaluate answer' }));
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
  expect(onCommitted).toHaveBeenCalledWith({ evaluation: { answerScore: 80 } });
});

it('restores a saved pending answer without exposing the retry key', async () => {
  apiRequest.mockResolvedValue({ status: 'FAILED', turns: [], pending: { answerText: 'Saved answer', idempotencyKey: 'private-key' } });
  render(<ConversationPanel interviewId="interview-1" questionId="question-1" onCommitted={vi.fn()} />);
  expect(await screen.findByLabelText('Answer awaiting confirmation')).toHaveValue('Saved answer');
  expect(screen.queryByText('private-key')).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(/answer is saved.*retry/i);
});

it('restores provider retry guidance with a saved conversation answer', async () => {
  const retryAt = '2030-02-03T04:05:00.000Z';
  apiRequest.mockResolvedValue({ status: 'FAILED', retryAt, turns: [], pending: { answerText: 'Saved answer', idempotencyKey: 'private-key' } });
  render(<ConversationPanel interviewId="interview-1" questionId="question-1" onCommitted={vi.fn()} />);
  expect(await screen.findByLabelText('Answer awaiting confirmation')).toHaveValue('Saved answer');
  expect(screen.getByRole('status')).toHaveTextContent(`The provider suggests retrying after ${new Date(retryAt).toLocaleString()}`);
  expect(screen.getByRole('status')).toHaveTextContent('availability is not guaranteed');
});

it('explains that an interrupted processing attempt may need time before retry', async () => {
  apiRequest.mockResolvedValue({ status: 'PROCESSING', turns: [], pending: { answerText: 'Saved answer', idempotencyKey: 'private-key' } });
  render(<ConversationPanel interviewId="interview-1" questionId="question-1" onCommitted={vi.fn()} />);
  expect(await screen.findByText(/up to 10 minutes/i)).toHaveAttribute('role', 'status');
  expect(screen.getByLabelText('Answer awaiting confirmation')).toHaveValue('Saved answer');
});

it('allows recovery when the initial conversation load fails', async () => {
  apiRequest.mockRejectedValueOnce(new Error('Cannot load')).mockResolvedValueOnce({ status: 'READY', turns: [], pending: null });
  const user = userEvent.setup();
  render(<ConversationPanel interviewId="interview-1" questionId="question-1" onCommitted={vi.fn()} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Cannot load');
  await user.click(screen.getByRole('button', { name: 'Retry loading conversation' }));
  expect(await screen.findByLabelText('Your answer')).toBeInTheDocument();
});

it('does not apply an old question result after switching questions', async () => {
  let resolveCommit;
  apiRequest.mockImplementation((path) => {
    if (path.endsWith('/commit')) return new Promise((resolve) => { resolveCommit = resolve; });
    return Promise.resolve({ status: 'READY_TO_COMMIT', turns: [], pending: null });
  });
  const user = userEvent.setup();
  const onCommitted = vi.fn();
  const { rerender } = render(<ConversationPanel interviewId="interview-1" questionId="question-1" onCommitted={onCommitted} />);
  await user.click(await screen.findByRole('button', { name: 'Evaluate answer' }));
  rerender(<ConversationPanel interviewId="interview-1" questionId="question-2" onCommitted={onCommitted} />);
  await act(async () => resolveCommit({ evaluation: {} }));
  expect(onCommitted).not.toHaveBeenCalled();
});
