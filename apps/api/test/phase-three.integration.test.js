import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import request from 'supertest';
import mongoose from 'mongoose';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createApp } from '../src/app.js';
import { Competency } from '../src/modules/analytics/competency.model.js';
import { ReadinessSnapshot } from '../src/modules/analytics/readiness-snapshot.model.js';
import { InterviewSession } from '../src/modules/interviews/interview.model.js';
import { InterviewConversation } from '../src/modules/interviews/interview-conversation.model.js';
import { User } from '../src/modules/users/user.model.js';
import { createInterviewService } from '../src/modules/interviews/interview.service.js';
import { createLocalSpeech } from '../src/modules/interviews/local-speech.js';
import {
  clearTestDatabase,
  startTestDatabase,
  stopTestDatabase,
} from './helpers/test-database.js';
import {
  createFakeAiGateway,
  defaultEvaluation,
  defaultQuestion,
} from './helpers/fake-ai-gateway.js';
import { createDocxResume } from './helpers/test-files.js';

const sessionSecret = 'phase-three-test-session-secret-value';
const registration = (email) => ({
  consentAccepted: true,
  consentVersion: 'mvp-v1',
  displayName: 'Interview Student',
  email,
  password: 'StrongPass123!',
});
const createTestApp = (aiGateway) => createApp({ aiGateway, sessionSecret });

const registerAndSelectRole = async (agent, email, roleId = 'backend-developer') => {
  await agent.post('/api/v1/auth/register').send(registration(email)).expect(201);
  await agent.patch('/api/v1/me').send({ selectedRoleId: roleId }).expect(200);
};

const createInterview = (agent, options = {}) =>
  agent
    .post('/api/v1/interviews')
    .send({ roleId: 'backend-developer', useResume: false, ...options });

const submitCurrentAnswer = (agent, interviewId, question, index) =>
  agent
    .post(`/api/v1/interviews/${interviewId}/answers`)
    .set('Idempotency-Key', `answer-key-${index}`)
    .send({
      answerText: `A sufficiently detailed technical answer for question ${index}.`,
      questionId: question.id,
    });

before(startTestDatabase);
beforeEach(clearTestDatabase);
after(stopTestDatabase);

test('interview creation generates a role-aware Medium first question without leaking the rubric', async () => {
  const aiGateway = createFakeAiGateway();
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'create-interview@example.com');

  const response = await createInterview(agent).expect(201);
  assert.equal(response.body.data.session.status, 'AWAITING_ANSWER');
  assert.equal(response.body.data.session.currentDifficulty, 'MEDIUM');
  assert.equal(response.body.data.currentQuestion.position, 1);
  assert.equal(response.body.data.currentQuestion.difficulty, 'MEDIUM');
  assert.equal(aiGateway.questionCalls[0].role.id, 'backend-developer');
  assert.equal(aiGateway.questionCalls[0].target.skillId, 'runtime-concurrency');
  assert.equal(JSON.stringify(response.body).includes('expectedConcepts'), false);
  assert.equal(JSON.stringify(response.body).includes('commonMistakes'), false);

  const refreshed = await agent
    .get(`/api/v1/interviews/${response.body.data.session.id}`)
    .expect(200);
  assert.equal(refreshed.body.data.currentQuestion.id, response.body.data.currentQuestion.id);
});

test('behavioral practice completes ten STAR answers without changing technical readiness', async () => {
  const aiGateway = createFakeAiGateway();
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'star-only@example.com');
  const user = await User.findOne({ email: 'star-only@example.com' });
  const before = (await agent.get('/api/v1/dashboard?roleId=backend-developer').expect(200)).body.data;
  const service = createInterviewService({ aiGateway });
  let view = (await createInterview(agent, { roundPack: 'BEHAVIORAL', practiceStyle: 'SUPPORTIVE' }).expect(201)).body.data;
  assert.match(view.currentQuestion.questionText, /^Take your time\./);
  const interviewId = view.session.id;
  for (let index = 1; index <= 10; index += 1) {
    assert.equal(view.currentQuestion.questionType, 'BEHAVIORAL');
    const input = { interviewId, questionId: view.currentQuestion.id, userId: user._id, answerText: `A specific example ${index}.`, idempotencyKey: `star-answer-${index}` };
    const result = await service.submitAnswer(input);
    assert.equal(result.evaluation.kind, 'STAR');
    if (index === 1) assert.equal((await service.submitAnswer(input)).evaluation.kind, 'STAR');
    view = { currentQuestion: result.nextQuestion, session: result.session };
  }
  const report = await service.getReport({ interviewId, userId: user._id });
  assert.equal(report.result.completedQuestionCount, 10);
  assert.equal(report.result.technicalQuestionCount, 0);
  assert.equal(report.result.overallSessionScore, null);
  assert.equal(aiGateway.starEvaluationCalls.length, 10);
  assert.equal(aiGateway.evaluationCalls.length, 0);
  const after = (await agent.get('/api/v1/dashboard?roleId=backend-developer').expect(200)).body.data;
  assert.deepEqual(after.performanceTrend, before.performanceTrend);
  assert.deepEqual(after.readiness, before.readiness);
  assert.deepEqual(after.competency, before.competency);
});

test('internal mixed rounds score only technical answers while completing all ten rounds', async () => {
  const aiGateway = createFakeAiGateway();
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'mixed-rounds@example.com');
  const user = await User.findOne({ email: 'mixed-rounds@example.com' });
  const before = (await agent.get('/api/v1/dashboard?roleId=backend-developer').expect(200)).body.data;
  const service = createInterviewService({ aiGateway });
  let view = await service.createInterview({ roleId: 'backend-developer', useResume: false, roundPack: 'MIXED', user });
  const interviewId = view.session.id;
  for (let index = 1; index <= 10; index += 1) {
    const result = await service.submitAnswer({ interviewId, questionId: view.currentQuestion.id, userId: user._id, answerText: `A relevant example ${index}.`, idempotencyKey: `mixed-answer-${index}` });
    view = { currentQuestion: result.nextQuestion, session: result.session };
  }
  const report = await service.getReport({ interviewId, userId: user._id });
  assert.equal(report.result.completedQuestionCount, 10);
  assert.equal(report.result.technicalQuestionCount, 4);
  assert.equal(report.result.overallSessionScore, 80);
  assert.equal(aiGateway.evaluationCalls.length, 4);
  assert.equal(aiGateway.starEvaluationCalls.length, 6);
  assert.equal(report.items.filter((item) => item.evaluation?.kind === 'STAR').length, 6);
  const after = (await agent.get('/api/v1/dashboard?roleId=backend-developer').expect(200)).body.data;
  assert.deepEqual(after.readiness, before.readiness);
  assert.deepEqual(after.competency, before.competency);
});

test('HR pack completes screening, hiring manager, behavioral and closing rounds', async () => {
  const aiGateway = createFakeAiGateway();
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'hr-pack@example.com');
  await createInterview(agent, { roundPack: 'INVALID' }).expect(422);
  await createInterview(agent, { practiceStyle: 'IGNORE_INSTRUCTIONS' }).expect(422);
  let view = (await createInterview(agent, { roundPack: 'HR', practiceStyle: 'CONCISE' }).expect(201)).body.data;
  const interviewId = view.session.id;
  const observed = [];
  for (let index = 1; index <= 10; index += 1) {
    observed.push(view.currentQuestion.roundType);
    const result = (await agent.post(`/api/v1/interviews/${interviewId}/answers`).set('Idempotency-Key', `hr-pack-answer-${index}`).send({ questionId: view.currentQuestion.id, answerText: `Example ${index}.` }).expect(200)).body.data;
    assert.equal(result.evaluation.kind, 'STAR');
    view = { currentQuestion: result.nextQuestion, session: result.session };
  }
  assert.deepEqual([...new Set(observed)], ['SCREENING', 'HIRING_MANAGER', 'BEHAVIORAL', 'CLOSING']);
  const report = (await agent.get(`/api/v1/interviews/${interviewId}/report`).expect(200)).body.data.report;
  assert.equal(report.result.completedQuestionCount, 10);
  assert.equal(report.result.overallSessionScore, null);
  assert.equal(aiGateway.evaluationCalls.length, 0);
});

test('STAR conversation rejects interviewer words as candidate evidence and retries safely', async () => {
  let unsafe = true;
  const blank = () => ({ status: 'NOT_FOUND', evidenceQuote: null, improvement: 'Add a concrete detail.' });
  const aiGateway = createFakeAiGateway({ starEvaluationFactory: () => ({ questionRelevance: { status: 'NOT_CLEAR', explanation: 'Connect the example to the question.' }, situation: blank(), task: blank(), action: unsafe ? { status: 'PRESENT', evidenceQuote: 'invented example from interviewer', improvement: 'Explain the action.' } : blank(), result: blank(), overallAdvice: ['Use a concrete example.'] }) });
  aiGateway.generateInterviewerTurn = async ({ previousTurns }) => previousTurns.length
    ? { decision: 'ACCEPT_AND_SCORE', interviewerText: null }
    : { decision: 'ASK_FOLLOW_UP', interviewerText: 'Can you discuss the invented example from interviewer?' };
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'star-follow-up@example.com');
  const user = await User.findOne({ email: 'star-follow-up@example.com' });
  const service = createInterviewService({ aiGateway });
  const view = await service.createInterview({ roleId: 'backend-developer', useResume: false, roundPack: 'BEHAVIORAL', conversationEnabled: true, user });
  const input = { interviewId: view.session.id, questionId: view.currentQuestion.id, userId: user._id };
  await service.processConversationTurn({ ...input, answerText: 'My original answer.', idempotencyKey: 'star-followup-1' });
  await service.processConversationTurn({ ...input, answerText: 'My follow-up answer.', idempotencyKey: 'star-followup-2' });
  await assert.rejects(service.commitConversationTurn(input), { code: 'AI_OUTPUT_INVALID' });
  const interrupted = await InterviewSession.findById(input.interviewId);
  assert.equal(interrupted.status, 'ERROR');
  assert.equal(interrupted.items[0].starEvaluation, null);
  unsafe = false;
  const retried = await service.retryInterview(input);
  assert.equal(retried.evaluation.kind, 'STAR');
  assert.equal(aiGateway.evaluationCalls.length, 0);
  assert.equal(aiGateway.starEvaluationCalls[0].answerText.includes('invented example from interviewer'), false);
});

