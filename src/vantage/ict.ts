import type { OHLCV } from '../core/model/ohlcv';
import type {
    VantageIctLevels,
    VantagePeriodLevels,
    VantageSessionDefinition,
    VantageSessionRange,
} from './types';

/** The local wall clock of one instant in one IANA zone (DST resolved by the platform). */
export interface VantageClock {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    /** 0 = Sunday. */
    weekday: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timezone: string): Intl.DateTimeFormat {
    let formatter = formatters.get(timezone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-US', {
            timeZone: timezone,
            hourCycle: 'h23',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            weekday: 'short',
        });
        formatters.set(timezone, formatter);
    }
    return formatter;
}

/** Reads a timestamp as local wall-clock parts in `timezone`. */
export function zonedClock(time: number, timezone: string): VantageClock {
    const parts = formatterFor(timezone).formatToParts(new Date(time));
    const read = (type: Intl.DateTimeFormatPartTypes): string =>
        parts.find((part) => part.type === type)?.value ?? '0';
    return {
        year: Number(read('year')),
        month: Number(read('month')),
        day: Number(read('day')),
        hour: Number(read('hour')) % 24,
        minute: Number(read('minute')),
        weekday: Math.max(0, WEEKDAYS.indexOf(read('weekday'))),
    };
}

function minutesOfClock(clock: VantageClock): number {
    return clock.hour * 60 + clock.minute;
}

function parseWindow(value: string): number {
    const [hours, minutes] = value.split(':');
    return (Number(hours) || 0) * 60 + (Number(minutes) || 0);
}

function dayKey(clock: VantageClock): number {
    return clock.year * 10000 + clock.month * 100 + clock.day;
}

function shiftDay(key: number, days: number): number {
    const year = Math.floor(key / 10000);
    const month = Math.floor((key % 10000) / 100);
    const day = key % 100;
    const shifted = new Date(Date.UTC(year, month - 1, day + days));
    return shifted.getUTCFullYear() * 10000 + (shifted.getUTCMonth() + 1) * 100 + shifted.getUTCDate();
}

/** Monday-anchored week key in the given zone. */
function weekKey(clock: VantageClock): number {
    const offset = (clock.weekday + 6) % 7;
    return shiftDay(dayKey(clock), -offset);
}

function monthKey(clock: VantageClock): number {
    return clock.year * 100 + clock.month;
}

/** Session windows the VANTAGE analyst offers out of the box. */
export const VANTAGE_SESSIONS: readonly VantageSessionDefinition[] = [
    { name: 'Asian session', timezone: 'Asia/Tokyo', start: '09:00', end: '18:00' },
    { name: 'London session', timezone: 'Europe/London', start: '08:00', end: '17:00' },
    { name: 'New York session', timezone: 'America/New_York', start: '08:00', end: '17:00' },
];

export const VANTAGE_KILL_ZONES: readonly VantageSessionDefinition[] = [
    { name: 'London kill zone', timezone: 'Europe/London', start: '07:00', end: '10:00' },
    { name: 'New York kill zone', timezone: 'America/New_York', start: '07:00', end: '10:00' },
];

interface Grouped {
    key: number;
    bars: OHLCV[];
}

function groupBy(bars: readonly OHLCV[], timezone: string, keyOf: (clock: VantageClock) => number): Grouped[] {
    const groups: Grouped[] = [];
    let current: Grouped | null = null;
    for (const bar of bars) {
        const key = keyOf(zonedClock(bar.time, timezone));
        if (!current || current.key !== key) {
            current = { key, bars: [] };
            groups.push(current);
        }
        current.bars.push(bar);
    }
    return groups;
}

function periodLevels(bars: readonly OHLCV[]): VantagePeriodLevels {
    const first = bars[0]!;
    const last = bars[bars.length - 1]!;
    return {
        high: Math.max(...bars.map((bar) => bar.high)),
        low: Math.min(...bars.map((bar) => bar.low)),
        open: first.open,
        close: last.close,
    };
}

