import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Routine } from '../models/Routine.js';
import { RoutineExecution } from '../models/RoutineExecution.js';
import { User } from '../models/User.js';
import { completeRoutineHabit, createRoutine, deleteRoutine, getRoutines, RoutineCompletionConflictError, RoutineNotFoundError, updateRoutine } from './routines.js';
import { RoutineHabitIneligibleError, RoutinesContextChangedError } from './routines-habitica.js';
import { RoutinesIntegrationMissingError, RoutinesUpstreamError } from './routines-habitica.js';

const owner = '507f1f77bcf86cd799439011';
const account = 'e98ef1ab-8f68-4d30-83c5-a0c325a6f843';
const id = 'd105e108-11f5-4e40-9934-b8d4f9001254';
const routineId = '507f191e810c19729de860ea';
const record = { _id: routineId, name: 'Morning', habitIds: [id], createdAt: new Date() };
const user = { habiticaUserId: account, habiticaApiKey: 'key' };
function upstream(habits: unknown[] = [{ id, text: 'Walk', type: 'habit', userId: account, up: true }]) {
    return async (url: any) => String(url).endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')
        ? Response.json({ success: true, data: { preferences: { dayStart: 0, timezoneOffset: 0 } } })
        : Response.json({ success: true, data: habits });
}
function thenable(value: any) {
    return { select: () => Promise.resolve(value), then: (resolve: (v: any) => unknown) => Promise.resolve(value).then(resolve) };
}
function mockRoutineIndexes(t: any): void { t.mock.method(RoutineExecution, 'createIndexes', async () => []); }

test('routine reads are scoped by owner and account and retain unavailable assignment slots', async t => {
    t.mock.method(User, 'findById', () => thenable(user));
    t.mock.method(User, 'exists', async () => true);
    t.mock.method(globalThis, 'fetch', upstream());
    t.mock.method(Routine, 'find', () => ({ sort: () => ({ lean: async () => [record] }) } as any));
    t.mock.method(RoutineExecution, 'find', () => ({ lean: async () => [] } as any));
    const result = await getRoutines(owner, new Date('2026-06-01T12:00:00Z'));
    assert.deepEqual(result.routines, [{ id: routineId, name: 'Morning', habitIds: [id] }]);
    assert.equal(result.habits[0]?.available, true);
    t.mock.method(Routine, 'find', () => ({ sort: () => ({ lean: async () => [{ ...record, habitIds: [id, 'deleted-id'] }] }) } as any));
    const withMissing = await getRoutines(owner);
    assert.deepEqual(withMissing.habits[1], { id: 'deleted-id', text: 'Niedostępny nawyk', available: false, state: 'open' });
    t.mock.method(RoutineExecution, 'find', () => ({ lean: async () => [{ _id: 'execution', habitId: id, state: 'uncertain' }] } as any));
    assert.equal((await getRoutines(owner)).habits[0]?.state, 'uncertain');
    t.mock.method(globalThis, 'fetch', upstream([{ id, text: 'Walk', type: 'habit', userId: account, up: true, history: [{ date: Date.now(), scoredUp: 1 }] }]));
    let synchronized = false;
    t.mock.method(RoutineExecution, 'updateOne', async () => { synchronized = true; return {}; });
    t.mock.method(RoutineExecution, 'find', () => ({ lean: async () => [{ _id: 'execution', habitId: id, state: 'pending' }] } as any));
    assert.equal((await getRoutines(owner)).habits[0]?.state, 'done');
    assert.equal(synchronized, true);
    t.mock.method(User, 'findById', () => thenable({}));
    assert.deepEqual(await getRoutines(owner), { integration: { configured: false, state: 'missing' }, day: null, routines: [], habits: [] });
    t.mock.method(User, 'findById', () => thenable(null));
    await assert.rejects(getRoutines(owner), RoutineNotFoundError);
});