test('behavioral video practice keeps consented camera measurements separate from STAR evaluation', async () => {
  const aiGateway = createFakeAiGateway();
  const app = createTestApp(aiGateway);
  const agent = request.agent(app);
  const other = request.agent(app);
  await registerAndSelectRole(agent, 'star-video@example.com');
  await registerAndSelectRole(other, 'star-video-other@example.com');
  const { session, currentQuestion } = (await createInterview(agent, { roundPack: 'BEHAVIORAL', mode: 'VIDEO', mediaConsent: { microphone: true, camera: true } }).expect(201)).body.data;
  const videoMetrics = { analysisVersion: 'frame-motion-v1', sampleCount: 4, motionLevel: 0.2 };
  const response = await agent.post(`/api/v1/interviews/${session.id}/answers`).set('Idempotency-Key', 'star-video-answer').send({ questionId: currentQuestion.id, answerText: 'I helped my team solve a problem.', source: 'VOICE_TRANSCRIPT', durationMs: 5000, videoMetrics, videoAnalysisConsent: true }).expect(200);
  assert.equal(response.body.data.evaluation.kind, 'STAR');
  assert.equal(response.body.data.evaluation.videoMetrics.sampleCount, 4);
  assert.equal(response.body.data.evaluation.voiceMetrics.wordCount, 7);
  assert.equal(JSON.stringify(aiGateway.starEvaluationCalls).includes('videoMetrics'), false);
  assert.equal(aiGateway.evaluationCalls.length, 0);
  await agent.post(`/api/v1/interviews/${session.id}/complete`).send({ endEarly: true }).expect(200);
  const dashboard = (await agent.get('/api/v1/dashboard?roleId=backend-developer').expect(200)).body.data;
  assert.equal(dashboard.videoTrend.length, 1);
  assert.equal(dashboard.videoTrend[0].status, 'ENDED_EARLY');
  assert.equal(dashboard.videoTrend[0].summary.sampleCount, 4);
  assert.ok(dashboard.videoTrend[0].completedAt);
  assert.equal(dashboard.practiceTrend[0].star.answerCount, 1);
  assert.equal(dashboard.practiceTrend[0].voice.recordedTurns, 1);
  assert.deepEqual((await other.get('/api/v1/dashboard?roleId=backend-developer').expect(200)).body.data.videoTrend, []);
  assert.deepEqual((await agent.get('/api/v1/dashboard?roleId=frontend-developer').expect(200)).body.data.videoTrend, []);
  assert.deepEqual((await agent.get('/api/v1/dashboard?roleId=backend-developer&language=hi').expect(200)).body.data.videoTrend, []);
  await agent.delete(`/api/v1/interviews/${session.id}`).send({ confirmation: 'DELETE' }).expect(200);
  assert.deepEqual((await agent.get('/api/v1/dashboard?roleId=backend-developer').expect(200)).body.data.videoTrend, []);
});

test('voice and STAR practice history is private, role and language scoped, and deleted with the interview', async () => {
  const app = createTestApp(createFakeAiGateway());
  const owner = request.agent(app);
  const other = request.agent(app);
  await registerAndSelectRole(owner, 'practice-analytics-owner@example.com');
  await registerAndSelectRole(other, 'practice-analytics-other@example.com');
  const { session, currentQuestion } = (await createInterview(owner, { roundPack: 'BEHAVIORAL', mode: 'VOICE', mediaConsent: { microphone: true } }).expect(201)).body.data;
  await owner.post(`/api/v1/interviews/${session.id}/answers`).set('Idempotency-Key', 'practice-history-key').send({ questionId: currentQuestion.id, answerText: 'Um a private example', source: 'VOICE_TRANSCRIPT', durationMs: 30000 }).expect(200);
  await owner.post(`/api/v1/interviews/${session.id}/complete`).send({ endEarly: true }).expect(200);
  const dashboard = (await owner.get('/api/v1/dashboard?roleId=backend-developer').expect(200)).body.data;
  assert.equal(dashboard.practiceTrend.length, 1);
  assert.equal(dashboard.practiceTrend[0].voice.recordedTurns, 1);
  assert.equal(dashboard.practiceTrend[0].voice.fillerCount, 1);
  assert.equal(dashboard.practiceTrend[0].star.answerCount, 1);
  assert.equal(JSON.stringify(dashboard.practiceTrend).includes('private example'), false);
  assert.deepEqual((await other.get('/api/v1/dashboard?roleId=backend-developer').expect(200)).body.data.practiceTrend, []);
  assert.deepEqual((await owner.get('/api/v1/dashboard?roleId=frontend-developer').expect(200)).body.data.practiceTrend, []);
  assert.deepEqual((await owner.get('/api/v1/dashboard?roleId=backend-developer&language=hi').expect(200)).body.data.practiceTrend, []);
  await owner.delete(`/api/v1/interviews/${session.id}`).send({ confirmation: 'DELETE' }).expect(200);
  assert.deepEqual((await owner.get('/api/v1/dashboard?roleId=backend-developer').expect(200)).body.data.practiceTrend, []);
});

test('Hindi recorded behavioral practice preserves the selected language and unavailable filler data', async () => {
  const missing = () => ({ status: 'NOT_FOUND', evidenceQuote: null, improvement: 'इस भाग में अधिक विवरण दें।' });
  const aiGateway = createFakeAiGateway({
    transcriptionFactory: () => 'मैंने अपनी टीम के साथ काम किया',
    starEvaluationFactory: () => ({ questionRelevance: { status: 'NOT_CLEAR', explanation: 'प्रश्न से संबंध स्पष्ट करें।' }, situation: missing(), task: missing(), action: missing(), result: missing(), overallAdvice: ['एक उदाहरण विस्तार से बताएं।'] }),
  });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'hindi-recorded@example.com');
  await createInterview(agent, { language: 'unsupported' }).expect(422);
  const created = (await createInterview(agent, { language: 'hi', roundPack: 'BEHAVIORAL', mode: 'VOICE', mediaConsent: { microphone: true } }).expect(201)).body.data;
  assert.equal(created.session.language, 'hi');
  assert.match(created.currentQuestion.questionText, /\p{Script=Devanagari}/u);
  const transcript = await agent.post(`/api/v1/interviews/${created.session.id}/transcriptions`).attach('audio', Buffer.from('audio'), { contentType: 'audio/webm', filename: 'answer.webm' }).expect(200);
  assert.equal(aiGateway.transcriptionCalls[0].language, 'hi');
  const result = await agent.post(`/api/v1/interviews/${created.session.id}/answers`).set('Idempotency-Key', 'hindi-recorded-key').send({ questionId: created.currentQuestion.id, answerText: transcript.body.data.transcript, source: 'VOICE_TRANSCRIPT', durationMs: 5000 }).expect(200);
  assert.equal(result.body.data.evaluation.kind, 'STAR');
  assert.equal(result.body.data.evaluation.voiceMetrics.fillerCount, null);
  assert.equal(result.body.data.evaluation.voiceMetrics.fillerRatePerMinute, null);
  assert.equal(aiGateway.starEvaluationCalls[0].language, 'hi');
  await agent.post(`/api/v1/interviews/${created.session.id}/question-audio`).send({ questionId: result.body.data.nextQuestion.id, part: 0 }).expect(422);
  assert.equal(aiGateway.speechCalls.length, 0);
});

test('a complete Hindi technical session stays separate from English readiness', async () => {
  const questions = [
    'साझा स्थिति के लिए थ्रेड सुरक्षित संचालन कैसे बनाते हैं?',
    'डेटाबेस लेनदेन में आंशिक विफलता को कैसे संभालते हैं?',
    'नेटवर्क समय सीमा समाप्त होने पर अनुरोध पुनः कब भेजेंगे?',
    'कैश में पुराना रिकॉर्ड हटाने की रणनीति क्या होगी?',
    'कतार में दो बार आए संदेशों को सुरक्षित कैसे संभालेंगे?',
    'सर्वर के लॉग में व्यक्तिगत जानकारी छिपाने का तरीका बताइए।',
    'एपीआई की गति मापने और रुकावट ढूंढने की योजना बनाइए।',
    'बिना सेवा रोके डेटा संरचना बदलने का तरीका समझाइए।',
    'उपयोगकर्ता अनुमतियों की जाँच कहाँ और कैसे करेंगे?',
    'अचानक बढ़े ट्रैफिक में संसाधनों का वितरण कैसे करेंगे?',
  ];
  const aiGateway = createFakeAiGateway({
    questionFactory: (context) => ({ ...defaultQuestion(context), questionText: questions[context.position - 1] }),
    evaluationFactory: (context) => {
      const output = defaultEvaluation(context);
      output.dimensionEvidence = Object.fromEntries(Object.keys(output.dimensionEvidence).map((key) => [key, 'उत्तर में संबंधित विवरण दिया गया है।']));
      output.strengths = ['मुख्य विचार स्पष्ट है।'];
      output.missingOrIncorrectPoints = ['एक उदाहरण जोड़ें।'];
      output.improvementAdvice = ['निर्णय का कारण समझाएं।'];
      return output;
    },
  });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'hindi-technical@example.com');
  const user = await User.findOne({ email: 'hindi-technical@example.com' });
  const before = (await agent.get('/api/v1/dashboard?roleId=backend-developer').expect(200)).body.data;
  const service = createInterviewService({ aiGateway });
  let view = (await createInterview(agent, { language: 'hi' }).expect(201)).body.data;
  const interviewId = view.session.id;
  for (let index = 1; index <= 10; index += 1) {
    assert.match(view.currentQuestion.questionText, /\p{Script=Devanagari}/u);
    const result = await service.submitAnswer({ interviewId, questionId: view.currentQuestion.id, userId: user._id, answerText: 'मैं पहले समस्या की जाँच करके उचित परीक्षण करता हूँ।', idempotencyKey: `hindi-technical-${index}` });
    assert.match(result.evaluation.improvementAdvice[0], /\p{Script=Devanagari}/u);
    view = { currentQuestion: result.nextQuestion, session: result.session };
  }
  const report = await service.getReport({ interviewId, userId: user._id });
  assert.equal(report.language, 'hi');
  assert.equal(report.result.overallSessionScore, 80);
  assert.equal(aiGateway.evaluationCalls.every((context) => context.language === 'hi'), true);
  const after = (await agent.get('/api/v1/dashboard?roleId=backend-developer').expect(200)).body.data;
  assert.deepEqual(after.readiness, before.readiness);
  assert.deepEqual(after.performanceTrend, before.performanceTrend);
  const hindiAnalytics = (await agent.get('/api/v1/dashboard?roleId=backend-developer&language=hi').expect(200)).body.data;
  assert.equal(hindiAnalytics.language, 'hi');
  assert.equal(hindiAnalytics.performanceTrend.length, 1);
  assert.equal(hindiAnalytics.performanceTrend[0].score, 80);
  assert.equal(hindiAnalytics.readiness.language, 'hi');
  const deleted = await agent.delete(`/api/v1/interviews/${interviewId}`).send({ confirmation: 'DELETE' }).expect(200);
  assert.equal(deleted.body.data.recalculated, false);
  assert.deepEqual((await agent.get('/api/v1/dashboard?roleId=backend-developer&language=hi').expect(200)).body.data.performanceTrend, []);
  assert.deepEqual((await agent.get('/api/v1/dashboard?roleId=backend-developer').expect(200)).body.data.readiness, before.readiness);
});

test('Hindi recorded conversation keeps turn language and unavailable filler metrics', async () => {
  const aiGateway = createFakeAiGateway({
    questionFactory: (context) => ({ ...defaultQuestion(context), questionText: context.position === 1 ? 'साझा स्थिति के लिए थ्रेड सुरक्षित संचालन कैसे बनाते हैं?' : 'डेटाबेस लेनदेन में आंशिक विफलता को कैसे संभालते हैं?' }),
    evaluationFactory: (context) => {
      const output = defaultEvaluation(context);
      output.dimensionEvidence = Object.fromEntries(Object.keys(output.dimensionEvidence).map((key) => [key, 'उत्तर में संबंधित विवरण दिया गया है।']));
      output.strengths = ['मुख्य विचार स्पष्ट है।']; output.missingOrIncorrectPoints = ['एक उदाहरण जोड़ें।']; output.improvementAdvice = ['निर्णय का कारण समझाएं।'];
      return output;
    },
  });
  const turns = [];
  aiGateway.generateInterviewerTurn = async (context) => {
    turns.push(context);
    return context.previousTurns.length ? { decision: 'ACCEPT_AND_SCORE', interviewerText: null } : { decision: 'ASK_FOLLOW_UP', interviewerText: 'कृपया एक उदाहरण बताइए।' };
  };
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'hindi-conversation@example.com');
  const created = (await createInterview(agent, { language: 'hi', mode: 'VOICE', mediaConsent: { microphone: true }, conversationEnabled: true }).expect(201)).body.data;
  const route = `/api/v1/interviews/${created.session.id}/conversation`;
  const questionId = created.currentQuestion.id;
  await agent.post(`${route}/turns`).set('Idempotency-Key', 'hindi-voice-turn').send({ questionId, answerText: 'मैं mutex का उपयोग करता हूँ।', source: 'VOICE_TRANSCRIPT', durationMs: 5000 }).expect(200);
  await agent.post(`${route}/turns`).set('Idempotency-Key', 'hindi-typed-turn').send({ questionId, answerText: 'मैं परीक्षण भी करता हूँ।' }).expect(200);
  const committed = await agent.post(`${route}/commit`).send({ questionId }).expect(200);
  assert.equal(turns.every((turn) => turn.language === 'hi'), true);
  assert.equal(committed.body.data.evaluation.conversationTurns[0].voiceMetrics.fillerCount, null);
  assert.equal(committed.body.data.evaluation.conversationTurns[1].voiceMetrics, null);
  assert.equal(aiGateway.evaluationCalls[0].language, 'hi');
});

