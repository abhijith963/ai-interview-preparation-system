// Isolated keyboard-only journey: synthetic account, temporary database and fake AI.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { createApp } from '../apps/api/src/app.js';
import { createFakeAiGateway } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { startTestDatabase, stopTestDatabase } from '../apps/api/test/helpers/test-database.js';

const origin = 'http://127.0.0.1:5187';
let databaseStarted = false;
let api;
let web;
let browser;
try {
  await startTestDatabase();
  databaseStarted = true;
  const ai = createFakeAiGateway();
  api = createApp({ aiGateway: ai, sessionSecret: 'isolated-keyboard-journey-secret-value', webOrigin: origin }).listen(0, '127.0.0.1');
  await once(api, 'listening');
  process.env.VITE_API_BASE_URL = `http://127.0.0.1:${api.address().port}/api/v1`;
  web = await createServer({ configFile: fileURLToPath(new URL('../apps/web/vite.config.js', import.meta.url)), root: fileURLToPath(new URL('../apps/web/', import.meta.url)), server: { host: '127.0.0.1', port: 5187, strictPort: true }, logLevel: 'error' });
  await web.listen();
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
  // Reach controls by Tab rather than programmatically assigning focus or clicking.
  const tabTo = async (target, name) => {
    await target.waitFor({ state: 'visible' });
    for (let step = 0; step < 80; step += 1) {
      if (await target.evaluate((element) => element === document.activeElement)) return;
      await page.keyboard.press('Tab');
    }
    throw new Error(`Keyboard could not reach ${name}`);
  };
  const activate = async (target, name, key = 'Enter') => { await tabTo(target, name); await page.keyboard.press(key); };
  const typeInto = async (target, name, value) => { await tabTo(target, name); await page.keyboard.insertText(value); };
  await page.goto(`${origin}/auth`);
  await activate(page.getByRole('button', { name: 'Register', exact: true }), 'Register', 'Space');
  await typeInto(page.getByLabel('Display name'), 'display name', 'Keyboard Test');
  await typeInto(page.getByLabel('Email'), 'email', 'keyboard-journey@example.invalid');
  await typeInto(page.getByLabel('Password'), 'password', 'SyntheticPassword123!');
  await activate(page.getByRole('checkbox', { name: /I consent to storing/ }), 'consent', 'Space');
  await activate(page.getByRole('button', { name: 'Create account' }), 'Create account');
  await activate(page.getByRole('link', { name: 'Start interview', exact: true }), 'Start interview');
  const targetRole = page.getByRole('radio', { name: /Backend Developer/ });
  await tabTo(page.locator('input[name="roleId"]').first(), 'role choices');
  for (let step = 0; step < 4 && !(await targetRole.isChecked()); step += 1) await page.keyboard.press('ArrowDown');
  assert.equal(await targetRole.isChecked(), true, 'Keyboard could not select the backend role.');
  await activate(page.getByRole('button', { name: 'Start 10-question interview' }), 'start practice');
  await typeInto(page.getByLabel('Your written answer'), 'written answer', 'I validate inputs, handle errors consistently, and test the API at its boundaries.');
  await activate(page.getByRole('button', { name: 'Submit answer' }), 'Submit answer');
  await activate(page.getByRole('button', { name: 'Continue to next question' }), 'Continue to next question');
  page.once('dialog', (dialog) => dialog.accept());
  await activate(page.getByRole('button', { name: 'End interview' }), 'End interview');
  await page.getByRole('heading', { name: 'Session result' }).waitFor();
  await activate(page.getByRole('link', { name: 'History', exact: true }), 'History');
  await activate(page.getByRole('link', { name: 'View result' }).first(), 'View result');
  await page.getByRole('heading', { name: 'Session result' }).waitFor();
  assert.equal(ai.evaluationCalls.length, 1);
  console.log(JSON.stringify({ passed: true, database: 'isolated', provider: 'simulated', viewport: 320, input: 'keyboard, with automated confirmation dialog acceptance', scope: 'registration, one evaluated text answer, early result, history and reopening result' }));
} finally {
  await browser?.close();
  await web?.close();
  if (api) await new Promise((resolve) => api.close(resolve));
  if (databaseStarted) await stopTestDatabase();
}
