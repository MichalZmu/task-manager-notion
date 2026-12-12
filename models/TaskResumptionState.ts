import { Schema, model } from 'mongoose';

const schema = new Schema({
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    habiticaUserId: { type: String, required: true },
    taskId: { type: String, required: true },
    journalRevision: { type: Number, default: 0 },
    analysisEpoch: { type: Number, default: 0 },
    lastResult: { type: Schema.Types.Mixed, default: null },
    lastResultContext: { type: Schema.Types.Mixed, default: null },
    operations: { type: [Schema.Types.Mixed], default: [] },
}, { timestamps: true });
schema.index({ owner: 1, habiticaUserId: 1, taskId: 1 }, { unique: true });

export const TaskResumptionState = model('TaskResumptionState', schema);
