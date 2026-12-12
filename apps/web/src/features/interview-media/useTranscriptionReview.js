import { useRef, useState } from 'react';

export function useTranscriptionReview() {
  const [enabled, setEnabled] = useState(false);
  const [result, setResult] = useState(null);
  const enabledRef = useRef(false);
  const optedForTake = useRef(false);
  const toggle = (value) => { enabledRef.current = value; setEnabled(value); setResult(null); };
  const begin = () => { optedForTake.current = enabledRef.current; setResult(null); };
  const requested = () => optedForTake.current && enabledRef.current;
  const complete = (diagnostics) => {
    if (!requested()) return;
    const valid = diagnostics?.version === 'whisper-logprob-review-v1'
      && Number.isInteger(diagnostics.segmentCount) && diagnostics.segmentCount >= 1 && diagnostics.segmentCount <= 512
      && Number.isInteger(diagnostics.lowLikelihoodSegments) && diagnostics.lowLikelihoodSegments >= 0 && diagnostics.lowLikelihoodSegments <= diagnostics.segmentCount;
    setResult(valid ? diagnostics : 'unavailable');
  };
  const clear = () => setResult(null);
  return { enabled, result, toggle, begin, requested, complete, clear };
}
