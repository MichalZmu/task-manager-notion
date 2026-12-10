import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Routine } from '../models/Routine.js';
import { RoutineExecution } from '../models/RoutineExecution.js';
import { User } from '../models/User.js';
import { query, response } from '../testing/unit-fixtures.js';
import { routinesRouter } from './routines.routes.js';

const owner = '507f1f77bcf86cd799439011';
const account = 'e98ef1ab-8f68-4d30-83c5-a0c325a6f843';
const habitId = 'd105e108-11f5-4e40-9934-b8d4f9001254';
const routineId = '507f191e810c19729de860ea';
function invoke(method: string, path: string, values: any = {}) {
    const route = routinesRouter.stack.find((layer: any) => layer.route?.path === path && layer.route.methods[method])!.route!;
    const req = { user: { userId: owner }, params: { routineId }, query: {}, body: {}, ...values };
    const res = response();
    return Promise.resolve(route.stack.at(-1)!.handle(req, res, () => {})).then(() => res);
}
const userQuery = (accountId: string | null = account, key: string | null = 'key') => query({ habiticaUserId: accountId, habiticaApiKey: key });
const upstream = async (url: any) => String(url).endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')
    ? Response.json({ success: true, data: { preferences: {} } })
    : Response.json({ success: true, data: [{ id: habitId, text: 'Walk', type: 'habit', userId: account, up: true }] });

test('routine order route validates the body and persists only the authenticated account order', async t => {
    t.mock.method(User, 'exists', async () => true);
    t.mock.method(User, 'findById', () => userQuery());
    t.mock.method(Routine, 'find', () => query([{ _id: routineId }]));
    const update = t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));
    const body = { habiticaUserId: account, routineIds: [routineId] };
    const result = await invoke('put', '/order', { body });
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body, { routineIds: [routineId] });
    assert.equal(result.headers['Cache-Control'], 'no-store');
    for (const routineIds of [[routineId, routineId], ['bad-id'], [1]]) {
        assert.equal((await invoke('put', '/order', { body: { ...body, routineIds } })).statusCode, 400);
    }
    assert.equal((await invoke('put', '/order', { body: { ...body, routineIds: [] } })).statusCode, 409);
    assert.equal((await invoke('put', '/order', { user: undefined, body })).statusCode, 401);
    assert.equal(update.mock.callCount(), 1);
});

test('routines router handles authenticated read and CRUD with no-store responses', async t => {
    t.mock.method(User, 'findById', () => userQuery());
    t.mock.method(User, 'exists', async () => true);
    t.mock.method(globalThis, 'fetch', upstream);
    t.mock.method(Routine, 'find', () => ({ sort: () => ({ lean: async () => [] }) } as any));
    t.mock.method(RoutineExecution, 'find', () => ({ lean: async () => [] } as any));
    t.mock.method(Routine, 'create', async (input: any) => ({ ...input, _id: routineId }));
    t.mock.method(Routine, 'findOne', () => ({ lean: async () => ({ _id: routineId, name: 'Old', habitIds: [] }) } as any));
    t.mock.method(Routine, 'findOneAndUpdate', async (_filter: any, update: any) => ({ _id: routineId, ...update.$set }));
    t.mock.method(Routine, 'findOneAndDelete', async () => ({ _id: routineId }));
    const read = await invoke('get', '/');
    assert.equal(read.statusCode, 200);
    assert.equal(read.headers['Cache-Control'], 'no-store');
    const body = { habiticaUserId: account, name: 'Morning', habitIds: [habitId] };
    assert.equal((await invoke('post', '/', { body })).statusCode, 200);
    assert.equal((await invoke('put', '/:routineId', { body })).statusCode, 200);
    assert.deepEqual((await invoke('delete', '/:routineId', { body: { habiticaUserId: account } })).body, { deleted: true });
    assert.equal((await invoke('get', '/', { user: undefined })).statusCode, 401);
});