test('routine read follows the captured integration account and rejects a switch during storage read', async t => {
    const accountB = 'b98ef1ab-8f68-4d30-83c5-a0c325a6f843';
    const reads = [user, { habiticaUserId: accountB, habiticaApiKey: 'key-b' }, { habiticaUserId: accountB, habiticaApiKey: 'key-b' }, { habiticaUserId: accountB }];
    let readIndex = 0;
    t.mock.method(User, 'findById', () => thenable(reads[readIndex++]));
    const queried: any[] = [];
    t.mock.method(Routine, 'find', (filter: any) => {
        queried.push(filter);
        return { sort: () => ({ lean: async () => [] }) } as any;
    });
    t.mock.method(RoutineExecution, 'find', () => ({ lean: async () => [] } as any));
    t.mock.method(globalThis, 'fetch', async (url: any, init: RequestInit) => {
        assert.equal((init.headers as any)['x-api-user'], accountB);
        return String(url).endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')
            ? Response.json({ success: true, data: { preferences: {} } }) : Response.json({ success: true, data: [] });
    });
    const result = await getRoutines(owner);
    assert.equal(result.integration.habiticaUserId, accountB);
    assert.deepEqual(queried, [{ owner, habiticaUserId: accountB }]);

    readIndex = 0;
    reads[3] = user;
    await assert.rejects(getRoutines(owner), RoutinesContextChangedError);
});

test('routine create validates account and additions before persistence', async t => {
    t.mock.method(User, 'exists', async () => true);
    t.mock.method(User, 'findById', () => thenable(user));
    t.mock.method(globalThis, 'fetch', upstream());
    t.mock.method(Routine, 'create', async (input: any) => ({ ...input, _id: routineId, habitIds: input.habitIds }));
    assert.deepEqual(await createRoutine(owner, { habiticaUserId: account, name: 'Morning', habitIds: [id] }), {
        routine: { id: routineId, name: 'Morning', habitIds: [id] },
    });
    t.mock.method(User, 'findById', () => thenable({ habiticaUserId: 'another', habiticaApiKey: 'other' }));
    await assert.rejects(createRoutine(owner, { habiticaUserId: account, name: 'Morning', habitIds: [id] }), RoutinesIntegrationMissingError);
    t.mock.method(User, 'findById', () => thenable(user));
    t.mock.method(globalThis, 'fetch', upstream([]));
    await assert.rejects(createRoutine(owner, { habiticaUserId: account, name: 'Morning', habitIds: [id] }), RoutinesUpstreamError);
    t.mock.method(User, 'exists', async () => false);
    await assert.rejects(createRoutine(owner, { habiticaUserId: account, name: 'Morning', habitIds: [] }), RoutineNotFoundError);
});

test('routine updates preserve unavailable existing ids but validate additions and conditional account scope', async t => {
    t.mock.method(User, 'exists', async () => true);
    t.mock.method(User, 'findById', () => thenable(user));
    t.mock.method(globalThis, 'fetch', upstream());
    t.mock.method(Routine, 'findOne', () => ({ lean: async () => ({ ...record, habitIds: [id, 'deleted-id'] }) } as any));
    t.mock.method(Routine, 'findOneAndUpdate', async (_filter: any, update: any) => ({ _id: routineId, ...update.$set }));
    assert.deepEqual(await updateRoutine(owner, routineId, { habiticaUserId: account, name: 'Changed', habitIds: ['deleted-id', id] }), {
        routine: { id: routineId, name: 'Changed', habitIds: ['deleted-id', id] },
    });
    t.mock.method(Routine, 'findOne', () => ({ lean: async () => null } as any));
    await assert.rejects(updateRoutine(owner, routineId, { habiticaUserId: account, name: 'Changed', habitIds: [] }), RoutineNotFoundError);
    t.mock.method(Routine, 'findOne', () => ({ lean: async () => record } as any));
    t.mock.method(globalThis, 'fetch', upstream([]));
    await assert.rejects(updateRoutine(owner, routineId, { habiticaUserId: account, name: 'Changed', habitIds: ['new-id'] }), RoutinesUpstreamError);
    t.mock.method(Routine, 'findOneAndUpdate', async () => null);
    await assert.rejects(updateRoutine(owner, routineId, { habiticaUserId: account, name: 'Changed', habitIds: [id] }), RoutineNotFoundError);
});