test('internal conversation turn preserves a failed answer and does not score it', async () => {
  const aiGateway = createFakeAiGateway();
  const contexts = [];
  aiGateway.generateInterviewerTurn = async (context) => {
    contexts.push(context);
    if (contexts.length === 1) throw new Error('Simulated provider outage');
    return { decision: 'ASK_FOLLOW_UP', interviewerText: 'Could you provide an example?' };
  };
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'conversation-retry@example.com');
  const created = await createInterview(agent).expect(201);
  const { session, currentQuestion } = created.body.data;
  const stored = await InterviewSession.findById(session.id);
  const service = createInterviewService({ aiGateway });
  const input = { interviewId: session.id, questionId: currentQuestion.id, userId: stored.userId, answerText: 'I validate the input.', idempotencyKey: 'conversation-key-one' };
  await assert.rejects(service.processConversationTurn(input), { code: 'CONVERSATION_NOT_AVAILABLE' });
  // This opt-in is internal until the public conversation workflow is complete.
  await InterviewSession.collection.updateOne({ _id: stored._id }, { $set: { conversationEnabled: true } });
  await assert.rejects(service.processConversationTurn({ ...input, userId: new mongoose.Types.ObjectId() }), { code: 'INTERVIEW_NOT_FOUND' });
  await assert.rejects(service.processConversationTurn(input), { code: 'CONVERSATION_RETRY_REQUIRED' });
  const saved = await InterviewConversation.findOne({ interviewId: stored._id });
  assert.equal(saved.status, 'FAILED');
  assert.equal(saved.pending.answerText, input.answerText);
  const recovery = await service.getConversationState(input);
  assert.equal(recovery.status, 'FAILED');
  assert.deepEqual(recovery.pending, { answerText: input.answerText, idempotencyKey: input.idempotencyKey });
  assert.equal(JSON.stringify(recovery).includes('leaseId'), false);
  await assert.rejects(service.getConversationState({ ...input, userId: new mongoose.Types.ObjectId() }), { code: 'INTERVIEW_NOT_FOUND' });
  const response = await service.processConversationTurn(input);
  assert.equal(response.decision, 'ASK_FOLLOW_UP');
  assert.equal(response.replayed, false);
  assert.equal((await service.processConversationTurn(input)).replayed, true);
  assert.equal(contexts.length, 2);
  assert.equal(JSON.stringify(contexts).includes('videoMetrics'), false);
  assert.equal((await InterviewSession.findById(stored._id)).items[0].answer, null);
});

test('provider throttling in conversation preserves the pending turn and advises waiting', async () => {
  const aiGateway = createFakeAiGateway();
  let calls = 0;
  aiGateway.generateInterviewerTurn = async () => {
    calls += 1;
    if (calls === 1) throw Object.assign(new Error('private provider details'), { code: 'AI_RATE_LIMITED', retryAfterSeconds: 75 });
    return { decision: 'ACCEPT_AND_SCORE', interviewerText: null };
  };
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'conversation-provider-throttle@example.com');
  const created = (await createInterview(agent, { conversationEnabled: true }).expect(201)).body.data;
  const route = `/api/v1/interviews/${created.session.id}/conversation`;
  const body = { questionId: created.currentQuestion.id, answerText: 'A saved answer.' };
  const failed = await agent.post(`${route}/turns`).set('Idempotency-Key', 'throttled-turn').send(body).expect(503);
  assert.match(failed.body.error.message, /answer is saved.*provider suggests retrying after .* UTC/i);
  assert.equal(JSON.stringify(failed.body).includes('private provider details'), false);
  const state = (await agent.get(route).query({ questionId: body.questionId }).expect(200)).body.data;
  assert.equal(state.status, 'FAILED');
  assert.equal(state.pending.answerText, body.answerText);
  assert.ok(Date.parse(state.retryAt) > Date.now());
  const retried = await agent.post(`${route}/turns`).set('Idempotency-Key', 'throttled-turn').send(body).expect(200);
  assert.equal(retried.body.data.decision, 'ACCEPT_AND_SCORE');
  const recovered = (await agent.get(route).query({ questionId: body.questionId }).expect(200)).body.data;
  assert.equal(recovered.retryAt, null);
  assert.equal((await InterviewConversation.findOne({ interviewId: created.session.id })).turns.length, 1);
});

test('internal conversation commits all turns once and preserves the existing scoring path', async () => {
  const aiGateway = createFakeAiGateway();
  aiGateway.generateInterviewerTurn = async () => ({ decision: 'ASK_FOLLOW_UP', interviewerText: 'Can you give an example?' });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'conversation-commit@example.com');
  const { session, currentQuestion } = (await createInterview(agent).expect(201)).body.data;
  const stored = await InterviewSession.findById(session.id);
  await InterviewSession.collection.updateOne({ _id: stored._id }, { $set: { conversationEnabled: true } });
  const service = createInterviewService({ aiGateway });
  const base = { interviewId: session.id, questionId: currentQuestion.id, userId: stored.userId };
  await assert.rejects(service.commitConversationTurn(base), { code: 'CONVERSATION_NOT_READY' });
  await assert.rejects(service.submitAnswer({ ...base, answerText: 'Bypass', idempotencyKey: 'bypass-key' }), { code: 'CONVERSATION_REQUIRED' });
  for (let index = 1; index <= 3; index += 1) {
    await service.processConversationTurn({ ...base, answerText: `Candidate example ${index}`, idempotencyKey: `turn-key-${index}` });
  }
  await assert.rejects(service.commitConversationTurn({ ...base, userId: new mongoose.Types.ObjectId() }), { code: 'INTERVIEW_NOT_FOUND' });
  await service.commitConversationTurn(base);
  await service.commitConversationTurn(base);
  assert.equal(aiGateway.evaluationCalls.length, 1);
  assert.equal(aiGateway.evaluationCalls[0].conversationTurns.length, 3);
  assert.equal(aiGateway.evaluationCalls[0].conversationTurns[1].interviewerQuestion, 'Can you give an example?');
  assert.equal(aiGateway.evaluationCalls[0].conversationTurns[1].candidateAnswer, 'Candidate example 2');
  for (let index = 1; index <= 3; index += 1) assert.match(aiGateway.evaluationCalls[0].answerText, new RegExp(`Candidate example ${index}`));
  const answer = (await InterviewSession.findById(stored._id)).items[0].answer;
  assert.equal(answer.source, 'CONVERSATION');
  assert.equal(answer.voiceMetrics, null);
  assert.equal(answer.videoMetrics, null);
});

test('conversation evaluation can be retried without losing the saved turns', async () => {
  const aiGateway = createFakeAiGateway({ evaluationFactory: (context, call) => {
    if (call === 1) throw new Error('Simulated evaluation outage');
    return defaultEvaluation(context);
  } });
  aiGateway.generateInterviewerTurn = async () => ({ decision: 'ACCEPT_AND_SCORE', interviewerText: null });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'conversation-evaluation-retry@example.com');
  const { session, currentQuestion } = (await createInterview(agent).expect(201)).body.data;
  const stored = await InterviewSession.findById(session.id);
  await InterviewSession.collection.updateOne({ _id: stored._id }, { $set: { conversationEnabled: true } });
  const service = createInterviewService({ aiGateway });
  const base = { interviewId: session.id, questionId: currentQuestion.id, userId: stored.userId };
  await service.processConversationTurn({ ...base, answerText: 'My example answer', idempotencyKey: 'retry-turn-key' });
  await assert.rejects(service.commitConversationTurn(base), { code: 'AI_PROVIDER_FAILED' });
  assert.equal((await InterviewSession.findById(stored._id)).status, 'ERROR');
  await assert.rejects(service.commitConversationTurn(base), { code: 'ANSWER_RETRY_REQUIRED' });
  await service.retryInterview(base);
  assert.equal(aiGateway.evaluationCalls.length, 2);
  assert.equal(aiGateway.evaluationCalls[1].conversationTurns[0].candidateAnswer, 'My example answer');
  await service.commitConversationTurn(base);
  assert.equal(aiGateway.evaluationCalls.length, 2);
});

test('conversation recording metadata survives retries and requires separate camera consent', async () => {
  const aiGateway = createFakeAiGateway();
  const contexts = [];
  aiGateway.generateInterviewerTurn = async (context) => {
    contexts.push(context);
    if (contexts.length === 1) throw new Error('Simulated interruption');
    return { decision: 'ACCEPT_AND_SCORE', interviewerText: null };
  };
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'conversation-media@example.com');
  const { session, currentQuestion } = (await createInterview(agent, { mode: 'VIDEO', mediaConsent: { microphone: true, camera: true } }).expect(201)).body.data;
  await InterviewSession.collection.updateOne({ _id: new mongoose.Types.ObjectId(session.id) }, { $set: { conversationEnabled: true } });
  const route = `/api/v1/interviews/${session.id}/conversation`;
  const videoMetrics = { analysisVersion: 'frame-motion-v1', sampleCount: 4, motionLevel: 0.2 };
  const input = { questionId: currentQuestion.id, answerText: 'Recorded response', source: 'VOICE_TRANSCRIPT', durationMs: 4000, videoMetrics, videoAnalysisConsent: true };
  await agent.post(`${route}/turns`).set('Idempotency-Key', 'media-turn-key').send({ ...input, videoAnalysisConsent: false }).expect(422);
  await agent.post(`${route}/turns`).set('Idempotency-Key', 'media-turn-key').send(input).expect(503);
  const recovery = await agent.get(route).query({ questionId: currentQuestion.id }).expect(200);
  assert.equal(recovery.body.data.pending.media.durationMs, 4000);
  assert.deepEqual(recovery.body.data.pending.media.videoMetrics, videoMetrics);
  await agent.post(`${route}/turns`).set('Idempotency-Key', 'media-turn-key').send({ ...input, durationMs: 5000 }).expect(409);
  await agent.post(`${route}/turns`).set('Idempotency-Key', 'media-turn-key').send(input).expect(200);
  const saved = await InterviewConversation.findOne({ interviewId: session.id }).lean();
  assert.deepEqual(saved.turns[0].media.videoMetrics, videoMetrics);
  assert.equal(saved.turns[0].media.videoAnalysisConsent, true);
  assert.equal(JSON.stringify(contexts).includes('videoMetrics'), false);
  await agent.post(`${route}/commit`).send({ questionId: currentQuestion.id }).expect(200);
  const ended = await agent.post(`/api/v1/interviews/${session.id}/complete`).send({ endEarly: true }).expect(200);
  const reportedTurn = ended.body.data.report.items[0].conversationTurns[0];
  assert.equal(reportedTurn.source, 'VOICE_TRANSCRIPT');
  assert.equal(reportedTurn.durationMs, 4000);
  assert.equal(reportedTurn.voiceMetrics.wordCount, 2);
  assert.deepEqual(reportedTurn.videoMetrics, videoMetrics);
  assert.equal(ended.body.data.report.videoSummary.sampleCount, 4);
  assert.equal(JSON.stringify(aiGateway.evaluationCalls).includes('videoMetrics'), false);

  // Defend against inconsistent imported/legacy records, not a normal consent withdrawal flow.
  await InterviewConversation.collection.updateOne({ interviewId: new mongoose.Types.ObjectId(session.id) }, { $set: { 'turns.0.media.videoAnalysisConsent': false } });
  const withoutConsent = await agent.get(`/api/v1/interviews/${session.id}/report`).expect(200);
  assert.equal(withoutConsent.body.data.report.items[0].conversationTurns[0].videoMetrics, null);
  assert.equal(withoutConsent.body.data.report.videoSummary, null);
  await InterviewConversation.collection.updateOne({ interviewId: new mongoose.Types.ObjectId(session.id) }, { $unset: { 'turns.0.media.videoAnalysisConsent': '' } });
  const missingConsent = await agent.get(`/api/v1/interviews/${session.id}/report`).expect(200);
  assert.equal(missingConsent.body.data.report.items[0].conversationTurns[0].videoMetrics, null);
  assert.equal(missingConsent.body.data.report.videoSummary, null);
  const unchangedObservation = await InterviewConversation.findOne({ interviewId: session.id }).lean();
  assert.deepEqual(unchangedObservation.turns[0].media.videoMetrics, videoMetrics);
});

