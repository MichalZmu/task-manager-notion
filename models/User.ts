import { Schema, model, Document } from 'mongoose';

// Definiujemy interfejs, aby TS wiedział co ma obiekt User
interface IUser extends Document {
    email: string;
    password: string;
    habiticaApiKey?: string;
    habiticaUserId?: string;
}

const userSchema = new Schema<IUser>({
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    habiticaApiKey: { type: String },
    habiticaUserId: { type: String }
});

export const User = model<IUser>('User', userSchema);