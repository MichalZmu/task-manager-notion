import { User } from '../models/User.js';
import type { RoutineDay, RoutineHabit, RoutineRead } from './routines-contract.js';

const BASE = 'https://habitica.com/api/v3';
type Headers = { 'Content-Type': string; 'x-api-user': string; 'x-api-key': string; 'x-client': string };
type HistoryEntry = { date: number; scoredUp: number };
type RawHabit = {
    id: string; text: string; type: string; userId?: string; up?: boolean;
    group?: { id?: string } | null; history?: HistoryEntry[];
};
type Profile = { preferences?: { dayStart?: number; timezoneOffset?: number } };
type ValidProfile = { preferences: { dayStart: number; timezoneOffset: number } };

export class RoutinesUpstreamError extends Error {}
export class RoutinesIntegrationMissingError extends Error {}
export class RoutinesContextChangedError extends Error {}

async function credentials(owner: string) {
    const user = await User.findById(owner);
    if (!user) throw new RoutinesIntegrationMissingError('Użytkownik nie istnieje.');
    if (!user.habiticaUserId || !user.habiticaApiKey) return null;
    return { id: user.habiticaUserId, key: user.habiticaApiKey };
}

function headersFor(id: string, key: string): Headers {
    return { 'Content-Type': 'application/json', 'x-api-user': id, 'x-api-key': key, 'x-client': `${id}-task-manager-notion` };
}

