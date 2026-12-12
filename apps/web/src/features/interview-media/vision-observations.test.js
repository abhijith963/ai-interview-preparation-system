import { describe, expect, it } from 'vitest';
import { createVisionObservations } from './vision-observations.js';

const face = (noseX) => {
  const points = [];
  points[33] = { x: 0.3 };
  points[263] = { x: 0.7 };
  points[1] = { x: noseX };
  return [points];
};
const pose = (x) => {
  const points = [];
  points[11] = { x, y: 0.5, visibility: 0.9 };
  points[12] = { x: x + 0.2, y: 0.5, visibility: 0.9 };
  return [points];
};

describe('camera observations', () => {
  it('does not join head turns or shoulder movement across a camera interruption', () => {
    const observed = createVisionObservations();
    observed.observeFace(face(0.62), 0);
    observed.observeFace(face(0.62), 1000);
    observed.observePose(pose(0.1), 0);
    observed.interrupt();
    observed.observeFace(face(0.62), 1100);
    observed.observePose(pose(0.8), 1100);
    expect(observed.result()).toEqual({ faceSampleCount: 3, faceVisibleCount: 3, headSampleCount: 3, headTurnedCount: 3, sustainedAwaySamples: 0, lookingAwaySeconds: 0 });
  });
  it('counts only visible faces and sustained head turns, and summarizes shoulder movement', () => {
    const observed = createVisionObservations();
    observed.observeFace([], 0);
    observed.observeFace(face(0.5), 1000);
    for (let i = 0; i < 3; i += 1) observed.observeFace(face(0.62), 2000 + i * 1000);
    for (const [index, x] of [0.2, 0.3, 0.4, 0.5].entries()) observed.observePose(pose(x), index * 1000);
    expect(observed.result()).toEqual({ faceSampleCount: 5, faceVisibleCount: 4, headSampleCount: 4, headTurnedCount: 3, sustainedAwaySamples: 3, lookingAwaySeconds: 2, shoulderSampleCount: 3, shoulderMovement: 0.1 });
  });

  it('leaves insufficient or obscured observations unavailable', () => {
    const observed = createVisionObservations();
    observed.observeFace(face(0.5));
    observed.observePose([]);
    expect(observed.result()).toEqual({});
  });

  it('does not compare shoulder positions across long gaps or count non-finite landmarks', () => {
    const observed = createVisionObservations();
    observed.observePose(pose(0.1), 0);
    observed.observePose(pose(0.2), 1000);
    observed.observePose(pose(0.9), 10000);
    observed.observePose(pose(Number.NaN), 11000);
    observed.observePose(pose(0.2), 12000);
    expect(observed.result()).toEqual({});
    const invalidFace = face(Number.NaN);
    for (let i = 0; i < 3; i += 1) observed.observeFace(invalidFace, i * 1000);
    expect(observed.result()).toEqual({ faceSampleCount: 3, faceVisibleCount: 3 });
  });

  it('omits head and shoulder estimates when required landmarks leave the frame', () => {
    const observed = createVisionObservations();
    for (let i = 0; i < 4; i += 1) {
      observed.observeFace(face(1.2), i * 1000);
      observed.observePose(pose(0.9), i * 1000);
    }
    expect(observed.result()).toEqual({ faceSampleCount: 4, faceVisibleCount: 4 });
  });

  it('does not compare shoulder movement across an out-of-frame sample', () => {
    const observed = createVisionObservations();
    observed.observePose(pose(0.1), 0);
    observed.observePose(pose(0.9), 1000);
    observed.observePose(pose(0.2), 2000);
    observed.observePose(pose(0.3), 3000);
    expect(observed.result()).toEqual({});
  });
});
