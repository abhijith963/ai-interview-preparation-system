// Isolated, synthetic restore drill. Never connects to the preserved demo database.
import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import mongoose from 'mongoose';
import MongoStore from 'connect-mongo';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { createApp } from '../apps/api/src/app.js';
import { connectDatabase, disconnectDatabase } from '../apps/api/src/config/database.js';
import { AUTH_SESSION_COLLECTION_NAME } from '../apps/api/src/config/session.js';
import { Resume } from '../apps/api/src/modules/resumes/resume.model.js';
import { createFakeAiGateway } from '../apps/api/test/helpers/fake-ai-gateway.js';
import { createDocxResume } from '../apps/api/test/helpers/test-files.js';

const execFile = promisify(execFileCallback);
const sourceName = 'isolated_backup_source';
const targetName = 'isolated_backup_restored';
const credentials = { email: 'restore-owner@example.invalid', password: 'SyntheticRestore123!' };
const makeApp = (sessionStore) => {
  const aiGateway = createFakeAiGateway();
  aiGateway.generateInterviewerTurn = async () => ({ decision: 'ASK_FOLLOW_UP', interviewerText: 'Could you give a specific example?' });
  return createApp({ aiGateway, sessionSecret: 'isolated-backup-drill-session-secret-value', sessionStore });
};
const makeStore = (mongoUrl) => MongoStore.create({ mongoUrl, collectionName: AUTH_SESSION_COLLECTION_NAME, stringify: false, ttl: 3600 });
const fileHash = async () => {
  const resume = await Resume.findOne().lean();
  assert.ok(resume?.gridFsFileId);
  const stream = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'resumes' }).openDownloadStream(resume.gridFsFileId);
  const hash = createHash('sha256');
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest('hex');
};

