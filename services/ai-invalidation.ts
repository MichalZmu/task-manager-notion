import type { ClientSession } from 'mongoose';
import { AiAccountState } from '../models/AiAccountState.js';
import { TaskResumptionState } from '../models/TaskResumptionState.js';
import { User } from '../models/User.js';
import { withAiAccount, ensureAiTask, type TaskScope } from './ai-store.js';
import { requireAiOwner } from './ai-owner.js';
import { AiError } from './ai-error.js';

export async function journalMutation<T>(scope: TaskScope, kind: 'edit' | 'delete',
    change: (session: ClientSession) => Promise<{ result: T; changed: boolean }>): Promise<T> {
    return withAiAccount(scope.owner, async (_account, session) => {
        const user = await requireAiOwner(scope.owner, session);
        if (user.habiticaUserId !== scope.habiticaUserId) throw new AiError(409, 'CONTEXT_CHANGED', 'Powiązanie Habitica zmieniło się. Odśwież zadanie.');
        await ensureAiTask(scope, session);
        const value = await change(session);
        if (value.changed) {
            await TaskResumptionState.updateOne(scope, kind === 'delete' ? {
                $inc: { journalRevision: 1, analysisEpoch: 1 }, $set: { lastResult: null, lastResultContext: null },
            } : { $inc: { journalRevision: 1 } }, { session });
            await AiAccountState.updateOne({ owner: scope.owner, 'activeGeneration.taskId': scope.taskId,
                'activeGeneration.habiticaUserId': scope.habiticaUserId }, { $set: { activeGeneration: null } }, { session });
        }
        return value.result;
    });
}

export async function persistHabiticaCredentials(owner: string, credentials: { habiticaUserId: string; habiticaApiKey: string }) {
    return withAiAccount(owner, async (_account, session) => {
        const user = await User.findByIdAndUpdate(owner, { $set: credentials }, { new: true, runValidators: true, session });
        if (!user) return null;
        await AiAccountState.updateOne({ owner }, { $inc: { integrationEpoch: 1 }, $set: { activeGeneration: null } }, { session });
        await TaskResumptionState.updateMany({ owner, habiticaUserId: { $ne: credentials.habiticaUserId } }, {
            $set: { lastResult: null, lastResultContext: null }, $inc: { analysisEpoch: 1 },
        }, { session });
        return user;
    });
}

// Administrative maintenance only; the caller must stop traffic for the removed account.
export async function purgeAiAccount(owner: string) {
    await withAiAccount(owner, async (_account, session) => {
        if (await User.exists({ _id: owner }).session(session)) throw new AiError(409, 'ACCOUNT_ACTIVE', 'Najpierw usuń konto w trybie administracyjnym.');
        await TaskResumptionState.deleteMany({ owner }, { session });
        await AiAccountState.deleteOne({ owner }, { session });
    });
}