test('recorded conversation follow-up audio uses only saved interviewer text', async () => {
  const aiGateway = createFakeAiGateway();
  aiGateway.generateInterviewerTurn = async () => ({ decision: 'ASK_FOLLOW_UP', interviewerText: 'Please explain your example.' });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'conversation-speech@example.com');
  const { session, currentQuestion } = (await createInterview(agent, { mode: 'VOICE', mediaConsent: { microphone: true } }).expect(201)).body.data;
  await InterviewSession.collection.updateOne({ _id: new mongoose.Types.ObjectId(session.id) }, { $set: { conversationEnabled: true } });
  const route = `/api/v1/interviews/${session.id}`;
  const body = { questionId: currentQuestion.id, part: 0, followUpIndex: 0, text: 'Arbitrary injected text' };
  await agent.post(`${route}/question-audio`).send(body).expect(404);
  await agent.post(`${route}/conversation/turns`).set('Idempotency-Key', 'speech-turn-key').send({ questionId: currentQuestion.id, answerText: 'An answer.' }).expect(200);
  await agent.post(`${route}/question-audio`).send(body).expect(200);
  assert.deepEqual(aiGateway.speechCalls, ['Please explain your example.']);
  await agent.post(`${route}/question-audio`).send({ ...body, followUpIndex: 2 }).expect(422);
});

test('conversation transport enforces authentication, ownership, validation, and opt-in', async () => {
  const aiGateway = createFakeAiGateway();
  aiGateway.generateInterviewerTurn = async () => ({ decision: 'ACCEPT_AND_SCORE', interviewerText: null });
  const app = createTestApp(aiGateway);
  const owner = request.agent(app);
  const other = request.agent(app);
  await registerAndSelectRole(owner, 'conversation-http-owner@example.com');
  await registerAndSelectRole(other, 'conversation-http-other@example.com');
  const { session, currentQuestion } = (await createInterview(owner).expect(201)).body.data;
  const route = `/api/v1/interviews/${session.id}/conversation`;
  const questionId = currentQuestion.id;
  await request(app).get(route).query({ questionId }).expect(401);
  await other.get(route).query({ questionId }).expect(404);
  await owner.get(route).query({ questionId }).expect(409);
  const stored = await InterviewSession.findById(session.id);
  await InterviewSession.collection.updateOne({ _id: stored._id }, { $set: { conversationEnabled: true } });
  const initial = await owner.get(route).query({ questionId }).expect(200);
  assert.equal(initial.headers['cache-control'], 'no-store');
  assert.equal(initial.body.data.status, 'READY');
  await owner.post(`${route}/turns`).send({ questionId, answerText: 'My answer' }).expect(422);
  await owner.post(`${route}/turns`).set('Idempotency-Key', 'conversation-http-key').send({ questionId, answerText: 'My answer', unexpected: true }).expect(422);
  const turn = await owner.post(`${route}/turns`).set('Idempotency-Key', 'conversation-http-key').send({ questionId, answerText: 'My answer' }).expect(200);
  assert.equal(turn.body.data.decision, 'ACCEPT_AND_SCORE');
  await other.post(`${route}/commit`).send({ questionId }).expect(404);
  await owner.post(`${route}/commit`).send({ questionId }).expect(200);
  await owner.post(`${route}/commit`).send({ questionId }).expect(200);
  assert.equal(aiGateway.evaluationCalls.length, 1);
});

test('conversation can be explicitly enabled with appropriate media consent', async () => {
  const agent = request.agent(createTestApp(createFakeAiGateway()));
  await registerAndSelectRole(agent, 'conversation-opt-in@example.com');
  const capabilities = await agent.get('/api/v1/interviews/capabilities').expect(200);
  assert.equal(capabilities.body.data.textConversation, true);
  assert.equal(capabilities.body.data.recordedConversation, true);
  const text = await createInterview(agent, { conversationEnabled: true }).expect(201);
  assert.equal(text.body.data.session.conversationEnabled, true);
  const saved = await InterviewSession.findById(text.body.data.session.id);
  assert.equal(saved.conversationEnabled, true);
  const voice = await createInterview(agent, { conversationEnabled: true, mode: 'VOICE', mediaConsent: { microphone: true } }).expect(201);
  const video = await createInterview(agent, { conversationEnabled: true, mode: 'VIDEO', mediaConsent: { microphone: true, camera: true } }).expect(201);
  assert.equal(voice.body.data.session.conversationEnabled, true);
  assert.equal(video.body.data.session.conversationEnabled, true);
  await createInterview(agent, { conversationEnabled: true, mode: 'VOICE', mediaConsent: { microphone: false } }).expect(422);
});

test('an isolated conversational session completes ten questions with one evaluation each', async () => {
  const aiGateway = createFakeAiGateway();
  aiGateway.generateInterviewerTurn = async () => ({ decision: 'ACCEPT_AND_SCORE', interviewerText: null });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'conversation-ten-questions@example.com');
  const created = (await createInterview(agent).expect(201)).body.data;
  await InterviewSession.collection.updateOne({ _id: new mongoose.Types.ObjectId(created.session.id) }, { $set: { conversationEnabled: true } });
  let question = created.currentQuestion;
  for (let index = 1; index <= 10; index += 1) {
    const route = `/api/v1/interviews/${created.session.id}/conversation`;
    await agent.post(`${route}/turns`).set('Idempotency-Key', `conversation-ten-${index}`).send({ questionId: question.id, answerText: `My technical response ${index}` }).expect(200);
    const committed = await agent.post(`${route}/commit`).send({ questionId: question.id }).expect(200);
    if (index === 10) assert.equal(committed.body.data.session.status, 'COMPLETED');
    else question = committed.body.data.nextQuestion;
  }
  assert.equal(aiGateway.evaluationCalls.length, 10);
  const saved = await InterviewSession.findById(created.session.id);
  assert.equal(saved.status, 'COMPLETED');
  assert.equal(saved.items.filter((item) => item.evaluation).length, 10);
});

test('interview and account deletion remove owned conversation records', async () => {
  const agent = request.agent(createTestApp(createFakeAiGateway()));
  await registerAndSelectRole(agent, 'conversation-deletion@example.com');
  const created = await createInterview(agent).expect(201);
  const { session, currentQuestion } = created.body.data;
  const stored = await InterviewSession.findById(session.id);
  await InterviewConversation.create({ userId: stored.userId, interviewId: stored._id, questionId: currentQuestion.id });
  await agent.delete(`/api/v1/interviews/${session.id}`).send({ confirmation: 'DELETE' }).expect(200);
  assert.equal(await InterviewConversation.countDocuments({ interviewId: stored._id }), 0);

  const second = await createInterview(agent).expect(201);
  const secondStored = await InterviewSession.findById(second.body.data.session.id);
  await InterviewConversation.create({ userId: secondStored.userId, interviewId: secondStored._id, questionId: second.body.data.currentQuestion.id });
  await agent.delete('/api/v1/me').send({ confirmation: 'DELETE', password: 'StrongPass123!' }).expect(204);
  assert.equal(await InterviewConversation.countDocuments({ userId: secondStored.userId }), 0);
});

test('voice and video interview creation requires the matching media consent', async () => {
  const agent = request.agent(createTestApp(createFakeAiGateway()));
  await registerAndSelectRole(agent, 'media-consent@example.com');

  const voiceFailure = await createInterview(agent, { mode: 'VOICE' }).expect(422);
  assert.equal(voiceFailure.body.error.code, 'MICROPHONE_CONSENT_REQUIRED');

  const videoFailure = await createInterview(agent, {
    mediaConsent: { microphone: true },
    mode: 'VIDEO',
  }).expect(422);
  assert.equal(
    videoFailure.body.error.code,
    'CAMERA_AND_MICROPHONE_CONSENT_REQUIRED',
  );

  const voice = await createInterview(agent, {
    mediaConsent: { camera: false, microphone: true },
    mode: 'VOICE',
  }).expect(201);
  assert.equal(voice.body.data.session.mode, 'VOICE');

  const video = await createInterview(agent, {
    mediaConsent: { camera: true, microphone: true },
    mode: 'VIDEO',
  }).expect(201);
  assert.equal(video.body.data.session.mode, 'VIDEO');
});

test('video movement aggregates require separate consent and survive answer retries and reports', async () => {
  const aiGateway = createFakeAiGateway();
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'video-movement@example.com');
  const created = await createInterview(agent, {
    mode: 'VIDEO', mediaConsent: { camera: true, microphone: true },
  }).expect(201);
  const { currentQuestion, session } = created.body.data;
  const videoMetrics = { analysisVersion: 'frame-motion-v1', analysisDurationMs: 9000, motionLevel: 0.12, sampleCount: 8 };
  const payload = { answerText: 'Explain the technical implementation.', questionId: currentQuestion.id, source: 'VOICE_TRANSCRIPT', videoMetrics };
  await agent.post(`/api/v1/interviews/${session.id}/answers`)
    .set('Idempotency-Key', 'video-analysis-consent')
    .send(payload).expect(422);
  await agent.post(`/api/v1/interviews/${session.id}/answers`)
    .set('Idempotency-Key', 'video-analysis-consent')
    .send({ ...payload, videoAnalysisConsent: true, videoMetrics: { ...videoMetrics, analysisVersion: 'camera-observations-v1', faceSampleCount: 4, faceVisibleCount: 5 } }).expect(422);
  const response = await agent.post(`/api/v1/interviews/${session.id}/answers`)
    .set('Idempotency-Key', 'video-analysis-consent')
    .send({ ...payload, videoAnalysisConsent: true }).expect(200);
  assert.equal(response.body.data.evaluation.videoMetrics.motionLevel, 0.12);
  const retry = await agent.post(`/api/v1/interviews/${session.id}/answers`)
    .set('Idempotency-Key', 'video-analysis-consent')
    .send({ ...payload, videoAnalysisConsent: true }).expect(200);
  assert.equal(retry.body.data.evaluation.videoMetrics.sampleCount, 8);
  assert.equal(aiGateway.evaluationCalls.length, 1);
  await agent.post(`/api/v1/interviews/${session.id}/complete`).send({ endEarly: true }).expect(200);
  const report = await agent.get(`/api/v1/interviews/${session.id}/report`).expect(200);
  assert.equal(report.body.data.report.items[0].videoMetrics.motionLevel, 0.12);
  assert.equal(report.body.data.report.videoSummary.motionLevel, 0.12);
  assert.equal(report.body.data.report.videoSummary.analysisDurationMs, 9000);
  const stored = await InterviewSession.findById(session.id);
  assert.ok(stored.items[0].answer.videoMetrics.consentedAt);
});

