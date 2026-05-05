import { Schema, model, Document } from 'mongoose';

interface IUser extends Document {
    email: string;
    password: string;
    habiticaApiKey?: string;
    habiticaUserId?: string;
    goals?: {
        dailyTarget: number;
        todoTarget: number;
        focusMinutesTarget: number;
        consistencyDaysTarget: number;
    };
}

const userSchema = new Schema<IUser>({
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    habiticaApiKey: { type: String },
    habiticaUserId: { type: String },
    goals: {
        dailyTarget: { type: Number, min: 0 },
        todoTarget: { type: Number, min: 0 },
        focusMinutesTarget: { type: Number, min: 0 },
        consistencyDaysTarget: { type: Number, min: 0 }
    }
});

export const User = model<IUser>('User', userSchema);