test('routine deletion only removes a matching owner and Habitica account record', async t => {
    t.mock.method(User, 'exists', async () => true);
    t.mock.method(User, 'findById', () => thenable(user));
    t.mock.method(Routine, 'findOneAndDelete', async () => record);
    assert.deepEqual(await deleteRoutine(owner, routineId, account), { deleted: true });
    t.mock.method(Routine, 'findOneAndDelete', async () => null);
    await assert.rejects(deleteRoutine(owner, routineId, account), RoutineNotFoundError);
    t.mock.method(User, 'findById', () => thenable({}));
    await assert.rejects(deleteRoutine(owner, routineId, account), RoutinesIntegrationMissingError);
    t.mock.method(User, 'exists', async () => false);
    await assert.rejects(deleteRoutine(owner, routineId, account), RoutineNotFoundError);
});

test('completion claims a unique day, confirms history, and returns persisted state to later operations', async t => {
    mockRoutineIndexes(t);
    const dayId = new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString();
    const operationId = 'a8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a';
    const lock = { _id: 'lock-id', owner, habiticaUserId: account, habitId: id, dayId, operationIds: [operationId], state: 'pending' };
    let storedHistory: unknown[] = [];
    let storedState = 'pending';
    t.mock.method(User, 'findById', () => thenable(user));
    t.mock.method(Routine, 'exists', async () => true);
    t.mock.method(RoutineExecution, 'findOne', (() => {
        let count = 0;
        return () => ({ lean: async () => count++ === 0 ? null : { ...lock, state: storedState } });
    })());
    t.mock.method(RoutineExecution, 'create', async () => lock);
    t.mock.method(RoutineExecution, 'updateOne', async (_filter: any, update: any) => { if (update.$set?.state) storedState = update.$set.state; return {}; });
    t.mock.method(globalThis, 'fetch', async (url: any, _init: RequestInit = {}) => {
        const path = String(url);
        if (path.endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')) return Response.json({ success: true, data: { preferences: {} } });
        if (path.endsWith('/score/up')) { storedHistory = [{ date: Date.now(), scoredUp: 1 }]; return Response.json({ success: true, data: {} }); }
        return Response.json({ success: true, data: [{ id, text: 'Walk', type: 'habit', userId: account, up: true, history: storedHistory }] });
    });
    const result = await completeRoutineHabit(owner, id, { habiticaUserId: account, dayId, operationId });
    assert.equal(result.habit.state, 'done');
    assert.equal(result.day.id, dayId);
    const replay = await completeRoutineHabit(owner, id, { habiticaUserId: account, dayId, operationId: 'b8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a' });
    assert.ok(['done', 'uncertain'].includes(replay.habit.state));
    t.mock.method(RoutineExecution, 'findOne', () => ({ lean: async () => ({ ...lock, operationIds: ['other-op'] }) } as any));
    t.mock.method(RoutineExecution, 'updateOne', async () => { throw { code: 11000 }; });
    await assert.rejects(completeRoutineHabit(owner, id, { habiticaUserId: account, dayId, operationId: 'c8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a' }), RoutineCompletionConflictError);
    t.mock.method(RoutineExecution, 'updateOne', async () => { throw new Error('storage failed'); });
    await assert.rejects(completeRoutineHabit(owner, id, { habiticaUserId: account, dayId, operationId: 'd8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a' }), /storage failed/);
    t.mock.method(RoutineExecution, 'findOne', () => ({ lean: async () => null } as any));
    t.mock.method(RoutineExecution, 'create', async () => lock);
    t.mock.method(RoutineExecution, 'updateOne', async () => ({}));
    const missingReceipt = await completeRoutineHabit(owner, id, { habiticaUserId: account, dayId, operationId: 'e8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a' });
    assert.equal(missingReceipt.habit.state, 'uncertain');
});

test('completion rejects stale or unassigned habits and safely releases a claim when assignment changes before scoring', async t => {
    mockRoutineIndexes(t);
    const dayId = new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString();
    t.mock.method(User, 'findById', () => thenable(user));
    t.mock.method(globalThis, 'fetch', upstream());
    t.mock.method(Routine, 'exists', async () => false);
    await assert.rejects(completeRoutineHabit(owner, id, { habiticaUserId: account, dayId, operationId: 'a8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a' }), RoutineHabitIneligibleError);
    await assert.rejects(completeRoutineHabit(owner, id, { habiticaUserId: account, dayId: 'old-day', operationId: 'b8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a' }), RoutinesContextChangedError);
    t.mock.method(globalThis, 'fetch', upstream([]));
    t.mock.method(Routine, 'exists', async () => true);
    await assert.rejects(completeRoutineHabit(owner, id, { habiticaUserId: account, dayId, operationId: 'd8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a' }), RoutineHabitIneligibleError);
    t.mock.method(globalThis, 'fetch', upstream());
    t.mock.method(Routine, 'exists', (() => { let calls = 0; return async () => ++calls === 1; })());
    t.mock.method(RoutineExecution, 'findOne', () => ({ lean: async () => null } as any));
    t.mock.method(RoutineExecution, 'create', async () => ({ _id: 'claim', operationIds: ['c8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a'], state: 'pending' }));
    t.mock.method(RoutineExecution, 'deleteOne', async () => ({}));
    await assert.rejects(completeRoutineHabit(owner, id, { habiticaUserId: account, dayId, operationId: 'c8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a' }), RoutineHabitIneligibleError);
});

test('completion releases its durable claim when preflight crosses Habitica day boundary', async t => {
    mockRoutineIndexes(t);
    const beforeBoundary = new Date('2026-06-01T23:59:59.000Z');
    const afterBoundary = new Date('2026-06-02T00:00:01.000Z');
    const dayId = '2026-06-01T00:00:00.000Z';
    const operationId = 'f8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a';
    const lock = { _id: 'claim', operationIds: [operationId], state: 'pending' };
    let released = false;
    let scores = 0;
    t.mock.method(User, 'findById', () => thenable(user));
    t.mock.method(Routine, 'exists', async () => true);
    t.mock.method(RoutineExecution, 'findOne', () => ({ lean: async () => null } as any));
    t.mock.method(RoutineExecution, 'create', async () => lock);
    t.mock.method(RoutineExecution, 'deleteOne', async () => { released = true; return {}; });
    t.mock.method(globalThis, 'fetch', async (url: any) => {
        const path = String(url);
        if (path.endsWith('/score/up')) { scores++; return Response.json({ success: true }); }
        if (path.endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')) return Response.json({ success: true, data: { preferences: {} } });
        return Response.json({ success: true, data: [{ id, text: 'Walk', type: 'habit', userId: account, up: true, history: [] }] });
    });
    await assert.rejects(
        completeRoutineHabit(owner, id, { habiticaUserId: account, dayId, operationId }, beforeBoundary, () => afterBoundary),
        RoutinesContextChangedError,
    );
    assert.equal(scores, 0);
    assert.equal(released, true);
});

test('completion reuses durable locks, handles racing unique inserts, and reports operation ID collisions', async t => {
    mockRoutineIndexes(t);
    const dayId = new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString();
    const operationId = 'a8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a';
    t.mock.method(User, 'findById', () => thenable(user));
    t.mock.method(globalThis, 'fetch', upstream());
    t.mock.method(Routine, 'exists', async () => true);
    const lock = { _id: 'lock', operationIds: ['different-op'], state: 'pending' };
    let calls = 0;
    t.mock.method(RoutineExecution, 'findOne', () => ({ lean: async () => { const call = calls++; return call === 0 ? null : call === 1 ? lock : null; } } as any));
    t.mock.method(RoutineExecution, 'create', async () => { throw { code: 11000 }; });
    t.mock.method(RoutineExecution, 'updateOne', async () => ({}));
    const result = await completeRoutineHabit(owner, id, { habiticaUserId: account, dayId, operationId });
    assert.equal(result.habit.state, 'pending');
    t.mock.method(RoutineExecution, 'findOne', () => ({ lean: async () => null } as any));
    await assert.rejects(completeRoutineHabit(owner, id, { habiticaUserId: account, dayId, operationId }), RoutineCompletionConflictError);
    t.mock.method(RoutineExecution, 'findOne', () => ({ lean: async () => null } as any));
    t.mock.method(RoutineExecution, 'create', async () => null);
    await assert.rejects(completeRoutineHabit(owner, id, { habiticaUserId: account, dayId, operationId: 'c8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a' }), RoutineCompletionConflictError);
    t.mock.method(RoutineExecution, 'create', async () => { throw new Error('claim failed'); });
    await assert.rejects(completeRoutineHabit(owner, id, { habiticaUserId: account, dayId, operationId: 'd8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a' }), /claim failed/);
});