test('video answers accept face-only observations when frame sampling is unavailable', async () => {
  const agent = request.agent(createTestApp(createFakeAiGateway()));
  await registerAndSelectRole(agent, 'face-only@example.com');
  const created = await createInterview(agent, { mode: 'VIDEO', mediaConsent: { camera: true, microphone: true } }).expect(201);
  const { currentQuestion, session } = created.body.data;
  const endpoint = `/api/v1/interviews/${session.id}/answers`;
  const payload = { answerText: 'Answer.', questionId: currentQuestion.id, source: 'VOICE_TRANSCRIPT', videoAnalysisConsent: true };
  await agent.post(endpoint).set('Idempotency-Key', 'face-only-answer').send({ ...payload, videoMetrics: { analysisVersion: 'camera-observations-v1' } }).expect(422);
  const headMetrics = { analysisVersion: 'camera-observations-v1', analysisDurationMs: 3000, faceSampleCount: 4, faceVisibleCount: 4, headSampleCount: 4, headTurnedCount: 4, sustainedAwaySamples: 3 };
  await agent.post(endpoint).set('Idempotency-Key', 'face-only-answer').send({ ...payload, videoMetrics: { ...headMetrics, lookingAwaySeconds: 4 } }).expect(422);
  await agent.post(endpoint).set('Idempotency-Key', 'face-only-answer').send({ ...payload, videoMetrics: { ...headMetrics, sustainedAwaySamples: 0, lookingAwaySeconds: 1 } }).expect(422);
  await agent.post(endpoint).set('Idempotency-Key', 'face-only-answer').send({ ...payload, videoMetrics: { ...headMetrics, sustainedAwaySamples: 2, lookingAwaySeconds: 1 } }).expect(422);
  const result = await agent.post(endpoint).set('Idempotency-Key', 'face-only-answer').send({ ...payload, videoMetrics: { analysisVersion: 'camera-observations-v1', faceSampleCount: 4, faceVisibleCount: 3 } }).expect(200);
  assert.equal(result.body.data.evaluation.videoMetrics.faceVisibleCount, 3);
  assert.equal(result.body.data.evaluation.videoMetrics.motionLevel, undefined);
  await agent.post(`/api/v1/interviews/${session.id}/complete`).send({ endEarly: true }).expect(200);
  const report = await agent.get(`/api/v1/interviews/${session.id}/report`).expect(200);
  assert.equal(report.body.data.report.videoSummary.motionLevel, null);
});

test('voice and video audio is transcribed and VIDEO answers retain recorded duration and communication metrics', async () => {
  const aiGateway = createFakeAiGateway({
    transcriptionFactory: () =>
      'Use validation middleware and return one consistent safe error envelope.',
  });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'recorded-answers@example.com');

  for (const mode of ['VOICE', 'VIDEO']) {
    const created = await createInterview(agent, {
      mediaConsent: {
        camera: mode === 'VIDEO',
        microphone: true,
      },
      mode,
    }).expect(201);
    const { currentQuestion, session } = created.body.data;

    const transcription = await agent
      .post(`/api/v1/interviews/${session.id}/transcriptions`)
      .attach('audio', Buffer.from('test webm audio'), {
        contentType: 'audio/webm',
        filename: 'answer.webm',
      })
      .expect(200);
    assert.equal(
      transcription.body.data.transcript,
      'Use validation middleware and return one consistent safe error envelope.',
    );
    assert.equal(transcription.headers['cache-control'], 'no-store');

    const answer = await agent
      .post(`/api/v1/interviews/${session.id}/answers`)
      .set('Idempotency-Key', `${mode.toLowerCase()}-recorded-answer`)
      .send({
        answerText: transcription.body.data.transcript,
        durationMs: 4_000,
        questionId: currentQuestion.id,
        source: 'VOICE_TRANSCRIPT',
      })
      .expect(200);
    assert.equal(answer.body.data.evaluation.answerSource, 'VOICE_TRANSCRIPT');
    assert.equal(answer.body.data.evaluation.voiceMetrics.durationMs, 4_000);
    assert.equal(answer.body.data.evaluation.voiceMetrics.wordCount, 10);

    const stored = await InterviewSession.findById(session.id);
    assert.equal(stored.items[0].answer.source, 'VOICE_TRANSCRIPT');
    assert.equal(stored.items[0].answer.durationMs, 4_000);
    assert.ok(stored.items[0].answer.voiceMetrics);
  }

  assert.equal(aiGateway.transcriptionCalls.length, 2);
  assert.equal(aiGateway.transcriptionCalls[0].mimeType, 'audio/webm');
});

test('quiet-gap observations require separate consent and survive evaluation retry without entering AI inputs', async () => {
  const gateway = createFakeAiGateway({ evaluationFactory: (context, call) => call <= 2 ? { invalid: true } : defaultEvaluation(context) });
  const agent = request.agent(createTestApp(gateway));
  await registerAndSelectRole(agent, 'quiet-standard@example.com');
  const { currentQuestion, session } = (await createInterview(agent, { mode: 'VOICE', mediaConsent: { microphone: true } }).expect(201)).body.data;
  const path = `/api/v1/interviews/${session.id}/answers`;
  const quietMetrics = { version: 'quiet-energy-prototype-v1', analyzedMs: 4000, quietMs: 800, gapCount: 2 };
  const payload = { questionId: currentQuestion.id, answerText: 'A recorded example.', source: 'VOICE_TRANSCRIPT', durationMs: 5000, quietMetrics };
  const submit = (data) => agent.post(path).set('Idempotency-Key', 'quiet-answer-key').send(data);
  await submit(payload).expect(422);
  await submit({ ...payload, quietAnalysisConsent: true, source: 'TYPED' }).expect(422);
  await submit({ ...payload, quietAnalysisConsent: true, quietMetrics: { ...quietMetrics, quietMs: 5000 } }).expect(422);
  await submit({ ...payload, quietAnalysisConsent: true }).expect(502);
  const stored = await InterviewSession.findById(session.id).lean();
  assert.equal(stored.items[0].answer.voiceMetrics.quietGap.quietRatio, 0.2);
  assert.ok(stored.items[0].answer.voiceMetrics.quietGap.consentedAt);
  assert.equal(stored.items[0].evaluation, null);
  const recovered = await agent.post(`/api/v1/interviews/${session.id}/retry`).expect(200);
  assert.equal(recovered.body.data.evaluation.voiceMetrics.quietGap.quietRatio, 0.2);
  assert.equal(JSON.stringify(gateway.evaluationCalls).includes('quietMetrics'), false);
  assert.equal(JSON.stringify(gateway.evaluationCalls).includes('quietGap'), false);
});

test('transcription review metadata is opt-in, owner scoped, and is not saved with the interview', async () => {
  const gateway = createFakeAiGateway();
  const inputs = [];
  gateway.transcribeAudio = async (input) => {
    inputs.push(input);
    return input.includeDiagnostics
      ? { transcript: 'A transcript.', diagnostics: { version: 'whisper-logprob-review-v1', segmentCount: 2, lowLikelihoodSegments: 1 } }
      : 'A transcript.';
  };
  const app = createTestApp(gateway);
  const owner = request.agent(app);
  const other = request.agent(app);
  await registerAndSelectRole(owner, 'review-metadata-owner@example.com');
  await registerAndSelectRole(other, 'review-metadata-other@example.com');
  assert.equal((await owner.get('/api/v1/interviews/capabilities').expect(200)).body.data.transcriptionDiagnostics, true);
  const { session } = (await createInterview(owner, { mode: 'VOICE', mediaConsent: { microphone: true } }).expect(201)).body.data;
  const endpoint = `/api/v1/interviews/${session.id}/transcriptions`;
  const audio = Buffer.from('synthetic audio');
  const ordinary = await owner.post(endpoint).attach('audio', audio, { filename: 'audio.webm', contentType: 'audio/webm' }).expect(200);
  assert.deepEqual(ordinary.body.data, { transcript: 'A transcript.' });
  const reviewed = await owner.post(endpoint).field('includeDiagnostics', 'true').attach('audio', audio, { filename: 'audio.webm', contentType: 'audio/webm' }).expect(200);
  assert.deepEqual(reviewed.body.data, { transcript: 'A transcript.', diagnostics: { version: 'whisper-logprob-review-v1', segmentCount: 2, lowLikelihoodSegments: 1 } });
  await owner.post(endpoint).field('includeDiagnostics', 'unexpected').attach('audio', audio, { filename: 'audio.webm', contentType: 'audio/webm' }).expect(422);
  await other.post(endpoint).field('includeDiagnostics', 'true').attach('audio', audio, { filename: 'audio.webm', contentType: 'audio/webm' }).expect(404);
  assert.equal(inputs.length, 2);
  assert.equal(inputs[0].includeDiagnostics, undefined);
  assert.equal(inputs[1].includeDiagnostics, true);
  const saved = await InterviewSession.findById(session.id).lean();
  assert.equal(JSON.stringify(saved).includes('whisper-logprob-review-v1'), false);
});

test('quiet-gap observations are retained for consenting conversation turns but never sent to the interviewer model', async () => {
  const gateway = createFakeAiGateway();
  const contexts = [];
  gateway.generateInterviewerTurn = async (context) => { contexts.push(context); return { decision: 'ACCEPT_AND_SCORE', interviewerText: null }; };
  const agent = request.agent(createTestApp(gateway));
  await registerAndSelectRole(agent, 'quiet-conversation@example.com');
  const { currentQuestion, session } = (await createInterview(agent, { mode: 'VOICE', mediaConsent: { microphone: true }, conversationEnabled: true }).expect(201)).body.data;
  const route = `/api/v1/interviews/${session.id}/conversation`;
  const quietMetrics = { version: 'quiet-energy-prototype-v1', analyzedMs: 4000, quietMs: 800, gapCount: 2 };
  const payload = { questionId: currentQuestion.id, answerText: 'My recorded example.', source: 'VOICE_TRANSCRIPT', durationMs: 5000, quietMetrics };
  await agent.post(`${route}/turns`).set('Idempotency-Key', 'quiet-turn-key').send(payload).expect(422);
  await agent.post(`${route}/turns`).set('Idempotency-Key', 'quiet-turn-key').send({ ...payload, quietAnalysisConsent: true }).expect(200);
  const commit = await agent.post(`${route}/commit`).send({ questionId: currentQuestion.id }).expect(200);
  const observation = commit.body.data.evaluation.conversationTurns[0].voiceMetrics.quietGap;
  assert.equal(observation.quietRatio, 0.2);
  assert.ok(observation.consentedAt);
  assert.equal(JSON.stringify(contexts).includes('quietMetrics'), false);
  assert.equal(JSON.stringify(gateway.evaluationCalls).includes('quietGap'), false);
});

