import { mockAiStore } from '../testing/ai-fixtures.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { User } from '../models/User.js';
import { getFocusTask, getOwnedHabiticaTodo, HabiticaRequestError } from './habitica.js';
import { progressCreateSchema, progressQuerySchema, encodeProgressCursor } from './task-progress-contract.js';

const taskId = 'e98ef1ab-8f68-4d30-83c5-a0c325a6f843';
const credentials = { habiticaUserId: 'habitica-user', habiticaApiKey: 'test-key' };
const task = { id: taskId, text: 'Duże zadanie', type: 'todo', completed: true, userId: credentials.habiticaUserId };
const json = (data: unknown, status = 200) => new Response(JSON.stringify({ success: status < 400, data }), { status });

test('progress accepts a completed owned To Do while Pomodoro still rejects it', async t => {
    mockAiStore(t);
    t.mock.method(User, 'findById', async () => credentials);
    t.mock.method(globalThis, 'fetch', async (_url: any, options?: RequestInit) => {
        assert.equal((options?.headers as any)['x-api-user'], credentials.habiticaUserId);
        return json(task);
    });
    assert.deepEqual(await getOwnedHabiticaTodo('owner', taskId), {
        habiticaUserId: credentials.habiticaUserId, task: { id: taskId, name: task.text, completed: true },
    });
    await assert.rejects(getFocusTask('owner', taskId, 'todo'), (e: any) => e.status === 409);
});

test('progress distinguishes missing or foreign tasks from integration failures', async t => {
    mockAiStore(t);
    t.mock.method(User, 'findById', async () => credentials);
    for (const [data, status, expected] of [
        [task, 404, 404], [task, 401, 502], [task, 429, 429], [task, 503, 502],
        [{ ...task, userId: 'another' }, 200, 404], [{ ...task, type: 'daily' }, 200, 404],
        [{ ...task, id: 'wrong-id' }, 200, 502],
    ] as const) {
        const mock = t.mock.method(globalThis, 'fetch', async () => json(data, status));
        await assert.rejects(getOwnedHabiticaTodo('owner', taskId), (e: any) => e instanceof HabiticaRequestError && e.status === expected);
        mock.mock.restore();
    }
    t.mock.method(globalThis, 'fetch', async () => { throw new Error('timeout'); });
    await assert.rejects(getOwnedHabiticaTodo('owner', taskId), (e: any) => e.status === 502);
});

test('progress validates calendar dates, optional minutes, ownership fields and cursor', () => {
    const input = { workDate: '2026-09-01', description: ' Dodano funkcję ', operationId: taskId };
    assert.equal(progressCreateSchema.parse(input).description, 'Dodano funkcję');
    assert.equal(progressCreateSchema.parse(input).durationMinutes, null);
    for (const extra of [ { workDate: '2026-02-31' }, { description: '   ' }, { durationMinutes: 0 }, { durationMinutes: 1.5 }, { owner: 'another' } ]) {
        assert.equal(progressCreateSchema.safeParse({ ...input, ...extra }).success, false);
    }
    const cursor = { workDate: '2026-09-01', createdAt: '2026-09-02T10:00:00.000Z', id: '000000000000000000000001' };
    assert.deepEqual(progressQuerySchema.parse({ cursor: encodeProgressCursor(cursor) }).cursor, cursor);
    assert.equal(progressQuerySchema.safeParse({ cursor: 'invalid' }).success, false);
});

test('journal deletion preserves its receipt and checks the complete owner/integration/task scope', async t => {
    mockAiStore(t);
    const { TaskProgressEntry } = await import('../models/TaskProgressEntry.js');
    const { deleteProgress } = await import('./task-progress.js');
    t.mock.method(User, 'findById', async () => credentials);
    t.mock.method(globalThis, 'fetch', async () => json(task));
    const entryId = '000000000000000000000001';
    t.mock.method(TaskProgressEntry, 'findOneAndDelete', async (filter: any) => {
        assert.deepEqual(filter, { owner: 'owner', habiticaUserId: credentials.habiticaUserId, taskId, _id: entryId });
        return { _id: entryId } as any;
    });
    assert.deepEqual(await deleteProgress('owner', taskId, entryId), { id: entryId });
});
