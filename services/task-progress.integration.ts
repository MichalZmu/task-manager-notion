import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { User } from '../models/User.js';
import { TaskProgressEntry } from '../models/TaskProgressEntry.js';
import { FocusSession } from '../models/FocusSession.js';
import { AiAccountState } from '../models/AiAccountState.js';
import { TaskResumptionState } from '../models/TaskResumptionState.js';
import { statsRouter } from '../routes/habitica.routes.js';

test('progress API persists CRUD, isolates accounts, paginates equal dates and gates removed tasks', async t => {
    process.env.JWT_SECRET = 'progress-integration-test';
    const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, ip: '127.0.0.1' } });
    t.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
    await mongoose.connect(mongo.getUri());
    await Promise.all([AiAccountState.init(), TaskResumptionState.init()]);
    const owner = await User.create({ email: 'progress@example.test', password: 'hash', habiticaUserId: 'habitica-one', habiticaApiKey: 'test-key' });
    const other = await User.create({ email: 'other@example.test', password: 'hash', habiticaUserId: 'habitica-two', habiticaApiKey: 'other-key' });
    const taskId = randomUUID();
    let providerStatus = 200;
    let completed = false;
    const nativeFetch = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', async (url: any, options?: RequestInit) => {
        assert.ok(String(url).endsWith(`/tasks/${taskId}`));
        assert.ok(!options?.method || options.method === 'GET');
        return new Response(JSON.stringify({ success: providerStatus < 400, data: {
            id: taskId, type: 'todo', text: 'Dziennik testowy', completed,
            userId: (options?.headers as any)['x-api-user'],
        } }), { status: providerStatus });
    });
    const app = express();
    app.use(express.json());
    app.use('/api/habitica', statsRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
    const address = server.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${address.port}/api/habitica/tasks/${taskId}/progress`;
    async function call(method = 'GET', body?: unknown, suffix = '', account: typeof owner | null = owner) {
        const response = await nativeFetch(base + suffix, { method, headers: {
            'Content-Type': 'application/json', ...(account ? { Authorization: `Bearer ${jwt.sign({ userId: String(account._id) }, process.env.JWT_SECRET!)}` } : {}),
        }, ...(body ? { body: JSON.stringify(body) } : {}) });
        return { status: response.status, body: await response.json() as any };
    }
    assert.equal((await call('GET', undefined, '', null)).status, 401);
    const input = { workDate: '2026-09-01', description: 'Pierwszy krok', durationMinutes: null, operationId: randomUUID() };
    const first = await call('POST', input);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const entryId = first.body.entry.id;
    assert.equal((await call('POST', input)).body.entry.id, entryId);
    assert.equal((await call('POST', { ...input, description: 'Inna treść' })).status, 409);
    const second = await call('POST', { ...input, operationId: randomUUID(), durationMinutes: 45 });
    assert.notEqual(second.body.entry.id, entryId);
    assert.equal(await TaskProgressEntry.countDocuments(), 2);
    assert.equal((await call('GET')).body.entries.length, 2);
    assert.equal((await call('GET', undefined, '', other)).body.entries.length, 0);
    assert.equal((await call('PUT', { workDate: input.workDate, description: 'Atak', durationMinutes: null }, `/${entryId}`, other)).status, 404);
    assert.equal((await call('DELETE', undefined, `/${entryId}`, other)).status, 404);
    for (const fields of [{ workDate: '2026-02-31' }, { description: ' ' }, { durationMinutes: -1 }, { owner: String(other._id) }]) {
        assert.equal((await call('POST', { ...input, ...fields })).status, 400);
    }
    const edited = await call('PUT', { workDate: '2026-08-01', description: 'Poprawiony krok', durationMinutes: 90 }, `/${entryId}`);
    assert.equal(edited.body.entry.workDate, '2026-08-01');
    assert.equal((await call('GET')).body.entries.at(-1).description, 'Poprawiony krok');
    completed = true;
    assert.equal((await call('GET')).body.task.completed, true);
    assert.equal((await call('PUT', { workDate: input.workDate, description: 'Bez czasu', durationMinutes: null }, `/${entryId}`)).body.entry.durationMinutes, null);
    assert.equal((await call('DELETE', undefined, `/${entryId}`)).status, 200);
    assert.equal((await call('GET')).body.entries.length, 1);

    await TaskProgressEntry.create(Array.from({ length: 24 }, (_, i) => ({
        owner: owner._id, habiticaUserId: 'habitica-one', taskId, operationId: randomUUID(),
        workDate: '2026-09-01', description: `Krok ${i}`, durationMinutes: null,
    })));
    const seen = new Set<string>();
    let suffix = '?limit=7';
    do {
        const page = await call('GET', undefined, suffix);
        assert.equal(page.status, 200);
        for (const entry of page.body.entries) { assert.ok(!seen.has(entry.id)); seen.add(entry.id); }
        suffix = page.body.nextCursor ? `?limit=7&cursor=${encodeURIComponent(page.body.nextCursor)}` : '';
    } while (suffix);
    assert.equal(seen.size, 25);
    providerStatus = 401;
    assert.equal((await call('GET')).status, 502);
    providerStatus = 503;
    assert.equal((await call('GET')).body.code, 'INTEGRATION_ERROR');
    providerStatus = 404;
    for (const [method, body, path] of [['GET', undefined, ''], ['POST', { ...input, operationId: randomUUID() }, ''],
        ['PUT', { workDate: input.workDate, description: 'Zmiana', durationMinutes: null }, `/${second.body.entry.id}`],
        ['DELETE', undefined, `/${second.body.entry.id}`]] as const) {
        const result = await call(method, body, path);
        assert.equal(result.status, 404);
        assert.equal(result.body.code, 'TASK_UNAVAILABLE');
    }
    assert.equal(await TaskProgressEntry.countDocuments(), 25);
    assert.equal(await FocusSession.countDocuments(), 0);
});
