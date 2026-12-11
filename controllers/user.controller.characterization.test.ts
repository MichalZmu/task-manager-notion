import { mockAiStore } from '../testing/ai-fixtures.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { User } from '../models/User.js';
import { updateHabiticaSettings } from './user.controller.js';
import { response } from '../testing/unit-fixtures.js';

const credentials = {
    habiticaUserId: '00000000-0000-4000-8000-000000000001',
    habiticaApiKey: '00000000-0000-4000-8000-000000000002',
};

test('Habitica settings preserve the public contract and never expose the stored key', async t => {
    mockAiStore(t);
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ success: true, data: { id: credentials.habiticaUserId } })));
    t.mock.method(User, 'exists', async () => null);
    const write = t.mock.method(User, 'findByIdAndUpdate', async (owner: any, update: any, options: any) => {
        assert.equal(owner, 'owner');
        assert.deepEqual(update, { $set: credentials });
        assert.equal(options.new, true); assert.equal(options.runValidators, true); assert.ok(options.session);
        return credentials as any;
    });
    const res = response();
    await updateHabiticaSettings({ user: { userId: 'owner' }, body: credentials } as any, res);
    assert.equal(write.mock.callCount(), 1);
    assert.deepEqual(res.body, { message: 'Potwierdzono i zapisano integrację.', integration: { configured: true, state: 'connected', habiticaUserId: credentials.habiticaUserId } });
    assert.equal(JSON.stringify(res.body).includes(credentials.habiticaApiKey), false);
});

test('invalid, unverified and conflicting Habitica settings do not update the account', async t => {
    mockAiStore(t);
    const write = t.mock.method(User, 'findByIdAndUpdate', async () => { throw new Error('must not write'); });
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 401 }));
    const exists = t.mock.method(User, 'exists', async () => ({ _id: 'another' }) as any);
    for (const [req, expected] of [
        [{ body: credentials }, 401],
        [{ user: { userId: 'owner' }, body: {} }, 400],
        [{ user: { userId: 'owner' }, body: credentials }, 502],
    ] as const) {
        const res = response();
        await updateHabiticaSettings(req as any, res);
        assert.equal(res.statusCode, expected);
    }
    fetch.mock.mockImplementation(async () => new Response(JSON.stringify({ success: true, data: { _id: credentials.habiticaUserId } })));
    const res = response();
    await updateHabiticaSettings({ user: { userId: 'owner' }, body: credentials } as any, res);
    assert.equal(res.statusCode, 409);
    assert.equal(exists.mock.callCount(), 1);
    assert.equal(write.mock.callCount(), 0);
});
