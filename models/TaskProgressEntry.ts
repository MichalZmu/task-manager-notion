import { Schema, model } from 'mongoose';

const schema = new Schema({
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    habiticaUserId: { type: String, required: true },
    taskId: { type: String, required: true },
    operationId: { type: String, required: true },
    workDate: { type: String, required: true },
    description: { type: String, required: true },
    durationMinutes: { type: Number, default: null },
}, { timestamps: true });

schema.index({ owner: 1, habiticaUserId: 1, taskId: 1, operationId: 1 }, { unique: true });
schema.index({ owner: 1, habiticaUserId: 1, taskId: 1, workDate: -1, createdAt: -1, _id: -1 });

export const TaskProgressEntry = model('TaskProgressEntry', schema);
