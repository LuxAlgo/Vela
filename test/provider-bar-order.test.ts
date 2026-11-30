import { describe, it, expect, afterEach, vi } from 'vitest';
import { MultiProviderFeed } from '../src/data/MultiProviderFeed';
import { BarStore } from '../src/data/BarStore';
import { registerSeriesAdapter, unregisterSeriesAdapter } from '../src/data/series-adapters';
import { isTickTimeframe } from '../src/data/timeframe';
import { Vela } from '../src/Vela';
import type { DataProvider } from '../src/core/ports/DataProvider';
import type { IChartRenderer } from '../src/core/ports/IChartRenderer';
import type { OHLCV } from '../src/core/model/ohlcv';

const H = 3_600_000;
const T0 = 1_700_000_000_000;
const bar = (i: number, close = 100): OHLCV => ({ time: T0 + i * H, open: close, high: close + 1, low: close - 1, close, volume: 1 });
const hours = (bars: OHLCV[]): number[] => bars.map((b) => (b.time - T0) / H);

/** A provider that answers every request with `bars` exactly as given. */
function providerServing(bars: () => OHLCV[], extra: Partial<DataProvider> = {}): DataProvider {
    return {
        getBars: () => Promise.resolve(bars()),
        listSymbols: () => Promise.resolve([{ ticker: 'AAA' }]),
        ...extra,
    };
}

const ADAPTER_ID = 'test-order-adapter';
afterEach(() => unregisterSeriesAdapter(ADAPTER_ID));

describe('provider bars reach the chart ascending and de-duplicated', () => {
    it('load: a provider answering newest-first, with a repeated open-time, is put in order (the later duplicate wins)', async () => {
        const feed = new MultiProviderFeed(new BarStore());
        await feed.registerProvider(
            'p',
            providerServing(() => [bar(3), bar(2), bar(1, 100), bar(0), bar(1, 105)]),
        );
        const bars = await feed.load({ symbol: 'p:AAA', timeframe: '60', bars: 5 });
        expect(hours(bars)).toEqual([0, 1, 2, 3]);
        expect(bars[1]!.close).toBe(105);
    });

    it('load: the cache holds every closed bar and leaves the newest as the forming one', async () => {
        const store = new BarStore();
        const feed = new MultiProviderFeed(store);
        await feed.registerProvider(
            'p',
            providerServing(() => [bar(3), bar(2), bar(1), bar(0)]),
        );
        await feed.load({ symbol: 'p:AAA', timeframe: '60', bars: 4 });
        expect(hours(store.get('p|AAA|60') ?? [])).toEqual([0, 1, 2]);
    });

    it('loadRange: a ranged answer is put in order too', async () => {
        const feed = new MultiProviderFeed(new BarStore());
        await feed.registerProvider(
            'p',
            providerServing(() => [bar(2), bar(0), bar(1)]),
        );
        const bars = await feed.loadRange({ symbol: 'p:AAA', timeframe: '60' }, { from: T0, to: T0 + 2 * H });
        expect(hours(bars)).toEqual([0, 1, 2]);
    });

    it('loadProgressive: every snapshot and the final answer are put in order', async () => {
        const feed = new MultiProviderFeed(new BarStore());
        await feed.registerProvider(
            'p',
            providerServing(() => [], {
                getBarsProgressive: (_t, _tf, _r, onBatch) => {
                    onBatch([bar(2), bar(1)]);
                    return Promise.resolve([bar(2), bar(0), bar(1), bar(2, 110)]);
                },
            }),
        );
        const batches: number[][] = [];
        const final = await feed.loadProgressive({ symbol: 'p:AAA', timeframe: '60', bars: 3 }, (b) => batches.push(hours(b)));
        expect(batches).toEqual([[1, 2]]);
        expect(hours(final ?? [])).toEqual([0, 1, 2]);
        expect(final![2]!.close).toBe(110);
    });

    it('poll fallback: live bars are delivered oldest first, so the just-closed bar is not overtaken by the forming one', async () => {
        vi.useFakeTimers();
        try {
            const feed = new MultiProviderFeed(new BarStore());
            await feed.registerProvider(
                'p',
                providerServing(() => [bar(5), bar(4)]),
            );
            const seen: number[] = [];
            const stop = feed.subscribe({ symbol: 'p:AAA', timeframe: '60' }, (b) => seen.push((b.time - T0) / H));
            await vi.advanceTimersByTimeAsync(3100);
            stop();
            expect(seen).toEqual([4, 5]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('variable-duration series keep distinct bars that open in the same millisecond', async () => {
        const t = 1_700_000_000_000;
        registerSeriesAdapter({
            id: ADAPTER_ID,
            matches: (tf) => isTickTimeframe(tf),
            getBars: async () => [
                { time: t + 500, open: 3, high: 3, low: 3, close: 3, seq: 2 },
                { time: t, open: 1, high: 1, low: 1, close: 1, seq: 0 },
                { time: t, open: 2, high: 2, low: 2, close: 2, seq: 1 },
            ],
        });
        const feed = new MultiProviderFeed(new BarStore());
        await feed.registerProvider(
            'p',
            providerServing(() => []),
        );
        const bars = await feed.load({ symbol: 'p:AAA', timeframe: '10T' });
        expect(bars.map((b) => b.seq)).toEqual([0, 1, 2]);
    });

    it('an already ordered answer is returned as the same bars, unchanged', async () => {
        const feed = new MultiProviderFeed(new BarStore());
        const served = [bar(0), bar(1), bar(2)];
        await feed.registerProvider(
            'p',
            providerServing(() => served),
        );
        const bars = await feed.load({ symbol: 'p:AAA', timeframe: '60', bars: 3 });
        expect(bars).toEqual(served);
    });

    it('the chart hands its renderer and engines the ordered series', async () => {
        const feed = new MultiProviderFeed(new BarStore());
        await feed.registerProvider(
            'p',
            providerServing(() => [bar(3), bar(2), bar(1), bar(0), bar(2, 120)]),
        );
        const setBarsCalls: OHLCV[][] = [];
        const renderer = new Proxy({ setBars: (b: OHLCV[]) => setBarsCalls.push([...b]) } as Record<string, unknown>, {
            get: (target, key) => (key in target ? target[key as string] : key === 'then' ? undefined : () => undefined),
        }) as unknown as IChartRenderer;
        const container = { style: {}, appendChild: () => {}, querySelector: () => null } as unknown as HTMLElement;
        const chart = new Vela(
            container,
            { symbol: 'p:AAA', timeframe: '60', bars: 5, live: false, volume: false, drawings: false },
            { renderer, dataFeed: feed },
        );
        try {
            await chart.ready();
            const last = setBarsCalls[setBarsCalls.length - 1] ?? [];
            expect(hours(last)).toEqual([0, 1, 2, 3]);
            expect(last[2]!.close).toBe(120);
        } finally {
            chart.destroy();
        }
    });
});
