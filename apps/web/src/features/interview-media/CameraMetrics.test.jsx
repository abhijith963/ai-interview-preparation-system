import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { CameraMetrics } from './CameraMetrics.jsx';

afterEach(cleanup);

it('marks incomplete or invalid legacy observations unavailable', () => {
  render(<CameraMetrics metrics={{ sampleCount: 3, faceSampleCount: 4, headSampleCount: 3, headTurnedCount: 2, shoulderSampleCount: 5 }} />);
  expect(screen.getByText('Frame change: unavailable.')).toBeInTheDocument();
  expect(screen.getByText(/Face visibility: unavailable/)).toBeInTheDocument();
  expect(screen.getByText(/sustained-turn time unavailable/)).toBeInTheDocument();
  expect(screen.getByText(/Shoulder movement: unavailable/)).toBeInTheDocument();
  expect(screen.queryByText(/NaN|undefined/)).not.toBeInTheDocument();
});

it('preserves a real zero and explains incomplete sustained-turn coverage', () => {
  render(<CameraMetrics metrics={{ sampleCount: 4, motionLevel: 0, headSampleCount: 6, headTurnedCount: 0, lookingAwaySeconds: 0, headAnswerCount: 2, headDurationAnswerCount: 1 }} />);
  expect(screen.getByText(/Frame change: 0.0%/)).toBeInTheDocument();
  expect(screen.getByText(/approximately 0 seconds in sustained turns across 1 of 2 answers/)).toBeInTheDocument();
  expect(screen.getByText(/head turns can be missed; a low estimate does not prove you faced the camera/i)).toBeInTheDocument();
});
