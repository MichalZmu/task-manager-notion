import { Router, raw, type ErrorRequestHandler, type RequestHandler } from 'express';
import { z } from 'zod';
import { getCardContent, getCardImage, saveCardContent, uploadCardImage } from '../services/my-task-content.js';
import { IMAGE_LIMIT, IMAGE_TYPES, saveContentSchema } from '../services/my-task-content-contract.js';
import { authenticateToken } from '../middleware/auth.js';
import type { AuthenticatedRequest } from '../types/authenticated-request.js';
import {
    MyTasksError, archiveCard, completeCard, createCard, createColumn, deleteColumn,
    getArchive, getBoard, getCard, getCardFocusStatus, moveCard, reorderColumns, restoreCard, setCompletedColumn,
} from '../services/my-tasks.js';

import { fieldChangeSchema } from '../services/my-task-fields-contract.js';
import { changeTagFields, getTagFields } from '../services/my-task-fields.js';

const uuid = z.uuid();
const columnName = z.string().trim().min(1).max(120);
const cardTitle = z.string().trim().min(1).max(300);
const columnSelection = z.object({ columnId: uuid }).strict();
const columnOrder = z.object({
    columnIds: z.array(uuid).refine(ids => new Set(ids).size === ids.length),
}).strict();

export const myTasksRouter = Router();
myTasksRouter.use(authenticateToken);

function endpoint(handler: (owner: string, request: AuthenticatedRequest, response: Parameters<RequestHandler>[1]) => Promise<unknown>, status = 200): RequestHandler {
    return async (request, response) => {
        const authRequest = request as AuthenticatedRequest;
        const owner = authRequest.user?.userId;
        if (!owner) return response.status(401).json({ error: 'Zaloguj się ponownie.' });
        response.set('Cache-Control', 'no-store');
        try {
            const result = await handler(owner, authRequest, response);
            if (!response.headersSent) return response.status(status).json(result);
        } catch (error) {
            if (error instanceof z.ZodError) {
                return response.status(400).json({ code: 'INVALID_INPUT', error: 'Sprawdź dane tablicy lub karty.' });
            }
            if (error instanceof MyTasksError) {
                return response.status(error.status).json({ code: error.code, error: error.message });
            }
            return response.status(500).json({ code: 'BOARD_ERROR', error: 'Nie udało się odczytać lub zapisać tablicy.' });
        }
    };
}

myTasksRouter.get('/fields', endpoint(async owner => ({ fields: await getTagFields(owner) })));
myTasksRouter.post('/fields', endpoint(async (owner, req) => ({ fields: await changeTagFields(owner, fieldChangeSchema.parse(req.body)) })));

myTasksRouter.get('/', endpoint(async owner => ({ board: await getBoard(owner) })));
myTasksRouter.post('/columns', endpoint(async (owner, req) => ({
    column: await createColumn(owner, z.object({ name: columnName }).strict().parse(req.body).name),
}), 201));
myTasksRouter.put('/columns/order', endpoint(async (owner, req) => ({
    columns: await reorderColumns(owner, columnOrder.parse(req.body).columnIds),
})));
myTasksRouter.delete('/columns/:columnId', endpoint(async (owner, req) => ({
    completedColumnId: await deleteColumn(owner, uuid.parse(req.params.columnId)),
})));
myTasksRouter.put('/completed-column', endpoint(async (owner, req) => ({
    completedColumnId: await setCompletedColumn(owner, columnSelection.extend({ columnId: uuid.nullable() }).parse(req.body).columnId),
})));
myTasksRouter.post('/cards', endpoint(async (owner, req) => {
    const { columnId, title } = columnSelection.extend({ title: cardTitle }).parse(req.body);
    return { card: await createCard(owner, columnId, title) };
}, 201));
myTasksRouter.get('/cards/:cardId', endpoint(async (owner, req) => ({
    card: await getCard(owner, uuid.parse(req.params.cardId)),
})));
myTasksRouter.put('/cards/:cardId/column', endpoint(async (owner, req) => ({
    card: await moveCard(owner, uuid.parse(req.params.cardId), columnSelection.parse(req.body).columnId),
})));
myTasksRouter.get('/cards/:cardId/focus-status', endpoint((owner, req) =>
    getCardFocusStatus(owner, uuid.parse(req.params.cardId))));
myTasksRouter.post('/cards/:cardId/complete', endpoint(async (owner, req) => ({
    card: await completeCard(owner, uuid.parse(req.params.cardId)),
})));

myTasksRouter.get('/archive', endpoint(async owner => ({ cards: await getArchive(owner) })));
myTasksRouter.post('/cards/:cardId/archive', endpoint(async (owner, req) => ({
    card: await archiveCard(owner, uuid.parse(req.params.cardId)),
})));
myTasksRouter.post('/cards/:cardId/restore', endpoint(async (owner, req) => {
    const { columnId } = z.object({ columnId: uuid.optional() }).strict().parse(req.body ?? {});
    return { card: await restoreCard(owner, uuid.parse(req.params.cardId), columnId) };
}));

myTasksRouter.get('/cards/:cardId/content', endpoint(async (owner, req) => ({
    card: await getCardContent(owner, uuid.parse(req.params.cardId)),
})));
myTasksRouter.put('/cards/:cardId/content', endpoint(async (owner, req) => ({
    card: await saveCardContent(owner, uuid.parse(req.params.cardId), saveContentSchema.parse(req.body)),
})));
myTasksRouter.post('/cards/:cardId/images',
    raw({ type: [...IMAGE_TYPES], limit: IMAGE_LIMIT, inflate: false }),
    endpoint(async (owner, req) => {
        const type = req.is([...IMAGE_TYPES]) || undefined;
        if (!type) throw new MyTasksError(415, 'UNSUPPORTED_IMAGE_TYPE', 'Wybierz obraz PNG, JPEG lub WebP.');
        return { assetId: await uploadCardImage(owner, uuid.parse(req.params.cardId), req.body, type) };
    }, 201),
);
myTasksRouter.get('/cards/:cardId/images/:assetId', endpoint(async (owner, req, res) => {
    const image = await getCardImage(owner, uuid.parse(req.params.cardId), uuid.parse(req.params.assetId));
    res.set({ 'Content-Type': image.mime, 'X-Content-Type-Options': 'nosniff' }).send(image.bytes);
}));

const uploadError: ErrorRequestHandler = (error, _req, res, next) => {
    if (error.type === 'entity.too.large') return res.status(413).json({ code: 'IMAGE_TOO_LARGE', error: 'Obraz może mieć najwyżej 5 MB.' });
    if (error.type === 'encoding.unsupported') return res.status(415).json({ code: 'UNSUPPORTED_ENCODING', error: 'Wyślij plik bez kompresji żądania.' });
    return next(error);
};
myTasksRouter.use(uploadError);
