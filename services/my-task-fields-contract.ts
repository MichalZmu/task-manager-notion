import { z } from 'zod';

export const planningSchema = z.object({
    dueDate: z.iso.date().nullable(),
    dueTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),
    priority: z.enum(['low', 'medium', 'high']).nullable(),
    estimateMinutes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable(),
    tags: z.array(z.object({ fieldId: z.uuid(), tagIds: z.array(z.uuid()).refine(ids => new Set(ids).size === ids.length) }).strict())
        .refine(fields => new Set(fields.map(field => field.fieldId)).size === fields.length),
}).strict().refine(value => !value.dueTime || !!value.dueDate, { message: 'Godzina wymaga daty.' });
export type CardPlanning = z.infer<typeof planningSchema>;
export const emptyPlanning = (): CardPlanning => ({ dueDate: null, dueTime: null, priority: null, estimateMinutes: null, tags: [] });
const name = z.string().trim().min(1).max(120);
export const fieldChangeSchema = z.discriminatedUnion('action', [
    z.object({ action: z.literal('addField'), name }).strict(),
    z.object({ action: z.literal('renameField'), fieldId: z.uuid(), name }).strict(),
    z.object({ action: z.literal('deleteField'), fieldId: z.uuid(), confirm: z.boolean().optional() }).strict(),
    z.object({ action: z.literal('addTag'), fieldId: z.uuid(), name }).strict(),
    z.object({ action: z.literal('renameTag'), fieldId: z.uuid(), tagId: z.uuid(), name }).strict(),
    z.object({ action: z.literal('deleteTag'), fieldId: z.uuid(), tagId: z.uuid(), confirm: z.boolean().optional() }).strict(),
]);
export type FieldChange = z.infer<typeof fieldChangeSchema>;
