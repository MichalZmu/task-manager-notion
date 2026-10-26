import assert from 'node:assert/strict';
import { test, beforeEach, afterEach, mock } from 'node:test';
import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { defaultStatisticsLayout, normalizeStatisticsLayout, StatisticsLayout } from '../services/statistics-layout.js';
process.env.JWT_SECRET ??= 'statistics-layout-tests';
const router = (await import('./user.routes.js')).default;
const accountA = '000000000000000000000001';
const accountB = '000000000000000000000002';
beforeEach(() => mock.method(User, 'exists', async () => ({ _id: accountA }) as any));
afterEach(() => mock.restoreAll());
async function invoke(method: 'get' | 'put', body?: unknown, owner: string | null = accountA) {
    const token = owner && jwt.sign({ userId: owner }, process.env.JWT_SECRET!);
    const req = { headers: token ? { authorization: `Bearer ${token}` } : {}, body };
    const res = { statusCode: 200, body: undefined as any, status(code: number) { this.statusCode = code; return this; }, json(value: unknown) { this.body = value; return this; } };
    const route = (router as any).stack.find((layer: any) => layer.route?.path === '/statistics-layout' && layer.route.methods[method]);
    for (const handler of route.route.stack) {
        await handler.handle(req, res, () => {});
        if (res.body !== undefined) break;
    }
    return res;
}

test('layout read and write require a session before touching storage', async t => {
    const read = t.mock.method(User, 'findById', () => { throw new Error('no storage access'); });
    const write = t.mock.method(User, 'findByIdAndUpdate', () => { throw new Error('no storage access'); });
    assert.equal((await invoke('get', undefined, null)).statusCode, 401);
    assert.equal((await invoke('put', defaultStatisticsLayout(), null)).statusCode, 401);
    assert.equal(read.mock.callCount(), 0); assert.equal(write.mock.callCount(), 0);
});

test('settings persist across sessions, bind to JWT owner, use last write and touch only the layout', async t => {
    const otherFields = { goals: { dailyTarget: 3 }, habiticaPreferences: { pinnedTaskIds: ['pin'] }, googleSub: 'google-id', habiticaApiKey: 'integration-key' };
    const accounts = new Map<string, any>([[accountA, { ...otherFields }], [accountB, { ...otherFields }]]);
    t.mock.method(User, 'findById', (id: any) => ({ lean: async () => accounts.get(id) }) as any);
    t.mock.method(User, 'findByIdAndUpdate', (id: any, update: any, options: any) => {
        assert.deepEqual(Object.keys(update), ['$set']);
        assert.deepEqual(Object.keys(update.$set), ['statisticsLayout']);
        assert.equal(options.runValidators, true);
        accounts.get(id).statisticsLayout = update.$set.statisticsLayout;
        return { lean: async () => accounts.get(id) } as any;
    });
    assert.deepEqual((await invoke('get')).body.layout, defaultStatisticsLayout());
    const first: StatisticsLayout = { version: 1, tiles: [{ id: 'todo-summary', visible: false }, { id: 'focus-report', visible: true }] };
    assert.deepEqual((await invoke('put', first)).body.layout, normalizeStatisticsLayout(first));
    // A second session for account A reads the same stored settings.
    assert.deepEqual((await invoke('get', undefined, accountA)).body.layout, normalizeStatisticsLayout(first));
    assert.deepEqual((await invoke('get', undefined, accountB)).body.layout, defaultStatisticsLayout());
    const second: StatisticsLayout = { version: 1, tiles: [] };
    await invoke('put', second);
    assert.deepEqual((await invoke('get')).body.layout, normalizeStatisticsLayout(second));
    assert.deepEqual(accounts.get(accountB), otherFields);
    for (const [key, value] of Object.entries(otherFields)) assert.deepEqual(accounts.get(accountA)[key], value);
    const before = structuredClone(accounts.get(accountA));
    for (const invalid of [{ ...first, owner: accountB }, { ...first, version: 2 }, { version: 1, tiles: [first.tiles[0], first.tiles[0]] }, { version: 1, tiles: [{ id: 'fake', visible: true }] }, { version: 1, tiles: [{ id: 'focus-report', visible: 1 }] }]) {
        assert.equal((await invoke('put', invalid)).statusCode, 400);
        assert.deepEqual(accounts.get(accountA), before);
    }
});

test('missing account and storage failures return errors instead of fabricated defaults', async t => {
    t.mock.method(User, 'findById', () => ({ lean: async () => null }) as any);
    assert.equal((await invoke('get')).statusCode, 404);
    t.mock.method(User, 'findById', () => { throw new Error('offline'); });
    assert.equal((await invoke('get')).statusCode, 500);
});
