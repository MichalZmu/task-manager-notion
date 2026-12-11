import assert from 'node:assert/strict';
import { test } from 'node:test';
import { User } from '../models/User.js';
import { TaskProgressEntry } from '../models/TaskProgressEntry.js';
import { query } from '../testing/unit-fixtures.js';
import { getOwnedHabiticaTodoContext, getOwnedHabiticaTodo, HabiticaContextError } from './habitica.js';
import { buildAiContext, requireAiScope } from './ai-context.js';

const id = '00000000-0000-4000-8000-000000000001';
const task = { id, text: 'Task', type: 'todo', completed: false, userId: 'habitica' };
const scope = { owner: 'owner', habiticaUserId: 'habitica', taskId: id };
const row = { _id: '000000000000000000000001', workDate: '2026-12-11', description: 'Completed first step', updatedAt: new Date('2026-12-11T12:00Z') };

test('AI task context adds notes without changing the existing journal contract or its tolerance for unused notes', async t => {
    t.mock.method(User, 'findById', async () => ({ habiticaUserId: 'habitica', habiticaApiKey: 'key' }) as any);
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ success: true, data: task })));
    assert.equal((await getOwnedHabiticaTodoContext('owner', id)).task.notes, '');
    fetch.mock.mockImplementation(async () => new Response(JSON.stringify({ success: true, data: { ...task, notes: 'Next: check result' } })));
    assert.equal((await getOwnedHabiticaTodoContext('owner', id)).task.notes, 'Next: check result');
    fetch.mock.mockImplementation(async () => new Response(JSON.stringify({ success: true, data: { ...task, notes: 42 } })));
    assert.deepEqual((await getOwnedHabiticaTodo('owner', id)).task, { id, name: 'Task', completed: false });
    await assert.rejects(() => getOwnedHabiticaTodoContext('owner', id), (e: any) => e.reason === 'invalid-upstream');
    for (const [status, reason, data] of [
        [404, 'upstream-not-found', task], [403, 'upstream-forbidden', task], [429, 'integration', task], [503, 'integration', task],
        [200, 'wrong-type', { ...task, type: 'daily' }], [200, 'wrong-owner', { ...task, userId: 'another' }],
        [200, 'invalid-upstream', null], [200, 'invalid-upstream', { ...task, id: 'another' }],
        [200, 'invalid-upstream', { ...task, text: null }], [200, 'invalid-upstream', { ...task, completed: null }],
    ] as const) {
        fetch.mock.mockImplementation(async () => new Response(JSON.stringify({ success: status < 400, data }), { status }));
        await assert.rejects(() => getOwnedHabiticaTodoContext('owner', id), (e: any) => e instanceof HabiticaContextError && e.reason === reason && e.habiticaUserId === 'habitica');
    }
    fetch.mock.mockImplementation(async () => { throw new Error('network'); });
    await assert.rejects(() => getOwnedHabiticaTodoContext('owner', id), (e: any) => e.reason === 'integration' && e.upstreamStatus === null);
});

test('AI context uses bounded recent entries, honest coverage and a fingerprint of all entries', async t => {
    let rows = [row];
    const read = t.mock.method(TaskProgressEntry, 'find', (filter: any) => { assert.deepEqual(filter, scope); return query(rows); });
    const session = {} as any;
    const currentTask = { id, name: 'Task', notes: 'Description', completed: false };
    const first = await buildAiContext(scope, currentTask, session);
    assert.equal(first.coverage.truncated, false);
    assert.equal(first.input.entries[0].id, String(row._id));
    rows = [{ ...row, updatedAt: new Date('2026-12-11T13:00Z') }];
    assert.notEqual((await buildAiContext(scope, currentTask, session)).fingerprint, first.fingerprint);
    rows = [{ ...row, description: 'x'.repeat(25000) }, row];
    const limited = await buildAiContext(scope, { ...currentTask, name: 'n'.repeat(5000), notes: 'ignored' }, session);
    assert.equal(limited.coverage.selectedCount, 1);
    assert.equal(limited.coverage.totalCount, 2);
    assert.equal(limited.coverage.truncated, true);
    assert.equal(limited.input.task.notes, '');
    assert.equal(limited.input.entries[0].description.length, 20000);
    rows = [row, { ...row, _id: '000000000000000000000002', workDate: '2026-12-10' }];
    const ordered = await buildAiContext(scope, currentTask, session);
    assert.equal(ordered.input.entries[0].workDate, '2026-12-10');
    assert.equal(ordered.coverage.fromDate, '2026-12-10');
    read.mock.mockImplementation((_filter: any, projection: any) => query(projection ? Array.from({ length: 60 }, () => row) : [row]));
    assert.equal((await buildAiContext(scope, currentTask, session)).coverage.truncated, true);
    read.mock.mockImplementation(() => query([]));
    await assert.rejects(() => buildAiContext(scope, currentTask, session), (e: any) => e.code === 'NO_PROGRESS');
});

test('source and generation scope recheck the active account integration inside the transaction', async t => {
    const read = t.mock.method(User, 'findById', async () => ({ habiticaUserId: 'habitica' }) as any);
    await requireAiScope(scope, {} as any);
    read.mock.mockImplementation(async () => ({ habiticaUserId: 'other' }) as any);
    await assert.rejects(() => requireAiScope(scope, {} as any), (e: any) => e.code === 'TASK_UNAVAILABLE');
});
