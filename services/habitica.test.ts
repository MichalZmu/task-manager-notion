import assert from 'node:assert/strict';
import { test } from 'node:test';
import { User } from '../models/User.js';
// Testy nie łączą się z bazą: findById i fetch są zastępowane w każdym scenariuszu.
process.env.MONGO_URI ??= 'mongodb://127.0.0.1:27017/habitica-unit-tests';
const { habiticaCompleteTask, habiticaUncompleteTask, habiticaUpdateTaskDifficulty, HabiticaRequestError } = await import('./habitica.js');
const { getHabiticaTasks } = await import('./state-service.js');

const taskId = 'e98ef1ab-8f68-4d30-83c5-a0c325a6f843';
const task = { id: taskId, text: 'Plan travel', type: 'todo', completed: false, tags: ['travel-id'], priority: 1.5, createdAt: '2026-07-14T10:30:00.000Z', date: '2026-08-01' };
const user = { habiticaUserId: 'habitica-user', habiticaApiKey: 'test-key' };

function json(data: unknown, status = 200) {
    return new Response(JSON.stringify({ success: status < 400, data }), { status, headers: { 'Content-Type': 'application/json' } });
}

test('resolves tag names and preserves priority, date and original tag IDs', async t => {
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) =>
        json(String(url).endsWith('/tags') ? [{ id: 'travel-id', name: 'Travel' }] : [task]),
    );
    const result = await getHabiticaTasks({ userId: 'user', type: 'todos' });
    assert.deepEqual(result[0].tags, ['travel-id']);
    assert.deepEqual(result[0].tagNames, ['Travel']);
    assert.equal(result[0].priority, 1.5);
    assert.equal(result[0].date, '2026-08-01');
    assert.equal(result[0].createdAt, '2026-07-14T10:30:00.000Z');
    assert.equal(fetchMock.mock.callCount(), 2);
});

test('untagged tasks require no tag API request', async t => {
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json([{ ...task, tags: [] }]));
    const result = await getHabiticaTasks({ userId: 'user', type: 'todos' });
    assert.deepEqual(result[0].tagNames, []);
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('concurrent completions score once using the authenticated user credentials', async t => {
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, options?: RequestInit) => {
        assert.equal((options?.headers as Record<string, string>)['x-api-user'], 'habitica-user');
        return json(String(url).endsWith('/score/up') ? { delta: 1 } : task);
    });
    const results = await Promise.all([habiticaCompleteTask('user', taskId), habiticaCompleteTask('user', taskId)]);
    assert.deepEqual(results, [{ id: taskId, completed: true }, { id: taskId, completed: true }]);
    assert.equal(fetchMock.mock.callCount(), 2);
    assert.equal(fetchMock.mock.calls[1].arguments[1]?.method, 'POST');
    assert.ok(String(fetchMock.mock.calls[1].arguments[0]).endsWith('/score/up'));
});

test('already completed tasks are returned without scoring again', async t => {
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json({ ...task, completed: true }));
    assert.deepEqual(await habiticaCompleteTask('user', taskId), { id: taskId, completed: true });
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('a score failure does not report success and permits a later retry', async t => {
    t.mock.method(User, 'findById', async () => user);
    let fail = true;
    t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
        if (!String(url).endsWith('/score/up')) return json(task);
        return fail ? json({}, 503) : json({ delta: 1 });
    });
    await assert.rejects(habiticaCompleteTask('user', taskId), error => error instanceof HabiticaRequestError && error.status === 502);
    fail = false;
    assert.deepEqual(await habiticaCompleteTask('user', taskId), { id: taskId, completed: true });
});

test('daily and habit tasks are not scored by the To Do completion endpoint', async t => {
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json({ ...task, type: 'daily' }));
    await assert.rejects(habiticaCompleteTask('user', taskId), error => error instanceof HabiticaRequestError && error.status === 400);
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('tasks requiring team approval are not marked completed', async t => {
    t.mock.method(User, 'findById', async () => user);
    t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) =>
        String(url).endsWith('/score/up') ? json({ requiresApproval: true }, 202) : json(task),
    );
    await assert.rejects(habiticaCompleteTask('user', taskId), error => error instanceof HabiticaRequestError && error.status === 409);
});

