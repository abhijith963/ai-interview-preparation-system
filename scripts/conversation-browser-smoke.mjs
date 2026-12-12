// Isolated database and simulated AI; never connects to the preserved sample.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium, firefox } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { createServer } from 'vite';
import { createApp } from '../apps/api/src/app.js';
import { InterviewSession } from '../apps/api/src/modules/interviews/interview.model.js';
import { InterviewConversation } from '../apps/api/src/modules/interviews/interview-conversation.model.js';
import { createFakeAiGateway, defaultEvaluation, defaultQuestion } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

let apiServer;
let webServer;
let browser;
let databaseStarted = false;
let releaseSaturation;
const webOrigin = 'http://127.0.0.1:5185';
const simulateEvaluationFailure = process.env.CONVERSATION_SMOKE_RETRY === '1';
const simulateTranscriptionFailure = process.env.CONVERSATION_SMOKE_TRANSCRIPTION_RETRY === '1';
const simulateUploadSaturation = process.env.CONVERSATION_SMOKE_UPLOAD_BUSY === '1';
const simulateQuietGap = process.env.CONVERSATION_SMOKE_QUIET_GAP === '1';
const simulateTranscriptionDiagnostics = process.env.CONVERSATION_SMOKE_TRANSCRIPTION_DIAGNOSTICS === '1';
const standardAnswer = process.env.CONVERSATION_SMOKE_STANDARD === '1';
const checkAccessibility = process.env.CONVERSATION_SMOKE_ACCESSIBILITY === '1';
const checkPointer = process.env.CONVERSATION_SMOKE_POINTER === '1';
const keepPointerPosition = process.env.CONVERSATION_SMOKE_POINTER_EDGE === '1';
const settlePointerScroll = process.env.CONVERSATION_SMOKE_SCROLL_SETTLE === '1';
const simulateTurnRateLimit = process.env.CONVERSATION_SMOKE_TURN_RATE_LIMIT === '1';
const fullSession = process.env.CONVERSATION_SMOKE_FULL === '1';
const recordFollowups = process.env.CONVERSATION_SMOKE_RECORD_FOLLOWUPS === '1';
const followupCameraOnly = process.env.CONVERSATION_SMOKE_FOLLOWUP_CAMERA_ONLY === '1';
const stalledSpeech = process.env.CONVERSATION_SMOKE_STALLED_SPEECH === '1';
const previewCamera = process.env.CONVERSATION_SMOKE_CAMERA_PREVIEW === '1';
const muteMicrophone = process.env.CONVERSATION_SMOKE_MUTE === '1';
const legacyServer = process.env.CONVERSATION_SMOKE_LEGACY_SERVER === '1';
const lostResponse = process.env.CONVERSATION_SMOKE_LOST_RESPONSE === '1';
const browserName = process.env.CONVERSATION_SMOKE_BROWSER ?? 'chromium';
const mode = process.env.CONVERSATION_SMOKE_MODE ?? 'TEXT';
if (!['chromium', 'firefox'].includes(browserName)) throw new Error('Use chromium or firefox for CONVERSATION_SMOKE_BROWSER.');
if (!['TEXT', 'VOICE', 'VIDEO'].includes(mode)) throw new Error('Unsupported smoke-test mode.');
if (simulateUploadSaturation && (mode === 'TEXT' || fullSession || recordFollowups || simulateTranscriptionFailure)) throw new Error('Upload-busy smoke requires one recorded answer and no separate transcription failure.');
if (recordFollowups && (mode === 'TEXT' || standardAnswer)) throw new Error('Recorded follow-ups require a VOICE or VIDEO conversation.');
if (followupCameraOnly && (mode !== 'VIDEO' || !recordFollowups || fullSession)) throw new Error('Follow-up-only camera analysis requires a single VIDEO conversation with a recorded follow-up.');
if (stalledSpeech && mode === 'TEXT') throw new Error('Stalled-speech smoke requires VOICE or VIDEO.');
if (previewCamera && mode !== 'VIDEO') throw new Error('Camera preview smoke requires VIDEO.');
if (lostResponse && (legacyServer || standardAnswer || fullSession || simulateTurnRateLimit)) throw new Error('Lost-response smoke requires one streamed conversation without rate-limit simulation.');
if (muteMicrophone && (mode === 'TEXT' || fullSession)) throw new Error('Mute smoke requires a single VOICE or VIDEO answer.');
if (simulateQuietGap && mode === 'TEXT') throw new Error('Quiet-gap smoke requires VOICE or VIDEO.');
if (simulateTranscriptionDiagnostics && mode === 'TEXT') throw new Error('Transcription diagnostics require VOICE or VIDEO.');
if (standardAnswer && ((!simulateQuietGap && !muteMicrophone && !simulateUploadSaturation) || mode === 'TEXT')) throw new Error('Standard smoke requires a recorded quiet-gap, mute or upload-busy test.');
if (standardAnswer && simulateTurnRateLimit) throw new Error('Turn rate-limit smoke requires a conversation.');
if (fullSession && (standardAnswer || simulateEvaluationFailure || simulateTurnRateLimit || simulateQuietGap || simulateTranscriptionDiagnostics || simulateTranscriptionFailure)) throw new Error('Full-session smoke supports ordinary simulated conversations only.');
const fullQuestions = [
  'How would you design input validation for a web API?',
  'What steps would you take to diagnose a slow database query?',
  'How can concurrent requests safely update shared account balances?',
  'Explain how you would design a secure password storage process.',
  'What trade-offs would you consider when introducing a cache?',
  'How would you handle a third-party service timing out?',
  'Describe a strategy for evolving a schema without downtime.',
  'How would you find the cause of increasing memory usage?',
  'What tests would you add for an authorization boundary?',
  'Explain how you would monitor reliability after deployment.',
];
try {
  await startTestDatabase();
  databaseStarted = true;
  let signalSaturation;
  const saturationStarted = new Promise((resolve) => { signalSaturation = resolve; });
  const saturationGate = new Promise((resolve) => { releaseSaturation = resolve; });
  const aiGateway = createFakeAiGateway({ questionFactory: (context) => fullSession ? { ...defaultQuestion(context), questionText: fullQuestions[context.position - 1] } : defaultQuestion(context), transcriptionFactory: (input, call) => {
    if (simulateUploadSaturation && call === 1) { signalSaturation(); return saturationGate.then(() => 'Synthetic held recording.'); }
    if (simulateTranscriptionFailure && call === 1) throw new Error('Simulated transcription outage');
    if (recordFollowups && (call - (simulateTranscriptionFailure ? 1 : 0)) % 2 === 0) return 'A detailed practical example.';
    if (input.includeDiagnostics) return { transcript: 'A transcribed technical answer.', diagnostics: { version: 'whisper-logprob-review-v1', segmentCount: 3, lowLikelihoodSegments: 1 } };
    return 'A transcribed technical answer.';
  }, evaluationFactory: (context, call) => {
    if (simulateEvaluationFailure && call === 1) throw new Error('Simulated provider outage');
    return defaultEvaluation(context);
  } });
  let interviewerCalls = 0;
  aiGateway.generateInterviewerTurn = async ({ previousTurns }) => {
    interviewerCalls += 1;
    if (simulateTurnRateLimit && interviewerCalls === 1) throw Object.assign(new Error('synthetic provider detail'), { code: 'AI_RATE_LIMITED', retryAfterSeconds: 75 });
    return previousTurns.length === 0
      ? { decision: 'ASK_FOLLOW_UP', interviewerText: 'Can you give a specific example?' }
      : { decision: 'ACCEPT_AND_SCORE', interviewerText: null };
  };
  apiServer = createApp({ aiGateway, ...(simulateUploadSaturation ? { maximumConcurrentAudioUploads: 1 } : {}), sessionSecret: 'isolated-conversation-browser-test-secret', webOrigin }).listen(0, '127.0.0.1');
  await once(apiServer, 'listening');
  const apiBase = `http://127.0.0.1:${apiServer.address().port}/api/v1`;
  process.env.VITE_API_BASE_URL = apiBase;
  webServer = await createServer({ configFile: fileURLToPath(new URL('../apps/web/vite.config.js', import.meta.url)), root: fileURLToPath(new URL('../apps/web/', import.meta.url)), server: { host: '127.0.0.1', port: 5185, strictPort: true }, logLevel: 'error' });
  await webServer.listen();
  browser = browserName === 'firefox'
    ? await firefox.launch({ headless: true, firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true } })
    : await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const context = await browser.newContext();
  const page = await context.newPage();
  if (simulateUploadSaturation) await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.__mediaRequests = 0;
    navigator.mediaDevices.getUserMedia = (...args) => { window.__mediaRequests += 1; return original(...args); };
  });
  let streamRequests = 0;
  let jsonTurnRequests = 0;
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST' && path.endsWith('/conversation/turns/stream')) streamRequests += 1;
    if (request.method() === 'POST' && path.endsWith('/conversation/turns')) jsonTurnRequests += 1;
  });
  if (lostResponse) {
    let dropped = false;
    await page.route('**/conversation/turns/stream', async (route) => {
      if (dropped) return route.continue();
      dropped = true;
      await route.fetch(); // The isolated server has processed the answer before the response is lost.
      return route.abort('failed');
    });
  }
  if (stalledSpeech) await page.addInitScript(() => {
    Object.defineProperty(globalThis, 'speechSynthesis', { configurable: true, value: { cancel() {}, speak() {} } });
    Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', { configurable: true, value: class { constructor(text) { this.text = text; } } });
  });
  if (checkAccessibility) await page.setViewportSize({ width: 320, height: 800 });
  const checkPage = async (label) => {
    if (!checkAccessibility) return;
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']).analyze();
    assert.deepEqual(result.violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ target, html, failureSummary }) => ({ target, html, failureSummary })) })), [], `${label}: accessibility violations`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${label}: horizontal overflow at 320px`);
  };
  const checkDownload = async () => {
    const pendingDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download interview data' }).click();
    const download = await pendingDownload;
    assert.match(download.suggestedFilename(), /^interview-[a-f0-9]+\.json$/);
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    assert.equal(data.format, 'ai-interview-report');
    assert.equal(data.version, 1);
    assert.match(data.interpretation.camera, /Missed face detections can omit head turns/);
    assert.equal(data.report.items[0].answerText.includes('A transcribed technical answer.'), true);
    if (!standardAnswer) assert.equal(data.report.items[0].conversationTurns.length, 2);
    if (followupCameraOnly) {
      assert.equal(data.report.items[0].conversationTurns[0].videoMetrics, null);
      assert.ok(data.report.items[0].conversationTurns[1].videoMetrics);
    }
    assert.equal(JSON.stringify(data).includes('rubric'), false);
    const pendingReadable = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download readable report' }).click();
    const readable = await pendingReadable;
    assert.match(readable.suggestedFilename(), /^interview-[a-f0-9]+\.txt$/);
    const readableChunks = [];
    for await (const chunk of await readable.createReadStream()) readableChunks.push(chunk);
    const text = Buffer.concat(readableChunks).toString('utf8');
    assert.match(text, /INTERVIEW PRACTICE REPORT/);
    assert.match(text, /A transcribed technical answer/);
    if (!standardAnswer) assert.match(text, /A detailed practical example/);
  };
  if (simulateQuietGap || simulateTranscriptionDiagnostics || legacyServer) {
    // The shipped capability remains off while validation is incomplete. Enable
    // it only in this isolated browser and produce a synthetic microphone track.
    await page.route('**/interviews/capabilities', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      if (simulateQuietGap) body.data.quietGapAnalysis = true;
      if (simulateTranscriptionDiagnostics) body.data.transcriptionDiagnostics = true;
      if (legacyServer) delete body.data.conversationTurnStream;
      await route.fulfill({ response, json: body });
    });
    if (simulateQuietGap) await page.addInitScript(() => {
      const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const tracks = constraints.video ? (await original({ video: true })).getVideoTracks() : [];
        const context = new AudioContext();
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const destination = context.createMediaStreamDestination();
        oscillator.frequency.value = 440;
        oscillator.connect(gain).connect(destination);
        const start = context.currentTime;
        for (let index = 0; index < 5; index += 1) {
          gain.gain.setValueAtTime(0.25, start + index * 1.6);
          gain.gain.setValueAtTime(0, start + index * 1.6 + 0.8);
        }
        oscillator.start();
        const audio = destination.stream.getAudioTracks()[0];
        audio.addEventListener('ended', () => { oscillator.stop(); void context.close(); }, { once: true });
        return new MediaStream([...tracks, audio]);
      };
    });
  }
  await page.goto(webOrigin);
  await page.evaluate(async (base) => {
    const request = async (path, method, body) => {
      const response = await fetch(`${base}${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(`Setup failed: ${response.status}`);
    };
    await request('/auth/register', 'POST', { email: 'conversation-smoke@example.com', password: 'ConversationSmoke123!', consentAccepted: true, consentVersion: 'test-v1' });
    await request('/me', 'PATCH', { selectedRoleId: 'backend-developer' });
  }, apiBase);
  await page.goto(`${webOrigin}/interviews/new`);
  if (mode !== 'TEXT') {
    await page.getByRole('radio', { name: mode === 'VOICE' ? /Voice interview/ : /Video interview/ }).check();
    await page.getByLabel('Allow microphone for this session').check();
    if (mode === 'VIDEO') await page.getByLabel('Allow camera for this session').check();
  }
  if (!standardAnswer) await page.getByLabel('Enable conversational follow-ups').check();
  await page.getByRole('button', { name: 'Start 10-question interview' }).click();
  if (mode === 'TEXT') await page.getByLabel('Your answer', { exact: true }).waitFor();
  else await page.getByRole('button', { name: mode === 'VIDEO' ? 'Start camera/microphone recording' : 'Start microphone recording' }).waitFor();
  if (simulateUploadSaturation) {
    const interview = await InterviewSession.findOne({}).lean();
    await page.evaluate(({ base, interviewId }) => {
      const form = new FormData();
      form.append('audio', new Blob(['synthetic held audio'], { type: 'audio/webm' }), 'held.webm');
      window.__heldUpload = fetch(`${base}/interviews/${interviewId}/transcriptions`, { method: 'POST', body: form, credentials: 'include' });
    }, { base: apiBase, interviewId: interview._id.toString() });
    let timer;
    try { await Promise.race([saturationStarted, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Synthetic upload did not start.')), 10000); })]); }
    finally { clearTimeout(timer); }
  }
  if (stalledSpeech) {
    await page.getByRole('button', { name: 'Play question' }).click();
    await page.getByLabel('Question audio').waitFor();
    assert.equal(aiGateway.speechCalls.length, 1);
  }
  if (previewCamera) {
    await page.getByRole('button', { name: 'Preview camera' }).click();
    await page.getByText('Preview on; not recording').waitFor();
    await page.getByLabel('Live camera preview').waitFor();
    assert.equal(aiGateway.transcriptionCalls.length, 0);
    await page.getByRole('button', { name: 'Stop preview' }).click();
    await page.getByText('Camera preview will appear here').waitFor();
    await page.getByRole('button', { name: 'Preview camera' }).click();
    await page.getByText('Preview on; not recording').waitFor();
    assert.equal(aiGateway.transcriptionCalls.length, 0);
  }
  await checkPage('interview answer');
  if (mode === 'TEXT') {
    await page.getByLabel('Your answer', { exact: true }).fill('First practical response.');
  } else {
    if (mode === 'VIDEO' && !followupCameraOnly) await page.getByRole('checkbox', { name: /analyze camera visibility/i }).check();
    if (simulateQuietGap) {
      const quietConsent = page.getByRole('checkbox', { name: /experimental low-energy/i });
      if (checkAccessibility) {
        await quietConsent.focus();
        await page.keyboard.press('Space');
        assert.equal(await quietConsent.isChecked(), true);
        await page.keyboard.press('Space');
        assert.equal(await quietConsent.isChecked(), false);
        await page.keyboard.press('Space');
      } else await quietConsent.check();
    }
    if (simulateTranscriptionDiagnostics) await page.getByRole('checkbox', { name: /experimental transcript-review/i }).check();
    if (simulateQuietGap) await checkPage('observation opted in');
    await page.getByRole('button', { name: mode === 'VIDEO' ? 'Start camera/microphone recording' : 'Start microphone recording' }).click();
    if (muteMicrophone) {
      if (checkAccessibility) {
        await page.getByRole('button', { name: 'Mute microphone' }).focus();
        await page.keyboard.press('Space');
      } else await page.getByRole('button', { name: 'Mute microphone' }).click();
      await page.getByText(/microphone is muted/i).waitFor();
      await page.getByRole('button', { name: 'Unmute microphone' }).click();
    }
    if (previewCamera) {
      if (checkAccessibility) {
        await page.getByRole('button', { name: 'Turn camera off' }).focus();
        await page.keyboard.press('Space');
      } else await page.getByRole('button', { name: 'Turn camera off' }).click();
      await page.getByText(/microphone remains active/i).waitFor();
      await page.getByRole('button', { name: 'Turn camera on' }).click();
    }
    await page.waitForTimeout(mode === 'VIDEO' ? 12000 : simulateQuietGap ? 5000 : 1000);
    await page.getByRole('button', { name: /stop and transcribe/i }).click();
    if (simulateUploadSaturation) {
      await page.getByText(/server is handling other recordings/i).waitFor();
      await page.getByRole('button', { name: 'Retry transcription' }).waitFor();
      assert.equal(aiGateway.transcriptionCalls.length, 1);
      releaseSaturation();
      assert.equal(await page.evaluate(async () => (await window.__heldUpload).status), 200);
      await page.getByRole('button', { name: 'Retry transcription' }).click();
    }
    if (simulateTranscriptionFailure) {
      await page.getByRole('button', { name: 'Retry transcription' }).waitFor();
      await page.getByRole('button', { name: 'Retry transcription' }).click();
    }
    await page.getByLabel('Answer transcript').waitFor();
    await page.waitForFunction(() => document.querySelector('textarea')?.value === 'A transcribed technical answer.');
    await page.waitForFunction(() => !document.querySelector('textarea')?.disabled);
    if (simulateUploadSaturation) {
      assert.equal(await page.evaluate(() => window.__mediaRequests), 1, 'Retry must not reopen the camera or microphone.');
      assert.equal(aiGateway.transcriptionCalls.length, 2, 'A rejected upload must not reach the provider.');
    }
    if (simulateTranscriptionDiagnostics) await page.getByText(/1 of 3 segments crossed the experimental/).waitFor();
  }
  if (standardAnswer) {
    await page.getByRole('button', { name: 'Submit answer' }).click();
    await page.getByRole('heading', { name: 'Score: 80/100' }).waitFor();
    const saved = await InterviewSession.findOne({}).lean();
    if (simulateQuietGap && !muteMicrophone) {
      await page.getByText(/Experimental low-energy estimate:/).first().waitFor();
      const quiet = saved.items[0].answer.voiceMetrics.quietGap;
      assert.equal(quiet.version, 'quiet-energy-prototype-v1');
      assert.ok(quiet.gapCount > 0);
    }
    if (muteMicrophone) {
      assert.equal(saved.items[0].answer.durationMs, null);
      assert.equal(saved.items[0].answer.voiceMetrics, null);
      if (mode === 'VIDEO') assert.ok(saved.items[0].answer.videoMetrics);
      else assert.equal(saved.items[0].answer.videoMetrics ?? null, null);
      if (simulateTranscriptionFailure) assert.deepEqual(aiGateway.transcriptionCalls[0].buffer, aiGateway.transcriptionCalls[1].buffer);
    }
    assert.equal(JSON.stringify(aiGateway.evaluationCalls.at(-1)).includes('quietMetrics'), false);
    if (simulateTranscriptionDiagnostics) {
      assert.equal(aiGateway.transcriptionCalls[0].includeDiagnostics, true);
      assert.equal(JSON.stringify(saved).includes('whisper-logprob-review-v1'), false);
      assert.equal(JSON.stringify(aiGateway.evaluationCalls.at(-1)).includes('lowLikelihoodSegments'), false);
    }
    await page.getByRole('button', { name: 'Continue to next question' }).click();
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'End interview' }).click();
    await page.getByRole('heading', { name: 'Session result' }).waitFor();
    await page.locator('summary').filter({ hasText: 'Question 1:' }).click();
    if (simulateQuietGap && !muteMicrophone) await page.getByText(/Experimental low-energy estimate:/).first().waitFor();
    await checkPage('standard result');
    await checkDownload();
    console.log(JSON.stringify({ passed: true, browser: browserName, database: 'isolated', provider: 'simulated', devices: 'simulated', mode, quietGap: simulateQuietGap, muteMicrophone, uploadBusyRecovery: simulateUploadSaturation, transcriptionRetry: simulateTranscriptionFailure, standardAnswer: true }));
  } else {
  if (checkAccessibility && !checkPointer) {
    await page.getByRole('button', { name: 'Send answer' }).focus();
    await page.keyboard.press('Enter');
  } else {
    const send = page.getByRole('button', { name: 'Send answer' });
    if (checkPointer) {
      if (keepPointerPosition) await send.scrollIntoViewIfNeeded();
      else await send.evaluate((button) => button.scrollIntoView({ block: 'center' }));
      if (settlePointerScroll) await page.waitForTimeout(1500);
      await page.evaluate(() => {
        window.__pointerTrace = [];
        for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click']) {
          document.addEventListener(type, (event) => {
            const rect = document.querySelector('section[aria-label="Conversation"] button[type="submit"]')?.getBoundingClientRect();
            window.__pointerTrace.push({ type, x: event.clientX, y: event.clientY, target: event.target.tagName, text: event.target.textContent?.slice(0, 40), scrollY, buttonTop: rect?.top });
          }, true);
        }
      });
      const hit = await send.evaluate((button) => {
        const rect = button.getBoundingClientRect();
        const target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return { button: [rect.left, rect.top, rect.width, rect.height], viewport: [innerWidth, innerHeight], target: target?.tagName, targetText: target?.textContent?.slice(0, 80), inside: button.contains(target) };
      });
      console.log(JSON.stringify({ pointerHit: hit }));
    }
    await send.click();
  }
  if (lostResponse) {
    await page.getByRole('alert').filter({ hasText: /may have been saved/i }).waitFor();
    assert.ok((await page.getByLabel('Answer awaiting confirmation').inputValue()).length > 0);
    await page.getByRole('button', { name: 'Retry answer' }).click();
  }
  if (simulateTurnRateLimit) {
    await page.getByRole('alert').filter({ hasText: /provider suggests retrying after/i }).waitFor();
    await page.reload();
    await page.getByRole('status').filter({ hasText: /provider suggests retrying after/i }).waitFor();
    assert.equal(await page.getByLabel('Answer awaiting confirmation').inputValue(), mode === 'TEXT' ? 'First practical response.' : 'A transcribed technical answer.');
    await page.getByRole('button', { name: 'Retry answer' }).click();
  }
  try {
    await page.getByText('Can you give a specific example?', { exact: false }).waitFor({ timeout: checkPointer ? 10000 : 30000 });
  } catch (error) {
    const alerts = await page.getByRole('alert').allTextContents();
    const statuses = await page.getByRole('status').allTextContents();
    const pointerTrace = checkPointer ? await page.evaluate(() => window.__pointerTrace) : undefined;
    throw new Error(`Follow-up did not appear; alerts: ${JSON.stringify(alerts)}; statuses: ${JSON.stringify(statuses)}; pointer trace: ${JSON.stringify(pointerTrace)}; stream requests: ${streamRequests}; JSON requests: ${jsonTurnRequests}; interviewer calls: ${interviewerCalls}`, { cause: error });
  }
  await checkPage('conversation follow-up');
  if (simulateQuietGap) assert.equal(await page.getByRole('checkbox', { name: /experimental low-energy/i }).isChecked(), false);
  if (simulateTranscriptionDiagnostics) assert.equal(await page.getByRole('checkbox', { name: /experimental transcript-review/i }).isChecked(), false);
  if (mode !== 'TEXT') await page.getByRole('button', { name: 'Play follow-up' }).waitFor();
  await page.reload();
  await page.getByText('Can you give a specific example?', { exact: false }).waitFor();
  const recordFollowup = async () => {
    if (mode === 'VIDEO') {
      const cameraConsent = page.getByRole('checkbox', { name: /analyze camera visibility/i });
      assert.equal(await cameraConsent.isChecked(), false);
      if (followupCameraOnly) await cameraConsent.check();
    }
    await page.getByRole('button', { name: mode === 'VIDEO' ? 'Start camera/microphone recording' : 'Start microphone recording' }).click();
    await page.waitForTimeout(followupCameraOnly ? 5000 : 1000);
    await page.getByRole('button', { name: /stop and transcribe/i }).click();
    await page.waitForFunction(() => document.querySelector('textarea')?.value === 'A detailed practical example.' && !document.querySelector('textarea')?.disabled);
  };
  if (recordFollowups) await recordFollowup();
  else await page.getByLabel(mode === 'TEXT' ? 'Your answer' : 'Answer transcript', { exact: true }).fill('A detailed practical example.');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await page.getByRole('button', { name: 'Evaluate answer' }).click();
  if (simulateEvaluationFailure) {
    await page.getByRole('button', { name: 'Retry AI step' }).click();
  }
  await page.getByRole('heading', { name: 'Score: 80/100' }).waitFor();
  assert.equal(aiGateway.evaluationCalls.length, simulateEvaluationFailure ? 2 : 1);
  assert.equal(aiGateway.evaluationCalls.at(-1).conversationTurns.length, 2);
  const saved = await InterviewSession.findOne({}).lean();
  assert.equal(saved.conversationEnabled, true);
  assert.equal(saved.items.filter((item) => item.evaluation).length, 1);
  if (mode !== 'TEXT') {
    assert.equal(aiGateway.transcriptionCalls.length, (simulateTranscriptionFailure || simulateUploadSaturation ? 2 : 1) + (recordFollowups ? 1 : 0));
    if (simulateTranscriptionFailure) assert.deepEqual(aiGateway.transcriptionCalls[0].buffer, aiGateway.transcriptionCalls[1].buffer);
    const reportResponse = await page.request.get(`${apiBase}/interviews/${saved._id}/report`);
    // The interview is still in progress; the saved turn is verified through the conversation record instead.
    assert.equal(reportResponse.status(), 409);
    assert.equal(aiGateway.evaluationCalls.at(-1).conversationTurns[0].candidateAnswer, 'A transcribed technical answer.');
    const conversation = await InterviewConversation.findOne({ interviewId: saved._id }).lean();
    assert.equal(conversation.turns[0].media.source, 'VOICE_TRANSCRIPT');
    if (muteMicrophone) assert.equal(conversation.turns[0].media.durationMs, null);
    else assert.ok(conversation.turns[0].media.durationMs > 0);
    if (simulateTranscriptionDiagnostics) {
      assert.equal(aiGateway.transcriptionCalls[0].includeDiagnostics, true);
      assert.equal(JSON.stringify(conversation).includes('whisper-logprob-review-v1'), false);
      assert.equal(JSON.stringify(aiGateway.evaluationCalls.at(-1)).includes('lowLikelihoodSegments'), false);
    }
    if (simulateQuietGap && !muteMicrophone) {
      assert.equal(conversation.turns[0].media.quietAnalysisConsent, true);
      assert.equal(conversation.turns[0].media.quietMetrics.version, 'quiet-energy-prototype-v1');
      assert.ok(conversation.turns[0].media.quietMetrics.gapCount > 0);
      assert.equal(JSON.stringify(aiGateway.evaluationCalls.at(-1)).includes('quietMetrics'), false);
    }
    if (simulateQuietGap && muteMicrophone) assert.equal(conversation.turns[0].media.quietMetrics ?? null, null);
    if (mode === 'VIDEO') {
      assert.equal(conversation.turns[0].media.videoAnalysisConsent, !followupCameraOnly);
      if (followupCameraOnly) assert.equal(conversation.turns[0].media.videoMetrics, null);
      else assert.ok(conversation.turns[0].media.videoMetrics);
    }
    if (recordFollowups) {
      assert.equal(conversation.turns[1].media.source, 'VOICE_TRANSCRIPT');
      assert.ok(conversation.turns[1].media.durationMs > 0);
      if (followupCameraOnly) {
        assert.equal(conversation.turns[1].media.videoAnalysisConsent, true);
        assert.ok(conversation.turns[1].media.videoMetrics);
        assert.equal(JSON.stringify(aiGateway.evaluationCalls.at(-1)).includes('videoMetrics'), false);
      } else assert.equal(conversation.turns[1].media.videoMetrics, null);
    } else assert.equal(conversation.turns[1].media, null);
  }
  if (fullSession) {
    for (let index = 1; index < 10; index += 1) {
      await page.getByRole('button', { name: 'Continue to next question' }).click();
      if (mode === 'TEXT') {
        await page.getByLabel('Your answer', { exact: true }).fill(`Practical response for question ${index + 1}, including implementation and testing.`);
      } else {
        if (mode === 'VIDEO') {
          const cameraConsent = page.getByRole('checkbox', { name: /analyze camera visibility/i });
          assert.equal(await cameraConsent.isChecked(), false);
          if (index % 2 === 0) await cameraConsent.check();
        }
        await page.getByRole('button', { name: mode === 'VIDEO' ? 'Start camera/microphone recording' : 'Start microphone recording' }).click();
        await page.waitForTimeout(mode === 'VIDEO' ? 4000 : 1000);
        await page.getByRole('button', { name: /stop and transcribe/i }).click();
        await page.waitForFunction(() => document.querySelector('textarea')?.value === 'A transcribed technical answer.' && !document.querySelector('textarea')?.disabled);
      }
      await page.getByRole('button', { name: 'Send answer' }).click();
      await page.getByText('Can you give a specific example?', { exact: false }).waitFor();
      if (recordFollowups) await recordFollowup();
      else await page.getByLabel(mode === 'TEXT' ? 'Your answer' : 'Answer transcript', { exact: true }).fill('A detailed practical example.');
      await page.getByRole('button', { name: 'Send answer' }).click();
      await page.getByRole('button', { name: 'Evaluate answer' }).click();
      await page.getByRole('heading', { name: 'Score: 80/100' }).waitFor();
    }
    assert.equal(aiGateway.evaluationCalls.length, 10);
    if (mode !== 'TEXT') assert.equal(aiGateway.transcriptionCalls.length, recordFollowups ? 20 : 10);
    const completed = await InterviewSession.findOne({}).lean();
    assert.equal(completed.items.filter((item) => item.evaluation).length, 10);
    const conversations = await InterviewConversation.find({ interviewId: completed._id }).lean();
    assert.equal(conversations.length, 10);
    assert.ok(conversations.every((conversation) => conversation.turns.length === 2));
    if (mode !== 'TEXT') assert.ok(conversations.every((conversation) => conversation.turns[0].media?.source === 'VOICE_TRANSCRIPT' && (recordFollowups ? conversation.turns[1].media?.source === 'VOICE_TRANSCRIPT' && conversation.turns[1].media.durationMs > 0 && conversation.turns[1].media.videoMetrics === null : conversation.turns[1].media === null)));
    if (mode === 'VIDEO') {
      const byQuestion = new Map(conversations.map((conversation) => [String(conversation.questionId), conversation]));
      for (const [index, item] of completed.items.entries()) {
        const media = byQuestion.get(String(item._id)).turns[0].media;
        assert.equal(media.videoAnalysisConsent === true, index % 2 === 0);
        if (index % 2 === 0) assert.ok(media.videoMetrics);
        else assert.equal(media.videoMetrics, null);
      }
    }
    await page.getByRole('button', { name: 'View final result' }).click();
  } else {
    await page.getByRole('button', { name: 'Continue to next question' }).click();
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'End interview' }).click();
  }
  await page.getByRole('heading', { name: 'Session result' }).waitFor();
  await page.locator('summary').filter({ hasText: 'Question 1:' }).click();
  await page.locator('details').filter({ hasText: 'Question 1:' }).getByText('A detailed practical example.', { exact: false }).waitFor();
  if (mode !== 'TEXT' && !muteMicrophone) {
    await page.getByText(/Voice: .* recorded · .* wpm · .* transcript words/).first().waitFor();
    await page.getByText(/Average recording: (?:under 1 sec|\d+ sec|\d+ min \d+ sec)/).waitFor();
  }
  if (simulateQuietGap && !muteMicrophone) await page.getByText(/Experimental low-energy estimate:/).first().waitFor();
  await checkPage('conversation result');
  if (mode !== 'TEXT') await checkDownload();
  if (mode === 'VIDEO') await page.getByRole('heading', { name: 'Camera practice summary' }).waitFor();
  const expectedTurns = (fullSession ? 20 : 2) + (simulateTurnRateLimit || lostResponse ? 1 : 0);
  assert.equal(streamRequests, legacyServer ? 0 : expectedTurns);
  assert.equal(jsonTurnRequests, legacyServer ? expectedTurns : 0);
  if (lostResponse) assert.equal(interviewerCalls, 2);
  console.log(JSON.stringify({ passed: true, browser: browserName, database: 'isolated', provider: 'simulated', devices: 'simulated', mode, fullSession, recordFollowups, followupCameraOnly, streamRequests, jsonTurnRequests, legacyServer, lostResponse, stalledSpeech, previewCamera, muteMicrophone, uploadBusyRecovery: simulateUploadSaturation, transcriptionRetry: simulateTranscriptionFailure, transcriptionDiagnostics: simulateTranscriptionDiagnostics, rateLimitRecovery: simulateTurnRateLimit, quietGap: simulateQuietGap, accessibility: checkAccessibility, refreshRecovery: true, singleEvaluationPerQuestion: true }));
  }
} finally {
  releaseSaturation?.();
  await browser?.close();
  await webServer?.close();
  if (apiServer) await new Promise((resolve) => apiServer.close(resolve));
  if (databaseStarted) await stopTestDatabase();
}
