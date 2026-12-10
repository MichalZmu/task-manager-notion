import { z } from 'zod';

export const routineNameSchema = z.string().trim().min(1);
export const routineHabitIdsSchema = z.array(z.uuid()).refine(ids => new Set(ids).size === ids.length);
export const routineCreateSchema = z.object({
    habiticaUserId: z.uuid(), name: routineNameSchema, habitIds: routineHabitIdsSchema,
}).strict();
export const routineUpdateSchema = routineCreateSchema;
export const routineDeleteSchema = z.object({ habiticaUserId: z.uuid() }).strict();
export const routineIdSchema = z.string().regex(/^[a-f\d]{24}$/i);
export const routineOrderSchema = z.object({
    habiticaUserId: z.uuid(),
    routineIds: z.array(routineIdSchema.toLowerCase()).refine(ids => new Set(ids).size === ids.length),
}).strict();
export type RoutineOrderInput = z.infer<typeof routineOrderSchema>;
export const routineCompleteSchema = z.object({
    habiticaUserId: z.uuid(), dayId: z.string().datetime(), operationId: z.uuid(),
}).strict();
export type RoutineCompleteInput = z.infer<typeof routineCompleteSchema>;

export type RoutineInput = z.infer<typeof routineCreateSchema>;
export type RoutineHabitState = 'open' | 'pending' | 'done' | 'uncertain';
export interface RoutineDay {
    id: string;
    startsAt: string;
    endsAt: string;
    timezoneOffset: number;
    dayStart: number;
}
export interface RoutineHabit {
    id: string;
    text: string;
    available: boolean;
    state: RoutineHabitState;
}
export interface RoutineDto { id: string; name: string; habitIds: string[] }
export interface RoutineRead {
    integration: { configured: boolean; state: 'configured' | 'missing'; habiticaUserId?: string };
    day: RoutineDay | null;
    routines: RoutineDto[];
    habits: RoutineHabit[];
}
