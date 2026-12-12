import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFrameMotionSampler } from './frame-motion.js';

afterEach(() => vi.restoreAllMocks());

describe('frame movement sampler', () => {
  it('does not compare frames across an explicit camera interruption', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(64 * 48 * 4) }) });
    const sampler = createFrameMotionSampler({ videoWidth: 640, videoHeight: 480, readyState: 2 });
    sampler.sample();
    sampler.sample();
    sampler.interrupt();
    sampler.sample();
    sampler.sample();
    expect(sampler.result()).toBeNull();
    sampler.sample();
    expect(sampler.result().sampleCount).toBe(3);
  });
  it('reports an average of frame changes only after sufficient samples', () => {
    let shade = 0;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
      getImageData: () => ({ data: new Uint8ClampedArray(64 * 48 * 4).fill(shade) }),
    });
    const sampler = createFrameMotionSampler({ videoWidth: 640, videoHeight: 480, readyState: 2 });
    sampler.sample();
    expect(sampler.result()).toBeNull();
    shade = 51;
    sampler.sample();
    sampler.sample();
    sampler.sample();
    expect(sampler.result()).toEqual({ analysisVersion: 'frame-motion-v1', motionLevel: 0.0667, sampleCount: 3 });
  });

  it('does not compare frames across an interruption or repeated video frame', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
      getImageData: () => ({ data: new Uint8ClampedArray(64 * 48 * 4) }),
    });
    const video = { videoWidth: 640, videoHeight: 480, readyState: 2, currentTime: 0 };
    const sampler = createFrameMotionSampler(video);
    sampler.sample();
    video.currentTime = 1;
    sampler.sample();
    sampler.sample();
    video.currentTime = 10;
    sampler.sample();
    video.currentTime = 11;
    sampler.sample();
    expect(sampler.result()).toBeNull();
    video.currentTime = 12;
    sampler.sample();
    expect(sampler.result().sampleCount).toBe(3);
  });
});
