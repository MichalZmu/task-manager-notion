import assert from 'node:assert/strict';
import { test } from 'node:test';
import { User } from '../models/User.js';
// Testy nie łączą się z bazą: findById i fetch są zastępowane w każdym scenariuszu.
process.env.MONGO_URI ??= 'mongodb://127.0.0.1:27017/habitica-unit-tests';
const { habiticaCompleteTask, habiticaUncompleteTask, habiticaUpdateTaskDifficulty, HabiticaRequestError } = await import('./habitica.js');
const { getHabiticaTasks, getDailyStats } = await import('./state-service.js');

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
    let completed = false;
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, options?: RequestInit) => {
        assert.equal((options?.headers as Record<string, string>)['x-api-user'], 'habitica-user');
        if (String(url).endsWith('/score/up')) { completed = true; return json({ delta: 1 }); }
        return json({ ...task, completed });
    });
    const results = await Promise.all([habiticaCompleteTask('user', taskId), habiticaCompleteTask('user', taskId)]);
    assert.deepEqual(results, [{ id: taskId, completed: true }, { id: taskId, completed: true }]);
    assert.equal(fetchMock.mock.callCount(), 3);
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
    let completed = false;
    t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
        if (!String(url).endsWith('/score/up')) return json({ ...task, completed });
        if (fail) return json({}, 503);
        completed = true;
        return json({ delta: 1 });
    });
    await assert.rejects(habiticaCompleteTask('user', taskId), error => error instanceof HabiticaRequestError && error.status === 502);
    fail = false;
    assert.deepEqual(await habiticaCompleteTask('user', taskId), { id: taskId, completed: true });
});

test('habit tasks are not scored by the completion endpoint', async t => {
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json({ ...task, type: 'habit' }));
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
    let completed = true;
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, options?: RequestInit) => {
        assert.equal((options?.headers as Record<string, string>)['x-api-user'], 'habitica-user');
        if (String(url).endsWith('/score/down')) { completed = false; return json({ delta: -1 }); }
        return json({ ...task, completed });
    });
    const results = await Promise.all([habiticaUncompleteTask('user', taskId), habiticaUncompleteTask('user', taskId)]);
    assert.deepEqual(results, [{ id: taskId, completed: false }, { id: taskId, completed: false }]);
    assert.equal(fetchMock.mock.callCount(), 3);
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
    let completed = true;
    t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
        if (!String(url).endsWith('/score/down')) return json({ ...task, completed });
        if (fail) return json({}, 503);
        completed = false;
        return json({ delta: -1 });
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

test('undo rejects rewards before scoring', async t => {
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json({ ...task, type: 'reward', completed: true }));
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


test('maps Daily due states and group restrictions without exposing assignment data', async t => {
    t.mock.method(User, 'findById', async () => user);
    const daily = { ...task, type: 'daily', tags: [] };
    t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
        assert.ok(String(url).endsWith('/tasks/user?type=dailys'));
        return json([
            { ...daily, isDue: true }, { ...daily, isDue: false }, daily,
            { ...daily, isDue: true, group: { id: 'team', assignedUsers: ['someone'] } },
            { ...daily, group: { assignedUsers: [], approval: { required: false } } },
        ]);
    });
    const result = await getHabiticaTasks({ userId: 'user', type: 'dailys' });
    assert.deepEqual(result.map(task => task.isDue), [true, false, undefined, true, undefined]);
    assert.deepEqual(result.map(task => task.unsupportedGroupTask), [false, false, false, true, false]);
    assert.equal('group' in result[3], false);
});

