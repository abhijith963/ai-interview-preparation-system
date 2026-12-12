import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyVideoAssets } from './verify-video-assets.mjs';

test('bundled models and runtime match the documented pinned assets', async () => {
  assert.deepEqual(await verifyVideoAssets(), { version: '0.10.21', models: 2, runtimeFiles: 4 });
});

test('rejects an altered model hash without changing files', async () => {
  await assert.rejects(verifyVideoAssets({ models: { 'face_landmarker.task': '0'.repeat(64) } }), /Video model integrity check failed: face_landmarker\.task/);
});

test('rejects an altered license or notice hash without changing files', async () => {
  for (const name of ['APACHE-2.0.txt', 'THIRD_PARTY_VIDEO_ASSETS.md']) {
    await assert.rejects(verifyVideoAssets({ notices: { [name]: '0'.repeat(64) } }), new RegExp(`Video asset notice integrity check failed: ${name.replace('.', '\\.')}`));
  }
});

test('rejects a missing asset directory', async () => {
  await assert.rejects(verifyVideoAssets({ publicRoot: '/nonexistent-interview-video-assets' }), { code: 'ENOENT' });
});
