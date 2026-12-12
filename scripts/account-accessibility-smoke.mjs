// Isolated synthetic account, database and AI; never connects to the saved demo or Groq.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { createApp } from '../apps/api/src/app.js';
import { createFakeAiGateway } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const origin = 'http://127.0.0.1:5186';
let databaseStarted = false;
let api;
let web;
let browser;
try {
  await startTestDatabase();
  databaseStarted = true;
  const ai = createFakeAiGateway();
  api = createApp({ aiGateway: ai, sessionSecret: 'isolated-account-accessibility-secret-value', webOrigin: origin }).listen(0, '127.0.0.1');
  await once(api, 'listening');
  const apiBase = `http://127.0.0.1:${api.address().port}/api/v1`;
  process.env.VITE_API_BASE_URL = apiBase;
  web = await createServer({ configFile: fileURLToPath(new URL('../apps/web/vite.config.js', import.meta.url)), root: fileURLToPath(new URL('../apps/web/', import.meta.url)), server: { host: '127.0.0.1', port: 5186, strictPort: true }, logLevel: 'error' });
  await web.listen();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 320, height: 800 } });
  const page = await context.newPage();
  const scans = [];
  let gradientContrast;
  const scan = async (label) => {
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']).analyze();
    const size = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
    scans.push({ label, violations: axe.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), incomplete: axe.incomplete.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), overflow: size.content > size.viewport });
  };
  await page.goto(`${origin}/auth`);
  await page.getByLabel('Email').waitFor();
  const enabledOpacities = await page.evaluate(() => ['button-primary', 'button-secondary', 'button-danger'].map((name) => {
    const button = document.createElement('button');
    button.className = name;
    button.disabled = true;
    document.body.append(button);
    const disabledOpacity = getComputedStyle(button).opacity;
    if (disabledOpacity === '1') throw new Error('Expected the disabled style to apply.');
    button.disabled = false;
    const opacity = getComputedStyle(button).opacity;
    button.remove();
    return opacity;
  }));
  assert.deepEqual(enabledOpacities, ['1', '1', '1'], 'An enabled button should not fade in from low contrast.');
  await scan('sign-in');
  // axe marks the gradient-backed introduction incomplete. Sample its rendered
  // background without text, then compare the real foreground colors against
  // every fourth interior pixel. This is a conservative browser-specific check.
  const intro = page.locator('section.bg-gradient-to-br');
  const foregrounds = await intro.evaluate((section) => [...section.children].map((child) => getComputedStyle(child).color));
  await intro.locator(':scope > *').evaluateAll((elements) => elements.forEach((element) => { element.style.visibility = 'hidden'; }));
  const backgroundPng = await intro.screenshot();
  await intro.locator(':scope > *').evaluateAll((elements) => elements.forEach((element) => { element.style.visibility = ''; }));
  gradientContrast = await page.evaluate(async ({ encoded, colors }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${encoded}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const channel = (value) => { const v = value / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const luminance = (r, g, b) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = colorCanvas.height = 1;
    const colorContext = colorCanvas.getContext('2d', { willReadFrequently: true });
    return colors.map((color) => {
      colorContext.clearRect(0, 0, 1, 1);
      colorContext.fillStyle = color;
      colorContext.fillRect(0, 0, 1, 1);
      const [r, g, b, alpha] = colorContext.getImageData(0, 0, 1, 1).data;
      if (alpha !== 255) throw new Error('Unexpected translucent text color.');
      const foreground = luminance(r, g, b);
      let minimum = Infinity;
      for (let y = 16; y < canvas.height - 16; y += 4) {
        for (let x = 16; x < canvas.width - 16; x += 4) {
          const i = (y * canvas.width + x) * 4;
          const background = luminance(pixels[i], pixels[i + 1], pixels[i + 2]);
          minimum = Math.min(minimum, (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05));
        }
      }
      return Number(minimum.toFixed(2));
    });
  }, { encoded: backgroundPng.toString('base64'), colors: foregrounds });
  assert.ok(gradientContrast[0] >= 4.5 && gradientContrast[1] >= 3 && gradientContrast[2] >= 4.5, 'Introductory gradient contrast was below its text-size threshold.');
  const register = page.getByRole('button', { name: 'Register' });
  await register.focus();
  await page.keyboard.press('Space');
  assert.equal(await register.getAttribute('aria-pressed'), 'true', 'Keyboard did not activate registration mode.');
  await page.getByLabel('Display name').waitFor();
  await scan('register');
  await page.evaluate(async (base) => {
    const response = await fetch(`${base}/auth/register`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'isolated-accessibility@example.invalid', password: 'SyntheticAccess123!', consentAccepted: true, consentVersion: 'test-v1' }) });
    if (!response.ok) throw new Error(`Synthetic account creation failed: ${response.status}`);
  }, apiBase);
  // Reload so the auth provider reads the newly created isolated session.
  for (const [path, label, heading] of [['/account', 'account', 'Your account'], ['/resume', 'resume-empty', 'No active resume'], ['/history', 'history-empty', 'No interviews yet']]) {
    await page.goto(`${origin}${path}`);
    await page.getByRole('heading', { name: heading }).waitFor();
    await scan(label);
  }
  await page.goto(`${origin}/resume`);
  await page.getByRole('heading', { name: 'No active resume' }).waitFor();
  const syntheticPdf = await PDFDocument.create();
  const syntheticPage = syntheticPdf.addPage();
  const font = await syntheticPdf.embedFont(StandardFonts.Helvetica);
  syntheticPage.drawText('Synthetic example resume\nSKILLS\nJavaScript Node.js\nPROJECTS\nCreated a test application.', { x: 40, y: 750, size: 14, font, lineHeight: 20 });
  await page.getByLabel('Resume file').setInputFiles({ name: 'synthetic-resume.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await syntheticPdf.save()) });
  await page.getByRole('button', { name: 'Upload resume' }).click();
  await page.getByRole('heading', { name: 'Review extracted information' }).waitFor();
  await scan('resume-review');
  await page.getByRole('button', { name: 'Save and confirm resume' }).click();
  await page.getByRole('button', { name: 'Save corrections' }).waitFor();
  await scan('resume-confirmed');
  await page.evaluate(async (base) => {
    const send = async (path, method, body) => {
      const response = await fetch(`${base}${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'isolated-accessibility' }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(`Synthetic interview setup failed: ${response.status}`);
      return (await response.json()).data;
    };
    await send('/me', 'PATCH', { selectedRoleId: 'backend-developer' });
    const created = await send('/interviews', 'POST', { roleId: 'backend-developer', useResume: false });
    await send(`/interviews/${created.session.id}/answers`, 'POST', { questionId: created.currentQuestion.id, answerText: 'An isolated example response.' });
    await send(`/interviews/${created.session.id}/complete`, 'POST', { endEarly: true });
  }, apiBase);
  await page.goto(`${origin}/history`);
  await page.getByRole('link', { name: /view result/i }).first().waitFor();
  await scan('history-with-interview');
  console.log(JSON.stringify({ isolatedDatabase: true, simulatedProvider: true, viewportWidth: 320, gradientContrast, scans }, null, 2));
  assert.deepEqual(scans.filter((item) => item.violations.length || item.overflow), [], 'Automated accessibility or reflow failures were found.');
} finally {
  await browser?.close();
  await web?.close();
  if (api) await new Promise((resolve) => api.close(resolve));
  if (databaseStarted) await stopTestDatabase();
}
