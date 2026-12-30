import { describe, expect, it } from 'vitest';
import { analyzeVantageContext, buildSupportResistancePlan } from '../src/vantage/analysis';
import type { VantageChartContext } from '../src/vantage/types';

function context(closes: number[], bullish = true): VantageChartContext {
    const bars = closes.map((close, index) => ({
        time: 1_700_000_000_000 + index * 3_600_000,
        open: close - 1,
        high: close + 2,
        low: close - 2,
        close,
        volume: 100,
    }));
    return {
        capturedAt: 1_700_000_100_000,
        market: {
            symbol: 'BTCUSDT',
            timeframe: '60',
            offline: false,
        },
        resolvedProvider: bullish ? 'binance' : 'coinbase',
        symbolFacts: null,
        visibleRange: { from: bars[0]!.time, to: bars[bars.length - 1]!.time },
        replay: { active: false, playing: false, cursorTime: null, remaining: 0, nextTime: null, intervalMs: 1000 },
        latest: bars[bars.length - 1]!,
        bars,
        indicators: [],
        drawings: [],
        scene: { indicators: [], totals: { panes: 1, series: 0, fills: 0, backgrounds: 0, priceLines: 0, lines: 0, boxes: 0, labels: 0, polylines: 0, linefills: 0, tables: 0, barColors: 0, trades: 0, forcedOverlay: 0 } },
        dataWindow: null,
    };
}

describe('VANTAGE deterministic analysis', () => {
    it('reports bullish evidence from captured closes', () => {
        const result = analyzeVantageContext(context(Array.from({ length: 30 }, (_, i) => 100 + i)));
        expect(result.direction).toBe('bullish');
        expect(result.evidence.some((item) => item.label === 'Recent change')).toBe(true);
        expect(result.volatility.atr).not.toBeNull();
    });

    it('reports bearish evidence from falling closes', () => {
        const result = analyzeVantageContext(context(Array.from({ length: 30 }, (_, i) => 130 - i)));
        expect(result.direction).toBe('bearish');
        expect(result.support.length).toBeGreaterThan(0);
        expect(result.resistance.length).toBeGreaterThan(0);
    });

    it('stays neutral and explicit when insufficient bars exist', () => {
        const result = analyzeVantageContext(context([100]));
        expect(result.direction).toBe('neutral');
        expect(result.evidence[0]!.observed).toContain('Fewer than two bars');
        expect(result.limitations.length).toBeGreaterThan(0);
    });

    it('builds support and resistance levels without adding trade instructions', () => {
        const plan = buildSupportResistancePlan(context(Array.from({ length: 30 }, (_, i) => 100 + i)));
        expect(plan.title).toBe('VANTAGE support and resistance');
        expect(plan.levels.some((level) => level.kind === 'support')).toBe(true);
        expect(plan.levels.some((level) => level.kind === 'resistance')).toBe(true);
    });

    it('includes deterministic technical indicators in analysis', () => {
        const result = analyzeVantageContext(context(Array.from({ length: 30 }, (_, i) => 100 + i)));
        expect(result.technical.ema20).not.toBeNull();
        expect(result.technical.rsi14).toBe(100);
        expect(result.technical.bollingerBands.middle).not.toBeNull();
        expect(result.technical.volume.average20).toBe(100);
    });
});
