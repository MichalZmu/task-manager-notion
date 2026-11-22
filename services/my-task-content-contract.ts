import { z } from 'zod';
import { planningSchema } from './my-task-fields-contract.js';

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const IMAGE_LIMIT = 5 * 1024 * 1024;
export const PENDING_IMAGE_MS = 24 * 60 * 60 * 1000;

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const text = z.string().max(10_000);
const block = z.discriminatedUnion('type', [
    z.object({ id, type: z.literal('text'), text }).strict(),
    z.object({
        id, type: z.literal('list'), style: z.enum(['unordered', 'ordered']),
        items: z.array(text).min(1).max(100),
    }).strict(),
    z.object({ id, type: z.literal('image'), assetId: z.uuid() }).strict(),
]);

export const contentSchema = z.object({
    schemaVersion: z.literal(1),
    blocks: z.array(block).max(200).refine(blocks => new Set(blocks.map(block => block.id)).size === blocks.length),
}).strict();

export const saveContentSchema = z.object({
    title: z.string().trim().min(1).max(300),
    version: z.number().int().nonnegative(),
    content: contentSchema,
    planning: planningSchema.optional(),
}).strict();

export type CardContent = z.infer<typeof contentSchema>;
export type SaveCardContent = z.infer<typeof saveContentSchema>;
export type CardImageType = typeof IMAGE_TYPES[number];

export function imageType(data: Buffer): CardImageType | undefined {
    if (data.length >= 45 && data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
        data.readUInt32BE(8) === 13 && data.toString('ascii', 12, 16) === 'IHDR' &&
        data.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex'))) return 'image/png';

    if (data.length >= 8 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff &&
        data.at(-2) === 0xff && data.at(-1) === 0xd9) return 'image/jpeg';

    if (data.length >= 20 && data.toString('ascii', 0, 4) === 'RIFF' &&
        data.readUInt32LE(4) + 8 === data.length && data.toString('ascii', 8, 12) === 'WEBP' &&
        ['VP8 ', 'VP8L', 'VP8X'].includes(data.toString('ascii', 12, 16))) return 'image/webp';

    return undefined;
}
