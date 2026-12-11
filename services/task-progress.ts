import { Types } from 'mongoose';
import { TaskProgressEntry } from '../models/TaskProgressEntry.js';
import { getOwnedHabiticaTodo } from './habitica.js';
import { encodeProgressCursor, ProgressInput, progressQuerySchema } from './task-progress-contract.js';
import { z } from 'zod';
import { journalMutation } from './ai-invalidation.js';

export class ProgressEntryNotFound extends Error {}
export class ProgressConflict extends Error {}

export function publicEntry(entry: any) {
    return { id: String(entry._id), workDate: entry.workDate, description: entry.description,
        durationMinutes: entry.durationMinutes ?? null, createdAt: new Date(entry.createdAt).toISOString(),
        updatedAt: new Date(entry.updatedAt).toISOString() };
}
async function context(owner: string, taskId: string) {
    const { task, habiticaUserId } = await getOwnedHabiticaTodo(owner, taskId);
    return { task, scope: { owner, habiticaUserId, taskId } };
}
export async function readProgress(owner: string, taskId: string, query: z.infer<typeof progressQuerySchema>) {
    const { task, scope } = await context(owner, taskId);
    const cursor = query.cursor;
    const rows = await TaskProgressEntry.find({ ...scope, ...(cursor ? { $or: [
        { workDate: { $lt: cursor.workDate } },
        { workDate: cursor.workDate, createdAt: { $lt: new Date(cursor.createdAt) } },
        { workDate: cursor.workDate, createdAt: new Date(cursor.createdAt), _id: { $lt: new Types.ObjectId(cursor.id) } },
    ] } : {}) }).sort({ workDate: -1, createdAt: -1, _id: -1 }).limit(query.limit + 1).lean();
    const entries = rows.slice(0, query.limit).map(publicEntry);
    const last = entries.at(-1);
    return { task, entries, nextCursor: rows.length > query.limit && last
        ? encodeProgressCursor({ workDate: last.workDate, createdAt: last.createdAt, id: last.id }) : null };
}
export async function createProgress(owner: string, taskId: string, input: ProgressInput & { operationId: string }) {
    const { scope } = await context(owner, taskId);
    await TaskProgressEntry.init();
    return journalMutation(scope, 'edit', async session => {
        const key = { ...scope, operationId: input.operationId };
        let row = await TaskProgressEntry.findOne(key, null, { session });
        const changed = !row;
        if (!row) [row] = await TaskProgressEntry.create([{ ...scope, ...input }], { session });
        if (row.workDate !== input.workDate || row.description !== input.description || row.durationMinutes !== input.durationMinutes) {
            throw new ProgressConflict('Ten wpis został już zapisany. Odśwież historię przed dodaniem kolejnego.');
        }
        return { result: { entry: publicEntry(row) }, changed };
    });
}
export async function updateProgress(owner: string, taskId: string, id: string, input: ProgressInput) {
    const { scope } = await context(owner, taskId);
    return journalMutation(scope, 'edit', async session => {
        const row = await TaskProgressEntry.findOneAndUpdate({ ...scope, _id: id }, { $set: input }, { new: true, runValidators: true, session });
        if (!row) throw new ProgressEntryNotFound('Ten wpis nie jest już dostępny. Odśwież historię.');
        return { result: { entry: publicEntry(row) }, changed: true };
    });
}
export async function deleteProgress(owner: string, taskId: string, id: string) {
    const { scope } = await context(owner, taskId);
    return journalMutation(scope, 'delete', async session => {
        const row = await TaskProgressEntry.findOneAndDelete({ ...scope, _id: id }, { session });
        if (!row) throw new ProgressEntryNotFound('Ten wpis nie jest już dostępny. Odśwież historię.');
        return { result: { id }, changed: true };
    });
}
