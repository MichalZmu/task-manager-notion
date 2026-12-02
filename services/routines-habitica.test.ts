import assert from 'node:assert/strict';
import { test } from 'node:test';
import { User } from '../models/User.js';
import { completeHabiticaRoutineHabit, habiticaDay, readHabiticaRoutines, RoutineHabitIneligibleError, RoutinesContextChangedError, RoutinesIntegrationMissingError, RoutinesUpstreamError, validateNewHabitIds } from './routines-habitica.js';

const owner = '507f1f77bcf86cd799439011';
const habiticaUserId = 'e98ef1ab-8f68-4d30-83c5-a0c325a6f843';
const apiKey = 'test-key';
const id = 'd105e108-11f5-4e40-9934-b8d4f9001254';
const habits = (entries: unknown[] = []) => Response.json({ success: true, data: entries });
const profile = (preferences: unknown = {}) => Response.json({ success: true, data: { preferences } });
const baseHabit = (id = 'd105e108-11f5-4e40-9934-b8d4f9001254') => ({ id, text: 'Habit', type: 'habit', userId: habiticaUserId, up: true, history: [] });

test('personal Habitica habits with default group metadata remain selectable and assignable', async t => {
    t.mock.method(User, 'findById', async () => ({ habiticaUserId, habiticaApiKey: apiKey }));
    // Habitica serializes empty nested objects and the default assignedUsers array.
    const groups = [undefined, null, {}, { assignedUsers: [] }, { assignedUsers: [], completedBy: {} }];
    const personal = groups.map((group, index) => ({ ...baseHabit(`personal-${index}`), group }));
    const entries = [...personal,
        { ...baseHabit('group-habit'), group: { id: 'real-group', assignedUsers: [habiticaUserId] } },
        { ...baseHabit('foreign-habit'), userId: 'another-owner', group: {} },
        { ...baseHabit('negative-habit'), up: false, group: {} },
    ];
    t.mock.method(globalThis, 'fetch', async (url: any) => {
        const path = String(url);
        if (path.endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')) return profile({});
        assert.ok(path.endsWith('/tasks/user?type=habits'));
        return habits(entries);
    });
    const result = await readHabiticaRoutines(owner);
    assert.deepEqual(result.habits.map(habit => habit.id), personal.map(habit => habit.id));
    assert.ok(result.habits.every(habit => habit.available && habit.state === 'open'));
    await validateNewHabitIds(owner, habiticaUserId, personal.map(habit => habit.id));
    await assert.rejects(validateNewHabitIds(owner, habiticaUserId, ['group-habit']), RoutinesUpstreamError);
});

test('personal habits with default group metadata can be scored and confirmed without admitting group tasks', async t => {
    const now = new Date('2026-12-02T12:00:00Z');
    const dayId = habiticaDay(now, 0, 0).id;
    t.mock.method(User, 'findById', async () => ({ habiticaUserId, habiticaApiKey: apiKey }));
    let scored = false;
    let group: Record<string, unknown> = { assignedUsers: [], completedBy: {} };
    let scoreCount = 0;
    t.mock.method(globalThis, 'fetch', async (url: any, init: RequestInit = {}) => {
        const path = String(url);
        if (path.endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')) return profile({});
        if (path.endsWith('/score/up')) {
            assert.equal(init.method, 'POST');
            scoreCount++;
            scored = true;
            return Response.json({ success: true, data: {} });
        }
        assert.ok(path.endsWith('/tasks/user?type=habits'));
        return habits([{ ...baseHabit(), group, history: scored ? [{ date: now.getTime(), scoredUp: 1 }] : [] }]);
    });
    assert.equal(await completeHabiticaRoutineHabit(owner, habiticaUserId, id, dayId, now, () => now), 'done');
    assert.equal(scoreCount, 1);
    group = { id: 'real-group', assignedUsers: [habiticaUserId] };
    await assert.rejects(completeHabiticaRoutineHabit(owner, habiticaUserId, id, dayId, now, () => now), RoutineHabitIneligibleError);
    assert.equal(scoreCount, 1, 'a real group task must not be scored');
});

test('day calculation applies signed offsets, dayStart and date boundaries in UTC', () => {
    const now = new Date('2026-01-01T01:00:00.000Z');
    assert.deepEqual(habiticaDay(now, -120, 3), {
        id: '2026-01-01T01:00:00.000Z', startsAt: '2026-01-01T01:00:00.000Z',
        endsAt: '2026-01-02T01:00:00.000Z', timezoneOffset: -120, dayStart: 3,
    });
    assert.equal(habiticaDay(new Date('2026-03-01T01:59:00Z'), 300, 3).startsAt, '2026-02-28T08:00:00.000Z');
    assert.equal(habiticaDay(new Date('2026-03-01T03:00:00Z'), 0, 3).startsAt, '2026-03-01T03:00:00.000Z');
    assert.equal(habiticaDay(new Date('2026-03-01T02:59:00Z'), 0, 3).startsAt, '2026-02-28T03:00:00.000Z');
    assert.equal(habiticaDay(new Date('2026-01-01T00:00:00Z'), 0, 0).startsAt, '2026-01-01T00:00:00.000Z');
    assert.equal(habiticaDay(new Date('2026-01-01T00:00:00Z'), 0, 0).endsAt, '2026-01-02T00:00:00.000Z');
});

test('missing credentials return an empty nonconfigured catalogue', async t => {
    t.mock.method(User, 'findById', async () => ({ habiticaUserId, habiticaApiKey: undefined }));
    assert.deepEqual(await readHabiticaRoutines(owner), { integration: { configured: false, state: 'missing' }, day: null, habits: [] });
    t.mock.method(User, 'findById', async () => null);
    await assert.rejects(readHabiticaRoutines(owner), RoutinesIntegrationMissingError);
});

test('reads profile and numeric history with one captured account and filters eligible habits', async t => {
    const user = { habiticaUserId, habiticaApiKey: apiKey };
    t.mock.method(User, 'findById', async () => user);
    const start = Date.parse('2026-06-15T04:00:00Z');
    const data = [
        { ...baseHabit(), history: [{ date: start, scoredUp: 1 }, { date: start + 86_400_000, scoredUp: 10 }] },
        { ...baseHabit('d205e108-11f5-4e40-9934-b8d4f9001254'), history: [{ date: start, scoredUp: 0 }] },
        { ...baseHabit('d305e108-11f5-4e40-9934-b8d4f9001254'), up: false },
        { ...baseHabit('d405e108-11f5-4e40-9934-b8d4f9001254'), type: 'todo' },
        { ...baseHabit('d505e108-11f5-4e40-9934-b8d4f9001254'), userId: 'foreign' },
        { ...baseHabit('d605e108-11f5-4e40-9934-b8d4f9001254'), group: { id: 'group' } },
    ];
    t.mock.method(globalThis, 'fetch', async (url: any, init: RequestInit) => {
        const headers = init.headers as Record<string, string>;
        assert.equal(headers['x-api-user'], habiticaUserId);
        assert.equal(headers['x-api-key'], apiKey);
        return String(url).endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')
            ? profile({ dayStart: 4, timezoneOffset: 0 }) : habits(data);
    });
    const result = await readHabiticaRoutines(owner, new Date('2026-06-15T12:00:00Z'));
    assert.deepEqual(result.integration, { configured: true, state: 'configured', habiticaUserId });
    assert.equal(result.day?.startsAt, '2026-06-15T04:00:00.000Z');
    assert.deepEqual(result.habits.map(({ id, state }) => [id, state]), [
        [data[0]!.id, 'done'], [data[1]!.id, 'open'],
    ]);
    await validateNewHabitIds(owner, habiticaUserId, [data[0]!.id]);
    await validateNewHabitIds(owner, habiticaUserId, []);
    await assert.rejects(validateNewHabitIds(owner, habiticaUserId, ['bad-id']), RoutinesUpstreamError);
    t.mock.method(User, 'findById', async () => ({}));
    await assert.rejects(validateNewHabitIds(owner, habiticaUserId, [data[0]!.id]), RoutinesIntegrationMissingError);
});

test('rejects invalid profile, habits and failed upstream responses explicitly', async t => {
    t.mock.method(User, 'findById', async () => ({ habiticaUserId, habiticaApiKey: apiKey }));
    for (const [profileData, habitData] of [
        [null, []], [{}, []], [{ preferences: { dayStart: 24 } }, []], [{ preferences: { timezoneOffset: 'bad' } }, []],
        [{ preferences: {} }, {}], [{ preferences: {} }, [null]], [{ preferences: {} }, [{ ...baseHabit(), history: [{ date: '2026-01-01', scoredUp: 1 }] }]],
        [{ preferences: {} }, [{ ...baseHabit(), up: 'yes' }]], [{ preferences: {} }, [{ ...baseHabit(), group: 'oops' }]],
    ]) {
        t.mock.method(globalThis, 'fetch', async (url: any) => String(url).endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')
            ? Response.json({ success: true, data: profileData }) : habits(habitData as any));
        await assert.rejects(readHabiticaRoutines(owner), RoutinesUpstreamError, JSON.stringify([profileData, habitData]));
        t.mock.reset();
        t.mock.method(User, 'findById', async () => ({ habiticaUserId, habiticaApiKey: apiKey }));
    }
    for (const response of [new Response('{}', { status: 503 }), new Response('no json'), Response.json({ success: false, data: [] }), Response.json({ success: true })]) {
        t.mock.method(globalThis, 'fetch', async (url: any) => String(url).endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset') ? profile({}) : response);
        await assert.rejects(readHabiticaRoutines(owner), RoutinesUpstreamError);
        t.mock.reset();
        t.mock.method(User, 'findById', async () => ({ habiticaUserId, habiticaApiKey: apiKey }));
    }
});

test('account switches during an upstream read become a context conflict', async t => {
    let calls = 0;
    t.mock.method(User, 'findById', async () => ++calls < 2
        ? { habiticaUserId, habiticaApiKey: apiKey }
        : { habiticaUserId: 'b98ef1ab-8f68-4d30-83c5-a0c325a6f843', habiticaApiKey: 'other' });
    t.mock.method(globalThis, 'fetch', async (url: any) => String(url).endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset') ? profile({}) : habits([]));
    await assert.rejects(readHabiticaRoutines(owner), RoutinesContextChangedError);
});

test('day preferences default missing offset and start independently', async t => {
    t.mock.method(User, 'findById', async () => ({ habiticaUserId, habiticaApiKey: apiKey }));
    let preferences: unknown = { dayStart: 2 };
    t.mock.method(globalThis, 'fetch', async (url: any) => String(url).endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')
        ? profile(preferences) : habits([]));
    const noOffset = await readHabiticaRoutines(owner, new Date('2026-05-01T12:00:00Z'));
    assert.equal(noOffset.day?.timezoneOffset, 0);
    preferences = { timezoneOffset: 60 };
    const noStart = await readHabiticaRoutines(owner, new Date('2026-05-01T12:00:00Z'));
    assert.equal(noStart.day?.dayStart, 0);
});

test('only positive history inside the account day counts even for weekly habits with existing counters', async t => {
    t.mock.method(User, 'findById', async () => ({ habiticaUserId, habiticaApiKey: apiKey }));
    const start = Date.parse('2026-07-01T03:00:00Z');
    const end = start + 86_400_000;
    const samples = [
        { date: start - 1, scoredUp: 2 },
        { date: start, scoredUp: 1 },
        { date: end - 1, scoredUp: 1 },
        { date: end, scoredUp: 1 },
        { date: start + 1, scoredUp: 0, scoredDown: 1 },
    ];
    const data = samples.map((entry, index) => ({
        ...baseHabit(`00000000-0000-4000-8000-00000000000${index}`),
        frequency: 'weekly', counterUp: 20, value: 20, completed: true, history: [entry],
    }));
    t.mock.method(globalThis, 'fetch', async (url: any) =>
        String(url).endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')
            ? profile({ dayStart: 4, timezoneOffset: -60 }) : habits(data));
    const result = await readHabiticaRoutines(owner, new Date('2026-07-01T12:00:00Z'));
    assert.equal(result.day?.startsAt, new Date(start).toISOString());
    assert.deepEqual(result.habits.map(habit => habit.state), ['open', 'done', 'done', 'open', 'open']);
});

test('routine completion validates eligibility and account day, scores only once, and resolves only from positive history', async t => {
    const now = new Date();
    const dayId = habiticaDay(now, 0, 0).id;
    const existingScore = { ...baseHabit(), history: [{ date: now.getTime(), scoredUp: 1 }] };
    const eligibleHabit = { ...baseHabit(), history: undefined };
    const accountReads = async () => ({ habiticaUserId, habiticaApiKey: apiKey });
    t.mock.method(User, 'findById', accountReads);
    let scoreCount = 0;
    let scoreDownCount = 0;
    let history: unknown[] = [];
    let loseResponse = false;
    let confirmErrorResponse = false;
    t.mock.method(globalThis, 'fetch', async (url: any, init: RequestInit = {}) => {
        const path = String(url);
        const headers = init.headers as Record<string, string> | undefined;
        if (path.endsWith('/score/down')) { scoreDownCount++; return Response.json({ success: true, data: {} }); }
        if (path.endsWith('/score/up')) {
            scoreCount++; assert.equal(init.method, 'POST');
            assert.equal(headers?.['x-api-user'], habiticaUserId); assert.equal(headers?.['x-api-key'], apiKey);
            if (!loseResponse || confirmErrorResponse) history = [{ date: Date.now(), scoredUp: 1 }];
            const lose = loseResponse; loseResponse = false;
            confirmErrorResponse = false;
            return lose ? new Response('{}', { status: 502 }) : Response.json({ success: true, data: {} });
        }
        if (path.endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')) return profile({});
        const data = path.includes('/score/up') ? [] : [
            { ...(history.length ? { ...eligibleHabit, history } : eligibleHabit) },
        ];
        if (path.includes('/tasks/user')) return habits(data);
        return new Response('{}', { status: 404 });
    });
    history = [existingScore.history![0]];
    assert.equal(await completeHabiticaRoutineHabit(owner, habiticaUserId, id, dayId, now), 'done');
    assert.equal(scoreCount, 0, 'existing positive history short-circuits the external POST');
    history = [];
    assert.equal(await completeHabiticaRoutineHabit(owner, habiticaUserId, id, dayId, now), 'done');
    assert.equal(scoreCount, 1);
    history = [];
    loseResponse = true;
    assert.equal(await completeHabiticaRoutineHabit(owner, habiticaUserId, id, dayId, now), 'uncertain');
    assert.equal(scoreCount, 2);
    loseResponse = true; confirmErrorResponse = true;
    assert.equal(await completeHabiticaRoutineHabit(owner, habiticaUserId, id, dayId, now), 'done');
    assert.equal(scoreCount, 3);
    assert.equal(scoreDownCount, 0);
    history = [];
    const accountB = 'b98ef1ab-8f68-4d30-83c5-a0c325a6f843';
    t.mock.method(User, 'findById', async () => ({ habiticaUserId: accountB, habiticaApiKey: 'other' }));
    await assert.rejects(completeHabiticaRoutineHabit(owner, habiticaUserId, id, dayId, now), RoutinesIntegrationMissingError);
    t.mock.method(User, 'findById', accountReads);
    await assert.rejects(completeHabiticaRoutineHabit(owner, habiticaUserId, id, 'old-day', now), RoutinesContextChangedError);
    t.mock.method(globalThis, 'fetch', async (url: any) => String(url).endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')
        ? profile({}) : habits([{ ...eligibleHabit, up: false }]));
    await assert.rejects(completeHabiticaRoutineHabit(owner, habiticaUserId, id, dayId, now), RoutineHabitIneligibleError);
    t.mock.method(globalThis, 'fetch', async (url: any) => String(url).endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')
        ? profile({}) : habits([{ ...eligibleHabit, group: { id: 'group' } }]));
    await assert.rejects(completeHabiticaRoutineHabit(owner, habiticaUserId, id, dayId, now), RoutineHabitIneligibleError);
    t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 503 }));
    await assert.rejects(completeHabiticaRoutineHabit(owner, habiticaUserId, id, dayId, now), RoutinesUpstreamError);
});

test('routine completion resolves a lost network response by rereading positive external history', async t => {
    const now = new Date();
    const dayId = habiticaDay(now, 0, 0).id;
    t.mock.method(User, 'findById', async () => ({ habiticaUserId, habiticaApiKey: apiKey }));
    let postCount = 0;
    let taskReads = 0;
    t.mock.method(globalThis, 'fetch', async (url: any, _init: RequestInit = {}) => {
        const path = String(url);
        if (path.endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')) return profile({});
        if (path.endsWith('/score/up')) { postCount++; throw new Error('socket closed after send'); }
        taskReads++;
        return habits(taskReads > 1 ? [{ ...baseHabit(), history: [{ date: Date.now(), scoredUp: 1 }] }] : [baseHabit()]);
    });
    assert.equal(await completeHabiticaRoutineHabit(owner, habiticaUserId, id, dayId, now), 'done');
    assert.equal(postCount, 1);
});

test('routine completion returns uncertain after a send when external history stays negative', async t => {
    const now = new Date();
    const dayId = habiticaDay(now, 0, 0).id;
    t.mock.method(User, 'findById', async () => ({ habiticaUserId, habiticaApiKey: apiKey }));
    let taskReads = 0;
    t.mock.method(globalThis, 'fetch', async (url: any) => {
        const path = String(url);
        if (path.endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')) return profile({});
        if (path.endsWith('/score/up')) throw new Error('response lost');
        taskReads++;
        return habits([baseHabit()]);
    });
    assert.equal(await completeHabiticaRoutineHabit(owner, habiticaUserId, id, dayId, now), 'uncertain');
    assert.equal(taskReads, 2);
});

test('routine completion stays uncertain when post-score confirmation cannot be read', async t => {
    const now = new Date();
    const dayId = habiticaDay(now, 0, 0).id;
    t.mock.method(User, 'findById', async () => ({ habiticaUserId, habiticaApiKey: apiKey }));
    let taskReads = 0;
    t.mock.method(globalThis, 'fetch', async (url: any) => {
        const path = String(url);
        if (path.endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')) return profile({});
        if (path.endsWith('/score/up')) return Response.json({ success: true, data: {} });
        if (++taskReads > 1) return new Response('{}', { status: 503 });
        return habits([baseHabit()]);
    });
    assert.equal(await completeHabiticaRoutineHabit(owner, habiticaUserId, id, dayId, now), 'uncertain');
});

test('routine completion remains uncertain when a successful score response has no confirming history', async t => {
    const now = new Date();
    const dayId = habiticaDay(now, 0, 0).id;
    t.mock.method(User, 'findById', async () => ({ habiticaUserId, habiticaApiKey: apiKey }));
    t.mock.method(globalThis, 'fetch', async (url: any) => {
        const path = String(url);
        if (path.endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')) return profile({});
        if (path.endsWith('/score/up')) return Response.json({ success: true, data: {} });
        return habits([baseHabit()]);
    });
    assert.equal(await completeHabiticaRoutineHabit(owner, habiticaUserId, id, dayId, now), 'uncertain');
});

test('routine completion remains uncertain when both the score response and follow-up history read fail', async t => {
    const now = new Date();
    const dayId = habiticaDay(now, 0, 0).id;
    t.mock.method(User, 'findById', async () => ({ habiticaUserId, habiticaApiKey: apiKey }));
    let taskReads = 0;
    t.mock.method(globalThis, 'fetch', async (url: any) => {
        const path = String(url);
        if (path.endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset')) return profile({});
        if (path.endsWith('/score/up')) throw new Error('response lost');
        if (++taskReads > 1) throw new Error('verification offline');
        return habits([baseHabit()]);
    });
    assert.equal(await completeHabiticaRoutineHabit(owner, habiticaUserId, id, dayId, now), 'uncertain');
});

test('routine completion detects an account switch after the preflight read and before any score', async t => {
    let reads = 0;
    t.mock.method(User, 'findById', async () => ++reads === 1
        ? { habiticaUserId, habiticaApiKey: apiKey }
        : { habiticaUserId: 'b98ef1ab-8f68-4d30-83c5-a0c325a6f843', habiticaApiKey: 'other' });
    t.mock.method(globalThis, 'fetch', async (url: any) => String(url).endsWith('/user?userFields=preferences.dayStart,preferences.timezoneOffset') ? profile({}) : habits([baseHabit()]));
    await assert.rejects(completeHabiticaRoutineHabit(owner, habiticaUserId, id, habiticaDay(new Date(), 0, 0).id), RoutinesContextChangedError);
});
