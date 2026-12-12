import { describe, expect, it } from 'vitest';
import { formatRecordingDuration } from './recording-duration.js';

describe('recording duration display', () => {
  it('uses a readable rounded duration without inventing a target', () => {
    expect(formatRecordingDuration(200)).toBe('under 1 sec');
    expect(formatRecordingDuration(1500)).toBe('2 sec');
    expect(formatRecordingDuration(60500)).toBe('1 min 1 sec');
    expect(formatRecordingDuration(120000)).toBe('2 min 0 sec');
  });
  it('keeps missing or invalid durations unavailable', () => {
    for (const value of [undefined, null, 0, -1, NaN, Infinity, '1000']) expect(formatRecordingDuration(value)).toBe('unavailable');
  });
});
