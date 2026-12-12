import { randomUUID } from 'node:crypto';
import { AiAccountState } from '../models/AiAccountState.js';
import { TaskResumptionState } from '../models/TaskResumptionState.js';
import { ownedAiTask } from './ai-task.js';
import { buildAiContext, requireAiScope, SELECTOR_VERSION } from './ai-context.js';
import { withAiAccount, ensureAiTask, type TaskScope } from './ai-store.js';
import { maintainAiState } from './ai-state.js';
import { AiError } from './ai-error.js';
import { aiModel } from './ai-config.js';
import { decryptAiKey } from './ai-crypto.js';
import { aiResultSchema, type AiReadResponse } from './ai-contract.js';
import { callOpenAi, PROMPT_VERSION } from './ai-provider.js';
import { assertAiClaim, replayAiOperation, reserveAiUsage } from './ai-claims.js';
import { readAiResumption } from './ai-resumption.js';

export async function withinAiDeadline<T>(work: () => Promise<T>, timeoutMs = 75000): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([work(), new Promise<T>((_resolve, reject) => {
            timer = setTimeout(() => reject(new AiError(504, 'AI_TIMEOUT', 'Upłynął czas analizy. Odczytaj stan przed ponowieniem.')), timeoutMs);
        })]);
    } finally { clearTimeout(timer); }
}

async function failOperation(scope: TaskScope, token: string) {
    await withAiAccount(scope.owner, async (account, session) => {
        const state = await ensureAiTask(scope, session);
        const operations = state.operations.map((op: any) => op.token === token && op.status === 'pending' ? { ...op, status: 'failed' } : op);
        await TaskResumptionState.updateOne(scope, { $set: { operations } }, { session });
        if (account.activeGeneration?.token === token) await AiAccountState.updateOne({ owner: scope.owner }, { $set: { activeGeneration: null } }, { session });
    });
}

export function generateAiResumption(owner: string, taskId: string, operationId: string): Promise<AiReadResponse> {
    return withinAiDeadline(async () => {
        const deadline = Date.now() + 75000;
        const { scope, task } = await ownedAiTask(owner, taskId);
        const claim = await withAiAccount(owner, async (account, session) => {
            await requireAiScope(scope, session);
            const state = await ensureAiTask(scope, session);
            const now = new Date();
            await maintainAiState(scope, account, state, session, now);
            if (replayAiOperation(state, operationId) === 'replay') return { replay: true as const };
            const model = aiModel();
            if (!account.key) throw new AiError(422, 'AI_KEY_REQUIRED', 'Dodaj własny klucz OpenAI w ustawieniach.');
            const key = decryptAiKey(owner, account.key);
            if (account.activeGeneration) throw new AiError(409, 'GENERATION_IN_PROGRESS', 'Inna analiza na tym koncie jest w toku.');
            const context = await buildAiContext(scope, task, session);
            const usage = reserveAiUsage(account, now);
            const token = randomUUID();
            const activeGeneration = { token, taskId, habiticaUserId: scope.habiticaUserId, operationId, leaseUntil: new Date(now.getTime() + 120000) };
            await AiAccountState.updateOne({ owner }, { $set: { ...usage, activeGeneration } }, { session });
            const operations = [...state.operations, { operationId, token, status: 'pending', resultId: null, expiresAt: new Date(now.getTime() + 86400000) }];
            await TaskResumptionState.updateOne(scope, { $set: { operations } }, { session });
            return { replay: false as const, model, key, context, token, deadline, keyRevision: account.keyRevision,
                integrationEpoch: account.integrationEpoch, journalRevision: state.journalRevision, analysisEpoch: state.analysisEpoch };
        });
        if (claim.replay) return readAiResumption(owner, taskId);
        try {
            const content = await callOpenAi(claim.model, claim.key, claim.context, deadline - Date.now());
            const checked = await ownedAiTask(owner, taskId);
            if (checked.scope.habiticaUserId !== scope.habiticaUserId) throw new AiError(409, 'CONTEXT_CHANGED', 'Powiązanie Habitica zmieniło się podczas analizy.');
            const summaryId = randomUUID();
            await withAiAccount(owner, async (account, session) => {
                await requireAiScope(scope, session);
                const state = await ensureAiTask(scope, session);
                const now = new Date();
                assertAiClaim(account, state, claim, now);
                const context = await buildAiContext(scope, checked.task, session);
                if (context.fingerprint !== claim.context.fingerprint) throw new AiError(409, 'CONTEXT_CHANGED', 'Opis lub dziennik zmienił się podczas analizy.');
                const result = aiResultSchema.parse({ ...content, schemaVersion: 1, summaryId, generatedAt: now.toISOString(),
                    model: claim.model, promptVersion: PROMPT_VERSION, selectorVersion: SELECTOR_VERSION, coverage: claim.context.coverage });
                const operations = state.operations.map((op: any) => op.token === claim.token ? { ...op, status: 'completed', resultId: summaryId } : op);
                await TaskResumptionState.updateOne(scope, { $set: { lastResult: result, lastResultContext: {
                    fingerprint: context.fingerprint, journalRevision: state.journalRevision, analysisEpoch: state.analysisEpoch, checkedAt: now.toISOString(),
                }, operations } }, { session });
                await AiAccountState.updateOne({ owner }, { $set: { activeGeneration: null } }, { session });
            });
        } catch (error) {
            // Reconcile an unknown commit outcome before deciding that a paid request failed.
            const receipt = await TaskResumptionState.findOne(scope).lean();
            const completed = receipt?.operations.find((op: any) => op.token === claim.token && op.status === 'completed');
            if (completed) return readAiResumption(owner, taskId);
            await failOperation(scope, claim.token);
            if (error instanceof AiError) throw error;
            throw new AiError(503, 'AI_STORAGE_UNAVAILABLE', 'Nie potwierdzono zapisu analizy. Wywołanie mogło zostać naliczone; najpierw odczytaj ostatni wynik.');
        }
        return readAiResumption(owner, taskId);
    });
}