/** Previous day/week/month levels, current opens and the opening gap, in `timezone`. */
export function analyzeVantageIctLevels(
    bars: readonly OHLCV[],
    timezone = 'America/New_York',
): VantageIctLevels {
    if (bars.length === 0) {
        return {
            previousDay: null,
            previousWeek: null,
            previousMonth: null,
            dayOpen: null,
            weekOpen: null,
            monthOpen: null,
            openingGap: null,
            timezone,
        };
    }

    const days = groupBy(bars, timezone, dayKey);
    const weeks = groupBy(bars, timezone, weekKey);
    const months = groupBy(bars, timezone, monthKey);

    const previousDay = days.length >= 2 ? periodLevels(days[days.length - 2]!.bars) : null;
    const previousWeek = weeks.length >= 2 ? periodLevels(weeks[weeks.length - 2]!.bars) : null;
    const previousMonth = months.length >= 2 ? periodLevels(months[months.length - 2]!.bars) : null;
    const currentDay = days[days.length - 1]!.bars[0]!;
    const currentWeek = weeks[weeks.length - 1]!.bars[0]!;
    const currentMonth = months[months.length - 1]!.bars[0]!;

    return {
        previousDay,
        previousWeek,
        previousMonth,
        dayOpen: currentDay.open,
        weekOpen: currentWeek.open,
        monthOpen: currentMonth.open,
        openingGap: previousDay === null ? null : currentDay.open - previousDay.close,
        timezone,
    };
}

/**
 * The most recent range of each session window. Bars are bucketed by the session's own local
 * day, so a window that runs past midnight keeps its evening bars in the same session.
 */
export function analyzeVantageSessions(
    bars: readonly OHLCV[],
    sessions: readonly VantageSessionDefinition[] = VANTAGE_SESSIONS,
): VantageSessionRange[] {
    const ranges: VantageSessionRange[] = [];
    const lastTime = bars[bars.length - 1]?.time;

    for (const session of sessions) {
        const start = parseWindow(session.start);
        const end = parseWindow(session.end);
        const wraps = end <= start;
        const buckets = new Map<number, OHLCV[]>();

        for (const bar of bars) {
            const clock = zonedClock(bar.time, session.timezone);
            const minute = minutesOfClock(clock);
            const inside = wraps ? minute >= start || minute < end : minute >= start && minute < end;
            if (!inside) continue;
            const key = wraps && minute < end ? shiftDay(dayKey(clock), -1) : dayKey(clock);
            const bucket = buckets.get(key);
            if (bucket) bucket.push(bar);
            else buckets.set(key, [bar]);
        }
        if (buckets.size === 0) continue;

        const keys = [...buckets.keys()].sort((a, b) => a - b);
        const key = keys[keys.length - 1]!;
        const bucket = buckets.get(key)!;
        const levels = periodLevels(bucket);
        const activeClock = lastTime === undefined ? null : zonedClock(lastTime, session.timezone);
        let active = false;
        if (activeClock) {
            const minute = minutesOfClock(activeClock);
            const inside = wraps ? minute >= start || minute < end : minute >= start && minute < end;
            active = inside && (wraps && minute < end ? shiftDay(dayKey(activeClock), -1) : dayKey(activeClock)) === key;
        }

        ranges.push({
            name: session.name,
            timezone: session.timezone,
            ...levels,
            bars: bucket.length,
            active,
        });
    }

    return ranges;
}

/**
 * Optimal Trade Entry: the 0.62–0.79 retracement of a displacement leg. `from` is where the
 * leg started, `to` where it ended.
 */
export function vantageOptimalTradeEntry(from: number, to: number): { low: number; high: number } | null {
    const distance = to - from;
    if (!Number.isFinite(distance) || distance === 0) return null;
    const low = to - distance * 0.79;
    const high = to - distance * 0.62;
    return { low: Math.min(low, high), high: Math.max(low, high) };
}
