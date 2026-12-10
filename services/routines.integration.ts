import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { User } from '../models/User.js';
import { Routine } from '../models/Routine.js';
import { RoutineExecution } from '../models/RoutineExecution.js';
import { routinesRouter } from '../routes/routines.routes.js';

test('routines API persists scoped CRUD and isolates app owners and Habitica accounts', async t => {
    process.env.JWT_SECRET = 'routine-integration-test';
    const mongo = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1' } });
    t.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
    await mongoose.connect(mongo.getUri());
    await Promise.all([Routine.init(), RoutineExecution.init()]);
    const [owner, other] = await User.create([
        { email: 'routine@example.test', password: 'hash', habiticaUserId: randomUUID(), habiticaApiKey: 'account-a-key' },
        { email: 'other-routine@example.test', password: 'hash', habiticaUserId: randomUUID(), habiticaApiKey: 'account-c-key' },
    ]);
    const accountA = owner.habiticaUserId!;
    const accountC = other.habiticaUserId!;
    const firstHabit = randomUUID();
    const secondHabit = randomUUID();
    const anotherPositiveHabit = randomUUID();
    const nativeFetch = globalThis.fetch;
    let catalogueFailure = false;
    let habitMissing = false;
    let loseScoreResponse = false;
    let scoreUpCount = 0;
    let scoreDownCount = 0;
    const scored = new Map<string, number>();
    const seenUsers: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, init?: RequestInit) => {
        const remote = String(url);
        const headers = init?.headers as Record<string, string>;
        seenUsers.push(headers['x-api-user']!);
        assert.equal(headers['x-api-key'], headers['x-api-user'] === accountA ? 'account-a-key' : headers['x-api-user'] === accountC ? 'account-c-key' : 'account-b-key');
        if (remote.endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')) return Response.json({ success: true, data: { preferences: { dayStart: 0, timezoneOffset: 0 } } });
        if (remote.endsWith('/score/up')) {
            assert.equal(init?.method, 'POST'); scoreUpCount++; scored.set(remote.split('/tasks/')[1]!.split('/score')[0]!, Date.now());
            if (loseScoreResponse) { loseScoreResponse = false; return new Response('{}', { status: 502 }); }
            return Response.json({ success: true, data: {} });
        }
        if (remote.endsWith('/score/down')) { scoreDownCount++; return Response.json({ success: true, data: {} }); }
        if (catalogueFailure) return new Response('{}', { status: 503 });
        const selectedAccount = headers['x-api-user'];
        const data = [
            ...(!habitMissing ? [{ id: firstHabit, text: `Habit ${selectedAccount}`, type: 'habit', userId: selectedAccount, up: true, group: { assignedUsers: [], completedBy: {} }, history: scored.has(firstHabit) ? [{ date: scored.get(firstHabit)!, scoredUp: 1 }] : [] }] : []),
            { id: secondHabit, text: 'Negative', type: 'habit', userId: selectedAccount, up: false, history: [] },
            { id: anotherPositiveHabit, text: 'Another habit', type: 'habit', userId: selectedAccount, up: true, group: {}, history: scored.has(anotherPositiveHabit) ? [{ date: scored.get(anotherPositiveHabit)!, scoredUp: 1 }] : [] },
            { id: randomUUID(), text: 'Group', type: 'habit', userId: selectedAccount, up: true, group: { id: 'group' }, history: [] },
        ];
        return Response.json({ success: true, data });
    });
    const app = express();
    app.use(express.json());
    app.use('/api/routines', routinesRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
    const address = server.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${address.port}/api/routines`;
    async function call(method: string, path = '', body?: unknown, accountOwner: typeof owner | null = owner) {
        const response = await nativeFetch(base + path, { method, headers: {
            'Content-Type': 'application/json', ...(accountOwner ? { Authorization: `Bearer ${jwt.sign({ userId: String(accountOwner._id) }, process.env.JWT_SECRET!)}` } : {}),
        }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
        return { status: response.status, body: await response.json() as any };
    }
    assert.equal((await call('GET', '', undefined, null)).status, 401);
    const payload = (habiticaUserId: string, name: string, habitIds: string[]) => ({ habiticaUserId, name, habitIds });
    const empty = await call('POST', '', payload(accountA, 'Empty routine', []));
    assert.equal(empty.status, 200);
    const emptyView = await call('GET');
    assert.deepEqual(emptyView.body.routines, [{ id: empty.body.routine.id, name: 'Empty routine', habitIds: [] }]);
    assert.deepEqual(emptyView.body.habits.map((habit: any) => habit.id), [firstHabit, anotherPositiveHabit], 'an empty routine must still offer personal Habitica habits with default group metadata');
    assert.equal((await call('PUT', `/${empty.body.routine.id}`, payload(accountA, 'Empty routine', [firstHabit, anotherPositiveHabit]))).status, 200);
    assert.deepEqual((await call('GET')).body.routines[0].habitIds, [firstHabit, anotherPositiveHabit]);
    assert.equal((await call('DELETE', `/${empty.body.routine.id}`, { habiticaUserId: accountA })).status, 200);
    const createdA = await call('POST', '', payload(accountA, ' Morning ', [firstHabit]));
    assert.equal(createdA.status, 200, JSON.stringify(createdA.body));
    assert.equal(createdA.body.routine.name, 'Morning');
    const routineId = createdA.body.routine.id;
    const dayId = new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString();
    const completion = (operationId: string, habitId = firstHabit, expectedDay = dayId) => call('POST', `/habits/${habitId}/complete`, { habiticaUserId: accountA, dayId: expectedDay, operationId });
    const concurrent = await Promise.all([
        completion(randomUUID()), completion(randomUUID()),
    ]);
    assert.ok(concurrent.every(result => result.status === 200));
    assert.equal(scoreUpCount, 1, 'different operation IDs share one durable daily claim');
    assert.equal(scoreDownCount, 0);
    assert.equal((await completion(randomUUID())).body.habit.state, 'done');
    assert.equal(scoreUpCount, 1, 'a fresh operation ID cannot bypass a done day lock');
    assert.equal((await call('GET')).body.habits.find((habit: any) => habit.id === firstHabit).state, 'done');
    assert.equal((await completion(randomUUID(), secondHabit)).status, 409, 'an unassigned habit cannot be scored');
    assert.equal((await completion(randomUUID(), firstHabit, new Date(Date.now() - 86_400_000).toISOString())).status, 409, 'a stale day cannot be scored');
    assert.equal(scoreUpCount, 1);
    assert.deepEqual((await call('GET')).body.routines, [{ id: routineId, name: 'Morning', habitIds: [firstHabit] }]);
    await call('PUT', `/${routineId}`, payload(accountA, 'Morning', [firstHabit, anotherPositiveHabit]));
    loseScoreResponse = true;
    assert.equal((await completion(randomUUID(), anotherPositiveHabit)).body.habit.state, 'done', 'lost score response is resolved only from confirmed history');
    assert.equal(scoreUpCount, 2);
    assert.equal(scoreDownCount, 0);
    await call('PUT', `/${routineId}`, payload(accountA, 'Morning', [anotherPositiveHabit, firstHabit]));
    assert.deepEqual((await call('GET')).body.routines[0].habitIds, [anotherPositiveHabit, firstHabit]);
    assert.deepEqual((await Routine.findById(routineId).lean())?.habitIds, [anotherPositiveHabit, firstHabit]);
    assert.equal((await call('PUT', `/${routineId}`, payload(accountA, 'Renamed', [firstHabit]))).body.routine.name, 'Renamed');
    assert.equal((await call('POST', '', payload(accountA, 'Bad', [secondHabit]))).status, 502);
    assert.equal((await call('POST', '', payload(accountA, 'Duplicate', [firstHabit, firstHabit]))).status, 400);
    assert.equal((await call('PUT', `/${routineId}`, payload(accountA, '', []))).status, 400);
    assert.equal((await call('PUT', '/not-an-id', payload(accountA, 'bad', []))).status, 400);
    assert.equal((await call('POST', '', payload(accountC, 'Other owner', [firstHabit]), other)).status, 200);
    assert.equal((await call('PUT', `/${routineId}`, payload(accountC, 'Forbidden rename', []), other)).status, 404);
    assert.equal((await call('DELETE', `/${routineId}`, { habiticaUserId: accountC }, other)).status, 404);
    habitMissing = true;
    const unavailable = await call('GET');
    assert.deepEqual(unavailable.body.habits.find((habit: { id: string }) => habit.id === firstHabit),
        { id: firstHabit, text: 'Niedostępny nawyk', available: false, state: 'open' });
    assert.equal((await call('PUT', `/${routineId}`, payload(accountA, 'Remove unavailable', [firstHabit]))).status, 200);
    assert.equal((await call('PUT', `/${routineId}`, payload(accountA, 'Remove assignment', []))).status, 200);
    habitMissing = false;
    await call('PUT', `/${routineId}`, payload(accountA, 'Renamed', [firstHabit]));
    assert.equal((await call('GET', '', undefined, other)).body.routines[0].name, 'Other owner');
    assert.equal((await call('PUT', `/${routineId}`, payload(accountC, 'Cross account', []))).status, 409);

    await User.updateOne({ _id: owner._id }, { $set: { habiticaUserId: randomUUID(), habiticaApiKey: 'account-b-key' } });
    const accountB = (await User.findById(owner._id))!.habiticaUserId!;
    assert.equal((await call('GET')).body.routines.length, 0);
    const createdB = await call('POST', '', payload(accountB, 'B', [firstHabit]));
    assert.equal(createdB.status, 200);
    await User.updateOne({ _id: owner._id }, { $set: { habiticaUserId: accountA, habiticaApiKey: 'account-a-key' } });
    const restored = await call('GET');
    assert.deepEqual(restored.body.routines, [{ id: routineId, name: 'Renamed', habitIds: [firstHabit] }]);
    const secondRoutine = (await call('POST', '', payload(accountA, 'Second routine', []))).body.routine;
    const reorderedIds = [secondRoutine.id, routineId];
    assert.deepEqual((await call('PUT', '/order', { habiticaUserId: accountA, routineIds: reorderedIds })).body, { routineIds: reorderedIds });
    assert.deepEqual((await call('GET')).body.routines.map((item: any) => item.id), reorderedIds);
    assert.deepEqual((await User.findById(owner._id))!.routineOrders!.get(accountA), reorderedIds);
    assert.equal((await call('PUT', '/order', { habiticaUserId: accountA, routineIds: [routineId] })).status, 409);
    assert.equal((await call('PUT', '/order', { habiticaUserId: accountA, routineIds: [routineId, routineId] })).status, 400);
    assert.equal((await call('PUT', '/order', { habiticaUserId: accountC, routineIds: reorderedIds }, other)).status, 409);
    await User.updateOne({ _id: owner._id }, { $set: { habiticaUserId: accountB, habiticaApiKey: 'account-b-key' } });
    assert.deepEqual((await call('GET')).body.routines.map((item: any) => item.id), [createdB.body.routine.id]);
    assert.equal((await call('PUT', '/order', { habiticaUserId: accountA, routineIds: reorderedIds })).status, 409);
    await User.updateOne({ _id: owner._id }, { $set: { habiticaUserId: accountA, habiticaApiKey: 'account-a-key' } });
    assert.deepEqual((await call('GET')).body.routines.map((item: any) => item.id), reorderedIds);
    const appended = (await call('POST', '', payload(accountA, 'Appended routine', []))).body.routine;
    assert.deepEqual((await call('GET')).body.routines.map((item: any) => item.id), [...reorderedIds, appended.id]);
    await call('DELETE', `/${secondRoutine.id}`, { habiticaUserId: accountA });
    await call('DELETE', `/${appended.id}`, { habiticaUserId: accountA });
    assert.deepEqual((await call('GET')).body.routines.map((item: any) => item.id), [routineId]);
    assert.equal((await call('PUT', `/${routineId}`, payload(accountA, 'Keep missing', [firstHabit, randomUUID()]))).status, 502);
    catalogueFailure = true;
    assert.equal((await call('GET')).status, 502);
    catalogueFailure = false;
    assert.equal((await call('PUT', `/${createdB.body.routine.id}`, payload(accountB, 'wrong account', []))).status, 409);
    assert.equal((await call('DELETE', `/${routineId}`, { habiticaUserId: accountC })).status, 409);
    assert.equal((await call('DELETE', `/${routineId}`, { habiticaUserId: accountA })).status, 200);
    assert.equal(await Routine.countDocuments({ owner: owner._id, habiticaUserId: accountA }), 0);
    assert.equal(await Routine.countDocuments({ owner: owner._id, habiticaUserId: accountB }), 1);
    assert.ok(seenUsers.every(id => [accountA, accountB, accountC].includes(id)));
});
