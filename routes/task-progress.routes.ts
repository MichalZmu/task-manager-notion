import { aiEndpoint } from '../services/ai-http.js';
import { readAiSource } from '../services/ai-source.js';
import { Request, RequestHandler, Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest } from '../types/authenticated-request.js';
import { HabiticaRequestError } from '../services/habitica.js';
import { createProgress, deleteProgress, ProgressConflict, ProgressEntryNotFound, readProgress, updateProgress } from '../services/task-progress.js';
import { progressCreateSchema, progressEntrySchema, progressIdSchema, progressQuerySchema } from '../services/task-progress-contract.js';

export const progressRouter = Router({ mergeParams: true });
function endpoint(handler: (owner: string, taskId: string, req: Request) => Promise<unknown>): RequestHandler {
    return async (req, res) => {
        const owner = (req as AuthenticatedRequest).user?.userId;
        if (!owner) return res.status(401).json({ error: 'Zaloguj się ponownie.' });
        res.setHeader('Cache-Control', 'no-store');
        try {
            return res.json(await handler(owner, z.string().uuid().parse(req.params.taskId), req));
        } catch (error) {
            if (error instanceof z.ZodError) return res.status(400).json({ code: 'INVALID_PROGRESS', error: 'Podaj prawidłową datę, opis i opcjonalny czas w minutach.' });
            if (error instanceof ProgressEntryNotFound) return res.status(404).json({ code: 'ENTRY_NOT_FOUND', error: error.message });
            if (error instanceof ProgressConflict) return res.status(409).json({ code: 'PROGRESS_CONFLICT', error: error.message });
            if (error instanceof HabiticaRequestError) return res.status(error.status).json({
                code: error.status === 404 ? 'TASK_UNAVAILABLE' : 'INTEGRATION_ERROR', error: error.message,
            });
            return res.status(503).json({ code: 'PROGRESS_ERROR', error: 'Nie udało się odczytać lub zapisać dziennika. Spróbuj ponownie.' });
        }
    };
}
progressRouter.get('/', endpoint((owner, taskId, req) => readProgress(owner, taskId, progressQuerySchema.parse(req.query))));
progressRouter.post('/', endpoint((owner, taskId, req) => createProgress(owner, taskId, progressCreateSchema.parse(req.body))));
progressRouter.put('/:entryId', endpoint((owner, taskId, req) => updateProgress(owner, taskId, progressIdSchema.parse(req.params.entryId), progressEntrySchema.parse(req.body))));
progressRouter.delete('/:entryId', endpoint((owner, taskId, req) => deleteProgress(owner, taskId, progressIdSchema.parse(req.params.entryId))));

progressRouter.get('/:entryId', aiEndpoint((owner, req) => readAiSource(owner, z.string().uuid().parse(req.params.taskId), progressIdSchema.parse(req.params.entryId))));
