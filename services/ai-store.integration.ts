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
    await mongoose.connect(mongo.getUri());
    assert.deepEqual(await prepareAiResumption(), { indexes: 'ready', transactions: 'ready' });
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
