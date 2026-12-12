// Exploratory probe using PyTorch's public VOiCES tutorial sample, in memory only.
// This is not a reference-labelled pause dataset or a real-device validation.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { estimateQuietGaps } from '../apps/web/src/features/interview-media/quiet-gap-observations.js';

const loadSample = async (name, expectedHash) => {
  const url = `https://download.pytorch.org/torchaudio/tutorial-assets/${name}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Public sample unavailable: ${response.status}`);
  const wav = Buffer.from(await response.arrayBuffer());
  assert.ok(wav.length > 0 && wav.length < 2_000_000);
  const hash = createHash('sha256').update(wav).digest('hex');
  assert.equal(hash, expectedHash);
  const ffmpeg = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'], { stdio: ['pipe', 'pipe', 'pipe'] });
  const chunks = [];
  ffmpeg.stdout.on('data', (chunk) => chunks.push(chunk));
  ffmpeg.stderr.resume();
  ffmpeg.stdin.end(wav);
  const [status] = await once(ffmpeg, 'close');
  assert.equal(status, 0);
  const bytes = Buffer.concat(chunks);
  assert.ok(bytes.length > 0 && bytes.length < 2_000_000 && bytes.length % 4 === 0);
  const samples = new Float32Array(bytes.length / 4);
  for (let index = 0; index < samples.length; index += 1) samples[index] = bytes.readFloatLE(index * 4);
  return samples;
};
const source = await loadSample('Lab41-SRI-VOiCES-src-sp0307-ch127535-sg0042.wav', 'c65fcd726d6b08c82c1e5dc7558f863cd8d483e3ed2f4a7bcf271dc1865ada14');
const noise = await loadSample('Lab41-SRI-VOiCES-rm1-babb-mc01-stu-clo.wav', 'ea4bf547280c5f950c853682bfd52bf9ff3ab7c3b4c075e687dff59f9e459243');
const baseline = estimateQuietGaps({ channels: [source], sampleRate: 16000 });
const cases = [];
for (const fraction of [0.25, 0.5, 0.75]) {
  const at = Math.floor(source.length * fraction);
  const withGap = new Float32Array(source.length + 16000);
  withGap.set(source.subarray(0, at));
  withGap.set(source.subarray(at), at + 16000);
  const observed = estimateQuietGaps({ channels: [withGap], sampleRate: 16000 });
  cases.push({ insertedAtFraction: fraction, observed, changeMs: baseline && observed ? observed.quietMs - baseline.quietMs : null });
}
const rms = (samples) => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
const at = Math.floor(source.length / 2);
const withGap = new Float32Array(source.length + 16000);
withGap.set(source.subarray(0, at));
withGap.set(source.subarray(at), at + 16000);
const noiseRms = rms(noise);
assert.ok(noiseRms > 0);
const noiseCases = [30, 20, 10, 0].map((snrDb) => {
  const scale = rms(source) / (noiseRms * 10 ** (snrDb / 20));
  const mix = (speech) => Float32Array.from(speech, (sample, index) => Math.max(-1, Math.min(1, sample + noise[index % noise.length] * scale)));
  const withoutGap = estimateQuietGaps({ channels: [mix(source)], sampleRate: 16000 });
  const withInsertedGap = estimateQuietGaps({ channels: [mix(withGap)], sampleRate: 16000 });
  return { snrDb, withoutGap, withInsertedGap, changeMs: withoutGap && withInsertedGap ? withInsertedGap.quietMs - withoutGap.quietMs : null };
});
console.log(JSON.stringify({ sample: 'PyTorch VOiCES human read-speech and babble tutorial samples', baseline, insertedSilenceMs: 1000, cases, noiseCases, limitation: 'Exploratory; inserted silence has no human pause labels, diverse speakers or real-device validation.' }));
