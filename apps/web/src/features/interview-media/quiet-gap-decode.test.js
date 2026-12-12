import { afterEach, expect, test, vi } from 'vitest';

import { analyzeQuietRecording } from './quiet-gap-decode.js';

afterEach(() => { vi.unstubAllGlobals(); });

test('returns no observation if browser audio analysis is unsupported', async () => {
  vi.stubGlobal('AudioContext', undefined);
  vi.stubGlobal('webkitAudioContext', undefined);
  expect(await analyzeQuietRecording(new Blob(['audio']))).toBeNull();
});

test('decodes locally, transfers samples to a worker, and releases resources', async () => {
  const close = vi.fn().mockResolvedValue();
  const terminate = vi.fn();
  const observation = { version: 'quiet-energy-prototype-v1', analyzedMs: 3000, quietMs: 400, gapCount: 1 };
  const samples = new Float32Array([0.1, 0.2]);
  vi.stubGlobal('AudioContext', class {
    decodeAudioData() { return Promise.resolve({ duration: 3, numberOfChannels: 1, sampleRate: 48000, getChannelData: () => samples }); }
    close = close;
  });
  vi.stubGlobal('Worker', class {
    postMessage(message, transfer) {
      expect(message.channels[0]).toBe(transfer[0]);
      expect(message.channels[0]).not.toBe(samples.buffer);
      queueMicrotask(() => this.onmessage({ data: observation }));
    }
    terminate = terminate;
  });
  expect(await analyzeQuietRecording({ arrayBuffer: async () => new ArrayBuffer(1) })).toEqual(observation);
  expect(close).toHaveBeenCalledOnce();
  expect(terminate).toHaveBeenCalledOnce();
});

test('aborting during decoding does not start a worker or wait for decoding', async () => {
  const close = vi.fn().mockResolvedValue();
  const worker = vi.fn();
  let finishDecode;
  vi.stubGlobal('AudioContext', class {
    decodeAudioData() { return new Promise((resolve) => { finishDecode = resolve; }); }
    close = close;
  });
  vi.stubGlobal('Worker', worker);
  const controller = new AbortController();
  const result = analyzeQuietRecording({ arrayBuffer: async () => new ArrayBuffer(1) }, { signal: controller.signal });
  await vi.waitFor(() => expect(finishDecode).toBeDefined());
  controller.abort();
  expect(await result).toBeNull();
  finishDecode({ duration: 3, numberOfChannels: 1, sampleRate: 48000 });
  await Promise.resolve();
  expect(worker).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});

test('times out a stalled worker and releases audio resources', async () => {
  const close = vi.fn().mockResolvedValue();
  const terminate = vi.fn();
  vi.stubGlobal('AudioContext', class {
    decodeAudioData() { return Promise.resolve({ duration: 3, numberOfChannels: 1, sampleRate: 48000, getChannelData: () => new Float32Array(10) }); }
    close = close;
  });
  vi.stubGlobal('Worker', class {
    postMessage() {}
    terminate = terminate;
  });
  expect(await analyzeQuietRecording({ arrayBuffer: async () => new ArrayBuffer(1) }, { timeoutMs: 10 })).toBeNull();
  expect(terminate).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});
