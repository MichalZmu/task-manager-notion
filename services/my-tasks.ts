import { randomUUID } from 'node:crypto';
import type { ClientSession } from 'mongoose';
import { MyTaskBoard } from '../models/MyTaskBoard.js';
import { MyTaskCard } from '../models/MyTaskCard.js';
import { User } from '../models/User.js';

type Board = InstanceType<typeof MyTaskBoard>;
type Column = { id: string; name: string };
type CardHeader = { _id: string; title: string; columnId: string };

export class MyTasksError extends Error {
    constructor(readonly status: 400 | 404 | 409 | 413 | 415, readonly code: string, message: string) {
        super(message);
    }
}

function publicColumns(columns: readonly Column[]) {
    return columns.map(({ id, name }) => ({ id, name }));
}

export function publicCard(card: CardHeader) {
    return { id: card._id, title: card.title, columnId: card.columnId };
}

function requireColumn(board: Board, columnId: string) {
    const column = board.columns.find(entry => entry.id === columnId);
    if (!column) throw new MyTasksError(404, 'COLUMN_NOT_FOUND', 'Nie znaleziono kolumny.');
    return column;
}

export function activeCard(owner: string, id: string) {
    return { _id: id, owner, archivedAt: null };
}

export function missingCard() {
    return new MyTasksError(404, 'CARD_NOT_FOUND', 'Nie znaleziono karty.');
}

export async function changeBoard<T>(owner: string, change: (board: Board, session: ClientSession) => Promise<T>) {
    await Promise.all([MyTaskBoard.init(), MyTaskCard.init()]);
    try {
        await MyTaskBoard.updateOne({ _id: owner }, {
            $setOnInsert: { columns: [], completedColumnId: null, revision: 0 },
        }, { upsert: true });
    } catch (error) {
        // Concurrent first writes can both try to create the same board.
        if (!(error instanceof Error && 'code' in error && error.code === 11000)) throw error;
    }

    return MyTaskBoard.db.transaction(async session => {
        // All changes in column membership write the same board first. A competing
        // transaction retries before it can check a stale column or card count.
        const board = await MyTaskBoard.findOneAndUpdate(
            { _id: owner },
            { $inc: { revision: 1 } },
            { new: true, session },
        ).orFail();
        return change(board, session);
    });
}

export function getBoard(owner: string) {
    return MyTaskBoard.db.transaction(async session => {
        const board = await MyTaskBoard.findById(owner).session(session).lean();
        if (!board) return { columns: [], completedColumnId: null, cards: [] };
        const cards = await MyTaskCard.find({ owner, archivedAt: null })
            .select('_id title columnId').sort({ createdAt: 1, _id: 1 }).session(session).lean();
        return { columns: publicColumns(board.columns), completedColumnId: board.completedColumnId ?? null, cards: cards.map(publicCard) };
    }, { readConcern: { level: 'snapshot' } });
}

export function createColumn(owner: string, name: string) {
    const column = { id: randomUUID(), name };
    return changeBoard(owner, async (board, session) => {
        board.columns.push(column);
        await board.save({ session });
        return column;
    });
}

export function reorderColumns(owner: string, ids: string[]) {
    return changeBoard(owner, async (board, session) => {
        const columns = new Map(publicColumns(board.columns).map(column => [column.id, column]));
        if (ids.length !== columns.size || ids.some(id => !columns.has(id))) {
            throw new MyTasksError(409, 'COLUMN_ORDER_CONFLICT', 'Układ kolumn się zmienił. Odśwież tablicę.');
        }
        board.set('columns', ids.map(id => columns.get(id)!));
        await board.save({ session });
        return publicColumns(board.columns);
    });
}

export function deleteColumn(owner: string, columnId: string) {
    return changeBoard(owner, async (board, session) => {
        requireColumn(board, columnId);
        if (await MyTaskCard.exists({ owner, columnId, archivedAt: null }).session(session)) {
            throw new MyTasksError(409, 'COLUMN_NOT_EMPTY', 'Przenieś karty do innych kolumn przed usunięciem tej kolumny.');
        }
        board.set('columns', publicColumns(board.columns).filter(column => column.id !== columnId));
        if (board.completedColumnId === columnId) board.completedColumnId = null;
        await board.save({ session });
        return board.completedColumnId ?? null;
    });
}

export function setCompletedColumn(owner: string, columnId: string | null) {
    return changeBoard(owner, async (board, session) => {
        if (columnId !== null) requireColumn(board, columnId);
        board.completedColumnId = columnId;
        await board.save({ session });
        return board.completedColumnId ?? null;
    });
}

