import { describe, expect, it } from 'vitest';
import type { OHLCV } from '../src/core/model/ohlcv';
import {
    VANTAGE_KILL_ZONES,
    analyzeVantageIctLevels,
    analyzeVantageSessions,
    vantageOptimalTradeEntry,
    zonedClock,
} from '../src/vantage';

const HOUR = 3_600_000;

function hourly(start: number, rows: ReadonlyArray<[number, number, number, number]>): OHLCV[] {
    return rows.map(([open, high, low, close], index) => ({
        time: start + index * HOUR,
        open,
        high,
        low,
        close,
        volume: 1,
    }));
}

describe('vantage ict levels', () => {
    it('reads the wall clock of an instant in a named zone', () => {
        const winter = Date.UTC(2024, 0, 15, 12, 0);
        const summer = Date.UTC(2024, 6, 15, 12, 0);
        // New York is UTC-5 in January and UTC-4 in July, so the same instant is 07:00 then 08:00.
        expect(zonedClock(winter, 'America/New_York').hour).toBe(7);
        expect(zonedClock(summer, 'America/New_York').hour).toBe(8);
    });

    it('takes previous day levels, the current open and the opening gap', () => {
        const day1 = Date.UTC(2024, 0, 1);
        const day2 = Date.UTC(2024, 0, 2);
        const series = [
            ...hourly(day1, [
                [100, 105, 99, 102],
                [102, 108, 101, 107],
                [107, 109, 100, 101],
            ]),
            ...hourly(day2, [
                [103, 106, 102, 105],
                [105, 110, 104, 109],
            ]),
        ];
        const levels = analyzeVantageIctLevels(series, 'UTC');
        expect(levels.previousDay).toEqual({ high: 109, low: 99, open: 100, close: 101 });
        expect(levels.dayOpen).toBe(103);
        expect(levels.openingGap).toBeCloseTo(2, 6);
        expect(levels.previousWeek).toBeNull();
        expect(levels.timezone).toBe('UTC');
    });

    it('buckets a session by its own local day and marks the live one', () => {
        const start = Date.UTC(2024, 0, 2, 0, 0);
        const series = hourly(start, [
            [100, 101, 99, 100],
            [100, 103, 98, 102],
            [102, 104, 101, 103],
            [103, 106, 102, 105],
        ]);
        const ranges = analyzeVantageSessions(series, [
            { name: 'Test window', timezone: 'UTC', start: '00:00', end: '02:00' },
        ]);
        expect(ranges).toHaveLength(1);
        expect(ranges[0]).toMatchObject({ name: 'Test window', high: 103, low: 98, bars: 2, active: false });
    });

    it('keeps an overnight window in one session', () => {
        const start = Date.UTC(2024, 0, 2, 22, 0);
        const series = hourly(start, [
            [100, 101, 99, 100],
            [100, 102, 99, 101],
            [101, 103, 100, 102],
            [102, 104, 101, 103],
        ]);
        const ranges = analyzeVantageSessions(series, [
            { name: 'Overnight', timezone: 'UTC', start: '22:00', end: '02:00' },
        ]);
        expect(ranges[0]?.bars).toBe(4);
        expect(ranges[0]?.high).toBe(104);
    });

    it('offers the shipped kill zones', () => {
        expect(VANTAGE_KILL_ZONES.map((zone) => zone.name)).toEqual(['London kill zone', 'New York kill zone']);
    });

    it('computes the optimal trade entry band of a leg', () => {
        const entry = vantageOptimalTradeEntry(100, 200);
        expect(entry?.low).toBeCloseTo(121, 6);
        expect(entry?.high).toBeCloseTo(138, 6);
        expect(vantageOptimalTradeEntry(100, 100)).toBeNull();
    });
});
