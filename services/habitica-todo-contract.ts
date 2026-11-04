import { z } from "zod";

export const habiticaTodoSchema = z.object({
    text: z.string().trim().min(1),
    notes: z.string().optional(),
    priority: z.union([z.literal(0.1), z.literal(1), z.literal(1.5), z.literal(2)]).default(1),
    date: z.iso.date().optional(),
    tags: z.array(z.uuid()).optional(),
    checklist: z.array(z.object({
        text: z.string().trim().min(1),
        completed: z.boolean(),
    }).strict()).optional(),
    attribute: z.enum(["str", "int", "per", "con"]).optional(),
    alias: z.string().trim().regex(/^[a-zA-Z0-9_-]+$/).optional(),
}).strict();

export type HabiticaTodoInput = z.infer<typeof habiticaTodoSchema>;
