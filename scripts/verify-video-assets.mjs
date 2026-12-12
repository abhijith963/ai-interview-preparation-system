// Integrity and runtime-compatibility check; this is not a license audit or
// evidence of model accuracy. Reads only the local dependency and public assets.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const packageDirectory = dirname(fileURLToPath(import.meta.resolve('@mediapipe/tasks-vision')));
const expectedModels = Object.freeze({
  'face_landmarker.task': '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
  'pose_landmarker_lite.task': '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
});
const expectedNotices = Object.freeze({
  'APACHE-2.0.txt': 'c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4',
  'THIRD_PARTY_VIDEO_ASSETS.md': '5d97bf746866b098ca2e2bf364237b7f7751e9d2b616ed4cb6aaed53a58f4cfe',
});
const runtimeFiles = Object.freeze(['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_nosimd_internal.js', 'vision_wasm_nosimd_internal.wasm']);

const sha256 = async (file) => {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
};

export async function verifyVideoAssets({ models = expectedModels, notices = expectedNotices, publicRoot = join(root, 'apps/web/public'), runtimeRoot = packageDirectory } = {}) {
  const metadata = JSON.parse(await readFile(join(runtimeRoot, 'package.json'), 'utf8'));
  if (metadata.version !== '0.10.21') throw new Error('MediaPipe package version differs from the pinned video runtime.');
  for (const [name, expected] of Object.entries(models)) {
    if (await sha256(join(publicRoot, 'vision-models', name)) !== expected) throw new Error(`Video model integrity check failed: ${name}.`);
  }
  for (const name of runtimeFiles) {
    const [installed, bundled] = await Promise.all([sha256(join(runtimeRoot, 'wasm', name)), sha256(join(publicRoot, 'vision-wasm', name))]);
    if (installed !== bundled) throw new Error(`Bundled video runtime does not match the installed package: ${name}.`);
  }
  for (const [name, expected] of Object.entries(notices)) {
    if (await sha256(join(publicRoot, name)) !== expected) throw new Error(`Video asset notice integrity check failed: ${name}.`);
  }
  return { version: metadata.version, models: Object.keys(models).length, runtimeFiles: runtimeFiles.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const built = process.argv.includes('--built');
    const result = await verifyVideoAssets(built ? { publicRoot: join(root, 'apps/web/dist') } : {});
    console.log(`${built ? 'Built' : 'Source'} video assets verified: MediaPipe ${result.version}, ${result.models} model bundles and ${result.runtimeFiles} matching runtime files.`);
  } catch (error) {
    console.error(`Video asset verification failed: ${error.message}`);
    process.exitCode = 1;
  }
}
