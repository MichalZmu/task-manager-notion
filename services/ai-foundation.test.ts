import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AiError } from './ai-error.js';
import { aiKeyring, aiModel, generationEnabled } from './ai-config.js';
import { encryptAiKey, decryptAiKey } from './ai-crypto.js';
import { withAiAccount, ensureAiTask } from './ai-store.js';
import { AiAccountState } from '../models/AiAccountState.js';
import { TaskResumptionState } from '../models/TaskResumptionState.js';
import { query } from '../testing/unit-fixtures.js';

const key = Buffer.alloc(32, 7).toString('base64');

test('AI configuration fails closed, without requiring the integration for existing screens', t => {
    const values = { ...process.env };
    t.after(() => { for (const name of Object.keys(process.env)) if (!(name in values)) delete process.env[name]; Object.assign(process.env, values); });
    delete process.env.AI_RESUMPTION_ENABLED;
    assert.equal(generationEnabled(), false);
    assert.throws(aiModel, (e: any) => e.code === 'AI_DISABLED');
    process.env.AI_RESUMPTION_ENABLED = 'true';
    delete process.env.AI_RESUMPTION_MODEL;
    assert.throws(aiModel, (e: any) => e.code === 'AI_CONFIG_INVALID');
    process.env.AI_RESUMPTION_MODEL = '  test-model ';
    assert.equal(aiModel(), 'test-model');
    for (const ring of [undefined, '{', '{}', JSON.stringify({ primary: 'short' })]) {
        if (ring === undefined) delete process.env.AI_RESUMPTION_KEYRING; else process.env.AI_RESUMPTION_KEYRING = ring;
        process.env.AI_RESUMPTION_ACTIVE_KEY_ID = 'primary';
        assert.throws(aiKeyring, (e: any) => e.status === 503 && e.code === 'AI_CONFIG_INVALID');
    }
    process.env.AI_RESUMPTION_KEYRING = JSON.stringify({ primary: key });
    process.env.AI_RESUMPTION_ACTIVE_KEY_ID = 'bad id';
    assert.throws(aiKeyring);
    process.env.AI_RESUMPTION_ACTIVE_KEY_ID = 'primary';
    assert.deepEqual(aiKeyring(), { keys: { primary: key }, activeId: 'primary' });
    const error = new AiError(429, 'AI_LIMIT', 'limit', 60);
    assert.equal(error.retryAfterSeconds, 60);
});

test('OpenAI credentials use authenticated randomized encryption bound to their owner', t => {
    const originalRing = process.env.AI_RESUMPTION_KEYRING;
    const originalId = process.env.AI_RESUMPTION_ACTIVE_KEY_ID;
    t.after(() => { if (originalRing === undefined) delete process.env.AI_RESUMPTION_KEYRING; else process.env.AI_RESUMPTION_KEYRING = originalRing; if (originalId === undefined) delete process.env.AI_RESUMPTION_ACTIVE_KEY_ID; else process.env.AI_RESUMPTION_ACTIVE_KEY_ID = originalId; });
    process.env.AI_RESUMPTION_KEYRING = JSON.stringify({ primary: key });
    process.env.AI_RESUMPTION_ACTIVE_KEY_ID = 'primary';
    const encrypted = encryptAiKey('owner', 'private-test-credential');
    assert.equal(decryptAiKey('owner', encrypted), 'private-test-credential');
    assert.notEqual(encryptAiKey('owner', 'private-test-credential').nonce, encrypted.nonce);
    for (const invalid of [{ ...encrypted, formatVersion: 2 }, { ...encrypted, keyId: 'missing' }, { ...encrypted, tag: Buffer.alloc(16).toString('base64') }]) {
        assert.throws(() => decryptAiKey('owner', invalid as any), (e: any) => e.code === 'AI_CONFIG_INVALID');
    }
    assert.throws(() => decryptAiKey('another-owner', encrypted));
});

test('AI store serializes account mutations through a persistent fence and scoped state', async t => {
    const account = { owner: 'owner', fence: 1 };
    const session = {};
    const upsert = t.mock.method(AiAccountState, 'updateOne', async () => ({}) as any);
    t.mock.method(AiAccountState.db, 'transaction', async (fn: any, options: any) => {
        assert.equal(options.writeConcern.w, 'majority');
        return fn(session);
    });
    t.mock.method(AiAccountState, 'findOneAndUpdate', (filter: any, change: any, options: any) => {
        assert.deepEqual(filter, { owner: 'owner' }); assert.deepEqual(change, { $inc: { fence: 1 } }); assert.equal(options.session, session);
        return query(account);
    });
    t.mock.method(TaskResumptionState, 'findOneAndUpdate', (filter: any, change: any, options: any) => {
        assert.deepEqual(filter, { owner: 'owner', habiticaUserId: 'habitica', taskId: 'task' });
        assert.deepEqual(change, { $setOnInsert: filter }); assert.equal(options.session, session);
        return query({ ...filter, journalRevision: 0 });
    });
    const run = () => withAiAccount('owner', async (value, current) => {
        assert.equal(value, account);
        return ensureAiTask({ owner: 'owner', habiticaUserId: 'habitica', taskId: 'task' }, current);
    });
    assert.equal((await run()).journalRevision, 0);
    upsert.mock.mockImplementation(async () => { throw { code: 11000 }; });
    assert.equal((await run()).journalRevision, 0);
    const failure = new Error('storage');
    upsert.mock.mockImplementation(async () => { throw failure; });
    await assert.rejects(run, e => e === failure);
});

test('AI index readiness cleans the private probe on success and transaction failure', async t => {
    const { prepareAiResumption } = await import('./ai-indexes.js');
    t.mock.method(AiAccountState, 'init', async () => AiAccountState);
    t.mock.method(TaskResumptionState, 'init', async () => TaskResumptionState);
    t.mock.method(AiAccountState, 'updateOne', async () => ({}) as any);
    t.mock.method(AiAccountState, 'findOneAndUpdate', () => query({}));
    t.mock.method(TaskResumptionState, 'findOneAndUpdate', () => query({}));
    const transaction = t.mock.method(AiAccountState.db, 'transaction', async (fn: any) => fn({}));
    const removeTask = t.mock.method(TaskResumptionState, 'deleteMany', async () => ({}) as any);
    const removeAccount = t.mock.method(AiAccountState, 'deleteOne', async () => ({}) as any);
    assert.deepEqual(await prepareAiResumption(), { indexes: 'ready', transactions: 'ready' });
    transaction.mock.mockImplementation(async () => { throw new Error('not a replica set'); });
    await assert.rejects(prepareAiResumption, /not a replica set/);
    assert.equal(removeTask.mock.callCount(), 2);
    assert.equal(removeAccount.mock.callCount(), 2);
    assert.notEqual((removeAccount.mock.calls as any)[0].arguments[0].owner, (removeAccount.mock.calls as any)[1].arguments[0].owner);
});
