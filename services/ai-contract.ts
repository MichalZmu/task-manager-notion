import { z } from 'zod';
import { progressDateSchema, progressIdSchema } from './task-progress-contract.js';
import { AiError } from './ai-error.js';

export const sourceRefSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('task') }).strict(),
    z.object({ type: z.literal('entry'), entryId: progressIdSchema }).strict(),
]);
const fact = z.object({ text: z.string().min(1).max(400), sourceRefs: z.array(sourceRefSchema).min(1).max(5) }).strict();
export const aiContentSchema = z.object({
    facts: z.array(fact).max(3), openItems: z.array(fact).max(3),
    nextStep: z.object({ text: z.string().min(1).max(400), sourceRefs: z.array(sourceRefSchema).max(5) }).strict().nullable(),
    limitations: z.array(z.string().min(1).max(400)).max(3),
}).strict();
export const aiResultSchema = aiContentSchema.extend({
    schemaVersion: z.literal(1), summaryId: z.string().uuid(), generatedAt: z.string().datetime(),
    model: z.string().min(1), promptVersion: z.string().min(1), selectorVersion: z.string().min(1),
    coverage: z.object({ selectedCount: z.number().int().positive(), totalCount: z.number().int().positive(),
        fromDate: progressDateSchema, toDate: progressDateSchema, truncated: z.boolean() }).strict(),
});
export type AiContent = z.infer<typeof aiContentSchema>;
export type AiResult = z.infer<typeof aiResultSchema>;
export interface AiReadResponse { result: AiResult | null; freshness: 'none' | 'current' | 'stale' | 'unknown'; checkedAt: string | null; generating: boolean }

export function validateAiContent(raw: unknown, entryIds: Set<string>): AiContent {
    const parsed = aiContentSchema.safeParse(raw);
    if (!parsed.success) throw new AiError(502, 'AI_INVALID_OUTPUT', 'AI zwróciło niepoprawne podsumowanie. Poprzedni wynik zachowano.');
    const content = parsed.data;
    const items = [...content.facts, ...content.openItems];
    const texts = [...items.map(item => item.text), ...content.limitations, content.nextStep?.text ?? ''];
    const references = [...items.flatMap(item => item.sourceRefs), ...(content.nextStep?.sourceRefs ?? [])];
    if (texts.join('').length > 2000 || references.some(ref => ref.type === 'entry' && !entryIds.has(ref.entryId))) {
        throw new AiError(502, 'AI_INVALID_OUTPUT', 'Nie udało się potwierdzić źródeł lub długości podsumowania.');
    }
    return content;
}
