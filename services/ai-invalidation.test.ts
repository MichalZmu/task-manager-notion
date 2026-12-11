import assert from 'node:assert/strict';
import { test } from 'node:test';
import { journalMutation, purgeAiAccount } from './ai-invalidation.js';
import { User } from '../models/User.js';
import { AiAccountState } from '../models/AiAccountState.js';
import { TaskResumptionState } from '../models/TaskResumptionState.js';
import { mockAiStore } from '../testing/ai-fixtures.js';
import { query } from '../testing/unit-fixtures.js';

const scope = { owner: 'owner', habiticaUserId: 'habitica', taskId: 'task' };

test('journal mutations invalidate only matching generation and delete derived content atomically', async t => {
    mockAiStore(t);
    const user = t.mock.method(User, 'findById', async () => ({ habiticaUserId: 'habitica' }) as any);
    const writes: any[] = [];
    t.mock.method(TaskResumptionState, 'updateOne', async (filter: any, change: any, options: any) => {
        assert.deepEqual(filter, scope); assert.ok(options.session); writes.push(change); return {} as any;
    });
    const unchanged = () => journalMutation(scope, 'edit', async () => ({ result: 'receipt', changed: false }));
    assert.equal(await unchanged(), 'receipt');
    assert.equal(writes.length, 0);
    await journalMutation(scope, 'edit', async () => ({ result: 'edited', changed: true }));
    assert.deepEqual(writes.at(-1), { $inc: { journalRevision: 1 } });
    await journalMutation(scope, 'delete', async () => ({ result: 'deleted', changed: true }));
    assert.deepEqual(writes.at(-1), { $inc: { journalRevision: 1, analysisEpoch: 1 }, $set: { lastResult: null, lastResultContext: null } });
    user.mock.mockImplementation(async () => ({ habiticaUserId: 'another' }) as any);
    await assert.rejects(unchanged, (e: any) => e.code === 'CONTEXT_CHANGED');
    user.mock.mockImplementation(async () => null);
    await assert.rejects(unchanged, (e: any) => e.code === 'ACCOUNT_NOT_FOUND');
});

test('administrative purge refuses active accounts and cleans a removed account under the same fence', async t => {
    mockAiStore(t);
    const exists = t.mock.method(User, 'exists', () => query({ _id: 'owner' }));
    const tasks = t.mock.method(TaskResumptionState, 'deleteMany', async (filter: any, options: any) => {
        assert.deepEqual(filter, { owner: 'owner' }); assert.ok(options.session); return {} as any;
    });
    const account = t.mock.method(AiAccountState, 'deleteOne', async (filter: any, options: any) => {
        assert.deepEqual(filter, { owner: 'owner' }); assert.ok(options.session); return {} as any;
    });
    await assert.rejects(() => purgeAiAccount('owner'), (e: any) => e.code === 'ACCOUNT_ACTIVE');
    assert.equal(tasks.mock.callCount(), 0);
    exists.mock.mockImplementation(() => query(null));
    await purgeAiAccount('owner');
    assert.equal(tasks.mock.callCount(), 1);
    assert.equal(account.mock.callCount(), 1);
});
