import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../middleware/auth.js';
import type { AuthenticatedRequest } from '../types/authenticated-request.js';
import { getDayPlan, setDayPriority } from '../services/day-plan.js';
import { HabiticaRequestError } from '../services/habitica.js';
import { MyTasksError } from '../services/my-tasks.js';

const prioritySchema = z.object({ source: z.enum(['habitica', 'own']), id: z.uuid(), pinned: z.boolean() }).strict();
export const dayPlanRouter = Router();
dayPlanRouter.use(authenticateToken);

function endpoint(handler: (owner: string, body: unknown) => Promise<unknown>): RequestHandler {
    return async (req, res) => {
        const owner = (req as AuthenticatedRequest).user?.userId;
        if (!owner) return res.status(401).json({ error: 'Zaloguj się ponownie.' });
        res.set('Cache-Control', 'no-store');
        try {
            return res.json(await handler(owner, req.body));
        } catch (error) {
            if (error instanceof z.ZodError) return res.status(400).json({ error: 'Sprawdź dane priorytetu.' });
            if (error instanceof MyTasksError) return res.status(error.status).json({ code: error.code, error: error.message });
            if (error instanceof HabiticaRequestError) return res.status(error.status).json({ error: error.message });
            return res.status(500).json({ error: 'Nie udało się odczytać lub zapisać priorytetów.' });
        }
    };
}

dayPlanRouter.get('/', endpoint(getDayPlan));
dayPlanRouter.put('/priority', endpoint((owner, body) => {
    const { pinned, ...priority } = prioritySchema.parse(body);
    return setDayPriority(owner, priority, pinned);
}));
