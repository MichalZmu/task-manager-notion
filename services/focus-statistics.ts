import { FocusSession, type FocusTaskType } from '../models/FocusSession.js';
import { dayBounds, focusWeek, millisecondsInRange } from './focus-clock.js';
import { publicSession, reconcileFocus } from './focus-service.js';
import { encodeFocusCursor, FocusCursor } from './focus-statistics-contract.js';

type SavedWork = {
    taskId: string; taskType: string; taskName: string;
    segments: { start: Date; end: Date }[];
};
const taskKey = (task: Pick<SavedWork, 'taskType' | 'taskId'>) => `${task.taskType}:${task.taskId}`;
const totalMilliseconds = (session: SavedWork) => session.segments.reduce((sum, segment) =>
    sum + Math.max(0, segment.end.getTime() - segment.start.getTime()), 0);

// Stream projected records: full aggregates never depend on history pagination,
// and the server retains only seven daily totals and one row per task in memory.
export async function aggregateFocusWeek(sessions: AsyncIterable<SavedWork>, day: string) {
    const period = focusWeek(day);
    const days = period.dates.map(date => ({ date, milliseconds: 0, bounds: dayBounds(date) }));
    const tasks = new Map<string, { taskId: string; taskType: string; taskName: string; milliseconds: number }>();
    let milliseconds = 0;
    for await (const session of sessions) {
        const duration = millisecondsInRange(session.segments, period.start, period.end);
        if (!duration) continue;
        milliseconds += duration;
        for (const daily of days) daily.milliseconds += millisecondsInRange(session.segments, ...daily.bounds);
        const key = taskKey(session);
        const task = tasks.get(key) ?? { taskId: session.taskId, taskType: session.taskType, taskName: session.taskName, milliseconds: 0 };
        task.milliseconds += duration;
        tasks.set(key, task);
    }
    return {
        weekStart: period.weekStart, weekEnd: period.weekEnd, timezone: period.timezone,
        start: period.start.toISOString(), end: period.end.toISOString(), seconds: milliseconds / 1000,
        days: days.map(day => ({ date: day.date, seconds: day.milliseconds / 1000 })),
        tasks: [...tasks.values()].sort((a, b) => b.milliseconds - a.milliseconds || taskKey(a).localeCompare(taskKey(b)))
            .map(({ milliseconds, ...task }) => ({ ...task, seconds: milliseconds / 1000 })),
    };
}

export async function focusWeekSummary(owner: string, day: string) {
    await reconcileFocus(owner);
    const period = focusWeek(day);
    const report = await aggregateFocusWeek(FocusSession.find({
        owner, phase: 'work', state: 'finished',
        segments: { $elemMatch: { start: { $lt: period.end }, end: { $gt: period.start } } },
    }).select('taskId taskType taskName segments').lean().cursor(), day);
    // Resolve current snapshots in one query, including phases saved outside this week.
    if (report.tasks.length) {
        const missing = new Map(report.tasks.map(task => [taskKey(task), task]));
        const cursor = FocusSession.find({ owner, phase: 'work', $or: report.tasks.map(task => ({
            taskId: task.taskId, taskType: task.taskType,
        })) }).select('taskId taskType taskName').sort({ createdAt: -1, _id: -1 }).lean().cursor();
        try {
            for await (const session of cursor) {
                const task = missing.get(taskKey(session));
                if (task) { task.taskName = session.taskName; missing.delete(taskKey(session)); }
                if (!missing.size) break;
            }
        } finally { await cursor.close(); }
    }
    return report;
}

export async function focusTaskStatistics(owner: string, input: {
    taskId: string; taskType: FocusTaskType; limit: number; cursor?: FocusCursor;
}, day: string) {
    await reconcileFocus(owner);
    const period = focusWeek(day);
    const taskFilter = { owner, taskId: input.taskId, taskType: input.taskType, phase: 'work' };
    const filter = { ...taskFilter, state: 'finished' };
    let milliseconds = 0;
    let weekMilliseconds = 0;
    for await (const session of FocusSession.find(filter).select('segments').lean().cursor()) {
        milliseconds += totalMilliseconds(session as SavedWork);
        weekMilliseconds += millisecondsInRange(session.segments, period.start, period.end);
    }
    const latest = await FocusSession.findOne(taskFilter).sort({ createdAt: -1, _id: -1 }).select('taskName').lean();
    const rows = await FocusSession.find({ ...filter, ...(input.cursor ? { $or: [
        { endedAt: { $lt: new Date(input.cursor.endedAt) } },
        { endedAt: new Date(input.cursor.endedAt), _id: { $lt: input.cursor.id } },
    ] } : {}) }).sort({ endedAt: -1, _id: -1 }).limit(input.limit + 1).lean();
    const page = rows.slice(0, input.limit);
    const last = page.at(-1);
    return {
        taskId: input.taskId, taskType: input.taskType, taskName: latest?.taskName ?? null,
        weekStart: period.weekStart, weekEnd: period.weekEnd, timezone: period.timezone,
        seconds: weekMilliseconds / 1000, totalSeconds: milliseconds / 1000,
        sessions: page.map(session => ({ ...publicSession(session),
            totalSeconds: totalMilliseconds(session) / 1000,
            seconds: millisecondsInRange(session.segments, period.start, period.end) / 1000,
        })),
        nextCursor: rows.length > input.limit && last?.endedAt ? encodeFocusCursor({
            endedAt: last.endedAt.toISOString(), id: String(last._id),
        }) : null,
    };
}
