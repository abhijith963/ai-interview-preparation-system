import { AppError } from '../../lib/app-error.js';

const releaseSlot = Symbol('release-audio-upload-slot');

// Bounds concurrent in-memory multipart bodies per API process, including time
// spent in transcription. It is not a cluster-wide or monetary rate limit.
export const createAudioUploadGuard = ({ upload, maximumConcurrent = 4 }) => {
  if (!Number.isSafeInteger(maximumConcurrent) || maximumConcurrent < 1) throw new Error('Invalid audio upload concurrency limit.');
  let active = 0;
  return (request, response, next) => {
    if (active >= maximumConcurrent) {
      response.set('Retry-After', '5');
      return next(new AppError(503, 'AUDIO_UPLOAD_BUSY', 'The server is handling other recordings. Wait a moment and retry, or type your answer.'));
    }
    active += 1;
    let released = false;
    let parsing = true;
    let callbackCalled = false;
    const release = () => {
      if (released) return;
      released = true;
      active -= 1;
    };
    const interrupted = () => { if (parsing) release(); };
    request.once('aborted', interrupted);
    response.once('close', interrupted);
    const finishParsing = (error) => {
      if (callbackCalled) return;
      callbackCalled = true;
      parsing = false;
      request.off('aborted', interrupted);
      response.off('close', interrupted);
      if (error) { release(); next(error); return; }
      // A parser callback may arrive after the client has already disconnected.
      if (released || request.aborted || response.destroyed) { release(); return; }
      request[releaseSlot] = release;
      next();
    };
    try { upload(request, response, finishParsing); } catch (error) { if (callbackCalled) throw error; finishParsing(error); }
  };
};

export const releaseAudioUpload = (request) => { request[releaseSlot]?.(); };
