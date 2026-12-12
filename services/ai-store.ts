import type { ClientSession } from 'mongoose';
import { AiAccountState } from '../models/AiAccountState.js';
import { TaskResumptionState } from '../models/TaskResumptionState.js';

export interface TaskScope { owner: string; habiticaUserId: string; taskId: string }

export async function withAiAccount<T>(owner: string, change: (account: any, session: ClientSession) => Promise<T>): Promise<T> {
    try { await AiAccountState.updateOne({ owner }, { $setOnInsert: { owner } }, { upsert: true }); }
    catch (error: any) { if (error?.code !== 11000) throw error; }
    return AiAccountState.db.transaction(async session => {
        const account = await AiAccountState.findOneAndUpdate({ owner }, { $inc: { fence: 1 } }, { new: true, session }).select('+key').lean();
        return change(account, session);
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
}

export function ensureAiTask(scope: TaskScope, session: ClientSession): Promise<any> {
    return TaskResumptionState.findOneAndUpdate(scope, { $setOnInsert: scope }, { upsert: true, new: true, session }).lean();
}
