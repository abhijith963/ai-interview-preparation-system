import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import os from 'node:os';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createConfiguredLocalSpeech } from '../src/modules/interviews/local-speech.js';

test('local speech is optional and explicit broken configuration fails startup', async () => {
  assert.equal(await createConfiguredLocalSpeech({}), undefined);
  await assert.rejects(createConfiguredLocalSpeech({ LOCAL_SPEECH_EXECUTABLE: '/nonexistent-interview-voice/flite' }));
  await assert.rejects(createConfiguredLocalSpeech({ LOCAL_SPEECH_EXECUTABLE: os.tmpdir() }), /not a file/);
  await assert.rejects(createConfiguredLocalSpeech({ LOCAL_SPEECH_EXECUTABLE: process.execPath, LOCAL_SPEECH_LIBRARY_DIRECTORY: process.execPath }), /not a directory/);
});

const executable = fileURLToPath(new URL('../../../.local-tts/flite/usr/bin/flite', import.meta.url));
const libraryDirectory = fileURLToPath(new URL('../../../.local-tts/flite/usr/lib', import.meta.url));
test('explicitly configured local voice can synthesize English speech', { skip: !existsSync(executable) }, async () => {
  const voice = await createConfiguredLocalSpeech({ LOCAL_SPEECH_EXECUTABLE: executable, LOCAL_SPEECH_LIBRARY_DIRECTORY: libraryDirectory });
  const wav = await voice.synthesizeSpeech('Please introduce yourself.');
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.ok(wav.length > 44);
});
