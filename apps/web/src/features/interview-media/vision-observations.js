// Model outputs are transient. Only the counts and simple movement aggregates leave the worker.
const inFrame = (coordinate) => Number.isFinite(coordinate) && coordinate >= 0 && coordinate <= 1;

export function createVisionObservations() {
  let faceSamples = 0;
  let faceVisible = 0;
  let headSamples = 0;
  let awaySamples = 0;
  let awayRun = 0;
  let sustainedAwaySamples = 0;
  let lookingAwayMs = 0;
  let awayStart = 0;
  let lastTimestamp = null;
  let lastShoulders = null;
  let lastPoseTimestamp = null;
  let shoulderComparisons = 0;
  let shoulderMovement = 0;

  return {
    interrupt() {
      awayRun = 0;
      lastTimestamp = null;
      lastShoulders = null;
      lastPoseTimestamp = null;
    },
    observeFace(faces, timestamp = 0) {
      if (lastTimestamp !== null && (timestamp <= lastTimestamp || timestamp - lastTimestamp > 1500)) awayRun = 0;
      const previousTimestamp = lastTimestamp;
      lastTimestamp = timestamp;
      faceSamples += 1;
      const points = faces?.[0];
      if (!points) { awayRun = 0; return; }
      faceVisible += 1;
      const left = points[33];
      const right = points[263];
      const nose = points[1];
      if (!left || !right || !nose) { awayRun = 0; return; }
      if (![left.x, right.x, nose.x].every(inFrame)) { awayRun = 0; return; }
      const width = Math.abs(right.x - left.x);
      if (width < 0.03) { awayRun = 0; return; }
      // Coarse horizontal head-turn proxy; not gaze or attention.
      const offset = Math.abs((nose.x - (left.x + right.x) / 2) / width);
      headSamples += 1;
      if (offset > 0.2) {
        awaySamples += 1;
        awayRun += 1;
        if (awayRun === 1) awayStart = timestamp;
        if (awayRun === 3) {
          sustainedAwaySamples += 3;
          lookingAwayMs += timestamp - awayStart;
        } else if (awayRun > 3) {
          sustainedAwaySamples += 1;
          lookingAwayMs += timestamp - previousTimestamp;
        }
      } else awayRun = 0;
    },
    observePose(poses, timestamp = 0) {
      if (lastPoseTimestamp !== null && (timestamp <= lastPoseTimestamp || timestamp - lastPoseTimestamp > 1500)) lastShoulders = null;
      lastPoseTimestamp = timestamp;
      const points = poses?.[0];
      const left = points?.[11];
      const right = points?.[12];
      if (!left || !right || (left.visibility ?? 0) < 0.5 || (right.visibility ?? 0) < 0.5) {
        lastShoulders = null;
        return;
      }
      if (![left.x, left.y, right.x, right.y].every(inFrame) || ![left.visibility, right.visibility].every(Number.isFinite)) {
        lastShoulders = null;
        return;
      }
      const current = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
      if (lastShoulders) {
        shoulderMovement += Math.min(1, Math.hypot(current.x - lastShoulders.x, current.y - lastShoulders.y));
        shoulderComparisons += 1;
      }
      lastShoulders = current;
    },
    result() {
      return {
        ...(faceSamples >= 3 ? { faceSampleCount: faceSamples, faceVisibleCount: faceVisible } : {}),
        ...(headSamples >= 3 ? { headSampleCount: headSamples, headTurnedCount: awaySamples, sustainedAwaySamples, lookingAwaySeconds: Number((lookingAwayMs / 1000).toFixed(2)) } : {}),
        ...(shoulderComparisons >= 3 ? {
          shoulderSampleCount: shoulderComparisons,
          shoulderMovement: Number((shoulderMovement / shoulderComparisons).toFixed(4)),
        } : {}),
      };
    },
  };
}