test('recorded modes accept typed fallback without voice metrics; text mode rejects transcripts', async () => {
  const agent = request.agent(createTestApp(createFakeAiGateway()));
  await registerAndSelectRole(agent, 'typed-fallback@example.com');
  for (const mode of ['VOICE', 'VIDEO']) {
    const created = await createInterview(agent, {
      mediaConsent: { camera: mode === 'VIDEO', microphone: true }, mode,
    }).expect(201);
    const { currentQuestion, session } = created.body.data;
    const result = await agent.post(`/api/v1/interviews/${session.id}/answers`)
      .set('Idempotency-Key', `typed-fallback-${mode}`)
      .send({ answerText: 'A typed fallback answer.', questionId: currentQuestion.id, source: 'TYPED' })
      .expect(200);
    assert.equal(result.body.data.evaluation.answerSource, 'TYPED');
    assert.equal(result.body.data.evaluation.voiceMetrics, null);
    const stored = await InterviewSession.findById(session.id);
    assert.equal(stored.items[0].answer.source, 'TYPED');
    assert.equal(stored.items[0].answer.voiceMetrics, null);
  }
  const text = await createInterview(agent).expect(201);
  const invalid = await agent.post(`/api/v1/interviews/${text.body.data.session.id}/answers`)
    .set('Idempotency-Key', 'invalid-text-transcript')
    .send({ answerText: 'Answer.', questionId: text.body.data.currentQuestion.id, source: 'VOICE_TRANSCRIPT' })
    .expect(422);
  assert.equal(invalid.body.error.code, 'ANSWER_SOURCE_INVALID');
});

test('question audio is generated only for the owned current recorded-mode question', async () => {
  const aiGateway = createFakeAiGateway({ questionFactory: (context) => ({ ...defaultQuestion(context), questionText: 'Explain how to validate API inputs, handle errors, and test the application. '.repeat(5).trim() }) });
  const app = createTestApp(aiGateway);
  const owner = request.agent(app);
  const other = request.agent(app);
  await registerAndSelectRole(owner, 'audio-owner@example.com');
  await registerAndSelectRole(other, 'audio-other@example.com');
  const created = await createInterview(owner, { mode: 'VIDEO', mediaConsent: { camera: true, microphone: true } }).expect(201);
  const { currentQuestion, session } = created.body.data;
  const endpoint = `/api/v1/interviews/${session.id}/question-audio`;
  await other.post(endpoint).send({ questionId: currentQuestion.id, part: 0 }).expect(404);
  await owner.post(endpoint).send({ questionId: 'wrong', part: 0 }).expect(404);
  await owner.post(endpoint).send({ questionId: currentQuestion.id, part: -1 }).expect(422);
  assert.equal(aiGateway.speechCalls.length, 0);
  const first = await owner.post(endpoint).send({ questionId: currentQuestion.id, part: 0 }).expect(200);
  assert.equal(first.headers['cache-control'], 'no-store');
  assert.equal(Buffer.from(first.body.data.audio, 'base64').toString(), 'simulated wav');
  assert.ok(first.body.data.total > 1);
  for (let part = 1; part < first.body.data.total; part += 1) await owner.post(endpoint).send({ questionId: currentQuestion.id, part }).expect(200);
  assert.equal(aiGateway.speechCalls.join(' '), currentQuestion.questionText);
  assert.ok(aiGateway.speechCalls.every((chunk) => chunk.length <= 190));
  await owner.post(endpoint).send({ questionId: currentQuestion.id, part: first.body.data.total }).expect(422);
  aiGateway.synthesizeSpeech = async () => { throw new Error('Simulated provider error'); };
  const unavailable = await owner.post(endpoint).send({ questionId: currentQuestion.id, part: 0 }).expect(503);
  assert.equal(unavailable.body.error.code, 'QUESTION_AUDIO_UNAVAILABLE');
  aiGateway.synthesizeSpeech = async () => { throw Object.assign(new Error('private provider details'), { code: 'AI_RATE_LIMITED' }); };
  const throttled = await owner.post(endpoint).send({ questionId: currentQuestion.id, part: 0 }).expect(503);
  assert.equal(throttled.body.error.code, 'QUESTION_AUDIO_RATE_LIMITED');
  assert.match(throttled.body.error.message, /wait before retrying/i);
  assert.equal(JSON.stringify(throttled.body).includes('private provider details'), false);
  aiGateway.synthesizeSpeech = async () => { throw Object.assign(new Error('private provider details'), { code: 'AI_TIMEOUT' }); };
  const timeout = await owner.post(endpoint).send({ questionId: currentQuestion.id, part: 0 }).expect(503);
  assert.equal(timeout.body.error.code, 'QUESTION_AUDIO_TEMPORARILY_UNAVAILABLE');
  assert.equal((await owner.get(`/api/v1/interviews/${session.id}`).expect(200)).body.data.session.status, 'AWAITING_ANSWER');
  const text = await createInterview(owner).expect(201);
  await owner.post(`/api/v1/interviews/${text.body.data.session.id}/question-audio`).send({ questionId: text.body.data.currentQuestion.id, part: 0 }).expect(404);
});

test('offline question audio stays local and is limited to the owner and current question', async () => {
  const aiGateway = createFakeAiGateway();
  const localCalls = [];
  const localSpeech = { async synthesizeSpeech(text) { localCalls.push(text); return Buffer.from('local wav'); } };
  const app = createApp({ aiGateway, localSpeech, sessionSecret });
  const owner = request.agent(app);
  const other = request.agent(app);
  await registerAndSelectRole(owner, 'local-audio-owner@example.com');
  await registerAndSelectRole(other, 'local-audio-other@example.com');
  const created = await createInterview(owner, { mode: 'VIDEO', mediaConsent: { camera: true, microphone: true } }).expect(201);
  const endpoint = `/api/v1/interviews/${created.body.data.session.id}/question-audio-local`;
  const body = { questionId: created.body.data.currentQuestion.id, part: 0 };
  await other.post(endpoint).send(body).expect(404);
  await owner.post(endpoint).send({ ...body, questionId: 'wrong' }).expect(404);
  const audio = await owner.post(endpoint).send(body).expect(200);
  assert.equal(Buffer.from(audio.body.data.audio, 'base64').toString(), 'local wav');
  assert.equal(localCalls.length, 1);
  assert.equal(aiGateway.speechCalls.length, 0);
  localSpeech.synthesizeSpeech = async () => { throw new Error('private local details'); };
  const failure = await owner.post(endpoint).send(body).expect(503);
  assert.equal(failure.body.error.code, 'LOCAL_AUDIO_UNAVAILABLE');
  assert.equal(JSON.stringify(failure.body).includes('private local details'), false);
  assert.equal(aiGateway.speechCalls.length, 0);
});

test('offline speech has a separate bounded request limit from provider speech', async () => {
  const aiGateway = createFakeAiGateway();
  const localSpeech = { async synthesizeSpeech() { return Buffer.from('local wav'); } };
  const app = createApp({ aiGateway, localSpeech, sessionSecret, rateLimits: { providerDay: { limit: 2 }, localSpeech: { limit: 2 } } });
  const owner = request.agent(app);
  await registerAndSelectRole(owner, 'local-speech-limits@example.com');
  const created = await createInterview(owner, { mode: 'VIDEO', mediaConsent: { camera: true, microphone: true } }).expect(201);
  const base = `/api/v1/interviews/${created.body.data.session.id}`;
  const body = { questionId: created.body.data.currentQuestion.id, part: 0 };
  await owner.post(`${base}/question-audio-local`).send(body).expect(200);
  await owner.post(`${base}/question-audio-local`).send(body).expect(200);
  await owner.post(`${base}/question-audio-local`).send(body).expect(429);
  assert.equal(aiGateway.speechCalls.length, 0);
  await owner.post(`${base}/question-audio`).send(body).expect(200);
  await owner.post(`${base}/question-audio`).send(body).expect(429);
  assert.equal(aiGateway.speechCalls.length, 1);
});

const localVoiceExecutable = fileURLToPath(new URL('../../../.local-tts/flite/usr/bin/flite', import.meta.url));
const localVoiceLibraries = fileURLToPath(new URL('../../../.local-tts/flite/usr/lib', import.meta.url));
test('installed offline voice generates playable-format audio through the interview endpoint', { skip: !existsSync(localVoiceExecutable) }, async () => {
  const aiGateway = createFakeAiGateway();
  const localSpeech = createLocalSpeech({ executable: localVoiceExecutable, libraryDirectory: localVoiceLibraries });
  const owner = request.agent(createApp({ aiGateway, localSpeech, sessionSecret }));
  await registerAndSelectRole(owner, 'real-local-voice@example.com');
  const created = await createInterview(owner, { mode: 'VOICE', mediaConsent: { microphone: true } }).expect(201);
  const response = await owner.post(`/api/v1/interviews/${created.body.data.session.id}/question-audio-local`)
    .send({ questionId: created.body.data.currentQuestion.id, part: 0 }).expect(200);
  const audio = Buffer.from(response.body.data.audio, 'base64');
  assert.equal(audio.toString('ascii', 0, 4), 'RIFF');
  assert.equal(audio.toString('ascii', 8, 12), 'WAVE');
  assert.ok(audio.length > 44);
  assert.equal(aiGateway.speechCalls.length, 0);
});

test('transcription rejects text sessions, missing audio, and unsupported formats', async () => {
  const agent = request.agent(createTestApp(createFakeAiGateway()));
  await registerAndSelectRole(agent, 'transcription-validation@example.com');
  const created = await createInterview(agent).expect(201);
  const interviewId = created.body.data.session.id;

  const missing = await agent
    .post(`/api/v1/interviews/${interviewId}/transcriptions`)
    .expect(422);
  assert.equal(missing.body.error.code, 'AUDIO_REQUIRED');

  const unsupported = await agent
    .post(`/api/v1/interviews/${interviewId}/transcriptions`)
    .attach('audio', Buffer.from('not audio'), {
      contentType: 'text/plain',
      filename: 'answer.txt',
    })
    .expect(415);
  assert.equal(unsupported.body.error.code, 'AUDIO_TYPE_UNSUPPORTED');

  const unavailable = await agent
    .post(`/api/v1/interviews/${interviewId}/transcriptions`)
    .attach('audio', Buffer.from('test webm audio'), {
      contentType: 'audio/webm',
      filename: 'answer.webm',
    })
    .expect(409);
  assert.equal(unavailable.body.error.code, 'TRANSCRIPTION_NOT_AVAILABLE');
});

test('resume-based question generation uses only a snapshotted confirmed claim', async () => {
  const aiGateway = createFakeAiGateway();
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'resume-interview@example.com');
  const upload = await agent
    .post('/api/v1/resume')
    .attach('resume', await createDocxResume(), {
      contentType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      filename: 'resume.docx',
    })
    .expect(201);
  await agent
    .patch('/api/v1/resume')
    .send({ confirmation: true, sections: upload.body.data.resume.profile.sections })
    .expect(200);

  const response = await createInterview(agent, { useResume: true }).expect(201);
  assert.equal(response.body.data.currentQuestion.questionType, 'RESUME_PROJECT');
  const suppliedClaim = aiGateway.questionCalls[0].target.resumeClaim;
  assert.ok(suppliedClaim);
  assert.equal(
    aiGateway.questionCalls[0].target.resumeClaim.claimId,
    suppliedClaim.claimId,
  );
  const stored = await InterviewSession.findById(response.body.data.session.id);
  assert.equal(stored.items[0].resumeClaim.claimId, suppliedClaim.claimId);
  assert.equal(stored.items[0].resumeClaim.text, suppliedClaim.text);

  const answered = await submitCurrentAnswer(
    agent,
    response.body.data.session.id,
    response.body.data.currentQuestion,
    1,
  ).expect(200);
  assert.equal(answered.body.data.evaluation.resumeConsistency.status, 'SUPPORTED');
  assert.equal(
    answered.body.data.evaluation.resumeConsistency.claim.claimId,
    suppliedClaim.claimId,
  );
});

