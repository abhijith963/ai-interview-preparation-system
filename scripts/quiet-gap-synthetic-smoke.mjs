// Probe only: public synthetic Hindi TTS from Gnani AI, processed in memory.
// Source: https://github.com/gnani-ai/text-to-speech/tree/d7fc2c14b81b59f71b078ea4cd36a42ce674f2a4
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { estimateQuietGaps } from '../apps/web/src/features/interview-media/quiet-gap-observations.js';

const url = 'https://raw.githubusercontent.com/gnani-ai/text-to-speech/d7fc2c14b81b59f71b078ea4cd36a42ce674f2a4/samples/hi-in-f.wav';
const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
if (!response.ok) throw new Error(`Public synthetic sample unavailable: ${response.status}`);
const wav = Buffer.from(await response.arrayBuffer());
assert.equal(createHash('sha256').update(wav).digest('hex'), '3e9cbd53d1f6eab5eb472ba6c83418b8dc9b92bf15bcae83ab34beb880312c17');
const ffmpeg = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'], { stdio: ['pipe', 'pipe', 'pipe'] });
const chunks = [];
ffmpeg.stdout.on('data', (chunk) => chunks.push(chunk));
ffmpeg.stdin.end(wav);
const [status] = await once(ffmpeg, 'close');
if (status !== 0) throw new Error(`Synthetic sample decoding failed (${status}).`);
const bytes = Buffer.concat(chunks);
assert.ok(bytes.length > 0 && bytes.length < 2_000_000 && bytes.length % 4 === 0);
const source = new Float32Array(bytes.length / 4);
for (let index = 0; index < source.length; index += 1) source[index] = bytes.readFloatLE(index * 4);
const center = Math.floor(source.length / 2);
const evaluate = (silenceSamples, noiseAmplitude = 0) => {
  const samples = new Float32Array(source.length + silenceSamples);
  samples.set(source.subarray(0, center));
  samples.set(source.subarray(center), center + silenceSamples);
  for (let index = 0; index < samples.length; index += 1) samples[index] = Math.max(-1, Math.min(1, samples[index] + noiseAmplitude * Math.sin(index * 2 * Math.PI * 1370 / 16000)));
  return estimateQuietGaps({ channels: [samples], sampleRate: 16000 });
};
const baseline = evaluate(0);
const inserted = evaluate(16000);
assert.ok(baseline && inserted);
assert.equal(inserted.gapCount, 1);
assert.ok(inserted.quietMs - baseline.quietMs >= 800 && inserted.quietMs - baseline.quietMs <= 1300);
console.log(JSON.stringify({ passed: true, sample: 'public synthetic Hindi speech', baseline, insertedOneSecond: inserted, lowBackground: evaluate(16000, 0.005), louderBackground: evaluate(16000, 0.05), claim: 'exploratory only; no real-user, noise or fairness validation' }));
