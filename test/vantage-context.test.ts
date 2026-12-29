import { describe, expect, it } from 'vitest';
import type { Vela } from '../src/Vela';
import { captureVantageContext } from '../src/vantage/context';

describe('captureVantageContext', () => {
    it('returns a defensive market, indicator, drawing and replay snapshot', () => {
        const bars = [
            { time: 1_700_000_000_000, open: 100, high: 103, low: 99, close: 102, volume: 10 },
            { time: 1_700_003_600_000, open: 102, high: 105, low: 101, close: 104, volume: 12 },
        ];
        const replay = { active: false, playing: false, cursorTime: null, remaining: 0, nextTime: null, intervalMs: 1000 };
        const chart = {
            bars: (limit?: number) => limit ? bars.slice(-limit) : bars.map((bar) => ({ ...bar })),
            market: { symbol: 'BTCUSDT', timeframe: '60', offline: false },
            data: { resolve: () => ({ provider: 'binance', ticker: 'BTCUSDT' }) },
            symbolFacts: () => ({ mintick: 0.01, volume: true, ohlc: true }),
            getVisibleRange: () => ({ from: bars[0]!.time, to: bars[1]!.time }),
            replay: { state: replay },
            indicators: () => [{ id: 'sma', title: 'SMA', nativeType: 'sma', visible: true }],
            drawings: { all: () => [] },
            inspect: () => ({
                indicators: [],
                totals: { panes: 1, series: 0, fills: 0, backgrounds: 0, priceLines: 0, lines: 0, boxes: 0, labels: 0, polylines: 0, linefills: 0, tables: 0, barColors: 0, trades: 0, forcedOverlay: 0 },
            }),
            renderer: { dataWindowReadout: () => null },
        } as unknown as Vela;

        const snapshot = captureVantageContext(chart, { bars: 1 });

        expect(snapshot.market.symbol).toBe('BTCUSDT');
        expect(snapshot.resolvedProvider).toBe('binance');
        expect(snapshot.latest?.close).toBe(104);
        expect(snapshot.bars).toHaveLength(1);
        expect(snapshot.indicators[0]?.nativeType).toBe('sma');
        expect(snapshot.replay.active).toBe(false);
    });

    it('copies the bars rather than exposing the chart array', () => {
        const source = [{ time: 1_700_000_000_000, open: 1, high: 2, low: 1, close: 2 }];
        const chart = {
            bars: () => source.map((bar) => ({ ...bar })),
            market: { symbol: 'TEST', timeframe: 'D', offline: true },
            data: { resolve: () => null },
            symbolFacts: () => null,
            getVisibleRange: () => null,
            replay: { state: { active: false, playing: false, cursorTime: null, remaining: 0, nextTime: null, intervalMs: 1000 } },
            indicators: () => [],
            drawings: { all: () => [] },
            inspect: () => ({ indicators: [], totals: { panes: 1, series: 0, fills: 0, backgrounds: 0, priceLines: 0, lines: 0, boxes: 0, labels: 0, polylines: 0, linefills: 0, tables: 0, barColors: 0, trades: 0, forcedOverlay: 0 } }),
            renderer: { dataWindowReadout: () => null },
        } as unknown as Vela;

        const snapshot = captureVantageContext(chart);
        snapshot.bars[0]!.close = 999;

        expect(source[0]!.close).toBe(2);
    });
});
