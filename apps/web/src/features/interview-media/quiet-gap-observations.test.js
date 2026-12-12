import { describe, expect, it } from 'vitest';
import { estimateQuietGaps } from './quiet-gap-observations.js';

const rate = 8000;
const signal = (...segments) => {
  const samples = new Float32Array(segments.reduce((sum, [seconds]) => sum + seconds * rate, 0));
  let offset = 0;
  for (const [seconds, level] of segments) {
    samples.fill(level, offset, offset + seconds * rate);
    offset += seconds * rate;
  }
  return samples;
};

describe('experimental low-energy gaps', () => {
  it('counts a long internal low-energy region and excludes leading and trailing silence', () => {
    const samples = signal([1, 0], [1, 0.2], [1, 0], [1, 0.2], [1, 0]);
    expect(estimateQuietGaps({ channels: [samples], sampleRate: rate })).toEqual({ version: 'quiet-energy-prototype-v1', analyzedMs: 3000, quietMs: 1000, quietRatio: 0.333, gapCount: 1 });
  });

  it('does not count short low-energy gaps and handles stereo', () => {
    const samples = signal([1, 0.2], [0.2, 0], [1, 0.2], [1, 0]);
    const result = estimateQuietGaps({ channels: [samples, samples], sampleRate: rate });
    expect(result.quietMs).toBe(0);
    expect(result.quietRatio).toBe(0);
    expect(result.gapCount).toBe(0);
  });

  it('detects a known low-energy interval in a synthetic alternating waveform', () => {
    const samples = signal([1, 0], [1, 0.2], [0.6, 0], [1, 0.2], [1, 0]);
    for (let index = 0; index < samples.length; index += 1) samples[index] *= Math.sin(2 * Math.PI * 440 * index / rate);
    const result = estimateQuietGaps({ channels: [samples], sampleRate: rate });
    expect(result.gapCount).toBe(1);
    expect(result.quietMs).toBe(600);
    expect(result.analyzedMs).toBe(2600);
    expect(result.quietRatio).toBeCloseTo(0.231, 3);
  });

  it('does not let brief loud clicks classify quieter speech-like sound as silence', () => {
    const samples = signal([1, 0.05], [1, 0], [1, 0.05], [1, 0]);
    samples.fill(0.9, rate * 0.25, rate * 0.27);
    samples.fill(0.9, rate * 2.75, rate * 2.77);
    const result = estimateQuietGaps({ channels: [samples], sampleRate: rate });
    expect(result.quietMs).toBe(1000);
    expect(result.analyzedMs).toBe(3000);
  });

  it('does not create a quiet-gap estimate from isolated clicks and silence', () => {
    const samples = signal([4, 0]);
    samples.fill(0.9, rate * 0.25, rate * 0.27);
    samples.fill(0.9, rate * 2.75, rate * 2.77);
    expect(estimateQuietGaps({ channels: [samples], sampleRate: rate })).toBeNull();
  });

  it('returns unavailable for silence, unclear background, clipping or malformed audio', () => {
    expect(estimateQuietGaps({ channels: [signal([3, 0])], sampleRate: rate })).toBeNull();
    expect(estimateQuietGaps({ channels: [signal([1, 0.1], [1, 0.06], [1, 0.1])], sampleRate: rate })).toBeNull();
    expect(estimateQuietGaps({ channels: [signal([1, 1], [1, 0], [1, 1])], sampleRate: rate })).toBeNull();
    expect(estimateQuietGaps({ channels: [signal([1, 0.2])], sampleRate: rate })).toBeNull();
    const invalid = signal([1, 0.2], [1, 0], [1, 0.2]);
    invalid[rate] = NaN;
    expect(estimateQuietGaps({ channels: [invalid], sampleRate: rate })).toBeNull();
  });
});
