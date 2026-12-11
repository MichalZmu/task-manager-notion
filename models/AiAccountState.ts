import { Schema, model } from 'mongoose';

const schema = new Schema({
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    fence: { type: Number, default: 0 },
    keyRevision: { type: Number, default: 0 },
    integrationEpoch: { type: Number, default: 0 },
    key: { type: Schema.Types.Mixed, default: null, select: false },
    keyUpdatedAt: { type: Date, default: null },
    activeGeneration: { type: Schema.Types.Mixed, default: null },
    hour: { type: Schema.Types.Mixed, default: null },
    day: { type: Schema.Types.Mixed, default: null },
}, { timestamps: true });

export const AiAccountState = model('AiAccountState', schema);
