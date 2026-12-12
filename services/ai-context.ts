import { createHash } from 'node:crypto';
import type { ClientSession } from 'mongoose';
import { TaskProgressEntry } from '../models/TaskProgressEntry.js';
import { AiError } from './ai-error.js';
import { requireAiOwner } from './ai-owner.js';
import type { TaskScope } from './ai-store.js';

export interface AiTask { id: string; name: string; notes: string; completed: boolean }
export const SELECTOR_VERSION = '1';

export async function requireAiScope(scope: TaskScope, session: ClientSession) {
    const user = await requireAiOwner(scope.owner, session);
    if (user.habiticaUserId !== scope.habiticaUserId) throw new AiError(404, 'TASK_UNAVAILABLE', 'To zadanie nie jest już dostępne.');
}

export async function buildAiContext(scope: TaskScope, task: AiTask, session: ClientSession) {
    const hash = createHash('sha256').update(JSON.stringify([task.name, task.notes, SELECTOR_VERSION]));
    let totalCount = 0;
    const cursor = TaskProgressEntry.find(scope, '_id updatedAt').sort({ _id: 1 }).session(session).cursor();
    for await (const row of cursor) {
        hash.update(JSON.stringify([String(row._id), row.updatedAt.toISOString()]));
        totalCount++;
    }
    const rows = await TaskProgressEntry.find(scope).sort({ workDate: -1, createdAt: -1, _id: -1 }).limit(50).session(session).lean();
    if (!rows.length) throw new AiError(422, 'NO_PROGRESS', 'Zapisz pierwszy wpis w dzienniku, aby przygotować podsumowanie.');
    const shortTask = { id: task.id, name: task.name.slice(0, 4000), notes: task.notes.slice(0, Math.max(0, 4000 - task.name.length)) };
    let remaining = 24000 - shortTask.name.length - shortTask.notes.length;
    let truncated = shortTask.name.length + shortTask.notes.length < task.name.length + task.notes.length;
    const selected = [];
    for (const row of rows) {
        if (remaining === 0) break;
        const description = row.description.slice(0, remaining);
        if (description.length < row.description.length) truncated = true;
        remaining -= description.length;
        selected.push({ id: String(row._id), workDate: row.workDate, description });
    }
    const coverage = { selectedCount: selected.length, totalCount, fromDate: selected.at(-1)!.workDate,
        toDate: selected[0].workDate, truncated: truncated || totalCount > selected.length };
    return { input: { task: shortTask, entries: selected.reverse() }, coverage, fingerprint: hash.digest('hex') };
}
