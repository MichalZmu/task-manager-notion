import { TaskResumptionState } from '../models/TaskResumptionState.js';
import { AiAccountState } from '../models/AiAccountState.js';
import { ownedAiTask } from './ai-task.js';
import { buildAiContext, requireAiScope } from './ai-context.js';
import { ensureAiTask, withAiAccount } from './ai-store.js';
import { AiError } from './ai-error.js';
import { aiResultSchema, type AiReadResponse } from './ai-contract.js';
import { generatingTask, maintainAiState } from './ai-state.js';

export async function readAiResumption(owner: string, taskId: string): Promise<AiReadResponse> {
    const { scope, task } = await ownedAiTask(owner, taskId);
    return withAiAccount(owner, async (account, session) => {
        await requireAiScope(scope, session);
        const state = await ensureAiTask(scope, session);
        const now = new Date();
        await maintainAiState(scope, account, state, session, now);
        const empty: AiReadResponse = { result: null, freshness: 'none', checkedAt: now.toISOString(), generating: generatingTask(scope, account) };
        if (!state.lastResult) return empty;
        const parsed = aiResultSchema.safeParse(state.lastResult);
        if (!parsed.success || !state.lastResultContext) throw new AiError(503, 'AI_STORAGE_UNAVAILABLE', 'Nie udało się odczytać zapisanego podsumowania.');
        try {
            const context = await buildAiContext(scope, task, session);
            const baseline = state.lastResultContext;
            const current = baseline.fingerprint === context.fingerprint && baseline.journalRevision === state.journalRevision && baseline.analysisEpoch === state.analysisEpoch;
            return { ...empty, result: parsed.data, freshness: current ? 'current' : 'stale' };
        } catch (error) {
            if (error instanceof AiError && error.code === 'NO_PROGRESS') {
                await TaskResumptionState.updateOne(scope, { $set: { lastResult: null, lastResultContext: null }, $inc: { analysisEpoch: 1 } }, { session });
                return empty;
            }
            return { ...empty, result: parsed.data, freshness: 'unknown', checkedAt: null };
        }
    });
}

export async function deleteAiResumption(owner: string, taskId: string) {
    const { scope } = await ownedAiTask(owner, taskId);
    await withAiAccount(owner, async (_account, session) => {
        await requireAiScope(scope, session);
        await ensureAiTask(scope, session);
        await TaskResumptionState.updateOne(scope, { $inc: { analysisEpoch: 1 }, $set: { lastResult: null, lastResultContext: null } }, { session });
        await AiAccountState.updateOne({ owner, 'activeGeneration.taskId': taskId,
            'activeGeneration.habiticaUserId': scope.habiticaUserId }, { $set: { activeGeneration: null } }, { session });
    });
}
