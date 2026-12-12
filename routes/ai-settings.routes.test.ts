import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aiSettingsRouter } from './ai-settings.routes.js';
import { AiAccountState } from '../models/AiAccountState.js';
import { User } from '../models/User.js';
import { query, response } from '../testing/unit-fixtures.js';
import { aiEndpoint } from '../services/ai-http.js';
import { AiError } from '../services/ai-error.js';

const owner = '000000000000000000000001';
async function invoke(method: string, body?: unknown, user: any = { userId: owner }) {
    const route = (aiSettingsRouter as any).stack.find((l: any) => l.route?.methods[method]).route;
    const res = response();
    await route.stack.at(-1).handle({ user, body }, res);
    return res;
}

test('AI settings expose status only, encrypt a private key, replace/delete it without resetting account state', async t => {
    const old = { ...process.env };
    t.after(() => { for (const n of Object.keys(process.env)) if (!(n in old)) delete process.env[n]; Object.assign(process.env, old); });
    process.env.AI_RESUMPTION_KEYRING = JSON.stringify({ primary: Buffer.alloc(32, 7).toString('base64') });
    process.env.AI_RESUMPTION_ACTIVE_KEY_ID = 'primary';
    process.env.AI_RESUMPTION_ENABLED = 'true';
    const user = t.mock.method(User, 'findById', async () => ({ habiticaUserId: 'habitica' }) as any);
    let state: any = null;
    const read = t.mock.method(AiAccountState, 'findOne', (filter: any) => { assert.deepEqual(filter, { owner }); return query(state); });
    t.mock.method(AiAccountState, 'findOneAndUpdate', () => query(state));
    t.mock.method(AiAccountState.db, 'transaction', async (fn: any) => fn({}));
    const update = t.mock.method(AiAccountState, 'updateOne', async (filter: any, change: any, options: any) => {
        assert.deepEqual(filter, { owner });
        if (options.session) {
            state = { key: change.$set.key, keyUpdatedAt: change.$set.keyUpdatedAt };
            assert.deepEqual(change.$inc, { keyRevision: 1 });
            assert.equal(change.$set.activeGeneration, null);
            assert.equal('hour' in change.$set, false);
        }
        return {} as any;
    });
    assert.deepEqual((await invoke('get')).body, { configured: false, updatedAt: null, generationEnabled: true });
    state = {};
    assert.equal((await invoke('get')).body.updatedAt, null);
    const saved = await invoke('put', { apiKey: '  private-test-credential  ' });
    assert.equal(saved.body.configured, true);
    assert.ok(saved.body.updatedAt);
    assert.equal(JSON.stringify(saved.body).includes('private-test-credential'), false);
    assert.notEqual(state.key.ciphertext, 'private-test-credential');
    delete process.env.AI_RESUMPTION_KEYRING;
    assert.equal((await invoke('put', { apiKey: 'another-test-credential' })).body.code, 'AI_CONFIG_INVALID');
    assert.equal((await invoke('delete')).statusCode, 204);
    assert.equal((await invoke('get')).body.configured, false);
    assert.equal((await invoke('delete')).statusCode, 204);
    assert.equal((await invoke('put', { apiKey: 'short' })).statusCode, 400);
    assert.equal((await invoke('put', { apiKey: 'test-credential-long', owner: 'other' })).statusCode, 400);
    assert.equal((await invoke('get', undefined, null)).statusCode, 401);
    user.mock.mockImplementation(async () => null);
    assert.equal((await invoke('get')).body.code, 'ACCOUNT_NOT_FOUND');
    assert.equal((await invoke('delete')).statusCode, 404);
    user.mock.mockImplementation(async () => ({}) as any);
    read.mock.mockImplementation(() => { throw new Error('redacted-storage-detail'); });
    const failure = await invoke('get');
    assert.equal(failure.statusCode, 503);
    assert.equal(JSON.stringify(failure.body).includes('redacted-storage-detail'), false);
    assert.ok(update.mock.callCount() > 0);
});

test('AI endpoint omits optional retry metadata and keeps provider failures separate from app auth', async () => {
    for (const error of [new AiError(422, 'AI_KEY_INVALID', 'Klucz nie działa.'), new AiError(429, 'AI_LIMIT', 'Limit', 60)]) {
        const res = response();
        await (aiEndpoint(async () => { throw error; }) as any)({ user: { userId: owner } }, res);
        assert.equal(res.statusCode, error.status);
        assert.equal(res.body.retryAfterSeconds, error.retryAfterSeconds);
        assert.equal(res.headers['Cache-Control'], 'no-store');
    }
});
