import { FaceLandmarker, FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { createVisionObservations } from './vision-observations.js';

const observations = createVisionObservations();
let face;
let pose;
let pendingModels = 0;

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      const base = data.assetBase;
      const files = await FilesetResolver.forVisionTasks(`${base}vision-wasm`);
      pendingModels = 2;
      const notify = () => self.postMessage({ type: 'ready', face: Boolean(face), pose: Boolean(pose), pending: pendingModels > 0 });
      const initialize = async (create, assign) => {
        try { assign(await create()); } catch { /* Other observations remain available. */ }
        finally { pendingModels -= 1; notify(); }
      };
      void initialize(() => FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: `${base}vision-models/face_landmarker.task`, delegate: 'CPU' }, runningMode: 'VIDEO', numFaces: 1 }), (model) => { face = model; });
      void initialize(() => PoseLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: `${base}vision-models/pose_landmarker_lite.task`, delegate: 'CPU' }, runningMode: 'VIDEO', numPoses: 1 }), (model) => { pose = model; });
    } catch (error) {
      self.postMessage({ type: 'ready', face: false, pose: false, errors: [String(error)] });
    }
  } else if (data.type === 'interrupt') {
    observations.interrupt();
  } else if (data.type === 'sample') {
    try {
      if (face) {
        try { observations.observeFace(face.detectForVideo(data.frame, data.timestamp).faceLandmarks, data.timestamp); } catch { face.close(); face = null; }
      }
      if (pose) {
        try { observations.observePose(pose.detectForVideo(data.frame, data.timestamp).landmarks, data.timestamp); } catch { pose.close(); pose = null; }
      }
      self.postMessage({ type: 'result', metrics: observations.result(), face: Boolean(face), pose: Boolean(pose), pending: pendingModels > 0 });
    } finally { data.frame.close(); }
  }
};
