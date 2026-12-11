import type { ClientSession } from 'mongoose';
import { User } from '../models/User.js';
import { AiError } from './ai-error.js';

export async function requireAiOwner(owner: string, session: ClientSession | null = null) {
    const user = await User.findById(owner, 'habiticaUserId', { session });
    if (!user) throw new AiError(404, 'ACCOUNT_NOT_FOUND', 'Nie znaleziono konta.');
    return user;
}
