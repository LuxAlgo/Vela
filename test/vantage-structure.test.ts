import { describe, expect, it } from 'vitest';
import type { OHLCV } from '../src/core/model/ohlcv';
import {
    analyzeVantageStructure,
    detectVantageFairValueGaps,
    detectVantageLiquidity,
    detectVantageOrderBlocks,
    detectVantageSwings,
} from '../src/vantage';

const START = Date.UTC(2024, 0, 1);
const MINUTE = 60_000;

function bars(rows: ReadonlyArray<[number, number, number, number]>): OHLCV[] {
    return rows.map(([open, high, low, close], index) => ({
        time: START + index * MINUTE,
        open,
        high,
        low,
        close,
        volume: 1,
    }));
}

/** A rally that breaks a swing high, then a decline that breaks the swing low. */
const REVERSAL: ReadonlyArray<[number, number, number, number]> = [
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
    [14.0, 14.2, 12.8, 13.0],
    [13.0, 13.2, 11.8, 12.0],
    [12.0, 12.2, 10.8, 11.0],
    [11.0, 11.2, 9.8, 10.0],
    [10.0, 10.2, 8.5, 8.6],
];

describe('vantage structure', () => {
    it('finds confirmed swing highs and lows', () => {
        const swings = detectVantageSwings(bars(REVERSAL));
        const high = swings.find((swing) => swing.kind === 'high');
        const low = swings.find((swing) => swing.kind === 'low');
        expect(high?.price).toBe(13.6);
        expect(high?.index).toBe(3);
        expect(low?.price).toBe(8.8);
        expect(low?.index).toBe(7);
    });

    it('labels the continuation a BOS and the reversal a CHOCH', () => {
        const structure = analyzeVantageStructure(bars(REVERSAL));
        expect(structure.events.map((event) => [event.kind, event.direction, event.index])).toEqual([
            ['bos', 'bullish', 12],
            ['choch', 'bearish', 17],
        ]);
        expect(structure.trend).toBe('bearish');
    });

    it('takes the order block from the last opposing candle before the break', () => {
        const structure = analyzeVantageStructure(bars(REVERSAL));
        const demand = structure.orderBlocks.find((zone) => zone.direction === 'bullish');
        expect(demand).toBeDefined();
        expect(demand?.index).toBe(7);
        expect([demand?.from, demand?.to]).toEqual([9, 10]);
        // The decline at the end of the series closes through the zone.
        expect(demand?.mitigated).toBe(true);
    });

    it('detects a three-bar fair value gap and counts the retest', () => {
        const gaps = detectVantageFairValueGaps(bars([
            [10.0, 10.5, 9.5, 10.0],
            [10.0, 11.5, 9.9, 11.0],
            [12.0, 12.5, 11.5, 12.0],
            [12.0, 12.6, 11.4, 12.2],
        ]));
        expect(gaps).toHaveLength(1);
        expect(gaps[0]).toMatchObject({ direction: 'bullish', from: 10.5, to: 11.5, index: 1, retests: 1 });
    });

    it('pools equal highs and flags a wick that swept them', () => {
        const equalHighs = bars([
            [10.0, 10.4, 9.6, 10.0],
            [10.0, 10.6, 9.9, 10.2],
            [10.2, 11.0, 10.1, 10.8],
            [10.8, 12.0, 10.7, 11.8],
            [11.8, 11.9, 10.6, 10.8],
            [10.8, 10.9, 9.9, 10.0],
            [10.0, 10.2, 9.8, 10.0],
            [10.0, 10.9, 9.9, 10.6],
            [10.6, 12.0, 10.5, 11.8],
            [11.8, 11.9, 10.6, 10.8],
            [10.8, 11.0, 9.9, 10.0],
        ]);
        const pools = detectVantageLiquidity(equalHighs, detectVantageSwings(equalHighs));
        expect(pools.some((pool) => pool.kind === 'equal-high' && pool.price === 12)).toBe(true);

        const sweep = bars([
            [10.0, 10.4, 9.6, 10.0],
            [10.0, 10.6, 9.9, 10.2],
            [10.2, 12.0, 10.1, 11.8],
            [11.8, 11.9, 10.6, 10.8],
            [10.8, 10.9, 9.9, 10.0],
            [10.0, 12.4, 9.9, 11.0],
            [11.0, 11.2, 10.0, 10.2],
            [10.2, 10.4, 9.4, 9.6],
        ]);
        const swept = detectVantageLiquidity(sweep, detectVantageSwings(sweep));
        expect(swept.some((pool) => pool.kind === 'buy-side-sweep' && pool.price === 12)).toBe(true);
    });

    it('measures the dealing range and which half price sits in', () => {
        const structure = analyzeVantageStructure(bars(REVERSAL));
        expect(structure.range).toMatchObject({ high: 14.6, low: 8.8, position: 'discount' });
        expect(structure.range?.equilibrium).toBeCloseTo(11.7, 6);
    });

    it('reports an empty read for a flat series instead of inventing structure', () => {
        const flat = bars(Array.from({ length: 12 }, () => [10, 10.1, 9.9, 10] as [number, number, number, number]));
        const structure = analyzeVantageStructure(flat);
        expect(structure.events).toHaveLength(0);
        expect(structure.trend).toBe('range');
        expect(structure.orderBlocks).toHaveLength(0);
    });

    it('skips order blocks for events without an opposing candle', () => {
        const structure = analyzeVantageStructure(bars(REVERSAL));
        const events = structure.events.slice(0, 1);
        const blocks = detectVantageOrderBlocks(bars(REVERSAL), events);
        expect(blocks).toHaveLength(1);
    });
});