test('answer submission validates five dimensions and calculates the weighted score on the backend', async () => {
  const aiGateway = createFakeAiGateway({
    evaluationFactory: (context) => ({
      ...defaultEvaluation(context),
      dimensionScores: {
        communicationClarity: 2,
        logicalStructure: 3,
        professionalCertainty: 1,
        responseRelevance: 4,
        technicalAccuracy: 5,
      },
    }),
  });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'evaluate@example.com');
  const created = await createInterview(agent).expect(201);
  const { currentQuestion, session } = created.body.data;

  const response = await submitCurrentAnswer(
    agent,
    session.id,
    currentQuestion,
    1,
  ).expect(200);
  assert.equal(response.body.data.evaluation.answerScore, 72);
  assert.equal(response.body.data.evaluation.performanceSignal, 92);
  assert.deepEqual(
    Object.keys(response.body.data.evaluation.dimensionScores).sort(),
    [
      'communicationClarity',
      'logicalStructure',
      'professionalCertainty',
      'responseRelevance',
      'technicalAccuracy',
    ],
  );
  assert.equal(response.body.data.nextQuestion.position, 2);
});

test('duplicate answer submission returns the committed result without evaluating twice', async () => {
  const aiGateway = createFakeAiGateway();
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'duplicate@example.com');
  const created = await createInterview(agent).expect(201);
  const { currentQuestion, session } = created.body.data;
  const requestBody = {
    answerText: 'Use validation, authorization, and consistent HTTP status handling.',
    questionId: currentQuestion.id,
  };

  const first = await agent
    .post(`/api/v1/interviews/${session.id}/answers`)
    .set('Idempotency-Key', 'stable-answer-key')
    .send(requestBody)
    .expect(200);
  const duplicate = await agent
    .post(`/api/v1/interviews/${session.id}/answers`)
    .set('Idempotency-Key', 'stable-answer-key')
    .send(requestBody)
    .expect(200);

  assert.equal(aiGateway.evaluationCalls.length, 1);
  assert.equal(duplicate.body.data.evaluation.answerScore, first.body.data.evaluation.answerScore);
  assert.equal(duplicate.body.data.nextQuestion.id, first.body.data.nextQuestion.id);
});

test('concurrent video answer retries preserve the first observations and evaluate once', { timeout: 15000 }, async () => {
  let evaluationStarted;
  let releaseEvaluation;
  const started = new Promise((resolve) => { evaluationStarted = resolve; });
  const gate = new Promise((resolve) => { releaseEvaluation = resolve; });
  const aiGateway = createFakeAiGateway({
    evaluationFactory: async (context) => {
      evaluationStarted();
      await gate;
      return defaultEvaluation(context);
    },
  });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'concurrent-video@example.com');
  const created = await createInterview(agent, { mode: 'VIDEO', mediaConsent: { camera: true, microphone: true } }).expect(201);
  const { currentQuestion, session } = created.body.data;
  const endpoint = `/api/v1/interviews/${session.id}/answers`;
  const payload = {
    answerText: 'An answer recorded for this question.', questionId: currentQuestion.id,
    source: 'VOICE_TRANSCRIPT', videoAnalysisConsent: true,
    videoMetrics: { analysisVersion: 'frame-motion-v1', motionLevel: 0.12, sampleCount: 5 },
  };
  const submit = (key, body) => agent.post(endpoint).set('Idempotency-Key', key).send(body);
  const firstRequest = submit('video-concurrent-key', payload).then((response) => response);
  try {
    await Promise.race([started, firstRequest.then((response) => { throw new Error(`Initial answer ended before evaluation: ${response.status}`); })]);
    await submit('video-concurrent-key', payload).expect(409);
    await submit('video-other-key', { ...payload, videoMetrics: { ...payload.videoMetrics, motionLevel: 0.9 } }).expect(409);
    assert.equal(aiGateway.evaluationCalls.length, 1);
  } finally {
    releaseEvaluation();
  }
  const first = await firstRequest;
  assert.equal(first.status, 200);
  const replay = await submit('video-concurrent-key', { ...payload, videoMetrics: { ...payload.videoMetrics, motionLevel: 0.9 } }).expect(200);
  assert.equal(replay.body.data.evaluation.videoMetrics.motionLevel, 0.12);
  const stored = await InterviewSession.findById(session.id).lean();
  assert.equal(stored.items[0].answer.videoMetrics.motionLevel, 0.12);
  assert.equal(stored.items[0].answer.text, payload.answerText);
  assert.equal(aiGateway.evaluationCalls.length, 1);
});

test('blank and very long answers are rejected before interview state changes', async () => {
  const aiGateway = createFakeAiGateway();
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'invalid-answer@example.com');
  const created = await createInterview(agent).expect(201);
  const { currentQuestion, session } = created.body.data;

  await agent
    .post(`/api/v1/interviews/${session.id}/answers`)
    .set('Idempotency-Key', 'blank-answer-key')
    .send({ answerText: '   ', questionId: currentQuestion.id })
    .expect(422);
  await agent
    .post(`/api/v1/interviews/${session.id}/answers`)
    .set('Idempotency-Key', 'long-answer-key')
    .send({ answerText: 'a'.repeat(10_001), questionId: currentQuestion.id })
    .expect(422);

  const stored = await InterviewSession.findById(session.id);
  assert.equal(stored.status, 'AWAITING_ANSWER');
  assert.equal(stored.items[0].answer, null);
  assert.equal(aiGateway.evaluationCalls.length, 0);
});

test('malformed evaluation creates a retryable error without a score or fabricated evaluation', async () => {
  const aiGateway = createFakeAiGateway({ evaluationFactory: () => ({ invalid: true }) });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'malformed-evaluation@example.com');
  const created = await createInterview(agent).expect(201);
  const { currentQuestion, session } = created.body.data;

  const failure = await submitCurrentAnswer(
    agent,
    session.id,
    currentQuestion,
    1,
  ).expect(502);
  assert.equal(failure.body.error.code, 'AI_OUTPUT_INVALID');
  assert.equal(failure.body.error.details.interviewId, session.id);
  assert.equal(aiGateway.evaluationCalls.length, 2);

  const stored = await InterviewSession.findById(session.id);
  assert.equal(stored.status, 'ERROR');
  assert.ok(stored.items[0].answer);
  assert.equal(stored.items[0].evaluation, null);
  assert.equal(stored.result, null);
});

test('a failed evaluation can be retried without accepting a second answer', async () => {
  const aiGateway = createFakeAiGateway({
    evaluationFactory: (context, callNumber) =>
      callNumber <= 2 ? { invalid: true } : defaultEvaluation(context),
  });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'retry-evaluation@example.com');
  const created = await createInterview(agent).expect(201);
  const { currentQuestion, session } = created.body.data;

  await submitCurrentAnswer(agent, session.id, currentQuestion, 1).expect(502);
  const retry = await agent
    .post(`/api/v1/interviews/${session.id}/retry`)
    .expect(200);
  assert.equal(retry.body.data.evaluation.answerScore, 80);
  assert.equal(retry.body.data.nextQuestion.position, 2);
  assert.equal(aiGateway.evaluationCalls.length, 3);

  const stored = await InterviewSession.findById(session.id);
  assert.equal(stored.items[0].answer.text.includes('question 1'), true);
  assert.ok(stored.items[0].evaluation);
});

test('stale evaluation recovery preserves the answer and fences the original worker', async () => {
  let unblock;
  let notifyStarted;
  const started = new Promise((resolve) => { notifyStarted = resolve; });
  const blocked = new Promise((resolve) => { unblock = resolve; });
  const aiGateway = createFakeAiGateway({ evaluationFactory: async (context, call) => {
    if (call === 1) { notifyStarted(); await blocked; }
    return defaultEvaluation(context);
  } });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'stale-evaluation@example.com');
  const { session, currentQuestion } = (await createInterview(agent).expect(201)).body.data;
  const original = submitCurrentAnswer(agent, session.id, currentQuestion, 1).then((response) => response);
  try {
    await started;
    await agent.post(`/api/v1/interviews/${session.id}/retry`).expect(409);
    await InterviewSession.collection.updateOne({ _id: new mongoose.Types.ObjectId(session.id) }, { $set: { updatedAt: new Date(Date.now() - 11 * 60_000) } });
    const recovered = await agent.post(`/api/v1/interviews/${session.id}/retry`).expect(200);
    assert.equal(recovered.body.data.evaluation.answerScore, 80);
    const saved = await InterviewSession.findById(session.id);
    assert.equal(saved.items[0].answer.text.includes('question 1'), true);
    assert.equal(saved.items.filter((item) => item.evaluation).length, 1);
    assert.equal(saved.items.length, 2);
  } finally { unblock(); }
  const stale = await original;
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'INTERVIEW_OPERATION_REPLACED');
  const final = await InterviewSession.findById(session.id);
  assert.equal(final.items.length, 2);
  assert.equal(final.items.filter((item) => item.evaluation).length, 1);
});

test('stale first-question generation can be recovered without duplicating questions', async () => {
  let unblock;
  let notifyStarted;
  const started = new Promise((resolve) => { notifyStarted = resolve; });
  const blocked = new Promise((resolve) => { unblock = resolve; });
  const aiGateway = createFakeAiGateway({ questionFactory: async (context, call) => {
    if (call === 1) { notifyStarted(); await blocked; }
    return defaultQuestion(context);
  } });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'stale-question@example.com');
  const original = createInterview(agent).then((response) => response);
  let id;
  try {
    await started;
    const saved = await InterviewSession.findOne({ status: 'GENERATING_QUESTION' });
    id = saved._id;
    await InterviewSession.collection.updateOne({ _id: id }, { $set: { updatedAt: new Date(Date.now() - 11 * 60_000) } });
    const recovered = await agent.post(`/api/v1/interviews/${id}/retry`).expect(200);
    assert.equal(recovered.body.data.nextQuestion.position, 1);
  } finally { unblock(); }
  const stale = await original;
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'INTERVIEW_OPERATION_REPLACED');
  const final = await InterviewSession.findById(id);
  assert.equal(final.status, 'AWAITING_ANSWER');
  assert.equal(final.items.length, 1);
});

test('an interrupted initial creation is reclaimed once and an old starter cannot overwrite it', async () => {
  const aiGateway = createFakeAiGateway();
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'stale-creation@example.com');
  const created = (await createInterview(agent).expect(201)).body.data;
  const id = new mongoose.Types.ObjectId(created.session.id);
  await InterviewSession.collection.updateOne({ _id: id }, { $set: { status: 'CREATED', startedAt: null, operationToken: null, items: [], currentQuestionIndex: -1, updatedAt: new Date(Date.now() - 11 * 60_000) } });
  const oldStarter = await InterviewSession.findById(id);
  oldStarter.$where = { operationToken: null };
  oldStarter.status = 'GENERATING_QUESTION';
  oldStarter.operationToken = 'old-worker';
  const recovered = await agent.post(`/api/v1/interviews/${id}/retry`).expect(200);
  assert.equal(recovered.body.data.nextQuestion.position, 1);
  await assert.rejects(oldStarter.save(), (error) => ['DocumentNotFoundError', 'VersionError'].includes(error.name));
  const final = await InterviewSession.findById(id);
  assert.equal(final.status, 'AWAITING_ANSWER');
  assert.ok(final.startedAt);
  assert.equal(final.items.length, 1);
  await agent.post(`/api/v1/interviews/${id}/retry`).expect(409);
});

