// Research-only local comparison, not shipped in the app or a validated pause metric.
// Pass the root of an isolated @ricky0123/vad-web@0.0.31 installation as argv[2].
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { estimateQuietGaps } from '../apps/web/src/features/interview-media/quiet-gap-observations.js';

if (process.argv.length !== 3) throw new Error('Pass an isolated installation directory.');
const root = resolve(process.argv[2]);
const require = createRequire(`${root}/package.json`);
const ort = require('onnxruntime-web');
const { Silero } = require(`${root}/node_modules/@ricky0123/vad-web/dist/models/silero.js`);
const modelBytes = await readFile(`${root}/node_modules/@ricky0123/vad-web/dist/silero_vad_v5.onnx`);
assert.equal(createHash('sha256').update(modelBytes).digest('hex'), '2623a2953f6ff3d2c1e61740c6cdb7168133479b267dfef114a4a3cc5bdd788f');
ort.env.wasm.numThreads = 1;
const model = await Silero.new(ort, async () => modelBytes.buffer.slice(modelBytes.byteOffset, modelBytes.byteOffset + modelBytes.byteLength));

const loadSample = async (name, expectedHash) => {
  const response = await fetch(`https://download.pytorch.org/torchaudio/tutorial-assets/${name}`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Public sample unavailable: ${response.status}`);
  const wav = Buffer.from(await response.arrayBuffer());
  assert.ok(wav.length > 0 && wav.length < 2_000_000);
  assert.equal(createHash('sha256').update(wav).digest('hex'), expectedHash);
  const decoder = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'], { stdio: ['pipe', 'pipe', 'pipe'] });
  const chunks = [];
  decoder.stdout.on('data', (chunk) => chunks.push(chunk));
  decoder.stderr.resume();
  decoder.stdin.end(wav);
  const [status] = await once(decoder, 'close');
  assert.equal(status, 0);
  const bytes = Buffer.concat(chunks);
  assert.ok(bytes.length > 0 && bytes.length < 2_000_000 && bytes.length % 4 === 0);
  const samples = new Float32Array(bytes.length / 4);
  for (let i = 0; i < samples.length; i += 1) samples[i] = bytes.readFloatLE(i * 4);
  return samples;
};

try {
  const source = await loadSample('Lab41-SRI-VOiCES-src-sp0307-ch127535-sg0042.wav', 'c65fcd726d6b08c82c1e5dc7558f863cd8d483e3ed2f4a7bcf271dc1865ada14');
  const noise = await loadSample('Lab41-SRI-VOiCES-rm1-babb-mc01-stu-clo.wav', 'ea4bf547280c5f950c853682bfd52bf9ff3ab7c3b4c075e687dff59f9e459243');
  const rms = (samples) => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
  const at = Math.floor(source.length / 2);
  const inserted = new Float32Array(source.length + 16000);
  inserted.set(source.subarray(0, at));
  inserted.set(source.subarray(at), at + 16000);
  const infer = async (samples) => {
    model.reset_state();
    const states = [];
    for (let offset = 0; offset < samples.length; offset += 512) {
      const frame = new Float32Array(512);
      frame.set(samples.subarray(offset, offset + 512));
      states.push((await model.process(frame)).isSpeech >= 0.5);
    }
    const first = states.indexOf(true);
    const last = states.lastIndexOf(true);
    const internalNonspeechMs = first >= 0 && last > first ? states.slice(first, last + 1).filter((state) => !state).length * 32 : null;
    return { states, internalNonspeechMs };
  };
  const cases = [];
  for (const snrDb of [null, 30, 20, 10, 0]) {
    const scale = snrDb === null ? 0 : rms(source) / (rms(noise) * 10 ** (snrDb / 20));
    const mix = (speech) => Float32Array.from(speech, (sample, index) => Math.max(-1, Math.min(1, sample + noise[index % noise.length] * scale)));
    const clean = mix(source);
    const gap = mix(inserted);
    const before = await infer(clean);
    const after = await infer(gap);
    const middle = after.states.slice(Math.ceil((at + 3200) / 512), Math.floor((at + 12800) / 512));
    const oldBefore = estimateQuietGaps({ channels: [clean], sampleRate: 16000 });
    const oldAfter = estimateQuietGaps({ channels: [gap], sampleRate: 16000 });
    cases.push({ snrDb, modelInternalNonspeechChangeMs: before.internalNonspeechMs === null || after.internalNonspeechMs === null ? null : after.internalNonspeechMs - before.internalNonspeechMs, modelGapMiddleNonspeechFraction: middle.filter((value) => !value).length / middle.length, energyQuietChangeMs: oldBefore && oldAfter ? oldAfter.quietMs - oldBefore.quietMs : null });
  }
  console.log(JSON.stringify({ model: 'Silero v5, 0.5 speech threshold, 32 ms frames', sample: 'one PyTorch VOiCES human read-speech clip with added babble', insertedSilenceMs: 1000, cases, limitation: 'Exploratory synthetic insertion; not annotated natural pauses, diverse-speaker, device, or fairness validation.' }, null, 2));
} finally {
  await model.release();
}
