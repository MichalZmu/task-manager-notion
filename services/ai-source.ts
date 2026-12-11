import { TaskProgressEntry } from '../models/TaskProgressEntry.js';
import { AiError } from './ai-error.js';
import { ownedAiTask } from './ai-task.js';
import { requireAiScope } from './ai-context.js';
import { withAiAccount } from './ai-store.js';
import { publicEntry } from './task-progress.js';

export async function readAiSource(owner: string, taskId: string, entryId: string) {
    const { scope } = await ownedAiTask(owner, taskId);
    return withAiAccount(owner, async (_account, session) => {
        await requireAiScope(scope, session);
        const entry = await TaskProgressEntry.findOne({ ...scope, _id: entryId }).session(session).lean();
        if (!entry) throw new AiError(404, 'ENTRY_NOT_FOUND', 'Ten wpis nie jest już dostępny.');
        return { entry: publicEntry(entry) };
    });
}

export async function readAiTaskSource(owner: string, taskId: string) {
    const { scope, task } = await ownedAiTask(owner, taskId);
    return withAiAccount(owner, async (_account, session) => {
        await requireAiScope(scope, session);
        return { task: { name: task.name, notes: task.notes } };
    });
}
