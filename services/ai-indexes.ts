import { Types } from 'mongoose';
import { AiAccountState } from '../models/AiAccountState.js';
import { TaskResumptionState } from '../models/TaskResumptionState.js';
import { ensureAiTask, withAiAccount } from './ai-store.js';

// Probe only a new, random scope; never inspect user content.
export async function prepareAiResumption() {
    await Promise.all([AiAccountState.createIndexes(), TaskResumptionState.createIndexes()]);
    const owner = String(new Types.ObjectId());
    try {
        await withAiAccount(owner, async (_account, session) => {
            await ensureAiTask({ owner, habiticaUserId: 'readiness-probe', taskId: 'readiness-probe' }, session);
        });
        return { indexes: 'ready', transactions: 'ready' };
    } finally {
        await TaskResumptionState.deleteMany({ owner });
        await AiAccountState.deleteOne({ owner });
    }
}
