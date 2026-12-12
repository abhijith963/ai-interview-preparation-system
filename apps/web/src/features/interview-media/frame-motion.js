// This measures changes throughout the camera frame, including the background.
export function createFrameMotionSampler(video) {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 48;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Camera analysis is unavailable on this device.');
  let previous = null;
  let total = 0;
  let comparisons = 0;
  let lastVideoTime = null;
  return {
    interrupt() {
      previous = null;
      lastVideoTime = null;
    },
    sample() {
      if (!video.videoWidth || !video.videoHeight || video.readyState < 2) return;
      if (typeof video.currentTime === 'number') {
        if (video.currentTime === lastVideoTime) return;
        if (lastVideoTime !== null && (video.currentTime < lastVideoTime || video.currentTime - lastVideoTime > 1.5)) previous = null;
        lastVideoTime = video.currentTime;
      }
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const frame = new Uint8Array(canvas.width * canvas.height);
      for (let i = 0; i < frame.length; i += 1) {
        const p = i * 4;
        frame[i] = Math.round((pixels[p] + pixels[p + 1] + pixels[p + 2]) / 3);
      }
      if (previous) {
        let difference = 0;
        for (let i = 0; i < frame.length; i += 1) difference += Math.abs(frame[i] - previous[i]);
        total += difference / (frame.length * 255);
        comparisons += 1;
      }
      previous = frame;
    },
    result() {
      return comparisons >= 3
        ? { analysisVersion: 'frame-motion-v1', motionLevel: Number((total / comparisons).toFixed(4)), sampleCount: comparisons }
        : null;
    },
  };
}
