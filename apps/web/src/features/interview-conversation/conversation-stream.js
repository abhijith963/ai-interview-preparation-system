import { API_BASE_URL, ApiError } from '../../lib/api.js';

const interrupted = () => new ApiError({ code: 'STREAM_INTERRUPTED', message: 'The connection was interrupted. Your answer may have been saved; check its status before retrying.', status: 503 });
const invalid = () => new ApiError({ code: 'STREAM_INVALID', message: 'The interview response could not be read. Check your saved answer before retrying.', status: 503 });

// Never silently retry this request: the server may have saved the answer even
// if the connection fails before its result arrives.
export async function streamConversationTurn(path, { body, idempotencyKey, onProcessing }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90_000);
  try {
    return await readConversationStream(path, { body, idempotencyKey, onProcessing, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function readConversationStream(path, { body, idempotencyKey, onProcessing, signal }) {
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: 'POST', credentials: 'include',
      signal,
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(body),
    });
  } catch { throw interrupted(); }
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new ApiError({ code: payload?.error?.code ?? 'REQUEST_FAILED', message: payload?.error?.message ?? 'The request could not be completed.', details: payload?.error?.details, status: response.status });
  }
  if (!response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream') || !response.body?.getReader) throw invalid();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let result;
  let ended = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      if (pending.length > 65536) throw invalid();
      let boundary;
      while ((boundary = pending.indexOf('\n\n')) !== -1) {
        const block = pending.slice(0, boundary);
        pending = pending.slice(boundary + 2);
        const lines = block.split('\n');
        const name = lines.find((line) => line.startsWith('event: '))?.slice(7);
        const raw = lines.find((line) => line.startsWith('data: '))?.slice(6);
        if (!name || !raw || result !== undefined) throw invalid();
        let payload;
        try { payload = JSON.parse(raw); } catch { throw invalid(); }
        if (name === 'processing') onProcessing?.();
        else if (name === 'result' && payload?.data && typeof payload.data === 'object') result = payload.data;
        else if (name === 'error' && payload?.error && typeof payload.error.message === 'string') throw new ApiError({ code: payload.error.code ?? 'STREAM_FAILED', message: payload.error.message, details: payload.error.details, status: 503 });
        else throw invalid();
      }
      if (done) { ended = true; break; }
    }
    if (pending || result === undefined) throw interrupted();
    return result;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw interrupted();
  } finally {
    if (!ended && reader.cancel) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
