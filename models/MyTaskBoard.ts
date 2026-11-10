import { Schema, model } from 'mongoose';

const columnSchema = new Schema({
    id: { type: String, required: true },
    name: { type: String, required: true },
}, { _id: false });

const myTaskBoardSchema = new Schema({
    // One board per account. Its primary key is also its owner.
    _id: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    columns: { type: [columnSchema], default: [] },
    completedColumnId: { type: String, default: null },
    revision: { type: Number, default: 0 },
}, { versionKey: false });

export const MyTaskBoard = model('MyTaskBoard', myTaskBoardSchema);
