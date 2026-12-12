import { useEffect, useRef, useState } from 'react';

import { analyzeQuietRecording } from './quiet-gap-decode.js';

export function useQuietGapAnalysis(onChange) {
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState('');
  const enabledRef = useRef(false);
  const controller = useRef(null);
  const change = useRef(onChange);
  useEffect(() => { change.current = onChange; }, [onChange]);

  useEffect(() => () => controller.current?.abort(), []);

  const reset = () => {
    controller.current?.abort();
    controller.current = null;
    change.current?.(null);
    setStatus('');
  };
  const toggle = (value) => {
    enabledRef.current = value;
    setEnabled(value);
    reset();
  };
  const analyze = async (blob) => {
    if (!enabledRef.current) return null;
    const active = new AbortController();
    controller.current = active;
    const result = await analyzeQuietRecording(blob, { signal: active.signal });
    if (active.signal.aborted || !enabledRef.current) return null;
    if (!result) {
      setStatus('This recording did not produce a usable low-energy estimate. Your answer can still be submitted.');
      return null;
    }
    const { version, analyzedMs, quietMs, gapCount } = result;
    setStatus('Low-energy estimate ready for this answer.');
    return { version, analyzedMs, quietMs, gapCount };
  };
  return { enabled, status, reset, toggle, analyze };
}