test('a missing task stops completion before scoring', async t => {
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json({}, 404));
    await assert.rejects(habiticaCompleteTask('user', taskId), error => error instanceof HabiticaRequestError && error.status === 404);
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('uncompletes a todo once and authenticates with the current user', async t => {
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, options?: RequestInit) => {
        assert.equal((options?.headers as Record<string, string>)['x-api-user'], 'habitica-user');
        return json(String(url).endsWith('/score/down') ? { delta: -1 } : { ...task, completed: true });
    });
    const results = await Promise.all([habiticaUncompleteTask('user', taskId), habiticaUncompleteTask('user', taskId)]);
    assert.deepEqual(results, [{ id: taskId, completed: false }, { id: taskId, completed: false }]);
    assert.equal(fetchMock.mock.callCount(), 2);
    assert.equal(fetchMock.mock.calls[1].arguments[1]?.method, 'POST');
    assert.ok(String(fetchMock.mock.calls[1].arguments[0]).endsWith('/score/down'));
});

test('an already open todo is not scored down again', async t => {
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json(task));
    assert.deepEqual(await habiticaUncompleteTask('user', taskId), { id: taskId, completed: false });
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('a failed undo permits retry without reporting success', async t => {
    t.mock.method(User, 'findById', async () => user);
    let fail = true;
    t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
        if (!String(url).endsWith('/score/down')) return json({ ...task, completed: true });
        return fail ? json({}, 503) : json({ delta: -1 });
    });
    await assert.rejects(habiticaUncompleteTask('user', taskId), error => error instanceof HabiticaRequestError && error.status === 502);
    fail = false;
    assert.deepEqual(await habiticaUncompleteTask('user', taskId), { id: taskId, completed: false });
});

test('undo waits for a completion in flight on the same task', async t => {
    t.mock.method(User, 'findById', async () => user);
    let completed = false;
    const directions: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
        const path = String(url);
        if (path.endsWith('/score/up') || path.endsWith('/score/down')) {
            directions.push(path.endsWith('/up') ? 'up' : 'down');
            completed = path.endsWith('/up');
            return json({});
        }
        return json({ ...task, completed });
    });
    await Promise.all([habiticaCompleteTask('user', taskId), habiticaUncompleteTask('user', taskId)]);
    assert.deepEqual(directions, ['up', 'down']);
    assert.equal(completed, false);
});

test('undo rejects non-todo tasks before scoring', async t => {
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json({ ...task, type: 'daily', completed: true }));
    await assert.rejects(habiticaUncompleteTask('user', taskId), error => error instanceof HabiticaRequestError && error.status === 400);
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('updates all four difficulty levels using a partial authenticated PUT', async t => {
    t.mock.method(User, 'findById', async () => user);
    for (const priority of [0.1, 1, 1.5, 2]) {
        const fetchMock = t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, options?: RequestInit) => {
            assert.equal((options?.headers as Record<string, string>)['x-api-user'], user.habiticaUserId);
            assert.equal((options?.headers as Record<string, string>)['x-api-key'], user.habiticaApiKey);
            if (options?.method === 'PUT') {
                assert.deepEqual(JSON.parse(options.body as string), { priority });
                assert.ok(String(url).endsWith(`/tasks/${taskId}`));
                return json({ ...task, priority });
            }
            return json({ ...task, priority: priority === 1 ? 2 : 1 });
        });
        assert.deepEqual(await habiticaUpdateTaskDifficulty('user', taskId, priority), { id: taskId, priority });
        assert.equal(fetchMock.mock.callCount(), 2);
        fetchMock.mock.restore();
    }
});

test('does not update an unchanged difficulty', async t => {
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json(task));
    assert.deepEqual(await habiticaUpdateTaskDifficulty('user', taskId, 1.5), { id: taskId, priority: 1.5 });
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('rejects invalid difficulty levels before calling Habitica', async t => {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json(task));
    for (const priority of [0, -1, 3, 4, NaN]) {
        await assert.rejects(habiticaUpdateTaskDifficulty('user', taskId, priority), error => error instanceof HabiticaRequestError && error.status === 400);
    }
    assert.equal(fetchMock.mock.callCount(), 0);
});

test('does not update difficulty on non-todo tasks', async t => {
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json({ ...task, type: 'reward' }));
    await assert.rejects(habiticaUpdateTaskDifficulty('user', taskId, 2), error => error instanceof HabiticaRequestError && error.status === 400);
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('reports difficulty update failures and unconfirmed results', async t => {
    t.mock.method(User, 'findById', async () => user);
    let fail = true;
    t.mock.method(globalThis, 'fetch', async (_url: string | URL | Request, options?: RequestInit) => {
        if (options?.method !== 'PUT') return json(task);
        return fail ? json({}, 503) : json(task);
    });
    await assert.rejects(habiticaUpdateTaskDifficulty('user', taskId, 2), error => error instanceof HabiticaRequestError && error.status === 502);
    fail = false;
    await assert.rejects(habiticaUpdateTaskDifficulty('user', taskId, 2), error => error instanceof HabiticaRequestError && error.status === 409);
});
