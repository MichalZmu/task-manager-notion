import mongoose, { Schema, Document, Model } from 'mongoose';

export interface ITaskEvent extends Document {
    habiticaId: string;
    text: string;
    type: 'daily' | 'todo' | 'habit';
    value: number;
    direction: 'up' | 'down';
    createdAt: Date;
}

export interface SaveTaskParams {
    habiticaId: string;
    text: string;
    type: string;
    direction: string;
    timestamp: Date,
    value?: number;
}

const TaskEventSchema = new Schema<ITaskEvent>({
    habiticaId: { type: String, required: true },
    text: { type: String, required: true },
    type: { type: String, required: true },
    direction: { type: String, required: true },
    value: { type: Number, default: 0 },
    createdAt: { type: Date, default: Date.now }
});

TaskEventSchema.index({ createdAt: 1 });

const TaskEvent: Model<ITaskEvent> = mongoose.models.TaskEvent || mongoose.model<ITaskEvent>('TaskEvent', TaskEventSchema);

export default TaskEvent;