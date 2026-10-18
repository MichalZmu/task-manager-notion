// Run against a disposable MongoDB binary: no user database URI is read.
// npm run test:integration (requires downloading a MongoDB test binary on the first run).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import express from 'express';
import { once } from 'node:events';
import { User } from '../models/User.js';
import TaskEvent from '../models/TaskEvent.js';
import { TaskOperation } from '../models/TaskOperation.js';
import { migrateOwnership, ownershipManifest } from './history-migration.js';
const { MongoMemoryServer } = await import('mongodb-memory-server');

test('isolated MongoDB: owner scope, full aggregates, operation receipts, migration and atomic reset', async t => {
    const mongo = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1' } });
    t.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
    process.env.MONGO_URI = mongo.getUri();
    process.env.JWT_SECRET = 'audit-isolated-test-only';
    process.env.NOTION_KEY = 'unused'; process.env.NOTION_DATABASE_ID = 'unused';
    await mongoose.connect(process.env.MONGO_URI);
    await Promise.all([User.init(), TaskEvent.init(), TaskOperation.init()]);
    const authRouter = (await import('../routes/auth.routes.js')).default;
    const { statsRouter } = await import('../routes/habitica.routes.js');
    const { createPasswordRouter } = await import('../routes/password.routes.js');
    const sent: any[] = [];
    const app = express(); app.use(express.json()); app.use('/api', authRouter); app.use('/api/habitica', statsRouter);
    app.use('/test', createPasswordRouter({ origin: 'https://app.example.test', send: async mail => { sent.push(mail); } }));
    const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
    const port = (server.address() as any).port;
    const nativeFetch = globalThis.fetch;
    async function call(path: string, options: { body?: any; token?: string } = {}) {
        const response = await nativeFetch(`http://127.0.0.1:${port}${path}`, {
            method: options.body === undefined ? 'GET' : 'POST',
            headers: { 'Content-Type': 'application/json', ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}) },
            ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        });
        return { status: response.status, data: await response.json() as any };
    }
    const a = await User.create({ email: 'a@example.test', password: await bcrypt.hash('old', 4) });
    const b = await User.create({ email: 'b@example.test', password: await bcrypt.hash('old', 4) });
    const login = await call('/api/login', { body: { email: a.email, password: 'old' } });
    const tokenA = login.data.token;
    const tokenB = (await call('/api/login', { body: { email: b.email, password: 'old' } })).data.token;
    assert.equal(login.status, 200);
    const legacy = await TaskEvent.collection.insertOne({ habiticaId: 'legacy', text: 'unknown-owner', type: 'daily', direction: 'up', createdAt: new Date('2026-10-13T12:00Z') });
    const fixtures: any[] = [];
    function fixture(owner: any, id: string, date: string, direction = 'up', text = id, type = 'daily') {
        return { owner, habiticaUserId: 'fixture', operationId: crypto.randomUUID(), habiticaId: id, text, type, direction, createdAt: new Date(date), source: 'app' };
    }
    for (let i = 0; i < 420; i++) fixtures.push(fixture(a._id, `many-${i}`, '2026-10-13T12:00Z', 'up', `many-${i}`, 'habit'));
    fixtures.push(fixture(a._id, 'monday', '2026-10-11T22:00Z', 'up', 'Warsaw Monday', 'habit'));
    fixtures.push(fixture(a._id, 'sunday-before', '2026-10-11T21:59:59Z', 'up', 'Before week', 'habit'));
    fixtures.push(fixture(b._id, 'private-B', '2026-10-14T12:00Z', 'up', 'B private'));
    // Daily up/down, same names, rename and down-only cases.
    for (const [id, dirs, text] of [['undo', ['up', 'down'], 'Undo'], ['redo', ['up', 'down', 'up'], 'Renamed'], ['same-1', ['up'], 'Same'], ['same-2', ['up'], 'Same'], ['down', ['down'], 'Down']] as const) {
        dirs.forEach((direction, i) => fixtures.push(fixture(a._id, id, `2026-10-15T12:00:0${i}Z`, direction, i ? text : (id === 'redo' ? 'Old name' : text))));
    }
    await TaskEvent.insertMany(fixtures);
    assert.equal((await call('/api/habitica/history')).status, 401);
    const summary = await call('/api/habitica/history/summary?start=2026-10-12&end=2026-10-19', { token: tokenA });
    assert.equal(summary.status, 200); assert.equal(summary.data.activeDays, 3);
    assert.equal(summary.data.days.find((d: any) => d.date === '2026-10-13').up, 420);
    const completed = summary.data.days.find((d: any) => d.date === '2026-10-15').completedDailies;
    assert.equal(completed.length, 3); assert.equal(completed.filter((d: any) => d.text === 'Same').length, 2);
    assert.equal(completed.find((d: any) => d.id === 'redo').text, 'Renamed');
    assert.ok(!completed.find((d: any) => ['undo','down'].includes(d.id)));
    assert.equal(summary.data.coverage.complete, false);
    let cursor: string | null = null; const ids = new Set(); let pages = 0;
    do {
        const page = await call(`/api/habitica/history?limit=31${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { token: tokenA });
        assert.equal(page.status, 200);
        for (const row of page.data.data) { assert.equal(row.owner, String(a._id)); assert.ok(!ids.has(row._id)); ids.add(row._id); }
        cursor = page.data.nextCursor;
        if (cursor && !pages) assert.equal((await call(`/api/habitica/history?cursor=${encodeURIComponent(cursor)}`, { token: tokenB })).status, 400);
        pages++;
    } while (cursor);
    assert.equal(ids.size, fixtures.length - 1); assert.ok(pages > 10);
    const bHistory = await call('/api/habitica/history', { token: tokenB });
    assert.equal(bHistory.data.data.length, 1); assert.equal(bHistory.data.data[0].text, 'B private');
    // DST boundaries and year crossing are evaluated by the actual MongoDB timezone operator.
    for (const [start, end, event] of [['2026-03-23','2026-03-30','2026-03-29T21:59:59Z'], ['2026-10-19','2026-10-26','2026-10-25T22:59:59Z'], ['2026-12-28','2027-01-04','2027-01-03T22:59:59Z']]) {
        await TaskEvent.create(fixture(a._id, start, event, 'up', 'boundary', 'habit'));
        const week = await call(`/api/habitica/history/summary?start=${start}&end=${end}`, { token: tokenA });
        assert.equal(week.data.activeDays, 1);
    }
    // Migration uses evidence only, never overwrites existing owners, and is repeatable.
    const manifest = ownershipManifest.parse({ records: [{ eventId: String(legacy.insertedId), owner: String(a._id), evidence: 'Controlled test provenance manifest' }] });
    const store = {
        findEvent: async (id: string) => await TaskEvent.findById(id).select('owner').lean(),
        ownerExists: async (owner: string) => !!await User.exists({ _id: owner }),
        assign: async (id: string, owner: string) => (await TaskEvent.updateOne({ _id: id, owner: { $exists: false } }, { $set: { owner, source: 'legacy' } })).modifiedCount,
        unresolvedCount: async () => await TaskEvent.countDocuments({ owner: { $exists: false } }),
    };
    assert.equal((await migrateOwnership(manifest, store)).assigned, 0);
    assert.equal((await TaskEvent.findById(legacy.insertedId))?.owner, undefined);
    assert.equal((await migrateOwnership(manifest, store, true)).assigned, 1);
    assert.equal((await migrateOwnership(manifest, store, true)).assigned, 0);
    assert.equal((await call('/api/habitica/history/summary?start=2026-10-12&end=2026-10-19', { token: tokenA })).data.activeDays, 3);
    // Actual unique indexes and concurrent app operations; never contact Habitica.
    const habiticaId = '00000000-0000-4000-8000-000000000003';
    await User.updateOne({ _id: a._id }, { $set: { habiticaUserId: habiticaId, habiticaApiKey: 'test-only-key' } });
    await assert.rejects(User.updateOne({ _id: b._id }, { $set: { habiticaUserId: habiticaId } }), (e: any) => e.code === 11000);
    const taskId = '00000000-0000-4000-8000-000000000004';
    let done = false; let scores = 0;
    t.mock.method(globalThis, 'fetch', async (url: any) => {
        if (String(url).includes('/score/')) { done = String(url).endsWith('/up'); scores++; return new Response(JSON.stringify({ success: true, data: {} })); }
        return new Response(JSON.stringify({ success: true, data: { id: taskId, type: 'daily', userId: habiticaId, text: 'Actual operation', completed: done, isDue: true } }));
    });
    const op = crypto.randomUUID();
    const concurrent = await Promise.all([1,2].map(() => call(`/api/habitica/tasks/${taskId}/complete`, { token: tokenA, body: { operationId: op } })));
    assert.ok(concurrent.some(r => r.status === 200)); assert.equal(scores, 1);
    assert.equal(await TaskEvent.countDocuments({ owner: a._id, operationId: op }), 1);
    assert.equal((await call(`/api/habitica/tasks/${taskId}/complete`, { token: tokenA, body: { operationId: op } })).status, 200);
    assert.equal(scores, 1);
    const noop = await call(`/api/habitica/tasks/${taskId}/complete`, { token: tokenA, body: { operationId: crypto.randomUUID() } });
    assert.equal(noop.status, 200); assert.equal(scores, 1);
    assert.equal(await TaskEvent.countDocuments({ owner: a._id, habiticaId: taskId }), 1);
    // A different genuine operation is never collapsed into the old one.
    await call(`/api/habitica/tasks/${taskId}/uncomplete`, { token: tokenA, body: { operationId: crypto.randomUUID() } });
    await call(`/api/habitica/tasks/${taskId}/complete`, { token: tokenA, body: { operationId: crypto.randomUUID() } });
    assert.equal(scores, 3); assert.equal(await TaskEvent.countDocuments({ owner: a._id, habiticaId: taskId }), 3);
    const realWrite = TaskEvent.findOneAndUpdate.bind(TaskEvent);
    let failWrite = true;
    const write = t.mock.method(TaskEvent, 'findOneAndUpdate', (...args: any[]) => { if (failWrite) { failWrite = false; throw new Error('write unavailable'); } return (realWrite as any)(...args); });
    const retryOp = crypto.randomUUID();
    assert.equal((await call(`/api/habitica/tasks/${taskId}/uncomplete`, { token: tokenA, body: { operationId: retryOp } })).status, 502);
    const beforeRetry = scores;
    assert.equal((await call(`/api/habitica/tasks/${taskId}/uncomplete`, { token: tokenA, body: { operationId: retryOp } })).status, 200);
    assert.equal(scores, beforeRetry); assert.equal(await TaskEvent.countDocuments({ operationId: retryOp }), 1);
    write.mock.restore();
    // Token hashes, actual atomic one-use update and revocation of old JWTs.
    const requested = await call('/test/forgot-password', { body: { email: a.email } });
    assert.equal(requested.status, 200); assert.equal(sent.length, 1);
    const resetToken = new URL(sent[0].resetUrl).searchParams.get('token');
    const stored = await User.findById(a._id).select('+resetTokenHash +resetExpiresAt');
    assert.notEqual(stored?.resetTokenHash, resetToken); assert.ok(stored?.resetExpiresAt);
    assert.equal((await call('/test/reset-password', { body: { token: '0'.repeat(64), password: 'new-password' } })).status, 400);
    const { tokenHash } = await import('./password-reset.js');
    await User.updateOne({ _id: b._id }, { $set: { resetTokenHash: tokenHash('1'.repeat(64)), resetExpiresAt: new Date(0) } });
    assert.equal((await call('/test/reset-password', { body: { token: '1'.repeat(64), password: 'new-password' } })).status, 400);
    const attempts = await Promise.all([1,2].map(() => call('/test/reset-password', { body: { token: resetToken, password: 'new-password' } })));
    assert.deepEqual(attempts.map(r => r.status).sort(), [200,400]);
    assert.equal((await call('/api/habitica/history', { token: tokenA })).status, 401);
    assert.equal((await call('/api/login', { body: { email: a.email, password: 'old' } })).status, 401);
    assert.equal((await call('/api/login', { body: { email: a.email, password: 'new-password' } })).status, 200);
});