test('routines router maps validation, missing integration, missing records, upstream and storage errors', async t => {
    const findUser = t.mock.method(User, 'findById', () => userQuery());
    t.mock.method(User, 'exists', async () => true);
    const fetchMock = t.mock.method(globalThis, 'fetch', upstream);
    t.mock.method(Routine, 'find', () => ({ sort: () => ({ lean: async () => [] }) } as any));
    t.mock.method(RoutineExecution, 'find', () => ({ lean: async () => [] } as any));
    t.mock.method(Routine, 'findOne', () => ({ lean: async () => null } as any));
    t.mock.method(Routine, 'findOneAndDelete', async () => null);
    assert.equal((await invoke('post', '/', { body: { name: '', habiticaUserId: account, habitIds: [] } })).statusCode, 400);
    assert.equal((await invoke('put', '/:routineId', { params: { routineId: 'bad' }, body: {} })).statusCode, 400);
    assert.equal((await invoke('delete', '/:routineId', { body: {} })).statusCode, 400);
    assert.equal((await invoke('put', '/:routineId', { body: { habiticaUserId: account, name: 'x', habitIds: [] } })).statusCode, 404);
    assert.equal((await invoke('delete', '/:routineId', { body: { habiticaUserId: account } })).statusCode, 404);
    findUser.mock.mockImplementation(() => userQuery(null, null));
    const missing = await invoke('post', '/', { body: { habiticaUserId: account, name: 'x', habitIds: [] } });
    assert.equal(missing.statusCode, 409, JSON.stringify(missing.body));
    findUser.mock.mockImplementation(() => userQuery());
    fetchMock.mock.mockImplementation(async () => Response.json({ success: true, data: {} }));
    assert.equal((await invoke('get', '/')).statusCode, 502);
    findUser.mock.mockImplementation(() => { throw new Error('database down'); });
    assert.equal((await invoke('get', '/')).statusCode, 500);
    const accountB = 'b98ef1ab-8f68-4d30-83c5-a0c325a6f843';
    let calls = 0;
    findUser.mock.mockImplementation(() => userQuery(calls++ === 1 || calls === 3 ? accountB : account));
    fetchMock.mock.mockImplementation(async (url: any) => String(url).endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')
        ? Response.json({ success: true, data: { preferences: {} } }) : Response.json({ success: true, data: [] }));
    t.mock.method(Routine, 'find', () => ({ sort: () => ({ lean: async () => [] }) } as any));
    assert.equal((await invoke('get', '/')).body.code, 'CONTEXT_CHANGED');
});

test('completion route validates the habit UUID and maps a stale server day without scoring', async t => {
    t.mock.method(RoutineExecution, 'createIndexes', async () => []);
    t.mock.method(User, 'findById', () => userQuery());
    t.mock.method(globalThis, 'fetch', upstream);
    const invalidHabit = await invoke('post', '/habits/:habitId/complete', { params: { habitId: 'bad' }, body: {} });
    assert.equal(invalidHabit.statusCode, 400);
    const stale = await invoke('post', '/habits/:habitId/complete', {
        params: { habitId }, body: { habiticaUserId: account, dayId: '2020-01-01T00:00:00.000Z', operationId: 'a8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a' },
    });
    assert.equal(stale.statusCode, 409);
    assert.equal(stale.body.code, 'CONTEXT_CHANGED');
    assert.equal(stale.headers['Cache-Control'], 'no-store');
});

test('completion route gives distinct ineligible and operation conflict responses', async t => {
    t.mock.method(RoutineExecution, 'createIndexes', async () => []);
    t.mock.method(User, 'findById', () => userQuery());
    t.mock.method(globalThis, 'fetch', upstream);
    const dayId = new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString();
    const body = { habiticaUserId: account, dayId, operationId: 'a8a8c11b-5f5a-4a9f-a3dc-a8cdcbec0c4a' };
    t.mock.method(Routine, 'exists', async () => false);
    const ineligible = await invoke('post', '/habits/:habitId/complete', { params: { habitId }, body });
    assert.equal(ineligible.statusCode, 409); assert.equal(ineligible.body.code, 'HABIT_INELIGIBLE');
    t.mock.method(Routine, 'exists', async () => true);
    t.mock.method(RoutineExecution, 'findOne', () => ({ lean: async () => null }) as any);
    t.mock.method(RoutineExecution, 'create', async () => { throw { code: 11000 }; });
    const conflict = await invoke('post', '/habits/:habitId/complete', { params: { habitId }, body });
    assert.equal(conflict.statusCode, 409); assert.equal(conflict.body.code, 'OPERATION_CONFLICT');
});
