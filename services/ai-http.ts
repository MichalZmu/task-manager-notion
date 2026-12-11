import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest } from '../types/authenticated-request.js';
import { AiError } from './ai-error.js';

export function aiEndpoint(action: (owner: string, req: Request) => Promise<unknown>, status = 200): RequestHandler {
    return async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const owner = (req as AuthenticatedRequest).user?.userId;
        if (!owner) return res.status(401).json({ code: 'AUTH_REQUIRED', error: 'Zaloguj się ponownie.' });
        try {
            const result = await action(owner, req);
            if (status === 204) return res.status(204).send();
            return res.status(status).json(result);
        } catch (error) {
            if (error instanceof z.ZodError) return res.status(400).json({ code: 'INVALID_INPUT', error: 'Podaj poprawne dane.' });
            if (error instanceof AiError) return res.status(error.status).json({ code: error.code, error: error.message,
                ...(error.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: error.retryAfterSeconds }) });
            return res.status(503).json({ code: 'AI_STORAGE_UNAVAILABLE', error: 'Nie udało się odczytać lub zapisać analizy. Spróbuj ponownie.' });
        }
    };
}
