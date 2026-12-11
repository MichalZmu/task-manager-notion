import assert from 'node:assert/strict';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { AiAccountState } from '../models/AiAccountState.js';
import { TaskResumptionState } from '../models/TaskResumptionState.js';
import { prepareAiResumption } from './ai-indexes.js';
import { ensureAiTask, withAiAccount } from './ai-store.js';

test('AI readiness probes, unique scopes, rollback and a persistent account fence use actual transactions', async t => {
    const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, ip: '127.0.0.1' } });
    t.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
    await mongoose.connect(mongo.getUri(), { autoIndex: false });
    assert.deepEqual(await prepareAiResumption(), { indexes: 'ready', transactions: 'ready' });
    assert.ok((await AiAccountState.collection.indexes()).some(index => index.unique && index.key.owner === 1));
    assert.ok((await TaskResumptionState.collection.indexes()).some(index => index.unique && index.key.taskId === 1));
    assert.equal(await AiAccountState.countDocuments(), 0);
    assert.equal(await TaskResumptionState.countDocuments(), 0);
    const owner = String(new mongoose.Types.ObjectId());
    const scope = { owner, habiticaUserId: 'habitica', taskId: 'task' };
    await assert.rejects(withAiAccount(owner, async (_account, session) => {
        await ensureAiTask(scope, session);
        throw new Error('rollback');
    }), /rollback/);
    assert.equal(await TaskResumptionState.countDocuments(), 0);
    await Promise.all([1, 2, 3].map(() => withAiAccount(owner, async (_account, session) => {
        await ensureAiTask(scope, session);
    })));
    assert.equal((await AiAccountState.findOne({ owner }))?.fence, 3);
    assert.equal(await TaskResumptionState.countDocuments(), 1);
});

test('deleting progress never leaves a readable derived summary across rollback and restart', async t => {
    const { User } = await import('../models/User.js');
    const { TaskProgressEntry } = await import('../models/TaskProgressEntry.js');
    const { deleteProgress } = await import('./task-progress.js');
    const { randomUUID } = await import('node:crypto');
    const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, ip: '127.0.0.1' } });
    t.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
    const uri = mongo.getUri();
    await mongoose.connect(uri);
    await Promise.all([AiAccountState.init(), TaskResumptionState.init(), TaskProgressEntry.init(), User.init()]);
    const user = await User.create({ email: 'ai-delete@example.test', password: 'hash', habiticaUserId: 'habitica', habiticaApiKey: 'unit-test-key' });
    const taskId = randomUUID();
    const scope = { owner: String(user._id), habiticaUserId: 'habitica', taskId };
    const entry = await TaskProgressEntry.create({ ...scope, operationId: randomUUID(), workDate: '2026-12-11', description: 'Private work', durationMinutes: null });
    await TaskResumptionState.create({ ...scope, lastResult: { facts: ['Private derived content'] }, lastResultContext: { journalRevision: 0 } });
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ success: true, data: { id: taskId, type: 'todo', text: 'Task', completed: false, userId: 'habitica' } })));
    const failure = t.mock.method(TaskResumptionState, 'updateOne', async () => { throw new Error('injected failure after deleting entry'); });
    await assert.rejects(() => deleteProgress(scope.owner, taskId, String(entry._id)), /injected failure/);
    assert.ok(await TaskProgressEntry.findById(entry._id));
    assert.ok((await TaskResumptionState.findOne(scope))?.lastResult);
    failure.mock.restore();
    await deleteProgress(scope.owner, taskId, String(entry._id));
    await mongoose.disconnect();
    await mongoose.connect(uri);
    assert.equal(await TaskProgressEntry.findById(entry._id), null);
    const state = await TaskResumptionState.findOne(scope);
    assert.equal(state?.lastResult, null);
    assert.equal(state?.lastResultContext, null);
    assert.equal(state?.journalRevision, 1);
});
