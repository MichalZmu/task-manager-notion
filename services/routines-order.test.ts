import assert from 'node:assert/strict';
import { test } from 'node:test';
import { User } from '../models/User.js';
import { Routine } from '../models/Routine.js';
import { RoutineExecution } from '../models/RoutineExecution.js';
import { query } from '../testing/unit-fixtures.js';
import { routineOrderSchema } from './routines-contract.js';
import { getRoutines, reorderRoutines, RoutineNotFoundError } from './routines.js';
import { RoutinesContextChangedError, RoutinesIntegrationMissingError } from './routines-habitica.js';

const owner = '507f1f77bcf86cd799439011';
const account = 'e98ef1ab-8f68-4d30-83c5-a0c325a6f843';
const ids = ['507f191e810c19729de860ea', '507f191e810c19729de860eb', '507f191e810c19729de860ec', '507f191e810c19729de860ed'];
const user = { habiticaUserId: account, habiticaApiKey: 'key' };

test('routine order validates complete unique Mongo ids and normalizes their case', () => {
    assert.deepEqual(routineOrderSchema.parse({ habiticaUserId: account, routineIds: [ids[0]!.toUpperCase()] }).routineIds, [ids[0]]);
    for (const routineIds of [[ids[0], ids[0]], [ids[0], ids[0]!.toUpperCase()], ['invalid'], [1]]) {
        assert.equal(routineOrderSchema.safeParse({ habiticaUserId: account, routineIds }).success, false);
    }
    assert.equal(routineOrderSchema.safeParse({ habiticaUserId: 'other', routineIds: [] }).success, false);
});

test('reordering saves one account-scoped atomic order and rejects stale or foreign lists', async t => {
    t.mock.method(User, 'exists', async () => true);
    t.mock.method(User, 'findById', () => query(user));
    const records = ids.slice(0, 2).map(_id => ({ _id }));
    const find = t.mock.method(Routine, 'find', () => query(records));
    const update = t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));
    const input = { habiticaUserId: account, routineIds: [ids[1]!, ids[0]!] };
    assert.deepEqual(await reorderRoutines(owner, input), { routineIds: input.routineIds });
    assert.deepEqual(find.mock.calls[0]!.arguments[0], { owner, habiticaUserId: account });
    assert.deepEqual(update.mock.calls[0]!.arguments, [
        { _id: owner, habiticaUserId: account },
        { $set: { [`routineOrders.${account}`]: input.routineIds } }, { runValidators: true },
    ]);
    for (const routineIds of [[], [ids[0]!], [ids[0]!, ids[2]!]]) {
        await assert.rejects(reorderRoutines(owner, { ...input, routineIds }), RoutinesContextChangedError);
    }
    assert.equal(update.mock.callCount(), 1);
    t.mock.method(User, 'updateOne', async () => ({ matchedCount: 0 }));
    await assert.rejects(reorderRoutines(owner, input), RoutinesContextChangedError);
    t.mock.method(User, 'findById', () => query({ ...user, habiticaUserId: 'other' }));
    await assert.rejects(reorderRoutines(owner, input), RoutinesIntegrationMissingError);
    t.mock.method(User, 'exists', async () => false);
    await assert.rejects(reorderRoutines(owner, input), RoutineNotFoundError);
});

test('reads restore account-specific order, ignore deleted ids and append new routines in creation order', async t => {
    const routineOrders = new Map([[account, [ids[1]!, ids[0]!, 'deleted']]]);
    t.mock.method(User, 'findById', () => query({ ...user, routineOrders }));
    const records = ids.map(_id => ({ _id, name: _id, habitIds: [] }));
    t.mock.method(Routine, 'find', () => query(records));
    t.mock.method(RoutineExecution, 'find', () => query([]));
    t.mock.method(globalThis, 'fetch', async (url: any) => String(url).endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')
        ? Response.json({ success: true, data: { preferences: {} } })
        : Response.json({ success: true, data: [] }));
    assert.deepEqual((await getRoutines(owner)).routines.map(item => item.id), [ids[1], ids[0], ids[2], ids[3]]);
    routineOrders.clear();
    records.sort((a, b) => ids.indexOf(a._id) - ids.indexOf(b._id));
    assert.deepEqual((await getRoutines(owner)).routines.map(item => item.id), ids);
});
