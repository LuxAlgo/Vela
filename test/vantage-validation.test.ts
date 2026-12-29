import { describe, expect, it } from 'vitest';
import { validateVantageBars } from '../src/vantage/validation';

describe('validateVantageBars', () => {
    it('accepts sorted valid OHLC bars', () => {
        const result = validateVantageBars([
            { time: 1000, open: 10, high: 12, low: 9, close: 11 },
            { time: 2000, open: 11, high: 13, low: 10, close: 12 },
        ]);
        expect(result.valid).toBe(true);
        expect(result.issues).toEqual([]);
        expect(result.closedBars).toBe(2);
    });

    it('reports invalid OHLC, duplicates and out-of-order timestamps', () => {
        const result = validateVantageBars([
            { time: 2000, open: 10, high: 9, low: 11, close: 10 },
            { time: 1000, open: 10, high: 12, low: 9, close: 11 },
            { time: 1000, open: 11, high: 13, low: 10, close: 12 },
        ]);
        expect(result.valid).toBe(false);
        expect(result.issues.map((issue) => issue.code)).toEqual(
            expect.arrayContaining(['invalid-ohlc', 'out-of-order', 'duplicate-time']),
        );
    });
});
