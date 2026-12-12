import mongoose from 'mongoose';

const completedTurnSchema = new mongoose.Schema({
  idempotencyKey: { type: String, required: true, maxlength: 120 },
  answerText: { type: String, required: true, maxlength: 2800 },
  media: { type: mongoose.Schema.Types.Mixed, default: null },
  decision: { type: String, required: true, enum: ['ASK_FOLLOW_UP', 'CLARIFY', 'ACCEPT_AND_SCORE', 'MOVE_ON'] },
  interviewerText: { type: String, default: null, maxlength: 500 },
  completedAt: { type: Date, required: true },
}, { _id: false });

const pendingTurnSchema = new mongoose.Schema({
  idempotencyKey: { type: String, required: true, maxlength: 120 },
  answerText: { type: String, required: true, maxlength: 2800 },
  media: { type: mongoose.Schema.Types.Mixed, default: null },
  leaseId: { type: String, required: true },
  startedAt: { type: Date, required: true },
}, { _id: false });

const conversationSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  interviewId: { type: mongoose.Schema.Types.ObjectId, required: true },
  questionId: { type: mongoose.Schema.Types.ObjectId, required: true },
  status: { type: String, enum: ['READY', 'PROCESSING', 'FAILED', 'READY_TO_COMMIT'], default: 'READY', required: true },
  pending: { type: pendingTurnSchema, default: null },
  retryAt: { type: Date, default: null },
  turns: { type: [completedTurnSchema], default: [], validate: (turns) => turns.length <= 3 },
}, { timestamps: true });
conversationSchema.index({ interviewId: 1, questionId: 1 }, { unique: true });
conversationSchema.index({ userId: 1, interviewId: 1 });

export const InterviewConversation = mongoose.model('InterviewConversation', conversationSchema);
