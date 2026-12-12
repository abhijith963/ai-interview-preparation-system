const start = document.querySelector('#start');
const stop = document.querySelector('#stop');
const status = document.querySelector('#status');
const preview = document.querySelector('#preview');
const level = document.querySelector('#level');
let stream;
let context;
let animation;
let generation = 0;

function releaseDevices() {
  generation += 1;
  cancelAnimationFrame(animation);
  stream?.getTracks().forEach((track) => track.stop());
  stream = undefined;
  preview.srcObject = null;
  if (context) void context.close();
  context = undefined;
  level.value = 0;
  start.disabled = false;
  stop.disabled = true;
  status.textContent = 'Devices are off.';
}

start.addEventListener('click', async () => {
  const current = ++generation;
  start.disabled = true;
  stop.disabled = false;
  status.textContent = 'Waiting for camera and microphone permission…';
  try {
    const acquired = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    if (generation !== current) {
      acquired.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = acquired;
    preview.srcObject = stream;
    context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const update = () => {
      analyser.getByteTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((sum, sample) => sum + ((sample - 128) / 128) ** 2, 0) / samples.length);
      level.value = Math.min(1, rms * 4);
      animation = requestAnimationFrame(update);
    };
    update();
    status.textContent = 'Devices are on. Speak and watch the microphone level.';
  } catch {
    if (generation !== current) return;
    releaseDevices();
    status.textContent = 'Could not access both devices. Check browser permissions and whether another app is using them, then try again.';
  }
});
stop.addEventListener('click', releaseDevices);
window.addEventListener('pagehide', releaseDevices);
