import mongoose from 'mongoose';

const rateLimitBucketSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  subjectHash: { type: String, required: true, index: true },
  count: { type: Number, required: true, min: 0 },
  expiresAt: { type: Date, required: true },
}, { versionKey: false });

rateLimitBucketSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const RateLimitBucket = mongoose.model('RateLimitBucket', rateLimitBucketSchema);
