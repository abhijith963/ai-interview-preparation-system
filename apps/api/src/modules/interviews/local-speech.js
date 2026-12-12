import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';

// Fail startup for a broken explicit configuration rather than silently using a paid provider.
export const createConfiguredLocalSpeech = async (environment) => {
  if (!environment.LOCAL_SPEECH_EXECUTABLE) return undefined;
  await access(environment.LOCAL_SPEECH_EXECUTABLE, constants.X_OK);
  if (!(await stat(environment.LOCAL_SPEECH_EXECUTABLE)).isFile()) throw new Error('Local speech executable is not a file.');
  if (environment.LOCAL_SPEECH_LIBRARY_DIRECTORY) {
    const info = await stat(environment.LOCAL_SPEECH_LIBRARY_DIRECTORY);
    if (!info.isDirectory()) throw new Error('Local speech library path is not a directory.');
  }
  return createLocalSpeech({ executable: environment.LOCAL_SPEECH_EXECUTABLE, libraryDirectory: environment.LOCAL_SPEECH_LIBRARY_DIRECTORY });
};

// The optional local engine never receives provider credentials or client-supplied paths.
export const createLocalSpeech = ({ executable, libraryDirectory }) => {
  let active = 0;
  return {
    async synthesizeSpeech(text) {
      if (active >= 2) throw new Error('Local speech is busy');
      active += 1;
      let directory;
      try {
        directory = await mkdtemp(path.join(os.tmpdir(), 'interview-speech-'));
        const output = path.join(directory, 'question.wav');
        await new Promise((resolve, reject) => {
          const child = spawn(executable, ['-f', '-', '-o', output], {
            env: { LANG: 'C.UTF-8', PATH: '/usr/bin:/bin', LD_LIBRARY_PATH: libraryDirectory },
            stdio: ['pipe', 'ignore', 'ignore'],
          });
          const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
          child.once('error', (error) => { clearTimeout(timer); reject(error); });
          child.once('close', (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error('Local speech failed')); });
          child.stdin.on('error', () => {});
          child.stdin.end(text);
        });
        const info = await stat(output);
        if (info.size < 44 || info.size > 8_000_000) throw new Error('Invalid local audio size');
        const audio = await readFile(output);
        if (audio.toString('ascii', 0, 4) !== 'RIFF' || audio.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Invalid local audio');
        return audio;
      } finally {
        if (directory) await rm(directory, { recursive: true, force: true });
        active -= 1;
      }
    },
  };
};
