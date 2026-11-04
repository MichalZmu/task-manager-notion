import { z } from 'zod';

export const progressDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
});
export const progressEntrySchema = z.object({
    workDate: progressDateSchema,
    description: z.string().trim().min(1),
    durationMinutes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable().default(null),
}).strict();
export const progressCreateSchema = progressEntrySchema.extend({ operationId: z.string().uuid() });
export const progressIdSchema = z.string().regex(/^[a-f\d]{24}$/i);
const cursorSchema = z.object({ workDate: progressDateSchema, createdAt: z.string().datetime(), id: progressIdSchema }).strict();
export type ProgressCursor = z.infer<typeof cursorSchema>;
export function encodeProgressCursor(cursor: ProgressCursor) {
    return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}
export const progressQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().max(512).transform((value, ctx) => {
        try { return cursorSchema.parse(JSON.parse(Buffer.from(value, 'base64url').toString())); }
        catch { ctx.addIssue({ code: 'custom', message: 'Nieprawidłowy kursor.' }); return z.NEVER; }
    }).optional(),
}).strict();
export type ProgressInput = z.infer<typeof progressEntrySchema>;
