// Experimental provider probe only; synthetic speech and silence, no user recordings.
// The returned word times are model estimates, not a measurement of silent audio.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { toFile } from 'groq-sdk';
import { loadEnvironment } from '../apps/api/src/config/env.js';
import { createGroqClient } from '../apps/api/src/lib/groq.js';
import { createGroqAiGateway } from '../apps/api/src/modules/interviews/groq.ai.js';

const environment = loadEnvironment();
if (!environment.GROQ_API_KEY) throw new Error('A configured provider key is required.');
const client = createGroqClient({ apiKey: environment.GROQ_API_KEY, timeoutMs: environment.GROQ_REQUEST_TIMEOUT_MS });
const gateway = createGroqAiGateway({ client, maximumRetries: environment.GROQ_MAX_RETRIES, model: environment.GROQ_MODEL });
const speech = await gateway.synthesizeSpeech('I created a careful plan. Then I tested the application and explained the results.');
const ffmpeg = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-filter_complex', '[0:a]aresample=24000,asplit=2[x][y];[x]atrim=0:2,asetpts=PTS-STARTPTS[a];aevalsrc=0:d=1.5:s=24000[s];[y]atrim=start=2,asetpts=PTS-STARTPTS[b];[a][s][b]concat=n=3:v=0:a=1[out]', '-map', '[out]', '-f', 'wav', 'pipe:1'], { stdio: ['pipe', 'pipe', 'pipe'] });
const chunks = [];
const errors = [];
ffmpeg.stdout.on('data', (chunk) => chunks.push(chunk));
ffmpeg.stderr.on('data', (chunk) => errors.push(chunk));
ffmpeg.stdin.end(speech);
const [code] = await once(ffmpeg, 'close');
if (code !== 0) throw new Error(`Synthetic audio preparation failed (${code}): ${Buffer.concat(errors).toString('utf8').slice(0, 300)}`);
const audio = Buffer.concat(chunks);
assert.ok(audio.length > 1000 && audio.length < 2_000_000);
const result = await client.audio.transcriptions.create({ file: await toFile(audio, 'synthetic-speech.wav', { type: 'audio/wav' }), model: environment.GROQ_TRANSCRIPTION_MODEL, language: 'en', response_format: 'verbose_json', timestamp_granularities: ['word'], temperature: 0 });
assert.ok(result.text?.trim());
assert.ok(Array.isArray(result.words) && result.words.length >= 2, 'Provider returned no word timestamps.');
assert.ok(result.words.every((word) => Number.isFinite(word.start) && Number.isFinite(word.end) && word.start >= 0 && word.end >= word.start));
const gaps = result.words.slice(1).map((word, index) => Math.max(0, word.start - result.words[index].end));
const maxGapSeconds = Math.max(...gaps);
console.log(JSON.stringify({ passed: true, input: 'synthetic speech with inserted silence', wordsWithTimestamps: result.words.length, maxWordGapSeconds: Number(maxGapSeconds.toFixed(2)), insertedSilenceSeconds: 1.5, exactPauseDetectionVerified: false }));
