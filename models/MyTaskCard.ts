import { Schema, model } from 'mongoose';
import type { CardContent } from '../services/my-task-content-contract.js';

const myTaskCardSchema = new Schema({
    _id: { type: String, required: true },
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true },
    columnId: { type: String, required: true },
    archivedAt: { type: Date, default: null },
    planning: { type: Schema.Types.Mixed, default: () => ({ dueDate: null, dueTime: null, priority: null, estimateMinutes: null, tags: [] }) },
    contentVersion: { type: Number, default: 0 },
    content: { type: Schema.Types.Mixed, default: () => ({ schemaVersion: 1, blocks: [] }) satisfies CardContent },
    previousColumnId: { type: String, default: null },
}, { timestamps: true, versionKey: false });

myTaskCardSchema.index({ owner: 1, archivedAt: 1, columnId: 1 });
myTaskCardSchema.index({ owner: 1, archivedAt: 1, createdAt: 1, _id: 1 });

export const MyTaskCard = model('MyTaskCard', myTaskCardSchema);
