import { z } from 'zod';
import { addCalendarDays, dayBounds, focusWeek, warsawDay } from './focus-clock.js';
export const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => {
    const time = Date.parse(`${s}T00:00:00Z`);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === s;
});
const types = z.string().transform(s => s ? s.split(',') : []).pipe(z.array(z.enum(['daily', 'todo', 'habit'])).max(3));
export const historyQuery = z.object({
    start: daySchema.optional(), end: daySchema.optional(), type: types.optional(),
    limit: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(200)).optional(),
    cursor: z.string().max(2048).optional(),
}).strict().refine(q => (!q.start && !q.end) || (!!q.start && !!q.end && q.start < q.end &&
    Date.parse(q.end) - Date.parse(q.start) <= 366 * 86400000), 'Podaj zakres do 366 dni, koniec wyłącznie.');
export function historyPeriod(start?: string, end?: string, now = new Date()) {
    const week = focusWeek(warsawDay(now));
    return { start: start ?? week.weekStart, end: end ?? week.weekEnd, timezone: 'Europe/Warsaw' };
}
export function historyFilter(owner: string, query: { start?: string; end?: string; type?: string[] }) {
    return { owner, ...(query.type?.length ? { type: { $in: query.type } } : {}),
        ...(query.start && query.end ? { createdAt: { $gte: dayBounds(query.start)[0], $lt: dayBounds(query.end)[0] } } : {}) };
}
export { addCalendarDays };
