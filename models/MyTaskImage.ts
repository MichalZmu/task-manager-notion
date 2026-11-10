import { Schema, model } from 'mongoose';
import { IMAGE_TYPES } from '../services/my-task-content-contract.js';

const schema = new Schema({
    _id: { type: String, required: true },
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    cardId: { type: String, required: true },
    mime: { type: String, enum: IMAGE_TYPES, required: true },
    bytes: { type: Buffer, required: true, select: false },
    expiresAt: { type: Date, default: null },
}, { versionKey: false });

schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
schema.index({ owner: 1, cardId: 1, expiresAt: 1 });

export const MyTaskImage = model('MyTaskImage', schema);
