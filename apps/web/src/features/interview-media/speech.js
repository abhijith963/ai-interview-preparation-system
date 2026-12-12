let speechStartTimer = null;
let speechGeneration = 0;
const clearSpeechStartTimer = () => {
  if (speechStartTimer !== null) clearTimeout(speechStartTimer);
  speechStartTimer = null;
};

export const speakInterviewQuestion = (text, onError, language = 'en') => {
  if (!text || !globalThis.speechSynthesis || !globalThis.SpeechSynthesisUtterance) return false;
  const generation = ++speechGeneration;
  try {
    clearSpeechStartTimer();
    globalThis.speechSynthesis.cancel();
    const utterance = new globalThis.SpeechSynthesisUtterance(text);
    if (language === 'hi') {
      const voice = globalThis.speechSynthesis.getVoices?.().find((candidate) => /^hi(?:-|$)/i.test(candidate.lang));
      if (!voice) return false;
      utterance.lang = 'hi-IN';
      utterance.voice = voice;
    }
    utterance.rate = 1;
    utterance.onstart = () => { if (generation === speechGeneration) clearSpeechStartTimer(); };
    utterance.onend = () => { if (generation === speechGeneration) clearSpeechStartTimer(); };
    utterance.onerror = (event) => {
      if (generation !== speechGeneration) return;
      clearSpeechStartTimer();
      if (!['canceled', 'interrupted'].includes(event.error)) onError?.();
    };
    // Some browsers expose speech synthesis but never start the utterance or
    // report an error. Give a voice time to start, then use the existing
    // language-aware fallback instead of leaving the button silently stuck.
    speechStartTimer = setTimeout(() => {
      if (generation !== speechGeneration) return;
      speechStartTimer = null;
      speechGeneration += 1;
      globalThis.speechSynthesis.cancel();
      onError?.();
    }, 6000);
    globalThis.speechSynthesis.speak(utterance);
    return true;
  } catch {
    clearSpeechStartTimer();
    return false;
  }
};

export const stopInterviewSpeech = () => {
  speechGeneration += 1;
  clearSpeechStartTimer();
  globalThis.speechSynthesis?.cancel();
};
