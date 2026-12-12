import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import mongoose from 'mongoose';
import { InterviewConversation } from '../src/modules/interviews/interview-conversation.model.js';
import { beginConversationTurn, completeConversationTurn, failConversationTurn } from '../src/modules/interviews/interview-conversation.store.js';
import { startTestDatabase, stopTestDatabase } from './helpers/test-database.js';

const ids = () => ({ userId: new mongoose.Types.ObjectId(), interviewId: new mongoose.Types.ObjectId(), questionId: new mongoose.Types.ObjectId() });
before(async () => { await startTestDatabase(); await InterviewConversation.init(); });
beforeEach(async () => { await InterviewConversation.deleteMany({}); });
after(stopTestDatabase);

test('keeps failed answers for retry and replays completed requests without duplication', async () => {
  const input = { ...ids(), answerText: 'My first answer.', idempotencyKey: 'turn-key-one' };
  const first = await beginConversationTurn(input);
  await failConversationTurn({ conversationId: first.conversation._id, leaseId: first.leaseId });
  const saved = await InterviewConversation.findById(first.conversation._id);
  assert.equal(saved.pending.answerText, input.answerText);
  await assert.rejects(beginConversationTurn({ ...input, answerText: 'Different answer.' }), { code: 'CONVERSATION_CONFLICT' });
  const retry = await beginConversationTurn(input);
  const done = await completeConversationTurn({ conversationId: retry.conversation._id, leaseId: retry.leaseId, decision: 'ASK_FOLLOW_UP', interviewerText: 'Could you give an example?' });
  assert.equal(done.status, 'READY');
  assert.equal(done.turns.length, 1);
  const replay = await beginConversationTurn(input);
  assert.equal(replay.acquired, false);
  assert.equal(replay.replay.interviewerText, 'Could you give an example?');
  assert.equal((await InterviewConversation.findById(done._id)).turns.length, 1);
});

test('claims a turn once and rejects a competing answer', async () => {
  const input = { ...ids(), answerText: 'An answer.', idempotencyKey: 'turn-key-two' };
  const attempts = await Promise.allSettled([beginConversationTurn(input), beginConversationTurn(input)]);
  assert.equal(attempts.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(await InterviewConversation.countDocuments(), 1);
  await assert.rejects(beginConversationTurn({ ...input, idempotencyKey: 'other-key', answerText: 'Another answer.' }), { code: 'CONVERSATION_CONFLICT' });
});

test('recovers an expired lease without allowing the old worker to overwrite it', async () => {
  const input = { ...ids(), answerText: 'An answer.', idempotencyKey: 'turn-key-three', now: new Date('2026-01-01T00:00:00Z') };
  const first = await beginConversationTurn(input);
  const retry = await beginConversationTurn({ ...input, now: new Date('2026-01-01T00:10:01Z') });
  await assert.rejects(completeConversationTurn({ conversationId: first.conversation._id, leaseId: first.leaseId, decision: 'MOVE_ON', interviewerText: null }), { code: 'CONVERSATION_CONFLICT' });
  const completed = await completeConversationTurn({ conversationId: retry.conversation._id, leaseId: retry.leaseId, decision: 'ACCEPT_AND_SCORE', interviewerText: null });
  assert.equal(completed.status, 'READY_TO_COMMIT');
  assert.equal(completed.turns[0].answerText, input.answerText);
});

test('refuses an extra follow-up beyond the two-turn cap', async () => {
  const input = { ...ids(), answerText: 'Answer.', idempotencyKey: 'first-key' };
  for (const key of ['first-key', 'second-key']) {
    const attempt = await beginConversationTurn({ ...input, idempotencyKey: key });
    await completeConversationTurn({ conversationId: attempt.conversation._id, leaseId: attempt.leaseId, decision: 'ASK_FOLLOW_UP', interviewerText: 'Please explain more.' });
  }
  const third = await beginConversationTurn({ ...input, idempotencyKey: 'third-key' });
  await assert.rejects(completeConversationTurn({ conversationId: third.conversation._id, leaseId: third.leaseId, decision: 'CLARIFY', interviewerText: 'One more?' }), { code: 'VALIDATION_ERROR' });
  const done = await completeConversationTurn({ conversationId: third.conversation._id, leaseId: third.leaseId, decision: 'MOVE_ON', interviewerText: null });
  assert.equal(done.turns.length, 3);
  assert.equal(done.status, 'READY_TO_COMMIT');
});
