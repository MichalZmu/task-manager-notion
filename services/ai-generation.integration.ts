import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { User } from '../models/User.js';
import { TaskProgressEntry } from '../models/TaskProgressEntry.js';
import { AiAccountState } from '../models/AiAccountState.js';
import { TaskResumptionState } from '../models/TaskResumptionState.js';
import userRouter from '../routes/user.routes.js';
import { statsRouter } from '../routes/habitica.routes.js';
import { purgeAiAccount } from './ai-invalidation.js';

test('AI HTTP flow persists sourced summaries, isolates owners and fences paid work across deletion, key replacement and crashes', { timeout: 30000 }, async t => {
    const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, ip: '127.0.0.1' } });
    t.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
    const uri = mongo.getUri();
    await mongoose.connect(uri);
    await Promise.all([User.init(), TaskProgressEntry.init(), AiAccountState.init(), TaskResumptionState.init()]);
    Object.assign(process.env, { AI_RESUMPTION_ENABLED: 'true', AI_RESUMPTION_MODEL: 'test-model',
        AI_RESUMPTION_ACTIVE_KEY_ID: 'primary', AI_RESUMPTION_KEYRING: JSON.stringify({ primary: Buffer.alloc(32, 7).toString('base64') }) });
    const [owner, other] = await User.create([
        { email: 'ai-owner@example.test', password: 'hash', habiticaUserId: randomUUID(), habiticaApiKey: randomUUID() },
        { email: 'ai-other@example.test', password: 'hash', habiticaUserId: randomUUID(), habiticaApiKey: randomUUID() },
    ]);
    const taskId = randomUUID(), otherTaskId = randomUUID();
    let modelCalls = 0;
    let hold: Promise<void> | null = null;
    let entered: (() => void) | null = null;
    const nativeFetch = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', async (url: any, options: any) => {
        if (String(url) === 'https://api.openai.com/v1/responses') {
            modelCalls++;
            const input = JSON.parse(JSON.parse(options.body).input);
            entered?.();
            if (hold) await hold;
            const source = input.entries[0];
            return new Response(JSON.stringify({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({
                facts: [{ text: source.description, sourceRefs: [{ type: 'entry', entryId: source.id }] }],
                openItems: [], nextStep: { text: 'Sprawdź ostatni wynik.', sourceRefs: [] }, limitations: [],
            }) }] }] }));
        }
        assert.ok(String(url).startsWith('https://habitica.com/api/v3/'));
        const habiticaUserId = options.headers['x-api-user'];
        if (String(url).endsWith('/user')) return new Response(JSON.stringify({ success: true, data: { id: habiticaUserId } }));
        if (habiticaUserId !== owner.habiticaUserId) return new Response('{}', { status: 404 });
        const requestedTask = String(url).split('/').at(-1);
        assert.ok(([taskId, otherTaskId] as string[]).includes(requestedTask!));
        return new Response(JSON.stringify({ success: true, data: { id: requestedTask, type: 'todo', text: 'Task', notes: '', completed: false, userId: habiticaUserId } }));
    });
    const app = express(); app.use(express.json()); app.use('/api/user', userRouter); app.use('/api/habitica', statsRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    async function call(method: string, path: string, body?: unknown, account: typeof owner | null = owner) {
        const result = await nativeFetch(base + path, { method, headers: { 'Content-Type': 'application/json',
            ...(account ? { Authorization: `Bearer ${jwt.sign({ userId: String(account._id) }, process.env.JWT_SECRET!)}` } : {}),
        }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
        return { status: result.status, body: result.status === 204 ? null : await result.json() as any };
    }
    const journal = `/habitica/tasks/${taskId}/progress`;
    const summary = `/habitica/tasks/${taskId}/resumption`;
    const generate = (operationId: string, task = taskId) => call('POST', `/habitica/tasks/${task}/resumption`, { operationId });
    assert.equal((await call('GET', '/user/openai', undefined, null)).status, 401);
    assert.equal((await call('PUT', '/user/openai', { apiKey: 'private-test-credential' })).status, 200);
    assert.equal(modelCalls, 0);
    assert.equal((await generate(randomUUID())).body.code, 'NO_PROGRESS');
    const entry = (await call('POST', journal, { operationId: randomUUID(), workDate: '2026-12-11', description: 'Skończono pierwszy etap.' })).body.entry;
    await call('POST', `/habitica/tasks/${otherTaskId}/progress`, { operationId: randomUUID(), workDate: '2026-12-11', description: 'Inne zadanie.' });
    assert.equal((await call('GET', summary)).body.result, null);
    const operationA = randomUUID();
    const first = await generate(operationA);
    assert.equal(first.status, 200);
    assert.equal(first.body.freshness, 'current');
    assert.equal(first.body.result.facts[0].sourceRefs[0].entryId, entry.id);
    assert.equal(modelCalls, 1);
    assert.equal((await generate(operationA)).body.result.summaryId, first.body.result.summaryId);
    assert.equal(modelCalls, 1);
    assert.equal((await call('GET', journal + '/' + entry.id)).body.entry.description, 'Skończono pierwszy etap.');
    assert.equal((await call('GET', summary, undefined, other)).status, 404);
    await call('PUT', journal + '/' + entry.id, { workDate: '2026-12-11', description: 'Zmieniono notatkę.', durationMinutes: null });
    await mongoose.disconnect(); await mongoose.connect(uri);
    assert.equal((await call('GET', summary)).body.freshness, 'stale');
    const operationB = randomUUID();
    const second = await generate(operationB);
    assert.equal(second.status, 200);
    assert.equal((await generate(operationA)).body.code, 'OPERATION_FINISHED');
    assert.equal(modelCalls, 2);

    function gate() {
        let release!: () => void;
        hold = new Promise<void>(resolve => { release = resolve; });
        const started = new Promise<void>(resolve => { entered = resolve; });
        return { started, release: () => { hold = null; entered = null; release(); } };
    }
    const paused = gate();
    const running = generate(randomUUID());
    await paused.started;
    assert.equal((await generate(randomUUID(), otherTaskId)).body.code, 'GENERATION_IN_PROGRESS');
    assert.equal(modelCalls, 3);
    assert.equal((await call('DELETE', '/user/openai')).status, 204);
    assert.equal((await call('PUT', '/user/openai', { apiKey: 'replacement-test-credential' })).status, 200);
    paused.release();
    assert.equal((await running).body.code, 'CONTEXT_CHANGED');
    assert.equal((await call('GET', summary)).body.result.summaryId, second.body.result.summaryId);

    const deletionGate = gate();
    const deleting = generate(randomUUID());
    await deletionGate.started;
    assert.equal((await call('DELETE', journal + '/' + entry.id)).status, 200);
    deletionGate.release();
    assert.equal((await deleting).body.code, 'CONTEXT_CHANGED');
    await mongoose.disconnect(); await mongoose.connect(uri);
    assert.equal((await call('GET', summary)).body.result, null);

    await call('POST', journal, { operationId: randomUUID(), workDate: '2026-12-11', description: 'Nowy postęp po usunięciu.' });
    const originalTransaction = AiAccountState.db.transaction.bind(AiAccountState.db);
    let crashClaim = true;
    const transaction = t.mock.method(AiAccountState.db, 'transaction', async (fn: any, options: any) => {
        const value = await originalTransaction(fn, options);
        if (crashClaim && value && typeof value === 'object' && 'replay' in value && value.replay === false) {
            crashClaim = false; throw new Error('injected crash after claim');
        }
        return value;
    });
    const crashedOperation = randomUUID();
    assert.equal((await generate(crashedOperation)).body.code, 'AI_STORAGE_UNAVAILABLE');
    const before = modelCalls;
    assert.equal((await generate(crashedOperation)).body.code, 'GENERATION_IN_PROGRESS');
    await AiAccountState.updateOne({ owner: owner._id }, { $set: { 'activeGeneration.leaseUntil': new Date(0) } });
    assert.equal((await call('GET', summary)).body.generating, false);
    assert.equal((await generate(crashedOperation)).body.code, 'OPERATION_FINISHED');
    assert.equal(modelCalls, before);
    transaction.mock.restore();
    // Reset test-only quota windows after exercising their conservative consumed-start policy.
    await AiAccountState.updateOne({ owner: owner._id }, { $set: { hour: null, day: null } });
    const commitOperation = randomUUID();
    let loseCommitResponse = true;
    const ambiguous = t.mock.method(AiAccountState.db, 'transaction', async (fn: any, options: any) => {
        const value = await originalTransaction(fn, options);
        const receipt = await TaskResumptionState.findOne({ owner: owner._id, habiticaUserId: owner.habiticaUserId, taskId }).lean();
        if (loseCommitResponse && receipt?.operations.some((op: any) => op.operationId === commitOperation && op.status === 'completed')) {
            loseCommitResponse = false; throw new Error('injected unknown commit result');
        }
        return value;
    });
    assert.equal((await generate(commitOperation)).status, 200);
    assert.equal(modelCalls, before + 1);
    ambiguous.mock.restore();
    assert.equal((await call('DELETE', summary)).status, 204);
    assert.equal((await generate(commitOperation)).body.code, 'OPERATION_FINISHED');
    assert.equal((await call('GET', summary)).body.result, null);
    await User.deleteOne({ _id: owner._id });
    assert.equal((await call('GET', '/user/openai')).status, 401);
    await purgeAiAccount(String(owner._id));
    assert.equal(await AiAccountState.countDocuments({ owner: owner._id }), 0);
    assert.equal(await TaskResumptionState.countDocuments({ owner: owner._id }), 0);
});
