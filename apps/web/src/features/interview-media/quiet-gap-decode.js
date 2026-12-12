// Best-effort, local-only signal analysis. A failed or slow analysis must never
// prevent transcription or answer submission.
export async function analyzeQuietRecording(blob, { signal, timeoutMs = 8000 } = {}) {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass || typeof Worker !== 'function' || signal?.aborted) return null;

  let context;
  let worker;
  let timer;
  let cancelled = false;
  let abortHandler;
  const task = (async () => {
    const bytes = await blob.arrayBuffer();
    if (cancelled) return null;
    context = new AudioContextClass();
    const audio = await context.decodeAudioData(bytes);
    if (cancelled || audio.duration < 2 || audio.duration > 180 || audio.numberOfChannels < 1 || audio.numberOfChannels > 2 || audio.sampleRate > 48000) return null;
    worker = new Worker(new URL('./quiet-gap-worker.js', import.meta.url), { type: 'module' });
    return new Promise((resolve) => {
      worker.onmessage = (event) => resolve(event.data);
      worker.onerror = () => resolve(null);
      const channels = Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index).slice().buffer);
      worker.postMessage({ channels, sampleRate: audio.sampleRate }, channels);
    });
  })();
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
  const aborted = new Promise((resolve) => {
    abortHandler = () => resolve(null);
    signal?.addEventListener('abort', abortHandler, { once: true });
  });
  try {
    return await Promise.race([task, timeout, aborted]);
  } catch {
    return null;
  } finally {
    cancelled = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', abortHandler);
    worker?.terminate();
    if (context) void context.close().catch(() => {});
  }
}
