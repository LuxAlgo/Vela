import { describe, expect, it } from 'vitest';
import type { OHLCV } from '../src/core/model/ohlcv';
import {
    aggregateVantageBars,
    analyzeVantageBias,
    analyzeVantageStructure,
    buildVantageSetup,
} from '../src/vantage';

const START = Date.UTC(2024, 0, 1);
const MINUTE = 60_000;

function bars(rows: ReadonlyArray<[number, number, number, number]>, stepMs = MINUTE): OHLCV[] {
    return rows.map(([open, high, low, close], index) => ({
        time: START + index * stepMs,
        open,
        high,
        low,
        close,
        volume: 1,
    }));
}

/** Rally that breaks a swing high, ending at the breakout bar. */
const BREAKOUT: ReadonlyArray<[number, number, number, number]> = [
    [10.0, 10.6, 9.4, 10.0],
    [10.0, 11.6, 9.9, 11.0],
    [11.0, 12.6, 10.9, 12.0],
    [12.0, 13.6, 11.9, 13.0],
    [13.0, 13.2, 11.8, 12.0],
    [12.0, 12.2, 10.8, 11.0],
    [11.0, 11.2, 9.8, 10.0],
    [10.0, 10.2, 8.8, 9.0],
    [9.0, 10.6, 8.9, 10.0],
    [10.0, 11.6, 9.9, 11.0],
    [11.0, 12.6, 10.9, 12.0],
    [12.0, 13.6, 11.9, 13.0],
    [13.0, 14.6, 12.9, 14.0],
];

describe('vantage trade setup', () => {
    it('plans a long from the demand zone of a bullish break', () => {
        const structure = analyzeVantageStructure(bars(BREAKOUT));
        const setup = buildVantageSetup(structure, { price: 14.0, atr: 0.4, accountBalance: 10_000, riskPercent: 1 });

        expect(setup.direction).toBe('long');
        expect(setup.entry).toBe(10);
        expect(setup.stop).toBeLessThan(9);
        expect(setup.targets).toHaveLength(3);
        expect(setup.targets.map((target) => target.label)).toEqual(['TP1', 'TP2', 'TP3']);
        const prices = setup.targets.map((target) => target.price);
        expect(prices).toEqual([...prices].sort((a, b) => a - b));
        expect(prices[0]).toBeGreaterThan(setup.entry!);
        expect(setup.riskReward).toBeGreaterThan(1);
        expect(setup.valid).toBe(true);
        expect(setup.sizing?.valid).toBe(true);
        expect(setup.sizing?.units).toBeCloseTo(100 / setup.sizing!.riskPerUnit!, 6);
        expect(setup.evidence.length).toBeGreaterThan(2);
        expect(setup.invalidation[0]).toContain(String(setup.stop));
    });

    it('lets a higher-timeframe bias override the local trend', () => {
        const structure = analyzeVantageStructure(bars(BREAKOUT));
        const setup = buildVantageSetup(structure, { price: 14.0, bias: 'bearish' });
        expect(setup.direction).toBe('short');
        expect(setup.stop).toBeGreaterThan(setup.entry!);
        const prices = setup.targets.map((target) => target.price);
        expect(prices).toEqual([...prices].sort((a, b) => b - a));
        expect(prices.every((price) => price < setup.entry!)).toBe(true);
    });

    it('refuses a plan when the structure has no direction', () => {
        const flat = bars(Array.from({ length: 12 }, () => [10, 10.1, 9.9, 10] as [number, number, number, number]));
        const setup = buildVantageSetup(analyzeVantageStructure(flat), { price: 10 });
        expect(setup.valid).toBe(false);
        expect(setup.direction).toBe('none');
        expect(setup.entry).toBeNull();
        expect(setup.scenarios.noTrade.length).toBeGreaterThan(0);
    });
});

describe('vantage multi-timeframe bias', () => {
    it('builds a higher timeframe on the UTC grid', () => {
        const hourly = bars(Array.from({ length: 10 }, (_, index) => {
            const close = 100 + index;
            return [close - 0.5, close + 1, close - 1, close] as [number, number, number, number];
        }), 60 * MINUTE);

        const fourHour = aggregateVantageBars(hourly, '240');
        expect(fourHour).toHaveLength(3);
        expect(fourHour[0]).toMatchObject({ open: 99.5, close: 103, high: 104, low: 99, volume: 4 });
        expect(fourHour[2]?.volume).toBe(2);

        const daily = aggregateVantageBars(hourly, 'D');
        expect(daily).toHaveLength(1);
        expect(daily[0]?.close).toBe(109);
    });

    it('consolidates frames into one weighted bias', () => {
        const rising = bars(BREAKOUT, 60 * MINUTE);
        const falling = bars(BREAKOUT.map((row) => [row[3], row[1], row[2], row[0]] as [number, number, number, number]), 60 * MINUTE);
        const bias = analyzeVantageBias([
            { timeframe: 'D', bars: rising },
            { timeframe: '60', bars: falling },
        ]);

        expect(bias.frames.map((frame) => frame.timeframe)).toEqual(['D', '60']);
        expect(bias.frames[0]?.weight).toBeGreaterThan(bias.frames[1]!.weight);
        expect(['bullish', 'bearish', 'neutral']).toContain(bias.bias);
        expect(bias.summary).toHaveLength(3);
        expect(bias.score).toBeGreaterThanOrEqual(-100);
        expect(bias.score).toBeLessThanOrEqual(100);
    });

    it('reports an empty bias when no frame has bars', () => {
        const bias = analyzeVantageBias([{ timeframe: 'D', bars: [] }]);
        expect(bias.bias).toBe('neutral');
        expect(bias.frames).toHaveLength(0);
    });
});