export function createCard(owner: string, columnId: string, title: string) {
    const id = randomUUID();
    return changeBoard(owner, async (board, session) => {
        requireColumn(board, columnId);
        const [card] = await MyTaskCard.create([{ _id: id, owner, title, columnId }], { session });
        return publicCard(card);
    });
}

export async function getCard(owner: string, cardId: string) {
    const card = await MyTaskCard.findOne(activeCard(owner, cardId)).select('_id title columnId').lean();
    if (!card) throw missingCard();
    return publicCard(card);
}

export function getCardFocusStatus(owner: string, cardId: string) {
    return MyTaskBoard.db.transaction(async session => {
        const card = await MyTaskCard.findOne(activeCard(owner, cardId))
            .select('columnId').session(session).lean();
        if (!card) throw missingCard();
        const board = await MyTaskBoard.findById(owner).select('completedColumnId').session(session).lean();
        return {
            completed: card.columnId === board?.completedColumnId,
            completionConfigured: !!board?.completedColumnId,
        };
    }, { readConcern: { level: 'snapshot' } });
}

async function updateCardColumn(owner: string, cardId: string, columnId: string, session: ClientSession) {
    const card = await MyTaskCard.findOneAndUpdate(activeCard(owner, cardId), { $set: { columnId } }, { new: true, session });
    if (!card) throw missingCard();
    return publicCard(card);
}

export function moveCard(owner: string, cardId: string, columnId: string) {
    return changeBoard(owner, async (board, session) => {
        requireColumn(board, columnId);
        return updateCardColumn(owner, cardId, columnId, session);
    });
}

export function completeCard(owner: string, cardId: string) {
    return changeBoard(owner, async (board, session) => {
        if (!await MyTaskCard.exists(activeCard(owner, cardId)).session(session)) throw missingCard();
        if (!board.completedColumnId) {
            throw new MyTasksError(409, 'COMPLETED_COLUMN_UNSET', 'Wskaż kolumnę ukończonych zadań na tablicy.');
        }
        return updateCardColumn(owner, cardId, board.completedColumnId, session);
    });
}

type ArchivedCard = Pick<CardHeader, '_id' | 'title'> & {
    archivedAt?: Date | null;
    previousColumnId?: string | null;
};

function publicArchivedCard(card: ArchivedCard) {
    return {
        id: card._id,
        title: card.title,
        archivedAt: card.archivedAt,
        previousColumnId: card.previousColumnId ?? null,
    };
}

export async function getArchive(owner: string) {
    const cards = await MyTaskCard.find({ owner, archivedAt: { $ne: null } })
        .select('_id title archivedAt previousColumnId')
        .sort({ archivedAt: -1, _id: 1 }).lean();
    return cards.map(publicArchivedCard);
}

export function archiveCard(owner: string, cardId: string) {
    return changeBoard(owner, async (_board, session) => {
        const card = await MyTaskCard.findOne({ _id: cardId, owner })
            .select('_id title columnId archivedAt previousColumnId').session(session);
        if (!card) throw missingCard();
        if (card.archivedAt) return publicArchivedCard(card);
        card.archivedAt = new Date();
        card.previousColumnId = card.columnId;
        await card.save({ session });
        await User.updateOne({ _id: owner }, { $pull: { dayPriorities: { source: 'own', id: cardId } } }, { session });
        return publicArchivedCard(card);
    });
}

export function restoreCard(owner: string, cardId: string, requestedColumnId?: string) {
    return changeBoard(owner, async (board, session) => {
        const card = await MyTaskCard.findOne({ _id: cardId, owner })
            .select('_id title columnId archivedAt previousColumnId').session(session);
        if (!card) throw missingCard();
        if (!card.archivedAt) {
            throw new MyTasksError(409, 'CARD_NOT_ARCHIVED', 'Karta jest już na tablicy.');
        }
        if (!board.columns.length) {
            throw new MyTasksError(409, 'RESTORE_NO_COLUMNS', 'Dodaj kolumnę, aby przywrócić kartę.');
        }
        const previous = board.columns.find(column => column.id === card.previousColumnId);
        const columnId = previous?.id ?? requestedColumnId;
        if (!columnId) {
            throw new MyTasksError(409, 'RESTORE_COLUMN_REQUIRED', 'Poprzednia kolumna jest niedostępna. Wybierz inną.');
        }
        if (!board.columns.some(column => column.id === columnId)) {
            throw new MyTasksError(409, 'RESTORE_COLUMN_UNAVAILABLE', 'Wybrana kolumna jest niedostępna. Wybierz inną.');
        }

        card.columnId = columnId;
        card.archivedAt = null;
        card.previousColumnId = null;
        await card.save({ session });
        return publicCard(card);
    });
}
