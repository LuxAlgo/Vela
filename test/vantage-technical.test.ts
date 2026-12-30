import { describe, expect, it } from 'vitest';
import {
    analyzeVantageTechnical,
    calculateBollingerBands,
    calculateEma,
    calculateMacd,
    calculateRsi,
} from '../src/vantage';

describe('VANTAGE technical analysis', () => {
    it('calculates EMA, RSI and Bollinger values from real OHLCV arrays', () => {
        const closes = Array.from({ length: 50 }, (_, index) => 100 + index);
        expect(calculateEma(closes, 20)).not.toBeNull();
        expect(calculateRsi(closes, 14)).toBe(100);
        const bands = calculateBollingerBands(closes);
        expect(bands.upper).not.toBeNull();
        expect(bands.middle).not.toBeNull();
        expect(bands.lower).not.toBeNull();
        expect(bands.upper!).toBeGreaterThan(bands.middle!);
        expect(bands.lower!).toBeLessThan(bands.middle!);
    });

    it('calculates a MACD line, signal and histogram once the slow period is filled', () => {
        expect(calculateMacd(Array.from({ length: 25 }, (_, index) => 100 + index))).toBeNull();
        const rising = Array.from({ length: 60 }, (_, index) => 100 + index);
        const macd = calculateMacd(rising)!;
        expect(macd.macd).toBeGreaterThan(0);
        expect(macd.signal).not.toBeNull();
        expect(macd.histogram).toBeCloseTo(macd.macd! - macd.signal!, 10);
        const snapshot = analyzeVantageTechnical(rising.map((close, index) => ({
            time: 1_700_000_000_000 + index * 60_000,
            open: close,
            high: close,
            low: close,
            close,
            volume: 10,
        })));
        expect(snapshot.macd).toEqual(macd);
    });

    it('reports range structure for flat data', () => {
        const bars = Array.from({ length: 30 }, (_, index) => ({
            time: 1_700_000_000_000 + index * 60_000,
            open: 100,
            high: 101,
            low: 99,
            close: 100,
            volume: 100,
        }));
        const result = analyzeVantageTechnical(bars);
        expect(result.structure.trend).toBe('range');
        expect(result.volume.average20).toBe(100);
        expect(result.volume.ratio).toBe(1);
        expect(result.rsi14).toBe(50);
        expect(result.bollingerBands.upper).toBe(100);
        expect(result.bollingerBands.lower).toBe(100);
    });
});
