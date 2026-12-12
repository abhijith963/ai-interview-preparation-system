import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { after, before, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createFakeAiGateway } from './helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from './helpers/test-database.js';

before(startTestDatabase);
after(stopTestDatabase);

test('audio upload slots recover from disconnects before and after multipart completion', async () => {
  let signalStarted;
  let releaseProvider;
  const started = new Promise((resolve) => { signalStarted = resolve; });
  const gate = new Promise((resolve) => { releaseProvider = resolve; });
  const gateway = createFakeAiGateway();
  let calls = 0;
  gateway.transcribeAudio = async () => {
    calls += 1;
    if (calls === 1) { signalStarted(); await gate; }
    return 'Synthetic response.';
  };
  const app = createApp({ aiGateway: gateway, maximumConcurrentAudioUploads: 1, sessionSecret: 'isolated-disconnect-media-test-secret' });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let upload;
  let incompleteUpload;
  try {
    const agent = request.agent(server);
    const registered = await agent.post('/api/v1/auth/register').send({ email: 'disconnect-audio@example.invalid', password: 'SyntheticPassword123!', consentAccepted: true, consentVersion: 'test-v1' }).expect(201);
    const cookie = registered.headers['set-cookie'][0].split(';')[0];
    await agent.patch('/api/v1/me').send({ selectedRoleId: 'backend-developer' }).expect(200);
    const created = await agent.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false, mode: 'VOICE', mediaConsent: { microphone: true } }).expect(201);
    const path = `/api/v1/interviews/${created.body.data.session.id}/transcriptions`;
    const boundary = 'isolated-test-boundary';
    const body = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="sample.webm"\r\nContent-Type: audio/webm\r\n\r\nsynthetic-audio\r\n--${boundary}--\r\n`);
    upload = http.request({ host: '127.0.0.1', port: server.address().port, path, method: 'POST', headers: { Cookie: cookie, 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': body.length } });
    upload.on('error', () => {}); // Intentional client-side disconnect.
    upload.end(body);
    let timeout;
    try {
      await Promise.race([started, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Synthetic transcription did not begin.')), 10000); })]);
    } finally { clearTimeout(timeout); }
    upload.destroy();
    const blocked = await agent.post(path).attach('audio', Buffer.from('next audio'), { filename: 'next.webm', contentType: 'audio/webm' }).expect(503);
    assert.equal(blocked.body.error.code, 'AUDIO_UPLOAD_BUSY');
    assert.equal(calls, 1);
    releaseProvider();
    // The handler releases its slot in finally after the provider promise resolves.
    await new Promise((resolve) => setImmediate(resolve));
    await agent.post(path).attach('audio', Buffer.from('next audio'), { filename: 'next.webm', contentType: 'audio/webm' }).expect(200);
    assert.equal(calls, 2);

    // A client can also disconnect before its multipart body is complete.
    incompleteUpload = http.request({ host: '127.0.0.1', port: server.address().port, path, method: 'POST', headers: { Cookie: cookie, 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': 1_000_000 } });
    incompleteUpload.on('error', () => {});
    incompleteUpload.write(`--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="partial.webm"\r\nContent-Type: audio/webm\r\n\r\n`);
    incompleteUpload.write(Buffer.alloc(4096));
    let occupied = false;
    for (let attempt = 0; attempt < 20 && !occupied; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const probe = await agent.post(path).attach('audio', Buffer.from('probe'), { filename: 'probe.webm', contentType: 'audio/webm' });
      occupied = probe.status === 503 && probe.body.error.code === 'AUDIO_UPLOAD_BUSY';
    }
    assert.equal(occupied, true, 'Incomplete upload did not acquire its slot.');
    incompleteUpload.destroy();
    let recovered = false;
    for (let attempt = 0; attempt < 20 && !recovered; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const probe = await agent.post(path).attach('audio', Buffer.from('probe'), { filename: 'probe.webm', contentType: 'audio/webm' });
      recovered = probe.status === 200;
    }
    assert.equal(recovered, true, 'Interrupted multipart upload did not release its slot.');
  } finally {
    releaseProvider();
    upload?.destroy();
    incompleteUpload?.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
});
