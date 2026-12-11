import assert from 'node:assert/strict';
import { test } from 'node:test';
import { User } from '../models/User.js';
import { TaskProgressEntry } from '../models/TaskProgressEntry.js';
import { TaskResumptionState } from '../models/TaskResumptionState.js';
import { mockAiStore } from '../testing/ai-fixtures.js';
import { query, response } from '../testing/unit-fixtures.js';
import { taskResumptionRouter } from '../routes/task-resumption.routes.js';
import { readAiSource, readAiTaskSource } from './ai-source.js';
import { ownedAiTask } from './ai-task.js';
import { progressRouter } from '../routes/task-progress.routes.js';

const id = '00000000-0000-4000-8000-000000000001';
const entryId = '000000000000000000000001';
const task = { id, text: 'Task', type: 'todo', completed: false, userId: 'habitica' };

test('AI source reads a single entry through owner, integration and task scope even outside the loaded page', async t => {
    mockAiStore(t);
    t.mock.method(User, 'findById', async () => ({ habiticaUserId: 'habitica', habiticaApiKey: 'key' }) as any);
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ success: true, data: task })));
    const read = t.mock.method(TaskProgressEntry, 'findOne', (filter: any) => {
        assert.deepEqual(filter, { owner: 'owner', habiticaUserId: 'habitica', taskId: id, _id: entryId });
        return query({ _id: entryId, workDate: '2026-12-11', description: 'Source text', createdAt: new Date(), updatedAt: new Date() });
    });
    assert.equal((await readAiSource('owner', id, entryId)).entry.description, 'Source text');
    assert.deepEqual(await readAiTaskSource('owner', id), { task: { name: 'Task', notes: '' } });
    const taskRoute = (taskResumptionRouter as any).stack.find((l: any) => l.route?.path === '/task').route;
    const taskResponse = response();
    await taskRoute.stack.at(-1).handle({ user: { userId: 'owner' }, params: { taskId: id } }, taskResponse);
    assert.equal(taskResponse.body.task.name, 'Task');
    const route = (progressRouter as any).stack.find((l: any) => l.route?.path === '/:entryId' && l.route.methods.get).route;
    const res = response();
    await route.stack.at(-1).handle({ user: { userId: 'owner' }, params: { taskId: id, entryId } }, res);
    assert.equal(res.body.entry.id, entryId);
    read.mock.mockImplementation(() => query(null));
    await assert.rejects(() => readAiSource('owner', id, entryId), (e: any) => e.code === 'ENTRY_NOT_FOUND');
});

test('only a real upstream not-found clears summaries; forbidden, invalid task and network failures preserve them', async t => {
    mockAiStore(t);
    const user = t.mock.method(User, 'findById', async () => ({ habiticaUserId: 'habitica', habiticaApiKey: 'key' }) as any);
    const cleanup = t.mock.method(TaskResumptionState, 'updateOne', async () => ({}) as any);
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 404 }));
    await assert.rejects(() => ownedAiTask('owner', id), (e: any) => e.code === 'TASK_UNAVAILABLE');
    assert.equal(cleanup.mock.callCount(), 1);
    fetch.mock.mockImplementation(async () => new Response('{}', { status: 403 }));
    await assert.rejects(() => ownedAiTask('owner', id), (e: any) => e.code === 'TASK_UNAVAILABLE');
    fetch.mock.mockImplementation(async () => { throw new Error('network'); });
    await assert.rejects(() => ownedAiTask('owner', id), (e: any) => e.code === 'INTEGRATION_ERROR');
    assert.equal(cleanup.mock.callCount(), 1);
    user.mock.mockImplementation(async () => ({ habiticaUserId: 'habitica' }) as any);
    await assert.rejects(() => ownedAiTask('owner', id), (e: any) => e.code === 'INTEGRATION_ERROR');
    user.mock.mockImplementation(async () => ({ habiticaUserId: 'habitica', habiticaApiKey: 'key' }) as any);
    const brokenTask = Object.defineProperty({ ...task }, 'notes', { get() { throw new Error('unexpected decoding failure'); } });
    fetch.mock.mockImplementation(async () => ({ ok: true, json: async () => ({ success: true, data: brokenTask }) }) as any);
    await assert.rejects(() => ownedAiTask('owner', id), /unexpected decoding failure/);
    user.mock.mockImplementation(async () => { throw new Error('database'); });
    await assert.rejects(() => ownedAiTask('owner', id), /database/);
});
