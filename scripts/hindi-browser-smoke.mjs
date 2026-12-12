// Isolated browser, simulated provider and temporary MongoDB. No saved interviews are used.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { createServer } from 'vite';
import { createApp } from '../apps/api/src/app.js';
import { createFakeAiGateway, defaultEvaluation, defaultQuestion } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const webOrigin = 'http://127.0.0.1:5187';
const pack = process.env.HINDI_SMOKE_PACK ?? 'TECHNICAL';
const mode = process.env.HINDI_SMOKE_MODE ?? 'TEXT';
const accessibility = process.env.HINDI_SMOKE_ACCESSIBILITY === '1';
const conversational = process.env.HINDI_SMOKE_CONVERSATION === '1';
if (!['TECHNICAL', 'BEHAVIORAL'].includes(pack)) throw new Error('Unsupported test pack.');
if (!['TEXT', 'VOICE'].includes(mode)) throw new Error('Unsupported test mode.');
if (conversational && mode !== 'TEXT') throw new Error('Conversational Hindi smoke currently uses typed answers.');
const questions = [
  'साझा स्थिति के लिए थ्रेड सुरक्षित संचालन कैसे बनाते हैं?', 'डेटाबेस लेनदेन में आंशिक विफलता को कैसे संभालते हैं?',
  'नेटवर्क समय सीमा समाप्त होने पर अनुरोध पुनः कब भेजेंगे?', 'कैश में पुराना रिकॉर्ड हटाने की रणनीति क्या होगी?',
  'कतार में दो बार आए संदेशों को सुरक्षित कैसे संभालेंगे?', 'सर्वर के लॉग में व्यक्तिगत जानकारी छिपाने का तरीका बताइए।',
  'एपीआई की गति मापने और रुकावट ढूंढने की योजना बनाइए।', 'बिना सेवा रोके डेटा संरचना बदलने का तरीका समझाइए।',
  'उपयोगकर्ता अनुमतियों की जाँच कहाँ और कैसे करेंगे?', 'अचानक बढ़े ट्रैफिक में संसाधनों का वितरण कैसे करेंगे?',
];
let databaseStarted = false;
let apiServer;
let webServer;
let browser;
try {
  await startTestDatabase();
  databaseStarted = true;
  const missing = () => ({ status: 'NOT_FOUND', evidenceQuote: null, improvement: 'इस भाग में अधिक विवरण दें।' });
  const aiGateway = createFakeAiGateway({
    questionFactory: (context) => ({ ...defaultQuestion(context), questionText: questions[context.position - 1] }),
    evaluationFactory: (context) => {
      const result = defaultEvaluation(context);
      result.dimensionEvidence = Object.fromEntries(Object.keys(result.dimensionEvidence).map((key) => [key, 'उत्तर में संबंधित विवरण दिया गया है।']));
      result.strengths = ['मुख्य विचार स्पष्ट है।']; result.missingOrIncorrectPoints = ['एक उदाहरण जोड़ें।']; result.improvementAdvice = ['निर्णय का कारण समझाएं।'];
      return result;
    },
    starEvaluationFactory: () => ({ questionRelevance: { status: 'NOT_CLEAR', explanation: 'प्रश्न से संबंध स्पष्ट करें।' }, situation: missing(), task: missing(), action: conversational ? { status: 'PRESENT', evidenceQuote: 'मैंने परिणाम की जाँच की।', improvement: 'अपने निर्णय का विवरण दें।' } : missing(), result: missing(), overallAdvice: ['एक उदाहरण विस्तार से बताएं।'] }),
    transcriptionFactory: () => 'मैं अपनी टीम के साथ मिलकर समस्या की जाँच करता हूँ।',
  });
  if (conversational) aiGateway.generateInterviewerTurn = async ({ previousTurns, language }) => {
    assert.equal(language, 'hi');
    return previousTurns.length === 0 ? { decision: 'ASK_FOLLOW_UP', interviewerText: 'क्या आप एक उदाहरण दे सकते हैं?' } : { decision: 'ACCEPT_AND_SCORE', interviewerText: null };
  };
  apiServer = createApp({ aiGateway, sessionSecret: 'isolated-hindi-browser-smoke-secret', webOrigin }).listen(0, '127.0.0.1');
  await once(apiServer, 'listening');
  const apiBase = `http://127.0.0.1:${apiServer.address().port}/api/v1`;
  process.env.VITE_API_BASE_URL = apiBase;
  webServer = await createServer({ configFile: fileURLToPath(new URL('../apps/web/vite.config.js', import.meta.url)), root: fileURLToPath(new URL('../apps/web/', import.meta.url)), server: { host: '127.0.0.1', port: 5187, strictPort: true }, logLevel: 'error' });
  await webServer.listen();
  browser = await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const context = await browser.newContext();
  const page = await context.newPage();
  let streamRequests = 0;
  page.on('request', (request) => { if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/conversation/turns/stream')) streamRequests += 1; });
  if (accessibility) await page.setViewportSize({ width: 320, height: 800 });
  const checkPage = async (label) => {
    if (!accessibility) return;
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']).analyze();
    assert.deepEqual(result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), [], `${label}: accessibility violations`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${label}: horizontal overflow at 320px`);
  };
  if (mode === 'VOICE') await page.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { cancel() {}, getVoices() { return []; }, speak() {} } });
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  });
  await page.goto(webOrigin);
  await page.evaluate(async (base) => {
    const request = async (path, method, body) => {
      const response = await fetch(`${base}${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(`Setup failed: ${response.status}`);
    };
    await request('/auth/register', 'POST', { email: 'hindi-browser@example.com', password: 'HindiBrowserSmoke123!', consentAccepted: true, consentVersion: 'test-v1' });
    await request('/me', 'PATCH', { selectedRoleId: 'backend-developer' });
  }, apiBase);
  await page.goto(`${webOrigin}/interviews/new`);
  await page.getByLabel('Interview language').selectOption('hi');
  if (conversational) await page.getByLabel('Enable conversational follow-ups').check();
  if (pack === 'BEHAVIORAL') await page.getByLabel('Interview rounds').selectOption('BEHAVIORAL');
  if (mode === 'VOICE') {
    await page.getByRole('radio', { name: /Voice interview/ }).check();
    await page.getByLabel('Allow microphone for this session').check();
  }
  await page.getByRole('button', { name: 'Start 10-question interview' }).click();
  for (let index = 1; index <= 10; index += 1) {
    if (index > 1) await page.getByRole('button', { name: 'Continue to next question' }).click();
    if (index === 1) {
      const question = page.locator('h2[lang="hi"]').first();
      await question.waitFor();
      assert.equal(await question.getAttribute('lang'), 'hi');
      assert.match(await question.innerText(), /[\u0900-\u097F]/);
      assert.equal(await page.getByLabel(conversational ? 'Your answer' : mode === 'VOICE' ? 'Answer transcript' : 'Your written answer', { exact: true }).getAttribute('lang'), 'hi');
      await checkPage('Hindi question');
    }
    if (mode === 'VOICE' && index === 1) {
      await page.getByRole('button', { name: 'Play question' }).click();
      await page.getByText(/Hindi browser voice is unavailable/).waitFor();
      await page.getByRole('button', { name: 'Start microphone recording' }).click();
      await page.waitForTimeout(1000);
      await page.getByRole('button', { name: 'Stop and transcribe' }).click();
      await page.waitForFunction(() => document.querySelector('textarea')?.value.includes('अपनी टीम'));
      await page.waitForFunction(() => !document.querySelector('textarea')?.disabled);
    } else {
      await page.getByLabel(conversational ? 'Your answer' : mode === 'VOICE' ? 'Answer transcript' : 'Your written answer', { exact: true }).fill('मैं अपनी टीम के साथ मिलकर समस्या की जाँच करता हूँ।');
    }
    if (conversational) {
      await page.getByRole('button', { name: 'Send answer' }).click();
      const followUp = page.getByText('क्या आप एक उदाहरण दे सकते हैं?', { exact: true });
      await followUp.waitFor();
      assert.equal(await followUp.getAttribute('lang'), 'hi');
      await page.getByLabel('Your answer', { exact: true }).fill('मैंने परिणाम की जाँच की।');
      await page.getByRole('button', { name: 'Send answer' }).click();
      await page.getByRole('button', { name: 'Evaluate answer' }).click();
    } else await page.getByRole('button', { name: 'Submit answer' }).click();
    await page.getByRole('heading', { name: pack === 'BEHAVIORAL' ? 'Your STAR feedback' : 'Score: 80/100' }).waitFor();
    if (index === 1) {
      // Hindi generated text is marked separately from English interface labels.
      if (pack === 'BEHAVIORAL') assert.equal(await page.getByText('इस भाग में अधिक विवरण दें।').first().getAttribute('lang'), 'hi');
      else assert.equal(await page.getByText('मुख्य विचार स्पष्ट है।').getAttribute('lang'), 'hi');
      await checkPage('Hindi feedback');
    }
  }
  await page.getByRole('button', { name: 'View final result' }).click();
  await page.getByText(/Hindi interview results are kept separate/).waitFor();
  await page.locator('summary').filter({ hasText: 'Question 1:' }).click();
  assert.equal(await page.locator('summary').filter({ hasText: 'Question 1:' }).locator('span[lang="hi"]').count(), 1);
  await checkPage('Hindi report');
  if (mode === 'VOICE') {
    assert.equal(aiGateway.transcriptionCalls.length, 1);
    assert.equal(aiGateway.transcriptionCalls[0].language, 'hi');
    assert.equal(aiGateway.speechCalls.length, 0);
    const result = await page.request.get(`${apiBase}${new URL(page.url()).pathname.replace('/results', '/report')}`);
    const report = (await result.json()).data.report;
    assert.equal(report.items[0].voiceMetrics.fillerCount, null);
  }
  const dashboard = await page.request.get(`${apiBase}/dashboard?roleId=backend-developer`);
  assert.equal((await dashboard.json()).data.performanceTrend.length, 0);
  const hindiDashboard = await page.request.get(`${apiBase}/dashboard?roleId=backend-developer&language=hi`);
  assert.equal((await hindiDashboard.json()).data.performanceTrend.length, pack === 'TECHNICAL' ? 1 : 0);
  await page.getByRole('link', { name: 'Return to dashboard' }).click();
  await page.getByLabel('Interview language').selectOption('hi');
  await page.getByText(/technical scores from different languages are not combined/i).waitFor();
  assert.equal(pack === 'TECHNICAL' ? aiGateway.evaluationCalls.length : aiGateway.starEvaluationCalls.length, 10);
  if (conversational) {
    assert.equal(streamRequests, 20);
    if (pack === 'BEHAVIORAL') assert.ok(aiGateway.starEvaluationCalls.every((call) => call.answerText.includes('मैंने परिणाम की जाँच की।')));
    else assert.ok(aiGateway.evaluationCalls.every((call) => call.conversationTurns.length === 2));
  }
  console.log(JSON.stringify({ passed: true, database: 'isolated', provider: 'simulated', language: 'hi', pack, mode, conversational, streamRequests, accessibility }));
} finally {
  await browser?.close();
  await webServer?.close();
  if (apiServer) await new Promise((resolve) => apiServer.close(resolve));
  if (databaseStarted) await stopTestDatabase();
}
