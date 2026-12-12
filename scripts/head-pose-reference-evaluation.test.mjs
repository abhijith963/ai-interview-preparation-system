import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

test('real local worker reports an empty synthetic image as unavailable', { timeout: 90000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'head-pose-evaluation-'));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 320, height: 320 } });
    const blackPng = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 320;
      const context = canvas.getContext('2d');
      context.fillStyle = '#000';
      context.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await writeFile(join(directory, 'black.png'), Buffer.from(blackPng, 'base64'));
    await browser.close();
    browser = undefined;
    await writeFile(join(directory, 'manifest.json'), JSON.stringify({ source: 'synthetic black frame', images: [{ path: 'black.png', label: 'turned' }] }));
    const { stdout } = await promisify(execFile)(process.execPath, ['scripts/head-pose-reference-evaluation.mjs', join(directory, 'manifest.json')], { timeout: 75000 });
    const result = JSON.parse(stdout);
    assert.equal(result.images, 1);
    assert.deepEqual(result.results.turned, { turned: 0, notTurned: 0, unavailable: 1 });
    assert.ok(!stdout.includes(directory));
  } finally {
    await browser?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
