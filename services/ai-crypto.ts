import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { aiKeyring } from './ai-config.js';
import { AiError } from './ai-error.js';

export interface EncryptedAiKey { keyId: string; nonce: string; ciphertext: string; tag: string; formatVersion: 1 }
const aad = (owner: string) => Buffer.from(`${owner}:openai-api-key:1`);

export function encryptAiKey(owner: string, value: string): EncryptedAiKey {
    const { keys, activeId } = aiKeyring();
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', Buffer.from(keys[activeId], 'base64'), nonce);
    cipher.setAAD(aad(owner));
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return { keyId: activeId, nonce: nonce.toString('base64'), ciphertext: encrypted.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'), formatVersion: 1 };
}

export function decryptAiKey(owner: string, value: EncryptedAiKey): string {
    const { keys } = aiKeyring();
    try {
        if (value.formatVersion !== 1 || !keys[value.keyId]) throw new Error('unsupported key');
        const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keys[value.keyId], 'base64'), Buffer.from(value.nonce, 'base64'));
        decipher.setAAD(aad(owner));
        decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
        return Buffer.concat([decipher.update(Buffer.from(value.ciphertext, 'base64')), decipher.final()]).toString('utf8');
    } catch {
        throw new AiError(503, 'AI_CONFIG_INVALID', 'Nie można odczytać klucza AI. Zapisz klucz ponownie lub skontaktuj się z administratorem.');
    }
}
