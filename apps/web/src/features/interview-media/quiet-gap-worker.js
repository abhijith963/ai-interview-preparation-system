import { estimateQuietGaps } from './quiet-gap-observations.js';

self.onmessage = ({ data }) => {
  try {
    self.postMessage(estimateQuietGaps({
      channels: data.channels.map((buffer) => new Float32Array(buffer)),
      sampleRate: data.sampleRate,
    }));
  } catch {
    self.postMessage(null);
  }
};
