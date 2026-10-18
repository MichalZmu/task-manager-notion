import { z } from 'zod';

const positiveGoal = z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable();
export const goalsSchema = z.object({
    dailyTarget: positiveGoal,
    todoTarget: positiveGoal,
    focusMinutesTarget: z.number().int().min(1).max(1440).nullable(),
    consistencyDaysTarget: z.number().int().min(1).max(7).nullable(),
}).strict();

const listSchema = z.object({
    status: z.enum(['all', 'open', 'done']).optional(),
    due: z.boolean().optional(),
    tagId: z.string().max(200).nullable().optional(),
    sort: z.enum(['original', 'date', 'difficulty']).optional(),
}).strict();
export const preferencesSchema = z.object({
    pinnedTaskIds: z.array(z.string().uuid()).max(3).refine(ids => new Set(ids).size === ids.length).optional(),
    todos: listSchema.optional(),
    dailys: listSchema.omit({ sort: true }).optional(),
    pomodoro: z.object({
        workMinutes: z.number().int().min(1).max(120).optional(),
        breakMinutes: z.number().int().min(1).max(60).optional(),
    }).strict().optional(),
}).strict();

export const defaultPreferences = () => ({
    pinnedTaskIds: [] as string[],
    todos: { status: 'all', due: false, tagId: null, sort: 'original' },
    dailys: { status: 'all', due: true, tagId: null },
    pomodoro: { workMinutes: 25, breakMinutes: 5 },
});
export const defaultGoals = () => ({
    dailyTarget: null, todoTarget: null, focusMinutesTarget: null, consistencyDaysTarget: null,
});

// Dot paths ensure a tag/filter write cannot overwrite a concurrent pin or timer setting.
export function preferenceUpdates(value: z.infer<typeof preferencesSchema>) {
    const updates: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
        if (key === 'pinnedTaskIds') updates[`habiticaPreferences.${key}`] = entry;
        else for (const [field, fieldValue] of Object.entries(entry)) {
            updates[`habiticaPreferences.${key}.${field}`] = fieldValue;
        }
    }
    return updates;
}