const directory = await mkdtemp(path.join(tmpdir(), 'interview-restore-drill-'));
let source;
let target;
let sourceStore;
let targetStore;
try {
  source = await MongoMemoryServer.create({ binary: { systemBinary: '/usr/bin/mongod' } });
  target = await MongoMemoryServer.create({ binary: { systemBinary: '/usr/bin/mongod' } });
  const sourcePort = new URL(source.getUri()).port;
  const targetPort = new URL(target.getUri()).port;
  assert.notEqual(sourcePort, targetPort);
  assert.notEqual(sourcePort, '27029');
  assert.notEqual(targetPort, '27029');
  await connectDatabase(source.getUri(sourceName));
  sourceStore = makeStore(source.getUri(sourceName));
  const agent = request.agent(makeApp(sourceStore));
  const registration = await agent.post('/api/v1/auth/register').send({ ...credentials, consentAccepted: true, consentVersion: 'synthetic-drill' }).expect(201);
  const originalCookie = registration.headers['set-cookie'];
  assert.ok(originalCookie?.length);
  await agent.patch('/api/v1/me').send({ selectedRoleId: 'backend-developer' }).expect(200);
  const resumeBytes = await createDocxResume('Synthetic Student');
  await agent.post('/api/v1/resume').attach('resume', resumeBytes, { filename: 'synthetic.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }).expect(201);
  const created = (await agent.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false, roundPack: 'BEHAVIORAL', mode: 'VIDEO', mediaConsent: { microphone: true, camera: true } }).expect(201)).body.data;
  let question = created.currentQuestion;
  for (let index = 0; index < 10; index += 1) {
    const media = index === 0 ? { source: 'VOICE_TRANSCRIPT', durationMs: 8000, videoAnalysisConsent: true, videoMetrics: { analysisVersion: 'frame-motion-v1', sampleCount: 4, motionLevel: 0.2, analysisDurationMs: 8000 } } : {};
    const result = (await agent.post(`/api/v1/interviews/${created.session.id}/answers`).set('Idempotency-Key', `backup-drill-${index}`).send({ questionId: question.id, answerText: `Synthetic example ${index}: I acted and learned from the result.`, ...media }).expect(200)).body.data;
    question = result.nextQuestion;
  }
  const conversation = (await agent.post('/api/v1/interviews').send({ roleId: 'backend-developer', useResume: false, conversationEnabled: true, mode: 'VIDEO', mediaConsent: { microphone: true, camera: true } }).expect(201)).body.data;
  const conversationRoute = `/api/v1/interviews/${conversation.session.id}/conversation`;
  const conversationQuestionId = conversation.currentQuestion.id;
  await agent.post(`${conversationRoute}/turns`).set('Idempotency-Key', 'restore-conversation-turn').send({ questionId: conversationQuestionId, answerText: 'A saved synthetic conversation answer.', source: 'VOICE_TRANSCRIPT', durationMs: 8000, quietAnalysisConsent: true, quietMetrics: { version: 'quiet-energy-prototype-v1', analyzedMs: 6000, quietMs: 400, gapCount: 1 }, videoAnalysisConsent: true, videoMetrics: { analysisVersion: 'frame-motion-v1', sampleCount: 4, motionLevel: 0.3, analysisDurationMs: 8000 } }).expect(200);
  const beforeHash = await fileHash();
  const beforeIndexes = await mongoose.connection.db.collection('users').indexes();
  assert.ok(beforeIndexes.some((index) => index.unique && index.key.email === 1));
  assert.ok(await mongoose.connection.db.collection(AUTH_SESSION_COLLECTION_NAME).countDocuments() > 0);
  await sourceStore.close();
  sourceStore = null;
  // No application writes are issued between the start and end of the dump.
  const inspected = await execFile('docker', ['image', 'inspect', 'mongo:latest', '--format', '{{.Id}}'], { timeout: 10_000 });
  const imageId = inspected.stdout.trim();
  assert.match(imageId, /^sha256:[a-f0-9]{64}$/);
  const dockerArgs = ['run', '--rm', '--pull=never', '--network=host', '--user', `${process.getuid()}:${process.getgid()}`, '--mount', `type=bind,src=${directory},dst=/backup`, imageId];
  await execFile('docker', [...dockerArgs, 'mongodump', '--host', '127.0.0.1', '--port', sourcePort, '--db', sourceName, '--archive=/backup/drill.archive', '--gzip'], { timeout: 120_000 });
  await disconnectDatabase();
  await execFile('docker', [...dockerArgs, 'mongorestore', '--host', '127.0.0.1', '--port', targetPort, '--archive=/backup/drill.archive', '--gzip', '--stopOnError', `--nsFrom=${sourceName}.*`, `--nsTo=${targetName}.*`], { timeout: 120_000 });
  await connectDatabase(target.getUri(targetName));
  targetStore = makeStore(target.getUri(targetName));
  assert.equal(await fileHash(), beforeHash);
  const restoredIndexes = await mongoose.connection.db.collection('users').indexes();
  assert.ok(restoredIndexes.some((index) => index.unique && index.key.email === 1));
  const restoredApp = makeApp(targetStore);
  // A backup may contain valid sessions: prove this only in an isolated target.
  const restoredCookieUser = await request(restoredApp).get('/api/v1/me').set('Cookie', originalCookie).expect(200);
  assert.equal(restoredCookieUser.body.data.user.id, registration.body.data.user.id);
  const restored = request.agent(restoredApp);
  await restored.post('/api/v1/auth/login').send(credentials).expect(200);
  const report = (await restored.get(`/api/v1/interviews/${created.session.id}/report`).expect(200)).body.data.report;
  assert.equal(report.result.completedQuestionCount, 10);
  assert.equal(report.items.filter((item) => item.evaluation?.kind === 'STAR').length, 10);
  assert.equal(report.items[0].voiceMetrics.durationMs, 8000);
  assert.equal(report.items[0].videoMetrics.motionLevel, 0.2);
  const restoredConversation = (await restored.get(conversationRoute).query({ questionId: conversationQuestionId }).expect(200)).body.data;
  assert.equal(restoredConversation.turns[0].answerText, 'A saved synthetic conversation answer.');
  assert.equal(restoredConversation.turns[0].interviewerText, 'Could you give a specific example?');
  assert.equal(restoredConversation.turns[0].media.quietMetrics.gapCount, 1);
  assert.equal(restoredConversation.turns[0].media.videoMetrics.motionLevel, 0.3);
  assert.equal((await restored.get('/api/v1/resume').expect(200)).body.data.resume.originalName, 'synthetic.docx');
  const other = request.agent(restoredApp);
  await other.post('/api/v1/auth/register').send({ email: 'restore-other@example.invalid', password: credentials.password, consentAccepted: true, consentVersion: 'synthetic-drill' }).expect(201);
  await other.get(`/api/v1/interviews/${created.session.id}/report`).expect(404);
  await other.get(conversationRoute).query({ questionId: conversationQuestionId }).expect(404);
  assert.equal((await other.get('/api/v1/resume').expect(200)).body.data.resume, null);
  console.log(JSON.stringify({ passed: true, synthetic: true, isolated: true, imageId, answers: 10, conversationTurn: true, cameraVoiceAndQuietMetrics: true, resumeIntegrity: true, uniqueIndex: true, ownerIsolation: true, restoredLogin: true, restoredExistingSession: true }));
} finally {
  await sourceStore?.close();
  await targetStore?.close();
  await disconnectDatabase();
  await source?.stop();
  await target?.stop();
  await rm(directory, { recursive: true, force: true });
}
