import { Router } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Types } from 'mongoose';
import TaskEvent from '../models/TaskEvent.js';
import { authenticateToken } from '../middleware/auth.js';
import { AuthenticatedRequest } from '../types/authenticated-request.js';
import { historyFilter, historyPeriod, historyQuery } from '../services/history-contract.js';
import { requireEnv } from '../config/env.js';

export const historyRouter = Router();
function signature(payload: string) { return createHmac('sha256', requireEnv('JWT_SECRET')).update(payload).digest('base64url'); }
function encodeCursor(value: object) {
    const data = Buffer.from(JSON.stringify(value)).toString('base64url');
    return `${data}.${signature(data)}`;
}
function decodeCursor(value: string, scope: string) {
    const [data, sig, extra] = value.split('.');
    const expected = signature(data ?? '');
    if (extra || !sig || sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw new Error();
    const cursor = JSON.parse(Buffer.from(data, 'base64url').toString());
    if (cursor.scope !== scope || !/^[a-f0-9]{24}$/.test(cursor.id) || !Number.isFinite(Date.parse(cursor.time))) throw new Error();
    return cursor;
}
for (const summary of [false, true]) historyRouter.get(summary ? '/history/summary' : '/history', authenticateToken, async (req, res) => {
    const owner = (req as AuthenticatedRequest).user?.userId;
    if (!owner) return res.status(401).json({ error: 'Zaloguj się ponownie.' });
    const parsed = historyQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Nieprawidłowy zakres, typ, limit lub kursor.' });
    const q = parsed.data;
    if (summary && (q.cursor || q.limit)) return res.status(400).json({ error: 'Podsumowanie nie przyjmuje paginacji.' });
    const period = historyPeriod(q.start, q.end);
    const filter = historyFilter(owner, summary ? { ...q, ...period } : q);
    const scope = JSON.stringify({ owner, start: q.start, end: q.end, type: [...(q.type ?? [])].sort() });
    let cursor;
    try { cursor = q.cursor ? decodeCursor(q.cursor, scope) : null; }
    catch { return res.status(400).json({ error: 'Nieprawidłowy kursor.' }); }
    try {
        const first = await TaskEvent.findOne({ owner, source: 'app' }).sort({ createdAt: 1, _id: 1 }).select('createdAt').lean();
        const coverage = { firstRecordedAt: first?.createdAt ?? null, complete: false, source: 'app',
            note: 'Tylko dostępne zapisy operacji z aplikacji. Akcje bezpośrednio w Habitica nie są zbierane.' };
        if (!summary) {
            const limit = q.limit ?? 50;
            const rows = await TaskEvent.find({ ...filter, ...(cursor ? { $or: [
                { createdAt: { $lt: new Date(cursor.time) } },
                { createdAt: new Date(cursor.time), _id: { $lt: new Types.ObjectId(cursor.id) } },
            ] } : {}) }).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
            const data = rows.slice(0, limit);
            const last = data.at(-1);
            return res.json({ count: data.length, data, coverage, timezone: 'Europe/Warsaw',
                nextCursor: rows.length > limit && last ? encodeCursor({ scope, time: last.createdAt.toISOString(), id: String(last._id) }) : null });
        }
        // All aggregates use the whole owner/date range, independently of list limits.
        const result = await TaskEvent.aggregate([
            { $match: { ...filter, owner: new Types.ObjectId(owner), source: 'app', direction: { $in: ['up', 'down'] } } },
            { $set: { day: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: 'Europe/Warsaw' } } } },
            { $facet: {
                activity: [{ $group: { _id: { day: '$day', type: '$type', direction: '$direction' }, count: { $sum: 1 } } }],
                daily: [{ $match: { type: 'daily', source: 'app' } }, { $sort: { createdAt: 1, _id: 1 } },
                    { $group: { _id: { day: '$day', id: '$habiticaId' }, direction: { $last: '$direction' }, text: { $last: '$text' } } },
                    { $match: { direction: 'up' } }],
            } },
        ]);
        const activity = result[0]?.activity ?? [];
        const daily = result[0]?.daily ?? [];
        const days = [...new Set<string>([...activity.map((a: any) => a._id.day), ...daily.map((a: any) => a._id.day)])].sort().map(date => ({
            date,
            up: activity.filter((a: any) => a._id.day === date && a._id.direction === 'up').reduce((n: number, a: any) => n + a.count, 0),
            down: activity.filter((a: any) => a._id.day === date && a._id.direction === 'down').reduce((n: number, a: any) => n + a.count, 0),
            byType: Object.fromEntries(['daily','todo','habit'].map(type => [type, activity.filter((a: any) => a._id.day === date && a._id.type === type).reduce((n: number, a: any) => n + a.count, 0)])),
            completedDailies: daily.filter((a: any) => a._id.day === date).map((a: any) => ({ id: a._id.id, text: a.text })),
        }));
        return res.json({ period, coverage, activeDays: days.filter(d => d.up > 0).length, days });
    } catch { return res.status(500).json({ error: 'Nie udało się pobrać historii. Spróbuj ponownie.' }); }
});
