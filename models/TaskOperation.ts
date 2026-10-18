import { Schema, model } from 'mongoose';
const schema = new Schema({
    owner: { type: Schema.Types.ObjectId, required: true },
    operationId: { type: String, required: true },
    taskId: { type: String, required: true },
    completed: { type: Boolean, required: true },
    active: { type: Boolean, default: true },
    state: { type: String, enum: ['pending', 'confirmed', 'done', 'uncertain'], default: 'pending' },
    event: { type: Schema.Types.Mixed },
    result: { type: Schema.Types.Mixed },
}, { timestamps: true });
schema.index({ owner: 1, operationId: 1 }, { unique: true });
schema.index({ owner: 1, taskId: 1 }, { unique: true, partialFilterExpression: { active: true } });
export const TaskOperation = model('TaskOperation', schema);
