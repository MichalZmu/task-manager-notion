import { Schema, model } from 'mongoose';
const schema = new Schema({ key: { type: String, unique: true }, count: Number, expiresAt: Date });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const RequestLimit = model('RequestLimit', schema);
