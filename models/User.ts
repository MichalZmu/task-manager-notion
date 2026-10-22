import { Schema, model, Document } from 'mongoose';

// Definiujemy interfejs, aby TS wiedział co ma obiekt User
interface IUser extends Document {
    email: string;
    sessionVersion?: number;
    resetTokenHash?: string;
    resetExpiresAt?: Date;
    password?: string;
    googleSub?: string;
    googleLinkedAt?: Date;
    termsAcceptedAt?: Date;
    habiticaApiKey?: string;
    habiticaUserId?: string;
    goals?: { dailyTarget: number | null; todoTarget: number | null; focusMinutesTarget: number | null; consistencyDaysTarget: number | null };
    habiticaPreferences?: {
        pinnedTaskIds?: string[];
        todos?: { status?: string; due?: boolean; tagId?: string | null; sort?: string };
        dailys?: { status?: string; due?: boolean; tagId?: string | null };
        pomodoro?: { workMinutes?: number; breakMinutes?: number };
    };
}

const userSchema = new Schema<IUser>({
    sessionVersion: { type: Number, default: 0 },
    resetTokenHash: { type: String, select: false },
    resetExpiresAt: { type: Date, select: false },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: function () { return !this.googleSub; } },
    googleSub: { type: String, minlength: 1, match: /^\S+$/ },
    googleLinkedAt: Date,
    termsAcceptedAt: Date,
    habiticaApiKey: { type: String },
    habiticaUserId: { type: String },
    goals: {
        dailyTarget: { type: Number, default: null },
        todoTarget: { type: Number, default: null },
        focusMinutesTarget: { type: Number, default: null },
        consistencyDaysTarget: { type: Number, default: null },
    },
    habiticaPreferences: {
        pinnedTaskIds: { type: [String], default: undefined },
        todos: { status: String, due: Boolean, tagId: String, sort: String },
        dailys: { status: String, due: Boolean, tagId: String },
        pomodoro: { workMinutes: Number, breakMinutes: Number },
    },
});

userSchema.index({ habiticaUserId: 1 }, { unique: true, partialFilterExpression: { habiticaUserId: { $type: 'string' } } });

userSchema.index({ googleSub: 1 }, { unique: true, name: 'google_sub_unique', partialFilterExpression: { googleSub: { $type: 'string' } } });
userSchema.index({ email: 1 }, { unique: true, name: 'email_case_unique', collation: { locale: 'en', strength: 2 } });

export const User = model<IUser>('User', userSchema);
