import { getOwnedHabiticaTodoContext, HabiticaContextError } from './habitica.js';
import { AiError } from './ai-error.js';
import { requireAiOwner } from './ai-owner.js';
import { requireAiScope } from './ai-context.js';
import { withAiAccount } from './ai-store.js';
import { AiAccountState } from '../models/AiAccountState.js';
import { TaskResumptionState } from '../models/TaskResumptionState.js';

export async function ownedAiTask(owner: string, taskId: string) {
    await requireAiOwner(owner);
    try {
        const { habiticaUserId, task } = await getOwnedHabiticaTodoContext(owner, taskId);
        return { scope: { owner, habiticaUserId, taskId }, task };
    } catch (error) {
        if (!(error instanceof HabiticaContextError)) throw error;
        if (error.reason === 'upstream-not-found' && error.habiticaUserId !== null) {
            const scope = { owner, habiticaUserId: error.habiticaUserId, taskId };
            await withAiAccount(owner, async (_account, session) => {
                await requireAiScope(scope, session);
                await TaskResumptionState.updateOne(scope, { $inc: { analysisEpoch: 1 }, $set: { lastResult: null, lastResultContext: null } }, { session });
                await AiAccountState.updateOne({ owner, 'activeGeneration.taskId': taskId,
                    'activeGeneration.habiticaUserId': scope.habiticaUserId }, { $set: { activeGeneration: null } }, { session });
            });
        }
        throw new AiError(error.status === 404 ? 404 : 503,
            error.status === 404 ? 'TASK_UNAVAILABLE' : 'INTEGRATION_ERROR', error.message);
    }
}
