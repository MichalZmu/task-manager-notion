import mongoose, { Schema } from 'mongoose';

export interface SaveTaskParams {
    owner: string;
    operationId: string;
    habiticaUserId: string;
    habiticaId: string;
    text: string;
    type: 'daily' | 'todo' | 'habit';
    direction: 'up' | 'down';
    timestamp: Date;
    value?: number;
}
const schema = new Schema({
    owner: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    operationId: { type: String, required: true },
    habiticaUserId: { type: String, required: true },
    habiticaId: { type: String, required: true },
    text: { type: String, required: true },
    type: { type: String, enum: ['daily', 'todo', 'habit'], required: true },
    direction: { type: String, enum: ['up', 'down'], required: true },
    value: { type: Number, default: 0 },
    source: { type: String, default: 'app', enum: ['app', 'legacy'] },
    createdAt: { type: Date, required: true },
    receivedAt: { type: Date, default: Date.now },
});
schema.index({ owner: 1, createdAt: -1, _id: -1 });
schema.index({ owner: 1, operationId: 1 }, { unique: true, partialFilterExpression: { operationId: { $type: 'string' } } });
const TaskEvent = mongoose.models.TaskEvent || mongoose.model('TaskEvent', schema);
export default TaskEvent;