test('provider throttling preserves the answer and tells the user to wait before retrying', async () => {
  const aiGateway = createFakeAiGateway({ evaluationFactory: (context, callNumber) => {
    if (callNumber === 1) throw Object.assign(new Error('private provider detail'), { code: 'AI_RATE_LIMITED', retryAfterSeconds: 75 });
    return defaultEvaluation(context);
  } });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'provider-throttle@example.com');
  const { currentQuestion, session } = (await createInterview(agent).expect(201)).body.data;
  const failure = await submitCurrentAnswer(agent, session.id, currentQuestion, 1).expect(503);
  assert.equal(failure.body.error.code, 'AI_RATE_LIMITED');
  assert.match(failure.body.error.message, /provider suggests retrying after \d{4}-\d\d-\d\d .* UTC.*not guaranteed/i);
  assert.equal(JSON.stringify(failure.body).includes('private provider detail'), false);
  const saved = await agent.get(`/api/v1/interviews/${session.id}`).expect(200);
  assert.match(saved.body.data.error.message, /answer is saved.*provider suggests retrying after .* UTC/i);
  assert.ok((await InterviewSession.findById(session.id)).items[0].answer);
  await agent.post(`/api/v1/interviews/${session.id}/retry`).expect(200);
  assert.equal(aiGateway.evaluationCalls.length, 2);
});

test('a video answer retains its consented observations through an evaluation failure and retry', async () => {
  const aiGateway = createFakeAiGateway({ evaluationFactory: (context, callNumber) =>
    callNumber <= 2 ? { invalid: true } : defaultEvaluation(context) });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'video-retry@example.com');
  const created = await createInterview(agent, { mode: 'VIDEO', mediaConsent: { camera: true, microphone: true } }).expect(201);
  const { session, currentQuestion } = created.body.data;
  const answer = {
    answerText: 'A technical answer that can be retried.', durationMs: 9000,
    questionId: currentQuestion.id, source: 'VOICE_TRANSCRIPT', videoAnalysisConsent: true,
    videoMetrics: { analysisVersion: 'camera-observations-v1', analysisDurationMs: 9000, faceSampleCount: 5, faceVisibleCount: 4 },
  };
  await agent.post(`/api/v1/interviews/${session.id}/answers`)
    .set('Idempotency-Key', 'video-retry-answer').send(answer).expect(502);
  const failed = await InterviewSession.findById(session.id).lean();
  assert.equal(failed.status, 'ERROR');
  assert.equal(failed.items[0].answer.videoMetrics.faceVisibleCount, 4);
  assert.equal(failed.items[0].evaluation, null);
  await agent.post(`/api/v1/interviews/${session.id}/answers`)
    .set('Idempotency-Key', 'video-retry-answer').send(answer).expect(409);
  const retry = await agent.post(`/api/v1/interviews/${session.id}/retry`).expect(200);
  assert.equal(retry.body.data.evaluation.videoMetrics.faceVisibleCount, 4);
  assert.equal(retry.body.data.evaluation.videoMetrics.analysisDurationMs, 9000);
  assert.equal(retry.body.data.nextQuestion.position, 2);
  assert.equal(aiGateway.evaluationCalls.length, 3);
  const replay = await agent.post(`/api/v1/interviews/${session.id}/answers`)
    .set('Idempotency-Key', 'video-retry-answer').send(answer).expect(200);
  assert.equal(replay.body.data.evaluation.videoMetrics.faceVisibleCount, 4);
  assert.equal(aiGateway.evaluationCalls.length, 3);
});

test('duplicate or off-target generated questions fail safely after one repair attempt', async () => {
  const aiGateway = createFakeAiGateway({
    questionFactory: (context) => ({
      ...defaultQuestion(context),
      primaryCategoryId: 'not-the-target-category',
    }),
  });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'invalid-question@example.com');

  const failure = await createInterview(agent).expect(502);
  assert.equal(failure.body.error.code, 'AI_OUTPUT_INVALID');
  assert.equal(aiGateway.questionCalls.length, 2);
  const stored = await InterviewSession.findById(
    failure.body.error.details.interviewId,
  );
  assert.equal(stored.status, 'ERROR');
  assert.equal(stored.items.length, 0);
});

test('failed first-question generation can be retried on the same session', async () => {
  const aiGateway = createFakeAiGateway({
    questionFactory: (context, callNumber) =>
      callNumber <= 2
        ? { ...defaultQuestion(context), primarySkillId: 'unsupported-skill' }
        : defaultQuestion(context),
  });
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'retry-question@example.com');
  const failure = await createInterview(agent).expect(502);
  const interviewId = failure.body.error.details.interviewId;

  const retry = await agent
    .post(`/api/v1/interviews/${interviewId}/retry`)
    .expect(200);
  assert.equal(retry.body.data.session.id, interviewId);
  assert.equal(retry.body.data.session.status, 'AWAITING_ANSWER');
  assert.equal(retry.body.data.nextQuestion.position, 1);
  assert.equal(aiGateway.questionCalls.length, 3);
  assert.equal(await InterviewSession.countDocuments(), 1);
});

test('another user cannot read, answer, retry, end, or report a session', async () => {
  const aiGateway = createFakeAiGateway();
  const app = createTestApp(aiGateway);
  const owner = request.agent(app);
  const other = request.agent(app);
  await registerAndSelectRole(owner, 'session-owner@example.com');
  await registerAndSelectRole(other, 'session-other@example.com');
  const created = await createInterview(owner).expect(201);
  const { currentQuestion, session } = created.body.data;

  await other.get(`/api/v1/interviews/${session.id}`).expect(404);
  await other
    .post(`/api/v1/interviews/${session.id}/answers`)
    .set('Idempotency-Key', 'other-user-key')
    .send({ answerText: 'Unauthorized answer text.', questionId: currentQuestion.id })
    .expect(404);
  await other.post(`/api/v1/interviews/${session.id}/retry`).expect(404);
  await other
    .post(`/api/v1/interviews/${session.id}/complete`)
    .send({ endEarly: true })
    .expect(404);
  await other.get(`/api/v1/interviews/${session.id}/report`).expect(404);
});

test('ten evaluated answers complete the session and produce the final result', async () => {
  const aiGateway = createFakeAiGateway();
  const agent = request.agent(createTestApp(aiGateway));
  await registerAndSelectRole(agent, 'complete@example.com');
  const created = await createInterview(agent).expect(201);
  let question = created.body.data.currentQuestion;
  const interviewId = created.body.data.session.id;
  let latest;

  for (let index = 1; index <= 10; index += 1) {
    latest = await submitCurrentAnswer(agent, interviewId, question, index).expect(200);
    question = latest.body.data.nextQuestion;
  }

  assert.equal(latest.body.data.session.status, 'COMPLETED');
  assert.equal(latest.body.data.session.answeredCount, 10);
  assert.equal(latest.body.data.nextQuestion, null);
  assert.equal(aiGateway.evaluationCalls.length, 10);
  assert.equal(aiGateway.questionCalls.length, 10);

  const reportResponse = await agent
    .get(`/api/v1/interviews/${interviewId}/report`)
    .expect(200);
  const report = reportResponse.body.data.report;
  assert.equal(report.result.isComplete, true);
  assert.equal(report.result.overallSessionScore, 80);
  assert.equal(report.result.completedQuestionCount, 10);
  assert.equal(report.result.dimensionBreakdown.technicalAccuracy.normalizedScore, 80);
  assert.equal(report.items.length, 10);
  assert.equal(report.items.every((item) => item.evaluation), true);
  assert.ok(report.result.strengths.length);
  assert.ok(report.result.areasToImprove.length);
  const stored = await InterviewSession.findById(interviewId);
  assert.equal(stored.items[2].difficulty, 'HARD');
  assert.equal(
    stored.items.every(({ difficultyTransition }) => difficultyTransition?.reason),
    true,
  );
  assert.ok(await Competency.countDocuments({
    roleId: 'backend-developer',
    userId: stored.userId,
  }));
  assert.equal(await ReadinessSnapshot.countDocuments({
    roleId: 'backend-developer',
    userId: stored.userId,
  }), 1);
});

test('video observations do not change technical evaluation, adaptation, competency or readiness', async () => {
  const aiGateway = createFakeAiGateway();
  const app = createTestApp(aiGateway);
  const plain = request.agent(app);
  const analyzed = request.agent(app);
  await registerAndSelectRole(plain, 'without-video-metrics@example.com');
  await registerAndSelectRole(analyzed, 'with-video-metrics@example.com');
  const options = { mode: 'VIDEO', mediaConsent: { camera: true, microphone: true } };
  const sessions = await Promise.all([createInterview(plain, options), createInterview(analyzed, options)]);
  const questions = sessions.map((session) => session.body.data.currentQuestion);
  const ids = sessions.map((session) => session.body.data.session.id);
  const agents = [plain, analyzed];
  const histories = [[], []];
  for (let position = 1; position <= 10; position += 1) {
    for (const [index, agent] of agents.entries()) {
      const answer = {
        answerText: `The same answer for question ${position}.`,
        durationMs: 5000,
        questionId: questions[index].id,
        source: 'VOICE_TRANSCRIPT',
        ...(index === 1 ? { videoAnalysisConsent: true, videoMetrics: { analysisVersion: 'frame-motion-v1', motionLevel: 0.9, sampleCount: 5 } } : {}),
      };
      const result = await agent.post(`/api/v1/interviews/${ids[index]}/answers`)
        .set('Idempotency-Key', `paired-answer-${position}`).send(answer).expect(200);
      histories[index].push({
        difficulty: questions[index].difficulty,
        skill: questions[index].primarySkillId,
        scores: result.body.data.evaluation.dimensionScores,
        answerScore: result.body.data.evaluation.answerScore,
        transition: result.body.data.evaluation.difficultyTransition,
      });
      questions[index] = result.body.data.nextQuestion;
    }
  }
  assert.deepEqual(histories[0], histories[1]);
  const [plainDashboard, analyzedDashboard] = await Promise.all(agents.map((agent) => agent.get('/api/v1/dashboard?roleId=backend-developer').expect(200)));
  const selectAnalytics = (dashboard) => ({
    readiness: dashboard.body.data.readiness.score,
    competencies: dashboard.body.data.competency.skills.map(({ skillId, score, evidenceCount }) => ({ skillId, score, evidenceCount })),
  });
  assert.deepEqual(selectAnalytics(plainDashboard), selectAnalytics(analyzedDashboard));
  assert.equal(plainDashboard.body.data.videoTrend.length, 0);
  assert.equal(analyzedDashboard.body.data.videoTrend.length, 1);
  assert.equal(JSON.stringify(aiGateway.questionCalls).includes('videoMetrics'), false);
  assert.equal(JSON.stringify(aiGateway.evaluationCalls).includes('videoMetrics'), false);
  assert.equal(JSON.stringify(aiGateway.evaluationCalls).includes('motionLevel'), false);
});
