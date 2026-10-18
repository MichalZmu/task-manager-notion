export interface FocusPhase {
    state: string;
    phase: string;
    plannedSeconds: number;
    elapsedMs: number;
    runningSince?: Date | null;
    segments: { start: Date; end: Date }[];
}

export function closeInterval(phase: FocusPhase, now: Date) {
    const remainingMs = Math.max(0, phase.plannedSeconds * 1000 - phase.elapsedMs);
    const duration = phase.runningSince
        ? Math.min(remainingMs, Math.max(0, now.getTime() - phase.runningSince.getTime())) : 0;
    const end = phase.runningSince ? new Date(phase.runningSince.getTime() + duration) : now;
    return {
        elapsedMs: phase.elapsedMs + duration,
        segments: phase.runningSince && duration > 0
            ? [...phase.segments, { start: phase.runningSince, end }] : [...phase.segments],
        runningSince: null,
        endedAt: end,
    };
}

export function isExpired(phase: FocusPhase, now: Date) {
    return phase.state === 'running' && !!phase.runningSince &&
        now.getTime() >= phase.runningSince.getTime() + phase.plannedSeconds * 1000 - phase.elapsedMs;
}

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit',
});
export function warsawDay(date: Date) {
    const parts = dayFormatter.formatToParts(date);
    return ['year', 'month', 'day'].map(key => parts.find(part => part.type === key)!.value).join('-');
}

// Locate the UTC instants for local midnight. This also handles 23/25-hour DST days.
export function dayBounds(day: string): [Date, Date] {
    const approximate = Date.parse(`${day}T00:00:00Z`);
    function boundary(target: string, center: number) {
        let lo = center - 36 * 3600_000;
        let hi = center + 36 * 3600_000;
        while (hi - lo > 1) {
            const mid = Math.floor((lo + hi) / 2);
            if (warsawDay(new Date(mid)) < target) lo = mid;
            else hi = mid;
        }
        return new Date(hi);
    }
    const nextDay = new Date(approximate + 86400_000).toISOString().slice(0, 10);
    return [boundary(day, approximate), boundary(nextDay, approximate + 86400_000)];
}

export function millisecondsInRange(segments: FocusPhase['segments'], start: Date, end: Date) {
    return segments.reduce((sum, segment) => sum + Math.max(0,
        Math.min(end.getTime(), segment.end.getTime()) - Math.max(start.getTime(), segment.start.getTime())), 0);
}

export function addCalendarDays(day: string, count: number) {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + count);
    return date.toISOString().slice(0, 10);
}

export function focusWeek(day: string) {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    const weekStart = addCalendarDays(day, -((weekday + 6) % 7));
    const weekEnd = addCalendarDays(weekStart, 7);
    const dates = Array.from({ length: 7 }, (_, i) => addCalendarDays(weekStart, i));
    return {
        weekStart, weekEnd, timezone: 'Europe/Warsaw', dates,
        start: dayBounds(weekStart)[0], end: dayBounds(weekEnd)[0],
    };
}
