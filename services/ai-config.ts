import { z } from 'zod';
import { AiError } from './ai-error.js';

const keyId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const keyringSchema = z.record(keyId, z.string().regex(/^[A-Za-z0-9+/]{43}=$/));
export const generationEnabled = () => process.env.AI_RESUMPTION_ENABLED === 'true';

export function aiKeyring() {
    try {
        const keys = keyringSchema.parse(JSON.parse(process.env.AI_RESUMPTION_KEYRING!));
        const activeId = keyId.parse(process.env.AI_RESUMPTION_ACTIVE_KEY_ID);
        if (!keys[activeId]) throw new Error('missing active key');
        return { keys, activeId };
    } catch {
        throw new AiError(503, 'AI_CONFIG_INVALID', 'Konfiguracja AI jest niedostępna. Skontaktuj się z administratorem.');
    }
}

export function aiModel() {
    if (!generationEnabled()) throw new AiError(503, 'AI_DISABLED', 'Generowanie analiz jest obecnie wyłączone.');
    const model = process.env.AI_RESUMPTION_MODEL?.trim();
    if (!model) throw new AiError(503, 'AI_CONFIG_INVALID', 'Nie skonfigurowano modelu AI.');
    return model;
}