test('Daily completion, retry and undo confirm actual server state and score once per change', async t => {
    t.mock.method(User, 'findById', async () => user);
    let completed = false;
    const scores: string[] = [];
    const calls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, options?: RequestInit) => {
        const path = String(url);
        calls.push(path);
        assert.equal((options?.headers as Record<string, string>)['x-api-user'], user.habiticaUserId);
        if (path.includes('/score/')) {
            scores.push(path.endsWith('/up') ? 'up' : 'down');
            completed = path.endsWith('/up');
            return json({});
        }
        return json({ ...task, type: 'daily', isDue: true, completed });
    });
    await Promise.all([habiticaCompleteTask('user', taskId), habiticaCompleteTask('user', taskId)]);
    assert.equal(calls.length, 3);
    await habiticaCompleteTask('user', taskId);
    await habiticaUncompleteTask('user', taskId);
    await habiticaUncompleteTask('user', taskId);
    assert.deepEqual(scores, ['up', 'down']);
});

test('retry after a lost score response reads the completed Daily without scoring twice', async t => {
    t.mock.method(User, 'findById', async () => user);
    let completed = false;
    let scores = 0;
    t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
        if (String(url).includes('/score/')) {
            scores++;
            completed = true;
            throw new Error('Response lost');
        }
        return json({ ...task, type: 'daily', isDue: true, completed });
    });
    await assert.rejects(habiticaCompleteTask('user', taskId));
    assert.deepEqual(await habiticaCompleteTask('user', taskId), { id: taskId, completed: true });
    assert.equal(scores, 1);
});

test('Daily score and confirmation failures never report success', async t => {
    t.mock.method(User, 'findById', async () => user);
    for (const failure of ['read', 'score', 'confirmation', 'unchanged']) {
        let reads = 0;
        const fetchMock = t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
            if (String(url).includes('/score/')) return failure === 'score' ? json({}, 503) : json({});
            reads++;
            if (failure === 'read' || failure === 'confirmation' && reads > 1) return json({}, 503);
            return json({ ...task, type: 'daily', isDue: true });
        });
        await assert.rejects(habiticaCompleteTask('user', taskId), error => error instanceof HabiticaRequestError);
        fetchMock.mock.restore();
    }
});

test('rejects unavailable Daily and unsupported group tasks for both directions before scoring', async t => {
    t.mock.method(User, 'findById', async () => user);
    for (const extra of [
        { isDue: false }, {}, { isDue: true, group: { id: 'team' } },
        { isDue: true, group: { taskId: 'original' } },
        { isDue: true, group: { assignedUsers: ['someone'] } },
        { isDue: true, group: { approval: { required: true } } },
        { isDue: true, userId: 'another-user' },
    ]) {
        const fetchMock = t.mock.method(globalThis, 'fetch', async () => json({ ...task, type: 'daily', ...extra }));
        await assert.rejects(habiticaCompleteTask('user', taskId), error => error instanceof HabiticaRequestError);
        await assert.rejects(habiticaUncompleteTask('user', taskId), error => error instanceof HabiticaRequestError);
        assert.equal(fetchMock.mock.callCount(), 2);
        fetchMock.mock.restore();
    }
});

test('Daily difficulty remains read only on the backend', async t => {
    t.mock.method(User, 'findById', async () => user);
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => json({ ...task, type: 'daily', isDue: true }));
    await assert.rejects(habiticaUpdateTaskDifficulty('user', taskId, 2), error => error instanceof HabiticaRequestError && error.status === 400);
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('daily stats count only confirmed due tasks and reflect the next Habitica day', async t => {
    t.mock.method(User, 'findById', async () => user);
    let completed = true;
    t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
        assert.equal(String(url).includes('/cron'), false);
        return json(String(url).endsWith('type=dailys') ? [
            { ...task, type: 'daily', isDue: true, completed },
            { ...task, type: 'daily', isDue: false, completed: true },
            { ...task, type: 'daily', completed: true },
        ] : [task]);
    });
    const opts = { date: '2026-10-16', timezone: 'Europe/Warsaw', includeTasks: true, userId: 'user' };
    assert.deepEqual((await getDailyStats(opts)).daily, { done: 1, remaining: 0, total: 1 });
    completed = false;
    assert.deepEqual((await getDailyStats(opts)).daily, { done: 0, remaining: 1, total: 1 });
});
