import { FocusSession, type FocusTaskType } from '../models/FocusSession.js';
import { MyTaskCard } from '../models/MyTaskCard.js';
import { User } from '../models/User.js';
import { closeInterval, isExpired, dayBounds, millisecondsInRange } from './focus-clock.js';
import { getFocusTask } from './habitica.js';
import { activeCard, changeBoard } from './my-tasks.js';

export class FocusConflict extends Error {}
export class FocusNotFound extends Error {}

export async function reconcileFocus(owner: string, now = new Date()) {
    for (;;) {
        const session = await FocusSession.findOne({ owner, active: true }).lean();
        if (!session || !isExpired(session, now)) return session;
        const closed = closeInterval(session, now);
        const result = await FocusSession.updateOne({ _id: session._id, owner, version: session.version, active: true }, {
            $set: { ...closed, state: 'finished', active: false }, $inc: { version: 1 },
        });
        if (result.modifiedCount) return null;
    }
}

export function publicSession(session: any) {
    if (!session) return null;
    return {
        id: String(session._id), taskId: session.taskId, taskType: session.taskType, taskName: session.taskName,
        phase: session.phase, state: session.state, plannedSeconds: session.plannedSeconds,
        elapsedMs: session.elapsedMs, runningSince: session.runningSince,
        startedAt: session.createdAt, endedAt: session.endedAt, version: session.version,
    };
}

export async function focusState(owner: string) {
    const now = new Date();
    const active = await reconcileFocus(owner, now);
    const latest = active ?? await FocusSession.findOne({ owner }).sort({ createdAt: -1, _id: -1 }).lean();
    return { session: publicSession(latest), serverNow: new Date().toISOString() };
}

export async function startFocus(owner: string, input: {
    taskId: string; taskType: FocusTaskType; phase: 'work' | 'break'; operationId: string; previousSessionId?: string;
}) {
    // A repeated start must never create another phase, even after the original phase ended.
    const sameOperation = { owner, startOperationId: input.operationId };
    if (await FocusSession.exists(sameOperation)) return focusState(owner);
    await reconcileFocus(owner);
    if (await FocusSession.exists({ owner, active: true })) {
        if (await FocusSession.exists(sameOperation)) return focusState(owner);
        throw new FocusConflict('Na koncie trwa już sesja. Odtworzono jej stan.');
    }
    const user = await User.findById(owner).lean();
    if (!user) throw new FocusNotFound('Nie znaleziono konta.');
    const minutes = input.phase === 'work'
        ? user.habiticaPreferences?.pomodoro?.workMinutes ?? 25
        : user.habiticaPreferences?.pomodoro?.breakMinutes ?? 5;
    const phaseData = (taskName: string) => ({
        owner, taskId: input.taskId, taskType: input.taskType, taskName,
        phase: input.phase, state: 'running' as const, active: true, plannedSeconds: minutes * 60,
        elapsedMs: 0, runningSince: new Date(), segments: [], version: 0, startOperationId: input.operationId,
    });
    try {
        // Wait for the unique indexes before accepting concurrent starts.
        await FocusSession.init();
        if (input.phase === 'break') {
            const previous = input.previousSessionId && await FocusSession.findOne({
                _id: input.previousSessionId, owner, phase: 'work', state: 'finished',
                taskId: input.taskId, taskType: input.taskType,
            }).lean();
            if (!previous) throw new FocusConflict('Przerwę możesz rozpocząć po zapisanej fazie pracy.');
            await FocusSession.create(phaseData(previous.taskName));
        } else if (input.taskType === 'own') {
            // The board lock orders starting work against archive, move and completion changes.
            await changeBoard(owner, async (board, session) => {
                const card = await MyTaskCard.findOne(activeCard(owner, input.taskId))
                    .select('title columnId').session(session).lean();
                if (!card) throw new FocusNotFound('Karta nie jest dostępna na tablicy.');
                if (card.columnId === board.completedColumnId) {
                    throw new FocusConflict('Karta jest już ukończona. Przenieś ją do innej kolumny, aby rozpocząć pracę.');
                }
                await FocusSession.create([phaseData(card.title)], { session });
            });
        } else {
            const task = await getFocusTask(owner, input.taskId, input.taskType);
            await FocusSession.create(phaseData(task.text));
        }
    } catch (error: unknown) {
        if (!(error instanceof Error && 'code' in error && error.code === 11000)) throw error;
        if (!await FocusSession.exists(sameOperation)) {
            throw new FocusConflict('Na innym urządzeniu rozpoczęto sesję. Odtworzono jej stan.');
        }
    }
    return focusState(owner);
}

export async function changeFocus(owner: string, id: string, input: {
    action: 'pause' | 'resume' | 'finish' | 'cancel'; version: number; operationId: string;
}) {
    const session = await FocusSession.findOne({ _id: id, owner }).lean();
    if (!session) throw new FocusNotFound('Nie znaleziono sesji.');
    if (session.operationIds.includes(input.operationId)) return focusState(owner);
    if (!session.active || session.version !== input.version) throw new FocusConflict('Sesja zmieniła się na innym urządzeniu. Odtworzono jej stan.');
    const now = new Date();
    const expired = isExpired(session, now);
    if (!expired && ((input.action === 'pause' && session.state !== 'running') ||
        (input.action === 'resume' && session.state !== 'paused'))) {
        throw new FocusConflict('Ta akcja nie pasuje do bieżącego stanu sesji.');
    }
    const terminal = expired || input.action === 'finish' || input.action === 'cancel';
    const state = expired ? 'finished' : input.action === 'cancel' ? 'cancelled'
        : input.action === 'finish' ? 'finished' : input.action === 'pause' ? 'paused' : 'running';
    const changes = input.action === 'resume' && !expired
        ? { runningSince: now }
        : { ...closeInterval(session, now), ...(!terminal ? { endedAt: null } : {}) };
    const result = await FocusSession.updateOne({ _id: id, owner, version: input.version, active: true }, {
        $set: { ...changes, state, active: !terminal }, $inc: { version: 1 }, $push: { operationIds: input.operationId },
    });
    if (!result.modifiedCount) {
        // A retry racing with the same accepted operation also succeeds.
        if (!await FocusSession.exists({ _id: id, owner, operationIds: input.operationId })) {
            throw new FocusConflict('Sesja zmieniła się na innym urządzeniu. Odtworzono jej stan.');
        }
    }
    return focusState(owner);
}

export async function focusSummary(owner: string, day: string) {
    await reconcileFocus(owner);
    const [start, end] = dayBounds(day);
    const sessions = await FocusSession.find({
        owner, phase: 'work', state: 'finished',
        segments: { $elemMatch: { start: { $lt: end }, end: { $gt: start } } },
    }).sort({ endedAt: -1 }).lean();
    const rows = sessions.map(session => ({
        ...publicSession(session),
        seconds: millisecondsInRange(session.segments, start, end) / 1000,
        totalSeconds: session.elapsedMs / 1000,
    })).filter(session => session.seconds > 0);
    const seconds = rows.reduce((sum, row) => sum + row.seconds, 0);
    return { date: day, timezone: 'Europe/Warsaw', seconds, minutes: Math.floor(seconds / 60), sessions: rows };
}
