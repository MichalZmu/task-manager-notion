import { Request, Response } from 'express';
import { z } from 'zod';
import { User } from '../models/User.js';
import { persistHabiticaCredentials } from '../services/ai-invalidation.js';
import { AuthenticatedRequest } from '../types/authenticated-request.js';
const credentials = z.object({ habiticaUserId: z.string().trim().uuid(), habiticaApiKey: z.string().trim().uuid() }).strict();
async function verify(id: string, key: string) {
    const response = await fetch('https://habitica.com/api/v3/user', {
        headers: { 'x-api-user': id, 'x-api-key': key, 'x-client': `${id}-task-manager-notion` },
        signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error();
    const data = await response.json() as { success: boolean; data: { _id?: string; id?: string } };
    if (!data.success || (data.data._id ?? data.data.id) !== id) throw new Error();
}
export const updateHabiticaSettings = async (req: Request, res: Response) => {
    const owner = (req as AuthenticatedRequest).user?.userId;
    if (!owner) return res.status(401).json({ error: 'Zaloguj się ponownie.' });
    const parsed = credentials.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Podaj poprawne User ID i API Key (UUID).' });
    try { await verify(parsed.data.habiticaUserId, parsed.data.habiticaApiKey); }
    catch { return res.status(502).json({ error: 'Nie udało się potwierdzić danych w Habitica. Poprzednia konfiguracja została zachowana.' }); }
    try {
        if (await User.exists({ habiticaUserId: parsed.data.habiticaUserId, _id: { $ne: owner } }))
            return res.status(409).json({ error: 'To konto Habitica jest już przypisane. Wymagane wyjaśnienie powiązania.' });
        const user = await persistHabiticaCredentials(owner, parsed.data);
        if (!user) return res.status(404).json({ error: 'Nie znaleziono konta.' });
        return res.json({ message: 'Potwierdzono i zapisano integrację.', integration: { configured: true, state: 'connected', habiticaUserId: user.habiticaUserId } });
    } catch (error: any) {
        return res.status(error?.code === 11000 ? 409 : 500).json({ error: 'Nie udało się zapisać powiązania. Poprzednia konfiguracja została zachowana.' });
    }
};
export const getHabiticaSettings = async (req: Request, res: Response) => {
    const owner = (req as AuthenticatedRequest).user?.userId;
    if (!owner) return res.status(401).json({ error: 'Zaloguj się ponownie.' });
    try {
        const user = await User.findById(owner);
        if (!user) return res.status(404).json({ error: 'Nie znaleziono konta.' });
        if (!user.habiticaUserId || !user.habiticaApiKey) return res.json({ integration: { configured: false, state: 'missing' } });
        let state = 'connected';
        try {
            if (await User.exists({ habiticaUserId: user.habiticaUserId, _id: { $ne: owner } })) throw new Error();
            await verify(user.habiticaUserId, user.habiticaApiKey);
        } catch { state = 'unverified'; }
        return res.json({ integration: { configured: true, state, habiticaUserId: user.habiticaUserId } });
    } catch { return res.status(500).json({ error: 'Nie udało się odczytać konfiguracji.' }); }
};
