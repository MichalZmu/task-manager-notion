import { Schema, model } from 'mongoose';

// Browser proof and password digest are hashes. Google credentials are never persisted.
const schema = new Schema({
    browserHash: { type: String, required: true },
    nonce: { type: String, required: true },
    purpose: { type: String, enum: ['login', 'link'], required: true },
    owner: Schema.Types.ObjectId,
    sessionVersion: Number,
    passwordDigest: String,
    stage: { type: String, enum: ['pending', 'verifying', 'consent', 'link', 'used'], default: 'pending' },
    googleSub: String,
    email: String,
    expiresAt: { type: Date, required: true },
});
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const GoogleAttempt = model('GoogleAttempt', schema);
