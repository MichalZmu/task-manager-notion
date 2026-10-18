import assert from 'node:assert/strict';
import { test, TestContext } from 'node:test';
import { FocusSession } from '../models/FocusSession.js';
import { User } from '../models/User.js';
process.env.MONGO_URI ??= 'mongodb://127.0.0.1:27017/focus-unit-tests';
const { startFocus, changeFocus, focusState, focusSummary, FocusConflict, FocusNotFound } = await import('./focus-service.js');
const taskId = 'e98ef1ab-8f68-4d30-83c5-a0c325a6f843';
const op = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// Contract-level repository double: each update matches owner + version atomically.
// Real MongoDB unique-index behavior still requires a database integration run.
function repository(t: TestContext) {
    const rows: any[] = [];
    let counter = 0;
    const clone = (value: any) => value ? structuredClone(value) : value;
    function matches(row: any, query: any) {
        return Object.entries(query).every(([key, value]: [string, any]) => {
            if (key === 'segments') return row.segments.some((segment: any) =>
                segment.start < value.$elemMatch.start.$lt && segment.end > value.$elemMatch.end.$gt);
            if (key === 'operationIds') return row.operationIds.includes(value);
            return String(row[key]) === String(value);
        });
    }
    function queryResult(query: any, many = false) {
        let matching = rows.filter(row => matches(row, query));
        const result = {
            sort: () => { matching = matching.slice().sort((a, b) => b.createdAt - a.createdAt || b._id.localeCompare(a._id)); return result; },
            lean: async () => clone(many ? matching : matching[0] ?? null),
        };
        return result;
    }
    t.mock.method(FocusSession, 'findOne', (query: any) => queryResult(query) as any);
    t.mock.method(FocusSession, 'find', (query: any) => queryResult(query, true) as any);
    t.mock.method(FocusSession, 'exists', async (query: any) => rows.some(row => matches(row, query)) ? { _id: 'exists' } : null as any);
    t.mock.method(FocusSession, 'init', async () => FocusSession);
    t.mock.method(FocusSession, 'create', async (input: any) => {
        if (rows.some(row => row.owner === input.owner && (row.active || row.startOperationId === input.startOperationId))) {
            throw Object.assign(new Error('duplicate'), { code: 11000 });
        }
        const row = { ...input, _id: String(++counter).padStart(24, '0'), operationIds: [], createdAt: new Date(), endedAt: null };
        rows.push(row);
        return clone(row);
    });
    t.mock.method(FocusSession, 'updateOne', async (query: any, update: any) => {
        const row = rows.find(row => matches(row, query));
        if (!row) return { modifiedCount: 0 } as any;
        Object.assign(row, clone(update.$set));
        row.version += update.$inc?.version ?? 0;
        if (update.$push?.operationIds) row.operationIds.push(update.$push.operationIds);
        return { modifiedCount: 1 } as any;
    });
    t.mock.method(User, 'findById', (owner: string) => {
        const user = { habiticaUserId: owner, habiticaApiKey: 'test-key', habiticaPreferences: { pomodoro: { workMinutes: 25, breakMinutes: 5 } } };
        return Object.assign(Promise.resolve(user), { lean: async () => user }) as any;
    });
    t.mock.method(globalThis, 'fetch', async (_url: any, options?: RequestInit) => {
        assert.ok(!String(_url).includes('/score/'));
        const owner = (options?.headers as Record<string, string>)['x-api-user'];
        return new Response(JSON.stringify({ success: true, data: { id: taskId, type: 'todo', userId: owner, text: 'Migawka zadania', completed: false } }));
    });
    return rows;
}
function start(owner: string, n = 1) { return startFocus(owner, { taskId, taskType: 'todo', phase: 'work', operationId: op(n) }); }

test('active-session index has a distinct name from the legacy non-unique owner_1 index', () => {
    const activeIndex = FocusSession.schema.indexes().find(([, options]) => options.partialFilterExpression?.active === true);
    assert.ok(activeIndex);
    assert.deepEqual(activeIndex[0], { owner: 1 });
    assert.equal(activeIndex[1].unique, true);
    assert.equal(activeIndex[1].name, 'one_active_focus_per_owner');
});

