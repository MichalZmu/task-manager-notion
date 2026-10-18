import { Router } from 'express';
import { z } from 'zod';
import { createHmac } from 'node:crypto';
import { emailSchema, newPasswordSchema } from '../controllers/auth.controllers.js';
import { applyReset, requestReset, ResetSender } from '../services/password-reset.js';
import { RequestLimit } from '../models/RequestLimit.js';
import { requireEnv } from '../config/env.js';

// The deployment supplies the chosen provider adapter. No arbitrary SDK or SMTP account.
export function createPasswordRouter(config?: { origin: string; send: ResetSender }) {
    if (config) {
        const url = new URL(config.origin);
        if (url.protocol !== 'https:' && url.hostname !== 'localhost') throw new Error('Reset origin must be trusted HTTPS');
    }
    const router = Router();
    for (const apply of [false, true]) router.post(apply ? '/reset-password' : '/forgot-password', async (req, res) => {
        const schema = apply ? z.object({ token: z.string().regex(/^[a-f0-9]{64}$/), password: newPasswordSchema }).strict() : z.object({ email: emailSchema }).strict();
        const body = schema.safeParse(req.body);
        if (!body.success) return res.status(400).json({ error: 'Nieprawidłowe dane formularza.' });
        if (!config) return res.status(503).json({ error: 'Reset przez email oczekuje na konfigurację dostawcy poczty. Spróbuj później.' });
        try {
            const bucket = Math.floor(Date.now() / 900000);
            const keys = [`ip:${req.ip ?? req.socket?.remoteAddress ?? 'unknown'}`,
                ...('email' in body.data ? [`email:${body.data.email}`] : [])];
            for (const value of keys) {
                const key = createHmac('sha256', requireEnv('JWT_SECRET')).update(`${apply}:${bucket}:${value}`).digest('hex');
                let limit;
                try { limit = await RequestLimit.findOneAndUpdate({ key }, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((bucket + 2) * 900000) } }, { upsert: true, new: true }); }
                catch (e: any) { if (e?.code === 11000) return res.status(429).json({ error: 'Zbyt wiele prób. Spróbuj za 15 minut.' }); throw e; }
                if ((limit?.count ?? 0) > (value.startsWith('ip:') ? 20 : 5)) return res.status(429).json({ error: 'Zbyt wiele prób. Spróbuj za 15 minut.' });
            }
            if ('email' in body.data) {
                await requestReset(body.data.email, config.origin, config.send);
                return res.json({ message: 'Jeśli konto istnieje, otrzymasz wiadomość. Jeśli nie dotarła, sprawdź spam lub ponów później.' });
            }
            if (!await applyReset(body.data.token, body.data.password)) return res.status(400).json({ error: 'Link jest niepoprawny, wygasł lub został wykorzystany. Poproś o nowy.' });
            return res.json({ message: 'Hasło zmienione. Zaloguj się ponownie.' });
        } catch { return res.status(503).json({ error: 'Nie udało się obsłużyć resetu. Spróbuj ponownie później.' }); }
    });
    return router;
}
