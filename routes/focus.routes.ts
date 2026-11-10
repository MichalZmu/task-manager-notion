import { Router } from 'express';
import { z } from 'zod';
import { focusTaskTypes } from '../models/FocusSession.js';
import { authenticateToken } from '../middleware/auth.js';
import { AuthenticatedRequest } from '../types/authenticated-request.js';
import { changeFocus, FocusConflict, FocusNotFound, focusState, focusSummary, startFocus } from '../services/focus-service.js';
import { HabiticaRequestError } from '../services/habitica.js';
import { warsawDay } from '../services/focus-clock.js';
import { focusTaskStatistics, focusWeekSummary } from '../services/focus-statistics.js';
import { focusDateSchema, taskStatisticsSchema } from '../services/focus-statistics-contract.js';

export const focusRouter = Router();
focusRouter.use(authenticateToken);
const startSchema = z.object({
    taskId: z.string().uuid(), taskType: z.enum(focusTaskTypes), phase: z.enum(['work', 'break']),
    operationId: z.string().uuid(), previousSessionId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
}).strict();
const actionSchema = z.object({
    action: z.enum(['pause', 'resume', 'finish', 'cancel']), version: z.number().int().min(0), operationId: z.string().uuid(),
}).strict();

function endpoint(handler: (owner: string, req: any) => Promise<unknown>): import('express').RequestHandler {
    return async (req, res) => {
        const owner = (req as AuthenticatedRequest).user?.userId;
        if (!owner) return res.status(401).json({ error: 'Zaloguj się ponownie.' });
        try { return res.json(await handler(owner, req)); }
        catch (error) {
            if (error instanceof z.ZodError) return res.status(400).json({ error: 'Nieprawidłowe dane sesji lub data.' });
            if (error instanceof FocusConflict) return res.status(409).json({ error: error.message });
            if (error instanceof FocusNotFound) return res.status(404).json({ error: error.message });
            if (error instanceof HabiticaRequestError) return res.status(error.status).json({ error: error.message });
            return res.status(502).json({ error: 'Nie udało się potwierdzić stanu Pomodoro. Odtwórz stan z serwera.' });
        }
    };
}
focusRouter.get('/', endpoint(owner => focusState(owner)));
focusRouter.post('/', endpoint((owner, req) => startFocus(owner, startSchema.parse(req.body))));
focusRouter.get('/summary', endpoint((owner, req) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
        const date = new Date(`${value}T00:00:00Z`);
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    }).parse(req.query.date ?? warsawDay(new Date()));
    return focusSummary(owner, day);
}));
focusRouter.get('/week', endpoint((owner, req) => focusWeekSummary(owner,
    focusDateSchema.parse(req.query.date ?? warsawDay(new Date())))));
focusRouter.get('/task', endpoint((owner, req) => focusTaskStatistics(owner,
    taskStatisticsSchema.parse(req.query), focusDateSchema.parse(req.query.date ?? warsawDay(new Date())))));
focusRouter.post('/:id/action', endpoint((owner, req) => changeFocus(owner,
    z.string().regex(/^[a-f\d]{24}$/i).parse(req.params.id), actionSchema.parse(req.body))));
