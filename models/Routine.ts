import { Schema, model, type Types } from 'mongoose';

export interface RoutineRecord {
    _id: Types.ObjectId;
    owner: Types.ObjectId;
    habiticaUserId: string;
    name: string;
    habitIds: string[];
    createdAt: Date;
    updatedAt: Date;
}

const routineSchema = new Schema<RoutineRecord>({
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    habiticaUserId: { type: String, required: true },
    name: { type: String, required: true },
    habitIds: { type: [String], required: true, default: [] },
}, { timestamps: true });

routineSchema.index({ owner: 1, habiticaUserId: 1, createdAt: 1, _id: 1 });

export const Routine = model<RoutineRecord>('Routine', routineSchema);
