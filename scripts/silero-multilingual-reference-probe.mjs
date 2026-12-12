// Exploratory agreement with automatically generated reference labels, not ground truth.
// Requires an isolated @ricky0123/vad-web@0.0.31 installation supplied as argv[2].
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

if (process.argv.length !== 3) throw new Error('Pass an isolated installation directory.');
const root = resolve(process.argv[2]);
const require = createRequire(`${root}/package.json`);
const ort = require('onnxruntime-web');
const { Silero } = require(`${root}/node_modules/@ricky0123/vad-web/dist/models/silero.js`);
const modelBytes = await readFile(`${root}/node_modules/@ricky0123/vad-web/dist/silero_vad_v5.onnx`);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
assert.equal(hash(modelBytes), '2623a2953f6ff3d2c1e61740c6cdb7168133479b267dfef114a4a3cc5bdd788f');
ort.env.wasm.numThreads = 1;
const model = await Silero.new(ort, async () => modelBytes.buffer.slice(modelBytes.byteOffset, modelBytes.byteOffset + modelBytes.byteLength));
const base = 'https://huggingface.co/datasets/Aakash22134/hi-en-noisy-vad-benchmark/resolve/e582718487a180963e48e5d6d7e0723dd157c0c3/test/';
const getBytes = async (url, limit) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Reference sample unavailable: ${response.status}`);
  const length = Number(response.headers.get('content-length'));
  if (Number.isFinite(length) && length > limit) throw new Error('Reference response is too large.');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > limit) throw new Error('Reference response is too large.');
  return bytes;
};
const decode = async (wav, expectedSamples) => {
  const decoder = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'], { stdio: ['pipe', 'pipe', 'pipe'] });
  const chunks = [];
  decoder.stdout.on('data', (chunk) => chunks.push(chunk));
  decoder.stderr.resume();
  decoder.stdin.end(wav);
  const [status] = await once(decoder, 'close');
  assert.equal(status, 0);
  const bytes = Buffer.concat(chunks);
  assert.ok(Number.isSafeInteger(expectedSamples) && expectedSamples > 0 && expectedSamples <= 480000);
  assert.equal(bytes.length, expectedSamples * 4);
  const samples = new Float32Array(expectedSamples);
  for (let i = 0; i < samples.length; i += 1) samples[i] = bytes.readFloatLE(i * 4);
  return samples;
};

try {
  const metadata = await getBytes(`${base}metadata.jsonl`, 1_000_000);
  assert.equal(hash(metadata), 'bbc8e12c1e2a0e3fcc11a8d923c578e145ca804064d770a6c48cb998320faef8');
  const cases = metadata.toString('utf8').trim().split('\n').map(JSON.parse).filter((entry) =>
    entry.noise_type === 'clean' || (entry.noise_type === 'babble' && [0, 20].includes(entry.target_snr_db)));
  assert.equal(cases.length, 18);
  const totals = {};
  for (const entry of cases) {
    assert.ok(/^audio\/[a-z0-9_]+\.wav$/.test(entry.file_name));
    const audio = await getBytes(`${base}${entry.file_name}`, 1_000_000);
    assert.equal(hash(audio), entry.audio_sha256);
    assert.equal(entry.label_method, 'clean-relative-energy-v1');
    const samples = await decode(audio, entry.num_samples);
    const group = `${entry.language}:${entry.noise_type === 'clean' ? 'clean' : `babble-${entry.target_snr_db}dB`}`;
    const count = totals[group] ??= { clips: 0, referenceSpeechPredictedSpeech: 0, referenceSpeechPredictedNonspeech: 0, referenceNonspeechPredictedSpeech: 0, referenceNonspeechPredictedNonspeech: 0 };
    count.clips += 1;
    model.reset_state();
    for (let offset = 0; offset < samples.length; offset += 512) {
      const frame = new Float32Array(512);
      frame.set(samples.subarray(offset, offset + 512));
      const modelSpeech = (await model.process(frame)).isSpeech >= 0.5;
      const midpointMs = (offset + Math.min(256, (samples.length - offset) / 2)) / 16;
      const referenceSpeech = entry.speech_intervals_ms.some(([start, end]) => midpointMs >= start && midpointMs < end);
      if (referenceSpeech && modelSpeech) count.referenceSpeechPredictedSpeech += 1;
      else if (referenceSpeech) count.referenceSpeechPredictedNonspeech += 1;
      else if (modelSpeech) count.referenceNonspeechPredictedSpeech += 1;
      else count.referenceNonspeechPredictedNonspeech += 1;
    }
  }
  console.log(JSON.stringify({ cases: cases.length, frameMs: 32, threshold: 0.5, totals, limitation: 'Reference labels are automatically generated from clean audio energy, not human ground truth; six source recordings, synthetic noise and repeated variants do not establish pause accuracy, fairness, or device performance.' }, null, 2));
} finally {
  await model.release();
}
