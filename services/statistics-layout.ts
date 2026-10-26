import { z } from 'zod';

export const statisticsTileIds = ['daily-summary', 'todo-summary', 'activity-count', 'activity-trend', 'activity-types', 'daily-calendar', 'focus-report', 'notion-summary', 'notion-status', 'notion-priority'] as const;
export const statisticsLayoutSchema = z.object({
    version: z.literal(1),
    tiles: z.array(z.object({ id: z.enum(statisticsTileIds), visible: z.boolean() }).strict())
        .max(statisticsTileIds.length)
        .refine(tiles => new Set(tiles.map(tile => tile.id)).size === tiles.length, 'Kafelki muszą mieć unikalne ID.'),
}).strict();
export type StatisticsLayout = z.infer<typeof statisticsLayoutSchema>;
export const defaultStatisticsLayout = (): StatisticsLayout => ({
    version: 1, tiles: statisticsTileIds.map(id => ({ id, visible: true })),
});
// Missing IDs in a saved layout stay hidden, including future catalog additions.
export function normalizeStatisticsLayout(stored?: StatisticsLayout | null): StatisticsLayout {
    if (!stored) return defaultStatisticsLayout();
    return { version: 1, tiles: [
        ...stored.tiles.map(tile => ({ id: tile.id, visible: tile.visible })),
        ...statisticsTileIds.filter(id => !stored.tiles.some(tile => tile.id === id)).map(id => ({ id, visible: false })),
    ] };
}
