import { Router } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../middleware/auth.js';
import type { AuthenticatedRequest } from '../types/authenticated-request.js';
import { routineCompleteSchema, routineCreateSchema, routineDeleteSchema, routineIdSchema, routineOrderSchema, routineUpdateSchema } from '../services/routines-contract.js';
import { completeRoutineHabit, createRoutine, deleteRoutine, getRoutines, reorderRoutines, RoutineCompletionConflictError, RoutineNotFoundError, RoutinesIntegrationMissingError, RoutinesUpstreamError, updateRoutine } from '../services/routines.js';
import { RoutineHabitIneligibleError, RoutinesContextChangedError } from '../services/routines-habitica.js';

export const routinesRouter = Router();
routinesRouter.use(authenticateToken);

function ownerOf(request: import('express').Request): string | null {
    return (request as AuthenticatedRequest).user?.userId ?? null;
}

function endpoint(handler: (owner: string, request: import('express').Request) => Promise<unknown>) {
    return async (request: import('express').Request, response: import('express').Response) => {
        const owner = ownerOf(request);
        response.set('Cache-Control', 'no-store');
        if (!owner) return response.status(401).json({ error: 'Zaloguj się ponownie.' });
        try { return response.json(await handler(owner, request)); }
        catch (error) {
            if (error instanceof z.ZodError) return response.status(400).json({ code: 'INVALID_INPUT', error: 'Sprawdź dane rutyny.' });
            if (error instanceof RoutinesIntegrationMissingError) return response.status(409).json({ code: 'INTEGRATION_MISSING', error: error.message });
            if (error instanceof RoutinesContextChangedError) return response.status(409).json({ code: 'CONTEXT_CHANGED', error: error.message });
            if (error instanceof RoutineCompletionConflictError) return response.status(409).json({ code: 'OPERATION_CONFLICT', error: error.message });
            if (error instanceof RoutineHabitIneligibleError) return response.status(409).json({ code: 'HABIT_INELIGIBLE', error: error.message });
            if (error instanceof RoutineNotFoundError) return response.status(404).json({ code: 'ROUTINE_NOT_FOUND', error: error.message });
            if (error instanceof RoutinesUpstreamError) return response.status(502).json({ code: 'INTEGRATION_ERROR', error: 'Nie udało się potwierdzić danych Habitica.' });
            return response.status(500).json({ code: 'ROUTINES_ERROR', error: 'Nie udało się odczytać lub zapisać rutyn.' });
        }
    };
}

routinesRouter.get('/', endpoint(owner => getRoutines(owner)));
routinesRouter.post('/', endpoint((owner, request) => createRoutine(owner, routineCreateSchema.parse(request.body))));
routinesRouter.put('/order', endpoint((owner, request) => reorderRoutines(owner, routineOrderSchema.parse(request.body))));
routinesRouter.put('/:routineId', endpoint((owner, request) => updateRoutine(owner,
    routineIdSchema.parse(request.params.routineId), routineUpdateSchema.parse(request.body))));
routinesRouter.delete('/:routineId', endpoint((owner, request) => {
    const id = routineIdSchema.parse(request.params.routineId);
    const { habiticaUserId } = routineDeleteSchema.parse(request.body);
    return deleteRoutine(owner, id, habiticaUserId);
}));
routinesRouter.post('/habits/:habitId/complete', endpoint((owner, request) => {
    const habitId = z.uuid().parse(request.params.habitId);
    const input = routineCompleteSchema.parse(request.body);
    return completeRoutineHabit(owner, habitId, input);
}));