test('concurrent starts and repeated operations create only one phase; another account is isolated', async t => {
    const rows = repository(t);
    const results = await Promise.allSettled([start('owner', 1), start('owner', 2)]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].active, true);
    const accepted = rows[0].startOperationId;
    await startFocus('owner', { taskId, taskType: 'todo', phase: 'work', operationId: accepted });
    assert.equal(rows.length, 1);
    await start('another', 1);
    assert.equal(rows.length, 2);
    assert.notEqual((await focusState('another')).session!.id, (await focusState('owner')).session!.id);
});

test('pause/resume/early finish use confirmed versions, exclude pauses and cannot double-save', async t => {
    const rows = repository(t);
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-18T10:00:00Z') });
    const initial = (await start('owner')).session!;
    t.mock.timers.tick(30_000);
    await changeFocus('owner', initial.id, { action: 'pause', version: 0, operationId: op(2) });
    t.mock.timers.tick(600_000);
    assert.equal(rows[0].elapsedMs, 30_000);
    await assert.rejects(changeFocus('owner', initial.id, { action: 'resume', version: 0, operationId: op(3) }), FocusConflict);
    await changeFocus('owner', initial.id, { action: 'resume', version: 1, operationId: op(3) });
    t.mock.timers.tick(30_000);
    const finish = { action: 'finish' as const, version: 2, operationId: op(4) };
    await Promise.all([changeFocus('owner', initial.id, finish), changeFocus('owner', initial.id, finish)]);
    await changeFocus('owner', initial.id, finish);
    assert.equal(rows[0].elapsedMs, 60_000);
    assert.equal(rows[0].segments.length, 2);
    assert.equal((await focusSummary('owner', '2026-10-18')).minutes, 1);
    await assert.rejects(changeFocus('another', initial.id, finish), FocusNotFound);
});

test('summary reconciles an expired phase once; breaks, cancellation and running work do not count', async t => {
    const rows = repository(t);
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-18T10:00:00Z') });
    const initial = (await start('owner')).session!;
    assert.equal((await focusSummary('owner', '2026-10-18')).seconds, 0);
    t.mock.timers.tick(4 * 3600_000);
    assert.equal((await focusSummary('owner', '2026-10-18')).minutes, 25);
    assert.equal((await focusSummary('owner', '2026-10-18')).minutes, 25);
    assert.equal(rows[0].endedAt.toISOString(), '2026-10-18T10:25:00.000Z');
    await startFocus('owner', { taskId, taskType: 'todo', phase: 'break', previousSessionId: initial.id, operationId: op(2) });
    t.mock.timers.tick(5 * 60_000);
    assert.equal((await focusSummary('owner', '2026-10-18')).minutes, 25);
    const next = (await start('owner', 3)).session!;
    t.mock.timers.tick(60_000);
    await changeFocus('owner', next.id, { action: 'cancel', version: 0, operationId: op(4) });
    assert.equal((await focusSummary('owner', '2026-10-18')).minutes, 25);
    assert.equal((await focusSummary('another', '2026-10-18')).minutes, 0);
});

test('saved snapshot survives task removal and work is split over Warsaw midnight', async t => {
    repository(t);
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-18T21:50:00Z') });
    const initial = (await start('owner')).session!;
    t.mock.timers.tick(20 * 60_000);
    await changeFocus('owner', initial.id, { action: 'finish', version: 0, operationId: op(2) });
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 404 }));
    for (const day of ['2026-10-18', '2026-10-19']) {
        const summary = await focusSummary('owner', day);
        assert.equal(summary.minutes, 10);
        assert.equal(summary.sessions[0].taskName, 'Migawka zadania');
    }
    assert.equal(fetchMock.mock.callCount(), 0);
    await assert.rejects(start('owner', 3));
});
