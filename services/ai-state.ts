import type { ClientSession } from 'mongoose';
import { AiAccountState } from '../models/AiAccountState.js';
import { TaskResumptionState } from '../models/TaskResumptionState.js';
import type { TaskScope } from './ai-store.js';

export async function maintainAiState(scope: TaskScope, account: any, state: any, session: ClientSession, now: Date) {
    if (account.activeGeneration && new Date(account.activeGeneration.leaseUntil) <= now) {
        await AiAccountState.updateOne({ owner: scope.owner }, { $set: { activeGeneration: null } }, { session });
        account.activeGeneration = null;
    }
    state.operations = state.operations.filter((op: any) => new Date(op.expiresAt) > now).map((op: any) =>
        op.status === 'pending' && op.token !== account.activeGeneration?.token ? { ...op, status: 'expired' } : op);
    await TaskResumptionState.updateOne(scope, { $set: { operations: state.operations } }, { session });
}

export function generatingTask(scope: TaskScope, account: any): boolean {
    const active = account.activeGeneration;
    return !!active && active.taskId === scope.taskId && active.habiticaUserId === scope.habiticaUserId;
}
