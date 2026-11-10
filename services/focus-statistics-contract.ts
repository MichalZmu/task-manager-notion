import { z } from 'zod';
import { focusTaskTypes } from '../models/FocusSession.js';

export const focusDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value &&
        value >= '1900-01-01' && value <= '9998-12-31';
});
const cursorSchema = z.object({
    endedAt: z.string().datetime(), id: z.string().regex(/^[a-f\d]{24}$/i),
}).strict();
export type FocusCursor = z.infer<typeof cursorSchema>;
export function encodeFocusCursor(cursor: FocusCursor) {
    return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}
export const taskStatisticsSchema = z.object({
    taskId: z.string().uuid(), taskType: z.enum(focusTaskTypes),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().max(512).transform((value, ctx) => {
        try { return cursorSchema.parse(JSON.parse(Buffer.from(value, 'base64url').toString())); }
        catch { ctx.addIssue({ code: 'custom', message: 'Nieprawidłowy kursor.' }); return z.NEVER; }
    }).optional(),
});