async function getData<T>(headers: Headers, path: string): Promise<T> {
    const response = await fetch(`${BASE}${path}`, { headers, signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new RoutinesUpstreamError(`Habitica returned ${response.status}.`);
    let json: unknown;
    try { json = await response.json(); } catch { throw new RoutinesUpstreamError('Habitica returned invalid JSON.'); }
    if (!json || typeof json !== 'object' || !('success' in json) || json.success !== true || !('data' in json)) {
        throw new RoutinesUpstreamError('Habitica returned an invalid response.');
    }
    return json.data as T;
}

function validProfile(data: unknown): ValidProfile {
    if (!data || typeof data !== 'object') throw new RoutinesUpstreamError('Habitica profile is invalid.');
    const preferences = (data as Profile).preferences;
    if (!preferences || typeof preferences !== 'object') throw new RoutinesUpstreamError('Habitica preferences are missing.');
    const dayStart = preferences.dayStart ?? 0;
    const timezoneOffset = preferences.timezoneOffset ?? 0;
    if (!Number.isInteger(dayStart) || dayStart < 0 || dayStart > 23 || !Number.isFinite(timezoneOffset)) {
        throw new RoutinesUpstreamError('Habitica day preferences are invalid.');
    }
    return { preferences: { dayStart, timezoneOffset } };
}

function validHabits(data: unknown): RawHabit[] {
    if (!Array.isArray(data)) throw new RoutinesUpstreamError('Habitica habits are invalid.');
    for (const item of data) {
        if (!item || typeof item !== 'object') throw new RoutinesUpstreamError('Habitica habit is invalid.');
        const habit = item as Partial<RawHabit>;
        if (typeof habit.id !== 'string' || typeof habit.text !== 'string' || typeof habit.type !== 'string' ||
            (habit.userId !== undefined && typeof habit.userId !== 'string') ||
            (habit.up !== undefined && typeof habit.up !== 'boolean') ||
            (habit.group !== undefined && habit.group !== null && (typeof habit.group !== 'object' ||
                (habit.group.id !== undefined && typeof habit.group.id !== 'string'))) ||
            (habit.history !== undefined && (!Array.isArray(habit.history) || habit.history.some(entry =>
                !entry || typeof entry.date !== 'number' || !Number.isFinite(entry.date) || typeof entry.scoredUp !== 'number' || !Number.isFinite(entry.scoredUp))))) {
            throw new RoutinesUpstreamError('Habitica habit data is invalid.');
        }
    }
    return data as RawHabit[];
}

export function habiticaDay(now: Date, timezoneOffset: number, dayStart: number): RoutineDay {
    const offset = -(timezoneOffset || 0) * 60_000;
    const local = new Date(now.getTime() + offset);
    local.setUTCHours(dayStart, 0, 0, 0);
    if (now.getTime() + offset < local.getTime()) local.setUTCDate(local.getUTCDate() - 1);
    const start = new Date(local.getTime() - offset);
    const end = new Date(start.getTime() + 86_400_000);
    return { id: start.toISOString(), startsAt: start.toISOString(), endsAt: end.toISOString(), timezoneOffset, dayStart };
}

function eligible(habit: RawHabit, ownerHabiticaId: string): boolean {
    return habit.type === 'habit' && habit.userId === ownerHabiticaId && habit.up === true && !habit.group?.id;
}

function selected(habits: RawHabit[], ownerHabiticaId: string, day: RoutineDay): RoutineHabit[] {
    const start = Date.parse(day.startsAt);
    const end = Date.parse(day.endsAt);
    return habits.filter(habit => eligible(habit, ownerHabiticaId)).map(habit => ({
        id: habit.id,
        text: habit.text,
        available: true,
        state: habit.history?.some(entry => {
            const date = entry.date;
            return date >= start && date < end && entry.scoredUp > 0;
        }) ? 'done' : 'open',
    }));
}

function hasPositiveScore(habit: RawHabit, day: RoutineDay): boolean {
    const start = Date.parse(day.startsAt);
    const end = Date.parse(day.endsAt);
    return habit.history?.some(entry => entry.date >= start && entry.date < end && entry.scoredUp > 0) ?? false;
}

/** Validates and scores a routine habit using the exact credential snapshot read for this operation. */
export async function completeHabiticaRoutineHabit(owner: string, expectedUserId: string, habitId: string, expectedDayId: string, now = new Date(), clock: () => Date = () => new Date()): Promise<'done' | 'uncertain'> {
    const initial = await credentials(owner);
    if (!initial || initial.id !== expectedUserId) throw new RoutinesIntegrationMissingError('Połączone konto Habitica zmieniło się.');
    const headers = headersFor(initial.id, initial.key);
    const [profileData, habitsData] = await Promise.all([
        getData<unknown>(headers, '/user?userFields=preferences.dayStart,preferences.timezoneOffset'),
        getData<unknown>(headers, '/tasks/user?type=habits'),
    ]);
    const final = await credentials(owner);
    if (!final || final.id !== initial.id || final.key !== initial.key) throw new RoutinesContextChangedError('Habitica account changed during the request.');
    const profile = validProfile(profileData);
    const day = habiticaDay(now, profile.preferences.timezoneOffset, profile.preferences.dayStart);
    if (day.id !== expectedDayId) throw new RoutinesContextChangedError('Habitica day changed during the request.');
    const habit = validHabits(habitsData).find(item => item.id === habitId);
    if (!habit || !eligible(habit, initial.id)) throw new RoutineHabitIneligibleError('Nawyk nie może być wykonany w rutynie.');
    if (hasPositiveScore(habit, day)) return 'done';
    // The profile and habits requests may have crossed Habitica's day boundary.
    // Check the caller's day again immediately before the irreversible request.
    const scoringDay = habiticaDay(clock(), profile.preferences.timezoneOffset, profile.preferences.dayStart);
    if (scoringDay.id !== expectedDayId) throw new RoutinesContextChangedError('Habitica day changed during the request.');
    try {
        const response = await fetch(`${BASE}/tasks/${encodeURIComponent(habitId)}/score/up`, {
            method: 'POST', headers, signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) {
            // The request may have reached Habitica even when it returned an error.
            const refreshed = await readHabiticaRoutines(owner, clock());
            return refreshed.integration.habiticaUserId === initial.id && refreshed.habits.some(item => item.id === habitId && item.state === 'done') ? 'done' : 'uncertain';
        }
    } catch {
        try {
            const refreshed = await readHabiticaRoutines(owner, clock());
            return refreshed.integration.habiticaUserId === initial.id && refreshed.habits.some(item => item.id === habitId && item.state === 'done') ? 'done' : 'uncertain';
        } catch { return 'uncertain'; }
    }
    try {
        const refreshed = await readHabiticaRoutines(owner, clock());
        return refreshed.integration.habiticaUserId === initial.id && refreshed.habits.some(item => item.id === habitId && item.state === 'done') ? 'done' : 'uncertain';
    } catch { return 'uncertain'; }
}

export class RoutineHabitIneligibleError extends Error {}

export async function readHabiticaRoutines(owner: string, now = new Date()): Promise<{
    integration: RoutineRead['integration']; day: RoutineDay | null; habits: RoutineHabit[];
}> {
    const initial = await credentials(owner);
    if (!initial) return { integration: { configured: false, state: 'missing' }, day: null, habits: [] };
    const headers = headersFor(initial.id, initial.key);
    const [profileData, habitsData] = await Promise.all([
        getData<unknown>(headers, '/user?userFields=preferences.dayStart,preferences.timezoneOffset'),
        getData<unknown>(headers, '/tasks/user?type=habits'),
    ]);
    const final = await credentials(owner);
    if (!final || final.id !== initial.id || final.key !== initial.key) throw new RoutinesContextChangedError('Habitica account changed during the request.');
    const profile = validProfile(profileData);
    const habits = validHabits(habitsData);
    const timezoneOffset = profile.preferences.timezoneOffset;
    const dayStart = profile.preferences.dayStart;
    const day = habiticaDay(now, timezoneOffset, dayStart);
    return { integration: { configured: true, state: 'configured', habiticaUserId: initial.id }, day, habits: selected(habits, initial.id, day) };
}

export async function validateNewHabitIds(owner: string, expectedHabiticaUserId: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const current = await readHabiticaRoutines(owner);
    if (!current.integration.configured || current.integration.habiticaUserId !== expectedHabiticaUserId) {
        throw new RoutinesIntegrationMissingError('Połączone konto Habitica zmieniło się. Odśwież dane.');
    }
    const selectable = new Set(current.habits.map(habit => habit.id));
    if (ids.some(id => !selectable.has(id))) throw new RoutinesUpstreamError('Wybrany nawyk nie jest dostępny.');
}

export async function assertHabiticaAccount(owner: string, expectedHabiticaUserId: string): Promise<void> {
    const current = await credentials(owner);
    if (!current || current.id !== expectedHabiticaUserId) throw new RoutinesIntegrationMissingError('Połączone konto Habitica zmieniło się. Odśwież dane.');
}
