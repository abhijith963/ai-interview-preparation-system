const start = document.querySelector('#start');
const stop = document.querySelector('#stop');
const status = document.querySelector('#status');
const preview = document.querySelector('#preview');
const observations = document.querySelector('#observations');
let stream;
let worker;
let timer;
let watchdog;
let generation = 0;
let busy = false;

function release() {
  generation += 1;
  clearTimeout(timer);
  clearTimeout(watchdog);
  worker?.terminate();
  worker = undefined;
  stream?.getTracks().forEach((track) => track.stop());
  stream = undefined;
  preview.srcObject = null;
  busy = false;
  start.disabled = false;
  stop.disabled = true;
  status.textContent = 'Camera is off.';
}

start.addEventListener('click', async () => {
  const current = ++generation;
  start.disabled = true;
  stop.disabled = false;
  observations.textContent = 'No observations yet.';
  status.textContent = 'Waiting for camera permission…';
  try {
    const acquired = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    if (current !== generation) { acquired.getTracks().forEach((track) => track.stop()); return; }
    stream = acquired;
    preview.srcObject = stream;
    await preview.play();
    if (current !== generation) return;
    status.textContent = 'Loading local camera models…';
    worker = new Worker('/vision-worker-bootstrap.js');
    const active = worker;
    const sample = async () => {
      if (current !== generation || !stream || busy) return;
      busy = true;
      try {
        const frame = await createImageBitmap(preview);
        if (current !== generation) { frame.close(); return; }
        active.postMessage({ type: 'sample', frame, timestamp: performance.now() }, [frame]);
        watchdog = setTimeout(() => { if (current === generation) { release(); status.textContent = 'The local camera model stopped responding. Please try again.'; } }, 10000);
      } catch {
        if (current === generation) { release(); status.textContent = 'A camera frame could not be processed. Try again or use another browser.'; }
      }
    };
    active.onerror = () => { if (current === generation) { release(); status.textContent = 'The local camera model could not run in this browser.'; } };
    active.onmessage = ({ data }) => {
      if (current !== generation) return;
      if (data.type === 'ready' && data.pending) return;
      if (data.type === 'ready' && !data.face && !data.pose) { release(); status.textContent = 'The local camera models could not be loaded.'; return; }
      if (data.type === 'ready') {
        clearTimeout(watchdog);
        status.textContent = `Camera analysis is running. Face model: ${data.face ? 'ready' : 'unavailable'}; pose model: ${data.pose ? 'ready' : 'unavailable'}.`;
        void sample();
      } else if (data.type === 'result') {
        clearTimeout(watchdog);
        busy = false;
        const m = data.metrics;
        observations.textContent = `Face visible: ${m.faceVisibleCount ?? '—'} of ${m.faceSampleCount ?? '—'} samples. Head turned: ${m.headTurnedCount ?? '—'} of ${m.headSampleCount ?? '—'} samples. Shoulder comparisons: ${m.shoulderSampleCount ?? '—'}.`;
        timer = setTimeout(() => void sample(), 1000);
      }
    };
    active.postMessage({ type: 'init', assetBase: `${location.origin}/`, moduleUrl: `${location.origin}${globalThis.CHECK_WORKER_URL}` });
    watchdog = setTimeout(() => { if (current === generation) { release(); status.textContent = 'The local camera models took too long to load. Please try again.'; } }, 45000);
  } catch {
    if (current === generation) { release(); status.textContent = 'Could not access the camera. Check browser permission and try again.'; }
  }
});
stop.addEventListener('click', release);
window.addEventListener('pagehide', release);
