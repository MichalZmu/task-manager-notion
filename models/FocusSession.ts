import { Schema, model } from 'mongoose';

export const focusTaskTypes = ['todo', 'daily', 'own'] as const;
export type FocusTaskType = typeof focusTaskTypes[number];

const segmentSchema = new Schema({
    start: { type: Date, required: true },
    end: { type: Date, required: true },
}, { _id: false });

const focusSessionSchema = new Schema({
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    taskId: { type: String, required: true },
    taskType: { type: String, enum: focusTaskTypes, required: true },
    taskName: { type: String, required: true },
    phase: { type: String, enum: ['work', 'break'], required: true },
    state: { type: String, enum: ['running', 'paused', 'finished', 'cancelled'], required: true },
    active: { type: Boolean, required: true },
    plannedSeconds: { type: Number, required: true },
    elapsedMs: { type: Number, default: 0 },
    runningSince: { type: Date, default: null },
    segments: { type: [segmentSchema], default: [] },
    endedAt: { type: Date, default: null },
    version: { type: Number, default: 0 },
    startOperationId: { type: String, required: true },
    operationIds: { type: [String], default: [] },
}, { timestamps: true });

// The database, including across server processes, enforces one active phase per account.
// An older version created a plain owner_1 index. Use a distinct name so MongoDB
// can keep that index while adding the constraint; no data/index deletion is needed.
focusSessionSchema.index({ owner: 1 }, {
    name: 'one_active_focus_per_owner', unique: true, partialFilterExpression: { active: true },
});
focusSessionSchema.index({ owner: 1, startOperationId: 1 }, { unique: true });
focusSessionSchema.index({ owner: 1, state: 1, phase: 1, endedAt: -1 });
// Task totals and keyset history use equality on these fields, then this stable ordering.
focusSessionSchema.index({ owner: 1, taskType: 1, taskId: 1, phase: 1, state: 1, endedAt: -1, _id: -1 });

export const FocusSession = model('FocusSession', focusSessionSchema);
