import assert from 'node:assert/strict';
import test from 'node:test';
import { decideInterviewerTurn } from '../src/modules/interviews/interviewer-turn.js';

const input = { questionText: 'How do you validate an API request?', answerText: 'I would validate the input at the boundary.' };

test('accepts a validated follow-up without assigning a score', async () => {
  let received;
  const aiGateway = { generateInterviewerTurn: async (context) => { received = context; return { decision: 'ASK_FOLLOW_UP', interviewerText: 'How would you handle invalid input?' }; } };
  const result = await decideInterviewerTurn({ ...input, aiGateway });
  assert.deepEqual(result, { decision: 'ASK_FOLLOW_UP', interviewerText: 'How would you handle invalid input?' });
  assert.equal(received.remainingFollowUps, 2);
  assert.equal('score' in result, false);
});

test('enforces the follow-up cap without calling the provider', async () => {
  const aiGateway = { generateInterviewerTurn: () => { throw new Error('Must not be called'); } };
  assert.deepEqual(await decideInterviewerTurn({ ...input, aiGateway, previousTurns: [{}, {}] }), { decision: 'ACCEPT_AND_SCORE', interviewerText: null });
});

test('concise practice allows at most one follow-up', async () => {
  const aiGateway = { generateInterviewerTurn: () => { throw new Error('Must not be called'); } };
  assert.deepEqual(await decideInterviewerTurn({ ...input, aiGateway, practiceStyle: 'CONCISE', previousTurns: [{}] }), { decision: 'ACCEPT_AND_SCORE', interviewerText: null });
});

test('Hindi follow-ups must use the selected language', async () => {
  const aiGateway = { generateInterviewerTurn: async () => ({ decision: 'ASK_FOLLOW_UP', interviewerText: 'Could you explain further?' }) };
  await assert.rejects(decideInterviewerTurn({ ...input, aiGateway, language: 'hi' }), { code: 'AI_OUTPUT_INVALID' });
  aiGateway.generateInterviewerTurn = async () => ({ decision: 'ASK_FOLLOW_UP', interviewerText: 'कृपया एक उदाहरण बताइए।' });
  assert.equal((await decideInterviewerTurn({ ...input, aiGateway, language: 'hi' })).decision, 'ASK_FOLLOW_UP');
});

test('rejects malformed, inconsistent, or inappropriate provider decisions', async () => {
  for (const output of [
    { decision: 'ASK_FOLLOW_UP', interviewerText: null },
    { decision: 'MOVE_ON', interviewerText: 'Another question?' },
    { decision: 'CLARIFY', interviewerText: 'What is your religion?' },
    { decision: 'UNRECOGNIZED', interviewerText: null },
  ]) {
    await assert.rejects(decideInterviewerTurn({ ...input, aiGateway: { generateInterviewerTurn: async () => output } }), { code: 'AI_OUTPUT_INVALID' });
  }
});
