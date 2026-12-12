import { randomUUID } from 'node:crypto';
import { AppError } from '../../lib/app-error.js';
import { InterviewConversation } from './interview-conversation.model.js';
import { interviewerTurnOutputSchema } from './interview.ai-schemas.js';

// Longer than the default provider timeout and retry window; stale workers are fenced by lease ID.
const LEASE_MS = 600_000;
const conflict = (message) => new AppError(409, 'CONVERSATION_CONFLICT', message);
const stableJson = (value) => JSON.stringify(value, (_key, entry) =>
  entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a.localeCompare(b)))
    : entry);
const sameInput = (turn, answerText, media) => turn.answerText === answerText && stableJson(turn.media ?? null) === stableJson(media ?? null);

// Internal only: callers must first verify interview ownership and current-question state.
export const beginConversationTurn = async ({ userId, interviewId, questionId, answerText, idempotencyKey, media = null, now = new Date() }) => {
  if (typeof answerText !== 'string' || !answerText.trim() || answerText.length > 2800 || typeof idempotencyKey !== 'string' || idempotencyKey.length < 8 || idempotencyKey.length > 120) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Please check the conversational answer.');
  }
  const selector = { userId, interviewId, questionId };
  try {
    await InterviewConversation.updateOne(selector, { $setOnInsert: selector }, { upsert: true, setDefaultsOnInsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  const current = await InterviewConversation.findOne(selector);
  if (!current) throw conflict('The conversation is unavailable.');
  const previous = current.turns.find((turn) => turn.idempotencyKey === idempotencyKey);
  if (previous) {
    if (!sameInput(previous, answerText, media)) throw conflict('This submission key was already used for a different answer.');
    return { replay: previous.toObject(), acquired: false };
  }
  if (current.status === 'READY_TO_COMMIT') throw conflict('This answer is ready to be evaluated.');
  if (current.pending && (current.pending.idempotencyKey !== idempotencyKey || !sameInput(current.pending, answerText, media))) {
    throw conflict('A different answer is awaiting completion or retry.');
  }
  const leaseId = randomUUID();
  const staleBefore = new Date(now.getTime() - LEASE_MS);
  const claimed = await InterviewConversation.findOneAndUpdate({
    _id: current._id,
    'turns.idempotencyKey': { $ne: idempotencyKey },
    $or: [
      { status: 'READY', pending: null },
      { status: 'FAILED', 'pending.idempotencyKey': idempotencyKey, 'pending.answerText': answerText },
      { status: 'PROCESSING', 'pending.idempotencyKey': idempotencyKey, 'pending.answerText': answerText, 'pending.startedAt': { $lte: staleBefore } },
    ],
  }, { $set: { status: 'PROCESSING', retryAt: null, pending: { idempotencyKey, answerText, media, leaseId, startedAt: now } } }, { returnDocument: 'after', runValidators: true });
  if (!claimed) {
    const latest = await InterviewConversation.findOne(selector);
    const completed = latest?.turns.find((turn) => turn.idempotencyKey === idempotencyKey);
    if (completed && sameInput(completed, answerText, media)) return { replay: completed.toObject(), acquired: false };
    throw conflict('This conversational answer is already being processed.');
  }
  return { acquired: true, conversation: claimed, leaseId };
};

export const completeConversationTurn = async ({ conversationId, leaseId, decision, interviewerText, now = new Date() }) => {
  const pending = await InterviewConversation.findOne({ _id: conversationId, status: 'PROCESSING', 'pending.leaseId': leaseId });
  if (!pending) throw conflict('This conversation attempt is no longer current.');
  const terminal = ['ACCEPT_AND_SCORE', 'MOVE_ON'].includes(decision);
  const parsed = interviewerTurnOutputSchema.safeParse({ decision, interviewerText });
  if (!parsed.success || terminal === Boolean(interviewerText) || (!terminal && pending.turns.length >= 2)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Invalid conversational decision.');
  }
  const updated = await InterviewConversation.findOneAndUpdate({ _id: conversationId, status: 'PROCESSING', 'pending.leaseId': leaseId }, {
    $push: { turns: { answerText: pending.pending.answerText, media: pending.pending.media, idempotencyKey: pending.pending.idempotencyKey, decision, interviewerText, completedAt: now } },
    $set: { status: terminal ? 'READY_TO_COMMIT' : 'READY', pending: null },
  }, { returnDocument: 'after', runValidators: true });
  if (!updated) throw conflict('This conversation attempt is no longer current.');
  return updated;
};

export const failConversationTurn = async ({ conversationId, leaseId, retryAt = null }) => {
  const updated = await InterviewConversation.findOneAndUpdate({ _id: conversationId, status: 'PROCESSING', 'pending.leaseId': leaseId }, { $set: { status: 'FAILED', retryAt } }, { returnDocument: 'after' });
  if (!updated) throw conflict('This conversation attempt is no longer current.');
  return updated;
};
