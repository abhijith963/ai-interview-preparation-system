import { afterEach, expect, it, vi } from 'vitest';
import { streamConversationTurn } from './conversation-stream.js';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const streamed = (chunks) => ({
  ok: true,
  headers: new Headers({ 'content-type': 'text/event-stream; charset=utf-8' }),
  body: { getReader: () => ({
    read: vi.fn(async () => chunks.length ? { value: new TextEncoder().encode(chunks.shift()), done: false } : { done: true }),
    releaseLock: vi.fn(),
  }) },
});

it('parses split events and retains the caller’s idempotency key', async () => {
  const fetchMock = vi.fn().mockResolvedValue(streamed(['event: processing\ndata: {}\n', '\nevent: result\ndata: {"data":{"decision":"ACCEPT_AND_SCORE"}}\n\n']));
  vi.stubGlobal('fetch', fetchMock);
  const onProcessing = vi.fn();
  const result = await streamConversationTurn('/turn', { body: { answerText: 'test' }, idempotencyKey: 'same-key', onProcessing });
  expect(result.decision).toBe('ACCEPT_AND_SCORE');
  expect(onProcessing).toHaveBeenCalledOnce();
  expect(fetchMock.mock.calls[0][1].headers['Idempotency-Key']).toBe('same-key');
  expect(fetchMock).toHaveBeenCalledOnce();
});

it('does not treat a truncated stream as a successful saved answer or retry it', async () => {
  const fetchMock = vi.fn().mockResolvedValue(streamed(['event: processing\ndata: {}\n\n']));
  vi.stubGlobal('fetch', fetchMock);
  await expect(streamConversationTurn('/turn', { body: {}, idempotencyKey: 'key' })).rejects.toMatchObject({ code: 'STREAM_INTERRUPTED' });
  expect(fetchMock).toHaveBeenCalledOnce();
});

it('reports a lost request as uncertain without resending it', async () => {
  const fetchMock = vi.fn().mockRejectedValue(new TypeError('network failed'));
  vi.stubGlobal('fetch', fetchMock);
  await expect(streamConversationTurn('/turn', { body: {}, idempotencyKey: 'key' })).rejects.toMatchObject({ code: 'STREAM_INTERRUPTED', message: expect.stringContaining('may have been saved') });
  expect(fetchMock).toHaveBeenCalledOnce();
});

it('times out a stalled connection without resending the answer', async () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn((_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }));
  vi.stubGlobal('fetch', fetchMock);
  const result = streamConversationTurn('/turn', { body: { answerText: 'test' }, idempotencyKey: 'key' });
  const expectation = expect(result).rejects.toMatchObject({ code: 'STREAM_INTERRUPTED', message: expect.stringContaining('may have been saved') });
  await vi.advanceTimersByTimeAsync(90_000);
  await expectation;
  expect(fetchMock).toHaveBeenCalledOnce();
});

it('times out if the server sends processing but never finishes the stream', async () => {
  vi.useFakeTimers();
  let abortSignal;
  const read = vi.fn()
    .mockResolvedValueOnce({ value: new TextEncoder().encode('event: processing\ndata: {}\n\n'), done: false })
    .mockImplementationOnce(() => new Promise((_resolve, reject) => abortSignal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })));
  const fetchMock = vi.fn(async (_url, { signal }) => {
    abortSignal = signal;
    return { ok: true, headers: new Headers({ 'content-type': 'text/event-stream' }), body: { getReader: () => ({ read, cancel: vi.fn().mockResolvedValue(), releaseLock: vi.fn() }) } };
  });
  vi.stubGlobal('fetch', fetchMock);
  const onProcessing = vi.fn();
  const result = streamConversationTurn('/turn', { body: {}, idempotencyKey: 'key', onProcessing });
  const expectation = expect(result).rejects.toMatchObject({ code: 'STREAM_INTERRUPTED' });
  await vi.advanceTimersByTimeAsync(90_000);
  await expectation;
  expect(onProcessing).toHaveBeenCalledOnce();
  expect(fetchMock).toHaveBeenCalledOnce();
});

it('surfaces a safe server error event instead of retrying', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamed(['event: error\ndata: {"error":{"code":"CONVERSATION_RETRY_REQUIRED","message":"Try again."}}\n\n'])));
  await expect(streamConversationTurn('/turn', { body: {}, idempotencyKey: 'key' })).rejects.toMatchObject({ code: 'CONVERSATION_RETRY_REQUIRED', message: 'Try again.' });
});

it('rejects malformed, oversized and unexpected streams', async () => {
  for (const chunks of [['event: result\ndata: nope\n\n'], ['x'.repeat(65537)], ['event: unknown\ndata: {}\n\n']]) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamed(chunks)));
    await expect(streamConversationTurn('/turn', { body: {}, idempotencyKey: 'key' })).rejects.toMatchObject({ code: 'STREAM_INVALID' });
  }
});
