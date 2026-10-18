import assert from 'node:assert/strict';
import { test, beforeEach, afterEach, mock } from 'node:test';
import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { FocusSession } from '../models/FocusSession.js';
import { defaultGoals } from '../services/productivity-contract.js';
process.env.JWT_SECRET ??= 'productivity-unit-tests';
process.env.NOTION_KEY ??= 'unused';
process.env.NOTION_DATABASE_ID ??= 'unused';
process.env.MONGO_URI ??= 'mongodb://127.0.0.1:27017/productivity-unit-tests';
const userRouter = (await import('./user.routes.js')).default;
const { focusRouter } = await import('./focus.routes.js');
beforeEach(() => { mock.method(User, 'exists', async () => ({ _id: '000000000000000000000001' }) as any); });
afterEach(() => mock.restoreAll());
const owner = '000000000000000000000001';

// Exercise the actual Express middleware/handlers without opening a listening socket.
async function invoke(router: any, method: string, path: string, options: any = {}) {
    const token = jwt.sign({ userId: owner, email: 'test@example.test' }, process.env.JWT_SECRET!);
    const request = { headers: options.anonymous ? {} : { authorization: `Bearer ${token}` }, body: options.body ?? {}, query: options.query ?? {}, params: options.params ?? {} };
    const response = { statusCode: 200, body: undefined as any,
        status(code: number) { this.statusCode = code; return this; },
        json(body: unknown) { this.body = body; return this; },
    };
    for (const layer of router.stack) {
        if (response.body !== undefined) break;
        if (!layer.route) { await layer.handle(request, response, () => {}); continue; }
        if (layer.route.path !== path || !layer.route.methods[method]) continue;
        for (const handler of layer.route.stack) {
            await handler.handle(request, response, () => {});
            if (response.body !== undefined) break;
        }
        break;
    }
    return response;
}

test('all new resources require authentication before touching storage', async t => {
    const db = t.mock.method(User, 'findById', () => { throw new Error('must not read'); });
    const focusDb = t.mock.method(FocusSession, 'findOne', () => { throw new Error('must not read'); });
    for (const [router, method, path] of [
        [userRouter, 'get', '/goals'], [userRouter, 'put', '/goals'],
        [userRouter, 'get', '/habitica-preferences'], [userRouter, 'put', '/habitica-preferences'],
        [focusRouter, 'get', '/'], [focusRouter, 'post', '/'], [focusRouter, 'get', '/summary'], [focusRouter, 'post', '/:id/action'],
    ] as const) assert.equal((await invoke(router, method, path, { anonymous: true })).statusCode, 401);
    assert.equal(db.mock.callCount(), 0);
    assert.equal(focusDb.mock.callCount(), 0);
});

test('goals read/write bind exclusively to JWT owner and preserve all four fields', async t => {
    t.mock.method(User, 'findById', (id: any) => {
        assert.equal(id, owner);
        return { lean: async () => ({ goals: undefined }) } as any;
    });
    const read = await invoke(userRouter, 'get', '/goals');
    assert.deepEqual(read.body.goals, defaultGoals());
    assert.equal(typeof read.body.message, 'string');
    const goals = { dailyTarget: 3, todoTarget: null, focusMinutesTarget: 90, consistencyDaysTarget: 5 };
    t.mock.method(User, 'findByIdAndUpdate', (id: any, update: any) => {
        assert.equal(id, owner);
        assert.deepEqual(update, { $set: { goals } });
        return { lean: async () => ({ goals }) } as any;
    });
    assert.deepEqual((await invoke(userRouter, 'put', '/goals', { body: goals })).body.goals, goals);
    assert.equal((await invoke(userRouter, 'put', '/goals', { body: { ...goals, focusMinutesTarget: 1441 } })).statusCode, 400);
    assert.equal((await invoke(userRouter, 'put', '/goals', { body: { ...goals, owner: 'another' } })).statusCode, 400);
});

test('filter update uses a narrow path and cannot overwrite concurrent pins or other account settings', async t => {
    t.mock.method(User, 'findByIdAndUpdate', (id: any, update: any) => {
        assert.equal(id, owner);
        assert.deepEqual(update, { $set: { 'habiticaPreferences.todos.tagId': 'work' } });
        return { lean: async () => ({ habiticaPreferences: { pinnedTaskIds: ['existing'], todos: { tagId: 'work' } } }) } as any;
    });
    const result = await invoke(userRouter, 'put', '/habitica-preferences', { body: { todos: { tagId: 'work' } } });
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body.preferences.pinnedTaskIds, ['existing']);
    assert.equal(result.body.preferences.todos.status, 'all');
    assert.equal(result.body.preferences.pomodoro.workMinutes, 25);
});

test('foreign focus session is queried with JWT owner; invalid dates and payloads are rejected', async t => {
    t.mock.method(FocusSession, 'findOne', (query: any) => {
        assert.deepEqual(query, { _id: '000000000000000000000002', owner });
        return { lean: async () => null } as any;
    });
    const action = await invoke(focusRouter, 'post', '/:id/action', {
        params: { id: '000000000000000000000002' }, body: { action: 'finish', version: 0, operationId: '00000000-0000-4000-8000-000000000001' },
    });
    assert.equal(action.statusCode, 404);
    for (const date of ['2026-02-31', 'not-a-date']) assert.equal((await invoke(focusRouter, 'get', '/summary', { query: { date } })).statusCode, 400);
    assert.equal((await invoke(focusRouter, 'post', '/', { body: { owner: 'another', taskId: 'invalid' } })).statusCode, 400);
});
