import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../lib/api.js';
import { speakInterviewQuestion, stopInterviewSpeech } from './speech.js';

// Several follow-up controls can be visible at once, but only one should speak.
let activePlayback = null;
const claimPlayback = (owner) => {
  if (activePlayback === owner) return;
  const previous = activePlayback;
  activePlayback = owner;
  previous?.();
};
const releasePlayback = (owner) => {
  if (activePlayback !== owner) return false;
  activePlayback = null;
  return true;
};

export function QuestionAudio({ interviewId, question, followUpIndex, language = 'en' }) {
  const [audio, setAudio] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [providerHelp, setProviderHelp] = useState(false);
  const player = useRef(null);
  const generation = useRef(0);
  const cachedParts = useRef(new Map());
  const [owner] = useState(() => () => {
    generation.current += 1;
    stopInterviewSpeech();
    player.current?.pause();
    setAudio(null);
    setLoading(false);
  });
  const nativeSpeech = Boolean(globalThis.speechSynthesis && globalThis.SpeechSynthesisUtterance);

  useEffect(() => () => {
    generation.current += 1;
    if (releasePlayback(owner)) stopInterviewSpeech();
    player.current?.pause();
  }, [owner]);

  useEffect(() => {
    if (audio && player.current) {
      const token = generation.current;
      player.current.play().catch(() => {
        if (token === generation.current) setError('Press the play control below to hear the question.');
      });
    }
  }, [audio]);

  const loadPart = async (part, token, engine = 'local') => {
    setLoading(true);
    try {
      let data = cachedParts.current.get(`${engine}:${part}`);
      if (!data) {
        data = await apiRequest(`/interviews/${interviewId}/question-audio${engine === 'local' ? '-local' : ''}`, {
          method: 'POST', body: { questionId: question.id, part, ...(followUpIndex !== undefined ? { followUpIndex } : {}) },
        });
      }
      if (token !== generation.current) return;
      cachedParts.current.set(`${engine}:${part}`, data);
      setError('');
      setProviderHelp(false);
      setAudio({ src: `data:audio/wav;base64,${data.audio}`, part: data.part, total: data.total, token, engine });
    } catch (requestError) {
      if (token === generation.current) {
        setError(requestError.message);
        setProviderHelp(requestError.code === 'QUESTION_AUDIO_UNAVAILABLE');
      }
    } finally {
      if (token === generation.current) setLoading(false);
    }
  };

  const playOnline = () => {
    claimPlayback(owner);
    stopInterviewSpeech();
    player.current?.pause();
    setAudio(null);
    setError('');
    setProviderHelp(false);
    const token = ++generation.current;
    void loadPart(0, token, 'provider');
  };

  const playQuestion = () => {
    claimPlayback(owner);
    setError('');
    setProviderHelp(false);
    const token = ++generation.current;
    player.current?.pause();
    setAudio(null);
    let fallbackStarted = false;
    const startProvider = () => {
      if (fallbackStarted || token !== generation.current) return;
      fallbackStarted = true;
      if (language === 'hi') {
        setError('A Hindi browser voice is unavailable. Install or enable one, or read the question on screen.');
        return;
      }
      void loadPart(0, token);
    };
    if (nativeSpeech) {
      if (!speakInterviewQuestion(question.questionText, startProvider, language)) startProvider();
      return;
    }
    startProvider();
  };

  return (
    <div className="mt-4 space-y-2">
      <button className="button-secondary" disabled={loading} onClick={playQuestion} type="button">
        {loading ? 'Preparing question audio…' : followUpIndex === undefined ? 'Play question' : 'Play follow-up'}
      </button>
      <p className="text-xs text-slate-600">{language === 'hi' ? 'Playback requires a Hindi voice installed in your browser or device. The question remains readable if one is unavailable.' : 'Play question uses your browser voice or the offline English voice, without Groq. The optional online voice sends the question to Groq and may use quota or incur charges.'}</p>
      {language === 'en' ? <button className="text-sm text-indigo-700 underline" disabled={loading} onClick={playOnline} type="button">Use online Groq voice</button> : null}
      {audio ? <audio aria-label="Question audio" controls key={audio.token} onEnded={() => { if (activePlayback === owner && audio.token === generation.current && audio.part + 1 < audio.total) void loadPart(audio.part + 1, audio.token, audio.engine); }} ref={player} src={audio.src} /> : null}
      {error ? <p className="text-sm text-amber-800" role="status">{error}</p> : null}
      {providerHelp ? <a className="text-sm text-indigo-700 underline" href="https://console.groq.com/playground?model=canopylabs%2Forpheus-v1-english" rel="noreferrer" target="_blank">Review Groq voice model access</a> : null}
    </div>
  );
}
