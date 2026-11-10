import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { User } from '../models/User.js';

test('shared day plan migrates ordered pins once, enforces a mixed limit and works without Habitica', async t => {
    const secret = 'day-plan-local-test';
    process.env.JWT_SECRET = secret;
    process.env.NOTION_KEY = 'unused-local';
    process.env.NOTION_DATABASE_ID = 'unused-local';
    const { dayPlanRouter } = await import('../routes/day-plan.routes.js');
    const { myTasksRouter } = await import('../routes/my-tasks.routes.js');
    const { default: userRouter } = await import('../routes/user.routes.js');
    const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, ip: '127.0.0.1' } });
    t.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
    await mongoose.connect(mongo.getUri());

    const [first, second, next, daily] = Array.from({ length: 4 }, () => randomUUID());
    const habiticaUserId = randomUUID();
    const [owner, other] = await User.create([
        {
            email: 'plan@example.test', password: 'hash', habiticaUserId, habiticaApiKey: randomUUID(),
            habiticaPreferences: { pinnedTaskIds: [second, first], pomodoro: { workMinutes: 35 } },
        },
        { email: 'own@example.test', password: 'hash' },
    ]);
    const nativeFetch = globalThis.fetch;
    let upstreamCalls = 0;
    let upstreamDown = false;
    t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, init?: RequestInit) => {
        if (!String(url).startsWith('https://habitica.com/api/v3/tasks/')) return nativeFetch(url, init);
        upstreamCalls++;
        if (upstreamDown) return new Response('{}', { status: 503 });
        const id = String(url).split('/').at(-1);
        return Response.json({
            success: true, data: { id, type: id === daily ? 'daily' : 'todo', text: 'Test', completed: false, userId: habiticaUserId },
        });
    });

    const app = express();
    app.use(express.json());
    app.use('/day-plan', dayPlanRouter);
    app.use('/my-tasks', myTasksRouter);
    app.use('/user', userRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    async function call(path: string, method = 'GET', input?: unknown, account: typeof owner | null = owner) {
        const res = await nativeFetch(url + path, {
            method,
            headers: {
                'Content-Type': 'application/json',
                ...(account ? { Authorization: `Bearer ${jwt.sign({ userId: String(account._id) }, secret)}` } : {}),
            },
            ...(input !== undefined ? { body: JSON.stringify(input) } : {}),
        });
        return { status: res.status, body: await res.json() as any };
    }
    const set = (source: 'own' | 'habitica', id: string, pinned = true, account = owner) =>
        call('/day-plan/priority', 'PUT', { source, id, pinned }, account);
    async function card(account = owner) {
        const { column } = (await call('/my-tasks/columns', 'POST', { name: 'Do zrobienia' }, account)).body;
        return (await call('/my-tasks/cards', 'POST', { columnId: column.id, title: 'Własna karta' }, account)).body.card;
    }
    assert.equal((await call('/day-plan', 'GET', undefined, null)).status, 401);
    const legacy = [{ source: 'habitica', id: second }, { source: 'habitica', id: first }];
    assert.deepEqual((await call('/day-plan')).body, { priorities: legacy, habiticaConfigured: true });
    assert.equal(upstreamCalls, 0);

    const own = await card();
    const remoteOwn = await card(other);
    assert.equal((await set('own', remoteOwn.id)).status, 404);
    assert.equal((await set('habitica', daily)).status, 404);

    const attempts = await Promise.all([set('own', own.id), set('habitica', next)]);
    assert.deepEqual(attempts.map(result => result.status).sort(), [200, 409]);
    assert.equal(attempts.find(result => result.status === 409)?.body.code, 'PRIORITY_LIMIT');
    const mixed = (await call('/day-plan')).body.priorities;
    assert.equal(mixed.length, 3);
    assert.deepEqual(mixed.slice(0, 2), legacy);
    await set(mixed[2].source, mixed[2].id, false);
    assert.equal((await set('own', own.id)).status, 200);
    assert.equal((await set('habitica', next)).status, 409);
    assert.equal((await set('own', own.id)).status, 200);

    upstreamDown = true;
    assert.deepEqual((await call('/day-plan')).body.priorities, [...legacy, { source: 'own', id: own.id }]);
    await call(`/my-tasks/cards/${own.id}/archive`, 'POST');
    assert.deepEqual((await call('/day-plan')).body.priorities, legacy);
    await call(`/my-tasks/cards/${own.id}/restore`, 'POST');
    assert.deepEqual((await call('/day-plan')).body.priorities, legacy);
    await Promise.all([
        set('own', own.id),
        call(`/my-tasks/cards/${own.id}/archive`, 'POST'),
    ]);
    assert.deepEqual((await call('/day-plan')).body.priorities, legacy);

    await set('habitica', second, false);
    await set('habitica', first, false);
    const oldWrite = await call('/user/habitica-preferences', 'PUT', { pinnedTaskIds: [next], pomodoro: { breakMinutes: 7 } });
    assert.deepEqual(oldWrite.body.preferences.pinnedTaskIds, []);
    assert.deepEqual(oldWrite.body.preferences.pomodoro, { workMinutes: 35, breakMinutes: 7 });
    assert.deepEqual((await call('/day-plan')).body.priorities, []);

    const beforeOwn = upstreamCalls;
    assert.deepEqual((await call('/day-plan', 'GET', undefined, other)).body, { priorities: [], habiticaConfigured: false });
    assert.equal((await set('own', remoteOwn.id, true, other)).status, 200);
    assert.deepEqual((await call('/day-plan', 'GET', undefined, other)).body, {
        priorities: [{ source: 'own', id: remoteOwn.id }], habiticaConfigured: false,
    });
    assert.equal((await set('habitica', first, true, other)).body.code, 'HABITICA_NOT_CONFIGURED');
    assert.equal(upstreamCalls, beforeOwn);
});
