import { z } from 'zod';
export const ownershipManifest = z.object({ records: z.array(z.object({
    eventId: z.string().regex(/^[a-f0-9]{24}$/i), owner: z.string().regex(/^[a-f0-9]{24}$/i),
    evidence: z.string().trim().min(10),
}).strict()) }).strict().refine(manifest => new Set(manifest.records.map(r => r.eventId)).size === manifest.records.length, 'Duplicate event IDs');

export async function migrateOwnership(manifest: z.infer<typeof ownershipManifest>, store: {
    findEvent(id: string): Promise<{ owner?: unknown } | null>;
    ownerExists(id: string): Promise<boolean>;
    assign(id: string, owner: string): Promise<number>;
    unresolvedCount(): Promise<number>;
}, apply = false) {
    const report = { mode: apply ? 'apply' : 'preview', assignable: 0, assigned: 0, preserved: 0, missing: 0, unresolved: 0 };
    for (const record of manifest.records) {
        const event = await store.findEvent(record.eventId);
        if (!event) { report.missing++; continue; }
        if (event.owner) { report.preserved++; continue; }
        if (!await store.ownerExists(record.owner)) { report.missing++; continue; }
        report.assignable++;
        if (apply) report.assigned += await store.assign(record.eventId, record.owner);
    }
    report.unresolved = await store.unresolvedCount();
    return report;
}
