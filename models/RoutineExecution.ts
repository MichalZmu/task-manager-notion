import { Schema, model, type Types } from 'mongoose';
import type { RoutineHabitState } from '../services/routines-contract.js';

export interface RoutineExecutionRecord {
    _id: Types.ObjectId;
    owner: Types.ObjectId;
    habiticaUserId: string;
    habitId: string;
    dayId: string;
    operationIds: string[];
    state: Extract<RoutineHabitState, 'pending' | 'done' | 'uncertain'>;
    updatedAt: Date;
}

const routineExecutionSchema = new Schema<RoutineExecutionRecord>({
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    habiticaUserId: { type: String, required: true },
    habitId: { type: String, required: true },
    dayId: { type: String, required: true },
    operationIds: { type: [String], required: true, default: [] },
    state: { type: String, enum: ['pending', 'done', 'uncertain'], required: true },
}, { timestamps: true });

routineExecutionSchema.index({ owner: 1, habiticaUserId: 1, habitId: 1, dayId: 1 }, { unique: true });
routineExecutionSchema.index({ operationIds: 1 }, { unique: true });

export const RoutineExecution = model<RoutineExecutionRecord>('RoutineExecution', routineExecutionSchema);
