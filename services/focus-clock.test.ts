import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeInterval, dayBounds, isExpired, millisecondsInRange, warsawDay, FocusPhase } from './focus-clock.js';
import { defaultGoals, goalsSchema, preferencesSchema, preferenceUpdates } from './productivity-contract.js';

const phase = (extra: Partial<FocusPhase> = {}): FocusPhase => ({
    state: 'running', phase: 'work', plannedSeconds: 1500, elapsedMs: 0,
    runningSince: new Date('2026-10-18T10:00:00Z'), segments: [], ...extra,
});
test('caps a phase at the planned end after a closed tab; settlement is derived from timestamps', () => {
    const session = phase();
    const now = new Date('2026-10-18T18:00:00Z');
    assert.ok(isExpired(session, now));
    const closed = closeInterval(session, now);
    assert.equal(closed.elapsedMs, 1500_000);
    assert.equal(closed.endedAt.toISOString(), '2026-10-18T10:25:00.000Z');
    assert.equal(closed.segments.length, 1);
});
test('a pause excludes elapsed wall time; early finish includes only work intervals', () => {
    const paused = closeInterval(phase(), new Date('2026-10-18T10:03:00Z'));
    assert.equal(paused.elapsedMs, 180_000);
    assert.equal(closeInterval(phase({ ...paused, state: 'paused' }), new Date('2026-10-18T11:00:00Z')).elapsedMs, 180_000);
    const resumed = phase({ ...paused, runningSince: new Date('2026-10-18T11:00:00Z') });
    const finished = closeInterval(resumed, new Date('2026-10-18T11:02:00Z'));
    assert.equal(finished.elapsedMs, 300_000);
    assert.equal(finished.segments.length, 2);
    assert.ok(!isExpired(resumed, new Date('2026-10-18T11:02:00Z')));
});
test('a Warsaw midnight splits a 23:50–00:10 session into 10 minutes on each day', () => {
    const segments = [{ start: new Date('2026-10-18T21:50:00Z'), end: new Date('2026-10-18T22:10:00Z') }];
    for (const day of ['2026-10-18', '2026-10-19']) {
        assert.equal(millisecondsInRange(segments, ...dayBounds(day)), 600_000);
    }
    assert.equal(warsawDay(segments[0].end), '2026-10-19');
});
test('Warsaw DST days use actual 23/25-hour intervals, including both repeated hours', () => {
    for (const [day, hours] of [['2026-03-29', 23], ['2026-10-25', 25]] as const) {
        const [start, end] = dayBounds(day);
        assert.equal((end.getTime() - start.getTime()) / 3600_000, hours);
        assert.equal(warsawDay(start), day);
        assert.equal(warsawDay(new Date(end.getTime() - 1)), day);
    }
    const segments = [{ start: new Date('2026-10-25T00:30:00Z'), end: new Date('2026-10-25T01:30:00Z') }];
    assert.equal(millisecondsInRange(segments, ...dayBounds('2026-10-25')), 3600_000);
});
test('fractional sessions sum before rounding to minutes', () => {
    const segments = [
        { start: new Date('2026-10-18T10:00:00Z'), end: new Date('2026-10-18T10:00:30Z') },
        { start: new Date('2026-10-18T11:00:00Z'), end: new Date('2026-10-18T11:00:30Z') },
    ];
    assert.equal(Math.floor(millisecondsInRange(segments, ...dayBounds('2026-10-18')) / 60000), 1);
});
test('goals accept null and valid bounds and reject invalid or unknown fields', () => {
    assert.ok(goalsSchema.safeParse(defaultGoals()).success);
    assert.ok(goalsSchema.safeParse({ dailyTarget: 1, todoTarget: 20, focusMinutesTarget: 1440, consistencyDaysTarget: 7 }).success);
    for (const patch of [{ focusMinutesTarget: 1441 }, { focusMinutesTarget: 0 }, { todoTarget: -1 },
        { dailyTarget: 1.5 }, { consistencyDaysTarget: 8 }, { owner: 'another-user' }]) {
        assert.equal(goalsSchema.safeParse({ ...defaultGoals(), ...patch }).success, false);
    }
});
test('preferences validate pins and durations and patch individual fields without overwriting pins', () => {
    assert.deepEqual(preferenceUpdates(preferencesSchema.parse({ todos: { tagId: 'work' }, pomodoro: { workMinutes: 50 } })), {
        'habiticaPreferences.todos.tagId': 'work', 'habiticaPreferences.pomodoro.workMinutes': 50,
    });
    for (const patch of [{ pomodoro: { workMinutes: 0 } }, { pomodoro: { workMinutes: 121 } },
        { pomodoro: { breakMinutes: 61 } }, { dailys: { sort: 'date' } }, { pinnedTaskIds: ['invalid'] }, { owner: 'another' }]) {
        assert.equal(preferencesSchema.safeParse(patch).success, false);
    }
});
