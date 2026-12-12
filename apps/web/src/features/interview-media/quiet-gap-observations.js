// Experimental signal-only analysis. Low energy is not necessarily silence or a
// speech pause: microphones, noise suppression, music and quiet voices affect it.
// Collection and reporting are gated behind an unadvertised capability until
// real-world validity, consent and accessibility are adequately assessed.
const FRAME_SECONDS = 0.02;
const MIN_GAP_SECONDS = 0.4;
const MAX_SECONDS = 180;

export const estimateQuietGaps = ({ channels, sampleRate }) => {
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000 || !Array.isArray(channels) || channels.length < 1 || channels.length > 2) return null;
  const sampleCount = channels[0]?.length;
  if (!Number.isInteger(sampleCount) || sampleCount < 2 * sampleRate || sampleCount > MAX_SECONDS * sampleRate || channels.some((channel) => !(channel instanceof Float32Array) || channel.length !== sampleCount)) return null;
  const frameSize = Math.round(sampleRate * FRAME_SECONDS);
  const levels = [];
  let clipped = 0;
  for (let offset = 0; offset + frameSize <= sampleCount; offset += frameSize) {
    let energy = 0;
    for (const channel of channels) {
      for (let index = offset; index < offset + frameSize; index += 1) {
        const sample = channel[index];
        if (!Number.isFinite(sample) || Math.abs(sample) > 1) return null;
        if (Math.abs(sample) >= 0.999) clipped += 1;
        energy += sample * sample;
      }
    }
    levels.push(Math.sqrt(energy / (frameSize * channels.length)));
  }
  if (!levels.length || clipped / (levels.length * frameSize * channels.length) > 0.1) return null;
  const sorted = [...levels].sort((a, b) => a - b);
  const floor = sorted[Math.floor((sorted.length - 1) * 0.2)];
  // A single click must not set the threshold for the whole recording.
  const peak = sorted[Math.floor((sorted.length - 1) * 0.9)];
  // Refuse a result when the signal is too weak or insufficiently above the
  // low-energy baseline. This does not establish that the sound is speech.
  if (peak < 0.01 || peak < floor * 3) return null;
  const threshold = Math.max(0.004, peak * 0.1, floor * 1.5);
  const first = levels.findIndex((level) => level >= threshold);
  const last = levels.findLastIndex((level) => level >= threshold);
  if (first < 0 || last - first < 50) return null;
  const minimumFrames = Math.ceil(MIN_GAP_SECONDS / FRAME_SECONDS);
  let run = 0;
  let quietFrames = 0;
  let gapCount = 0;
  for (let index = first; index <= last; index += 1) {
    if (levels[index] < threshold) {
      run += 1;
    } else if (run) {
      if (run >= minimumFrames) { quietFrames += run; gapCount += 1; }
      run = 0;
    }
  }
  const analyzedFrames = last - first + 1;
  return {
    version: 'quiet-energy-prototype-v1',
    analyzedMs: Math.round(analyzedFrames * FRAME_SECONDS * 1000),
    quietMs: Math.round(quietFrames * FRAME_SECONDS * 1000),
    quietRatio: Number((quietFrames / analyzedFrames).toFixed(3)),
    gapCount,
  };
};
