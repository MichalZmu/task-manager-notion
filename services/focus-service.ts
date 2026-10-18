import { FocusSession } from '../models/FocusSession.js';
import { User } from '../models/User.js';
import { closeInterval, isExpired, dayBounds, millisecondsInRange } from './focus-clock.js';
import { getFocusTask } from './habitica.js';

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
    taskId: string; taskType: 'todo' | 'daily'; phase: 'work' | 'break'; operationId: string; previousSessionId?: string;
}) {
    // A repeated start must never create another phase, even after the original phase ended.
    if (await FocusSession.exists({ owner, startOperationId: input.operationId })) return focusState(owner);
    await reconcileFocus(owner);
    if (await FocusSession.exists({ owner, active: true })) throw new FocusConflict('Na koncie trwa już sesja. Odtworzono jej stan.');
    const user = await User.findById(owner).lean();
    if (!user) throw new FocusNotFound('Nie znaleziono konta.');
    let taskName: string;
    if (input.phase === 'break') {
        const previous = input.previousSessionId && await FocusSession.findOne({
            _id: input.previousSessionId, owner, phase: 'work', state: 'finished', taskId: input.taskId, taskType: input.taskType,
        }).lean();
        if (!previous) throw new FocusConflict('Przerwę możesz rozpocząć po zapisanej fazie pracy.');
        taskName = previous.taskName;
    } else taskName = (await getFocusTask(owner, input.taskId, input.taskType)).text;
    const minutes = input.phase === 'work'
        ? user.habiticaPreferences?.pomodoro?.workMinutes ?? 25
        : user.habiticaPreferences?.pomodoro?.breakMinutes ?? 5;
    try {
        // init waits for the unique indexes before accepting concurrent starts.
        await FocusSession.init();
        await FocusSession.create({
            owner, taskId: input.taskId, taskType: input.taskType, taskName,
            phase: input.phase, state: 'running', active: true, plannedSeconds: minutes * 60,
            elapsedMs: 0, runningSince: new Date(), segments: [], version: 0, startOperationId: input.operationId,
        });
    } catch (error: any) {
        if (error.code !== 11000) throw error;
        if (!await FocusSession.exists({ owner, startOperationId: input.operationId })) {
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
