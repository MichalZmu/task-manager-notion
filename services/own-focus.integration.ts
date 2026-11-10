import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { FocusSession, type FocusTaskType } from '../models/FocusSession.js';
import { User } from '../models/User.js';

test('own Pomodoro is private, independent of card completion and shares the active-phase limit', async t => {
    const secret = 'own-focus-local-test';
    process.env.JWT_SECRET = secret;
    process.env.NOTION_KEY = 'unused-local';
    process.env.NOTION_DATABASE_ID = 'unused-local';
    const { focusRouter } = await import('../routes/focus.routes.js');
    const { myTasksRouter } = await import('../routes/my-tasks.routes.js');
    const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, ip: '127.0.0.1' } });
    t.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
    await mongoose.connect(mongo.getUri());

    const habiticaUserId = randomUUID();
    const [owner, mixed] = await User.create([
        { email: 'own@example.test', password: 'hash', habiticaPreferences: { pomodoro: { workMinutes: 34, breakMinutes: 8 } } },
        { email: 'mixed@example.test', password: 'hash', habiticaUserId, habiticaApiKey: randomUUID() },
    ]);
    const nativeFetch = globalThis.fetch;
    let providerCalls = 0;
    t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, init?: RequestInit) => {
        if (!String(url).startsWith('https://habitica.com/api/v3/tasks/')) return nativeFetch(url, init);
        providerCalls++;
        const id = String(url).split('/').at(-1);
        return Response.json({
            success: true, data: { id, type: 'todo', text: 'Zadanie w Habitice', completed: false, userId: habiticaUserId },
        });
    });
    const app = express();
    app.use(express.json());
    app.use('/focus', focusRouter);
    app.use('/my-tasks', myTasksRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    async function call(path: string, method = 'GET', input?: unknown, account = owner) {
        const res = await nativeFetch(url + path, {
            method,
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${jwt.sign({ userId: String(account._id) }, secret)}`,
            },
            ...(input !== undefined ? { body: JSON.stringify(input) } : {}),
        });
        return { status: res.status, body: await res.json() as any };
    }
    async function column(name: string, account = owner) {
        const result = await call('/my-tasks/columns', 'POST', { name }, account);
        assert.equal(result.status, 201);
        return result.body.column.id as string;
    }
    async function card(columnId: string, title: string, account = owner) {
        const result = await call('/my-tasks/cards', 'POST', { columnId, title }, account);
        assert.equal(result.status, 201);
        return result.body.card.id as string;
    }
    const start = (taskId: string, taskType: FocusTaskType = 'own', account = owner, operationId = randomUUID()) =>
        call('/focus', 'POST', { taskId, taskType, phase: 'work', operationId }, account);
    const startBreak = (taskId: string, previousSessionId: string, taskType: FocusTaskType = 'own', account = owner) =>
        call('/focus', 'POST', { taskId, taskType, previousSessionId, phase: 'break', operationId: randomUUID() }, account);
    const finish = (session: { id: string; version: number }, account = owner) =>
        call(`/focus/${session.id}/action`, 'POST', { version: session.version, action: 'finish', operationId: randomUUID() }, account);

    const open = await column('Otwarte');
    const done = await column('Gotowe');
    const own = await card(open, 'Raport do napisania');
    const archived = await card(open, 'Praca przed archiwizacją');
    const mixedCard = await card(await column('Mieszane', mixed), 'Własna karta w planie', mixed);
    const statusPath = `/my-tasks/cards/${own}/focus-status`;
    assert.equal((await start('not-a-uuid')).status, 400);
    assert.equal((await start(mixedCard)).status, 404);
    assert.equal((await call(statusPath, 'GET', undefined, mixed)).status, 404);
    assert.deepEqual((await call(statusPath)).body, { completed: false, completionConfigured: false });

    const op = randomUUID();
    const retries = await Promise.all([start(own, 'own', owner, op), start(own, 'own', owner, op)]);
    assert.deepEqual(retries.map(result => result.status), [200, 200]);
    const work = retries[0].body.session;
    assert.equal(retries[1].body.session.id, work.id);
    assert.equal((await call('/focus')).body.session.id, work.id);
    assert.deepEqual([work.taskId, work.taskType, work.taskName, work.plannedSeconds], [own, 'own', 'Raport do napisania', 34 * 60]);
    assert.equal(await FocusSession.countDocuments({ owner: owner._id }), 1);

    await setTimeout(20);
    const ended = (await finish(work)).body.session;
    assert.equal(ended.state, 'finished');
    assert.ok(ended.elapsedMs > 0);
    const summary = (await call('/focus/summary')).body;
    assert.equal(summary.sessions[0].id, work.id);
    assert.equal(summary.sessions[0].taskType, 'own');
    const week = (await call('/focus/week')).body;
    assert.deepEqual(week.tasks, [{ taskId: own, taskType: 'own', taskName: work.taskName, seconds: summary.seconds }]);
    const detail = (await call(`/focus/task?taskId=${own}&taskType=own`)).body;
    assert.equal(detail.totalSeconds, ended.elapsedMs / 1000);
    assert.equal(detail.sessions[0].id, work.id);
    assert.equal((await call(`/my-tasks/cards/${own}/complete`, 'POST')).body.code, 'COMPLETED_COLUMN_UNSET');
    await call('/my-tasks/completed-column', 'PUT', { columnId: done });
    assert.equal((await call(`/my-tasks/cards/${own}/complete`, 'POST')).body.card.columnId, done);
    assert.deepEqual((await call(statusPath)).body, { completed: true, completionConfigured: true });
    assert.deepEqual((await call('/focus/summary')).body, summary);
    assert.equal((await start(own)).status, 409);

    assert.equal((await startBreak(own, work.id, 'todo')).status, 409);
    assert.equal((await startBreak(archived, work.id)).status, 409);
    assert.equal((await startBreak(own, work.id, 'own', mixed)).status, 409);
    const rest = (await startBreak(own, work.id)).body.session;
    assert.deepEqual([rest.phase, rest.taskType, rest.plannedSeconds], ['break', 'own', 8 * 60]);
    assert.equal((await finish(rest)).status, 200);
    assert.deepEqual((await call('/focus/summary')).body, summary);

    const archiveWork = (await start(archived)).body.session;
    assert.equal((await call(`/my-tasks/cards/${archived}/archive`, 'POST')).status, 200);
    assert.equal((await finish(archiveWork)).body.session.state, 'finished');
    assert.equal((await start(archived)).status, 404);
    assert.equal((await call(`/my-tasks/cards/${archived}/focus-status`)).status, 404);
    assert.equal((await call(`/focus/task?taskId=${archived}&taskType=own`)).body.sessions[0].id, archiveWork.id);
    assert.equal(providerCalls, 0);

    // Intentionally reuse the same task ID in both sources to verify report grouping as well.
    const competing = await Promise.all([start(mixedCard, 'own', mixed), start(mixedCard, 'todo', mixed)]);
    assert.deepEqual(competing.map(result => result.status).sort(), [200, 409]);
    assert.equal(await FocusSession.countDocuments({ owner: mixed._id, active: true }), 1);
    const winner = competing.find(result => result.status === 200)!.body.session;
    await setTimeout(20);
    assert.equal((await finish(winner, mixed)).status, 200);
    const next = await start(mixedCard, winner.taskType === 'own' ? 'todo' : 'own', mixed);
    assert.equal(next.status, 200);
    await setTimeout(20);
    assert.equal((await finish(next.body.session, mixed)).status, 200);
    const mixedWeek = (await call('/focus/week', 'GET', undefined, mixed)).body;
    assert.deepEqual(mixedWeek.tasks.map((task: { taskType: string }) => task.taskType).sort(), ['own', 'todo']);
});
