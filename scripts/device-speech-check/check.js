const play = document.querySelector('#play');
const stop = document.querySelector('#stop');
const status = document.querySelector('#status');
let attempt = 0;
let timer;

const finish = (message) => {
  clearTimeout(timer);
  status.textContent = message;
  play.disabled = false;
  stop.disabled = true;
};
const cancel = (message) => {
  attempt += 1;
  globalThis.speechSynthesis?.cancel();
  finish(message);
};
play.addEventListener('click', () => {
  if (!globalThis.speechSynthesis || !globalThis.SpeechSynthesisUtterance) {
    finish('This browser does not provide a built-in speech voice.');
    return;
  }
  const current = ++attempt;
  try {
    globalThis.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance('This is a sample interview question. Please introduce yourself.');
    utterance.lang = 'en-US';
    let started = false;
    play.disabled = true;
    stop.disabled = false;
    status.textContent = 'Waiting for your browser voice to start…';
    timer = setTimeout(() => {
      if (attempt !== current || started) return;
      cancel('The browser voice did not start. No Groq request was made.');
    }, 8000);
    utterance.onstart = () => {
      if (attempt !== current) return;
      started = true;
      clearTimeout(timer);
      status.textContent = 'The browser says playback started. Check whether you can hear it.';
    };
    utterance.onend = () => {
      if (attempt !== current) return;
      finish(started ? 'The browser says playback finished. Did you hear the sample?' : 'The browser ended the sample without reporting that playback started.');
    };
    utterance.onerror = () => {
      if (attempt === current) finish('The browser voice failed. No Groq request was made.');
    };
    globalThis.speechSynthesis.speak(utterance);
  } catch {
    if (attempt === current) finish('The browser voice could not start. No Groq request was made.');
  }
});
stop.addEventListener('click', () => cancel('Sample stopped.'));
window.addEventListener('pagehide', () => { attempt += 1; clearTimeout(timer); globalThis.speechSynthesis?.cancel(); });
