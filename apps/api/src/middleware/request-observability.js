import { randomUUID } from 'node:crypto';

// Only fixed category labels are emitted; the request URL itself may contain private data.
const categoryFor = (url) => {
  if (/^\/api\/v1\/health(?:[/?]|$)/.test(url)) return 'health';
  if (/^\/api\/v1\/auth(?:[/?]|$)/.test(url)) return 'authentication';
  if (/^\/api\/v1\/interviews(?:[/?]|$)/.test(url)) return 'interview';
  if (/^\/api\/v1\/resume(?:[/?]|$)/.test(url)) return 'resume';
  if (/^\/api\/v1\/me(?:[/?]|$)/.test(url)) return 'account';
  if (/^\/api\/v1\/roles(?:[/?]|$)/.test(url)) return 'roles';
  return 'other';
};

export const requestObservability = (write) => (request, response, next) => {
  const started = process.hrtime.bigint();
  const requestId = randomUUID();
  const method = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'].includes(request.method) ? request.method : 'OTHER';
  const category = categoryFor(request.originalUrl);
  response.setHeader('X-Request-Id', requestId);
  let recorded = false;
  const record = (outcome) => {
    if (recorded) return;
    recorded = true;
    const event = {
      event: 'http_request', requestId, method, category, outcome,
      status: outcome === 'completed' ? response.statusCode : null,
      durationMs: Math.round(Number(process.hrtime.bigint() - started) / 1_000_000),
    };
    try { write(event); } catch { /* Monitoring must not break an interview. */ }
  };
  response.once('finish', () => record('completed'));
  response.once('close', () => record(response.writableFinished ? 'completed' : 'aborted'));
  next();
};
