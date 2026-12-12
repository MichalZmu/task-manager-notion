import { AiAccountState } from '../models/AiAccountState.js';
import { encryptAiKey } from './ai-crypto.js';
import { generationEnabled } from './ai-config.js';
import { requireAiOwner } from './ai-owner.js';
import { withAiAccount } from './ai-store.js';

export async function readAiSettings(owner: string) {
    await requireAiOwner(owner);
    const account = await AiAccountState.findOne({ owner }).select('+key').lean();
    return { configured: !!account?.key, updatedAt: account?.keyUpdatedAt?.toISOString() ?? null, generationEnabled: generationEnabled() };
}

export async function writeAiSettings(owner: string, apiKey: string | null) {
    await requireAiOwner(owner);
    const key = apiKey === null ? null : encryptAiKey(owner, apiKey);
    await withAiAccount(owner, async (_account, session) => {
        await requireAiOwner(owner, session);
        await AiAccountState.updateOne({ owner }, {
            $inc: { keyRevision: 1 }, $set: { key, keyUpdatedAt: new Date(), activeGeneration: null },
        }, { session });
    });
}
