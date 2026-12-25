import { describe, it, expect, afterEach } from 'vitest';
import { Vela } from '../src/Vela';
import { BarStore } from '../src/data/BarStore';
import { CachingDataFeed } from '../src/data/CachingDataFeed';
import { MultiProviderFeed } from '../src/data/MultiProviderFeed';
import type { IChartRenderer, IndicatorRenderHandle, RendererCapabilities, VisibleRange } from '../src/core/ports/IChartRenderer';
import type { BarRange, MarketDataFeed, SymbolInfo } from '../src/core/ports/MarketDataFeed';
import type { DataProvider, ProviderInfo, SymbolDescriptor } from '../src/core/ports/DataProvider';
import type { MarketConfig, VelaTheme } from '../src/core/options';
import type { OHLCV } from '../src/core/model/ohlcv';
import type { Pane } from '../src/core/model/scene';
import type { IndicatorModel } from '../src/core/model/indicator';
import type { ScenePatch } from '../src/core/model/patch';
import type { InputValue } from '../src/core/model/inputs';
import type { Unsubscribe } from '../src/core/util/types';
import type { BarsChangeReason, ExecutionHandlers, ExecutionRequest, ExecutionSession, PreparedScript, ScriptingEngine } from '../src/core/ports/ScriptingEngine';

const HOUR = 3_600_000;
const BASE_TIME = 1_700_000_000_000;

const flush = async (ticks = 6): Promise<void> => {
    for (let i = 0; i < ticks; i += 1) await new Promise((r) => setTimeout(r, 0));
};

function makeSeries(count: number, basePrice = 100): OHLCV[] {
    const out: OHLCV[] = [];
    for (let i = 0; i < count; i += 1) {
        const p = basePrice + i * 0.1;
        out.push({ time: BASE_TIME + i * HOUR, open: p, high: p + 1, low: p - 1, close: p + 0.5, volume: 10 });
    }
    return out;
}

class FakeRenderer implements IChartRenderer {
    readonly name = 'fake';
    readonly features: readonly string[] = [];
    readonly capabilities: RendererCapabilities = {
        panes: true,
        paneManagement: false,
        fills: 'primitive',
        bgcolor: 'primitive',
        hline: 'native',
        markers: true,
        barcolor: 'approximated',
        perPointColor: true,
        drawings: true,
        userDrawings: false,
        tables: true,
        inputsUI: true,
    };
    bars: OHLCV[] = [];
    setBarsCalls: Array<{ n: number; preserveView: boolean }> = [];
    private viewportCb: ((r: VisibleRange) => void) | null = null;

    mount(_c: HTMLElement, _t: VelaTheme): void {}
    setTheme(_t: VelaTheme): void {}
    resize(): void {}
    applyFeature(): void {}
    readFeature(): unknown {
        return undefined;
    }
    destroy(): void {}
    setBars(bars: OHLCV[], opts?: { preserveView?: boolean }): void {
        this.bars = bars;
        this.setBarsCalls.push({ n: bars.length, preserveView: !!opts?.preserveView });
    }
    updateBar(): void {}
    ensurePane(_p: Pane): void {}
    removePane(): void {}
    mountIndicator(m: IndicatorModel): IndicatorRenderHandle {
        return { id: m.id };
    }
    updateIndicator(_h: IndicatorRenderHandle, _p: ScenePatch): void {}
    removeIndicator(): void {}
    setIndicatorInputs(_h: IndicatorRenderHandle, _v: Record<string, InputValue>): void {}
    onInputChange(): Unsubscribe {
        return () => {};
    }
    onRemoveIndicator(): Unsubscribe {
        return () => {};
    }
    onCrosshairMove(): Unsubscribe {
        return () => {};
    }
    onClick(): Unsubscribe {
        return () => {};
    }
    getVisibleRange(): VisibleRange | null {
        return null;
    }
    setVisibleRange(): void {}
    onViewportChange(cb: (r: VisibleRange) => void): Unsubscribe {
        this.viewportCb = cb;
        return () => {
            this.viewportCb = null;
        };
    }
    emitViewport(from: number, to: number): void {
        this.viewportCb?.({ from, to });
    }
}

class PagedFeed implements MarketDataFeed {
    readonly loads: Array<{ symbol?: string; bars?: number }> = [];
    readonly rangeCalls: BarRange[] = [];
    deferRange: { promise: Promise<void>; resolve: () => void } | null = null;

    constructor(private readonly allBars: OHLCV[]) {}

    async load(cfg: MarketConfig): Promise<OHLCV[]> {
        this.loads.push({ symbol: cfg.symbol, bars: cfg.bars });
        const n = cfg.bars ?? 500;
        return this.allBars.slice(-n);
    }

    async loadRange(_cfg: MarketConfig, range: BarRange): Promise<OHLCV[]> {
        this.rangeCalls.push({ ...range });
        if (this.deferRange) {
            const p = this.deferRange.promise;
            await p;
        }
        let filtered = this.allBars;
        if (range.from != null) filtered = filtered.filter((b) => b.time >= range.from!);
        if (range.to != null) filtered = filtered.filter((b) => b.time <= range.to!);
        if (range.limit != null && filtered.length > range.limit) filtered = filtered.slice(-range.limit);
        return filtered;
    }

    subscribe(): Unsubscribe {
        return () => {};
    }
}

describe('P-6: paged history loading', () => {
    const disposers: Array<() => void> = [];
    afterEach(() => {
        while (disposers.length) disposers.pop()!();
    });

    it('loads only pageBars initially, pages once on pan near oldest bar, pokes sessions with backfill, and stops at cap', async () => {
        const total = makeSeries(500);
        const feed = new PagedFeed(total);
        const renderer = new FakeRenderer();
        const notifyReasons: Array<BarsChangeReason | undefined> = [];
        let executeCalls = 0;

        const engine: ScriptingEngine = {
            language: 'test',
            capabilities: { streaming: true, visibleRange: false, inputs: false },
            async prepare(_src: string, id: string): Promise<PreparedScript> {
                return { language: 'test', inputs: [], meta: { title: id, overlay: true }, reactsToViewport: false, token: id };
            },
            execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession {
                executeCalls += 1;
                handlers.onModel({
                    id: String(req.prepared.token),
                    title: 'T',
                    overlay: true,
                    paneHint: 'price',
                    paneId: 'price',
                    series: [],
                    fills: [],
                    backgrounds: [],
                    priceLines: [],
                    inputs: [],
                    inputValues: {},
                });
                return {
                    stop() {},
                    update() {},
                    setVisibleRange() {},
                    notifyBars(reason) {
                        notifyReasons.push(reason);
                    },
                };
            },
        };

        const chart = new Vela(
            {} as HTMLElement,
            {
                symbol: 'BTCUSDT',
                timeframe: '60',
                bars: 250,
                history: { mode: 'paged', pageBars: 100, edgeBars: 10 },
                volume: false,
            },
            { renderer, dataFeed: feed, engines: [engine] },
        );
        disposers.push(() => chart.destroy());

        const completes: Array<{ reason: string; barsLoaded: number }> = [];
        const pages: Array<{ loaded: number; cap: number }> = [];
        chart.on('history:complete', (e) => completes.push({ reason: e.reason, barsLoaded: e.barsLoaded }));
        chart.on('history:page', (e) => pages.push(e));

        await chart.ready();
        await chart.historyComplete();

        // Only the initial 100-bar page loaded (not the 250 cap).
        expect(feed.loads).toEqual([{ symbol: 'BTCUSDT', bars: 100 }]);
        expect(renderer.bars).toHaveLength(100);
        expect(completes).toEqual([{ reason: 'depth', barsLoaded: 100 }]);
        expect(pages).toEqual([]);

        chart.addIndicator('x', { language: 'test' });
        await flush();
        expect(executeCalls).toBe(1);
        notifyReasons.length = 0;

        // Panning far from the oldest bar does NOT trigger a page.
        renderer.emitViewport(renderer.bars[50]!.time, renderer.bars[99]!.time);
        await flush();
        expect(pages).toEqual([]);
        expect(feed.rangeCalls).toHaveLength(0);

        // Panning within edgeBars (10) of oldest loaded bar loads page #2 (100 -> 200) once.
        let releasePage!: () => void;
        feed.deferRange = { promise: new Promise<void>((r) => (releasePage = r)), resolve: () => releasePage() };
        renderer.emitViewport(renderer.bars[5]!.time, renderer.bars[40]!.time);
        // Second viewport event while page is in flight must NOT start a duplicate page.
        renderer.emitViewport(renderer.bars[2]!.time, renderer.bars[35]!.time);
        expect(pages).toEqual([{ loaded: 100, cap: 250 }]);
        expect(feed.rangeCalls).toHaveLength(1);

        releasePage();
        feed.deferRange = null;
        await flush();

        expect(renderer.bars).toHaveLength(200);
        expect(renderer.setBarsCalls[renderer.setBarsCalls.length - 1]).toEqual({ n: 200, preserveView: true });
        expect(notifyReasons).toEqual(['backfill']);
        expect(executeCalls).toBe(1); // no full indicator restart
        expect(completes).toHaveLength(1); // history:complete still fired only once

        // Panning near the new oldest bar loads page #3 up to the 250 cap (only 50 more bars).
        renderer.emitViewport(renderer.bars[0]!.time, renderer.bars[30]!.time);
        await flush();
        expect(pages).toEqual([
            { loaded: 100, cap: 250 },
            { loaded: 200, cap: 250 },
        ]);
        expect(renderer.bars).toHaveLength(250);

        // At cap: further pans near oldest bar do nothing.
        renderer.emitViewport(renderer.bars[0]!.time, renderer.bars[20]!.time);
        await flush();
        expect(pages).toHaveLength(2);
        expect(feed.rangeCalls).toHaveLength(2);
    });

    it('stops paging permanently after hitting genesis (source has no older bars)', async () => {
        // Source only has 120 bars total, while cap is 1000 and pageBars is 100.
        const total = makeSeries(120);
        const feed = new PagedFeed(total);
        const renderer = new FakeRenderer();
        const chart = new Vela(
            {} as HTMLElement,
            {
                symbol: 'ETHUSDT',
                timeframe: '60',
                bars: 1000,
                history: { mode: 'paged', pageBars: 100, edgeBars: 10 },
                volume: false,
            },
            { renderer, dataFeed: feed },
        );
        disposers.push(() => chart.destroy());

        const pages: Array<{ loaded: number; cap: number }> = [];
        chart.on('history:page', (e) => pages.push(e));
        await chart.ready();
        expect(renderer.bars).toHaveLength(100);

        // First pan loads remaining 20 bars and then probes once more hitting genesis.
        renderer.emitViewport(renderer.bars[0]!.time, renderer.bars[30]!.time);
        await flush();
        expect(renderer.bars).toHaveLength(120);
        expect(pages).toHaveLength(1);

        // Genesis reached: another pan near the left edge must NOT trigger any further requests.
        const rangeCountAfterGenesis = feed.rangeCalls.length;
        renderer.emitViewport(renderer.bars[0]!.time, renderer.bars[30]!.time);
        await flush();
        expect(pages).toHaveLength(1);
        expect(feed.rangeCalls).toHaveLength(rangeCountAfterGenesis);
    });

    it('does not page while bar replay is active', async () => {
        const total = makeSeries(300);
        const feed = new PagedFeed(total);
        const renderer = new FakeRenderer();
        const chart = new Vela(
            {} as HTMLElement,
            {
                symbol: 'SOLUSDT',
                timeframe: '60',
                bars: 300,
                history: { mode: 'paged', pageBars: 100, edgeBars: 10 },
                volume: false,
            },
            { renderer, dataFeed: feed },
        );
        disposers.push(() => chart.destroy());
        await chart.ready();

        await chart.replay.start({ from: renderer.bars[50]!.time });
        const pages: unknown[] = [];
        chart.on('history:page', (e) => pages.push(e));

        renderer.emitViewport(renderer.bars[0]!.time, renderer.bars[20]!.time);
        await flush();
        expect(pages).toEqual([]);
        expect(feed.rangeCalls).toHaveLength(0);
    });
});

describe('P-6: chart.data.prefetch()', () => {
    const disposers: Array<() => void> = [];
    afterEach(() => {
        while (disposers.length) disposers.pop()!();
    });

    it('warms CachingDataFeed without evicting the active symbol and lets a subsequent setMarket hit the cache', async () => {
        const btcBars = makeSeries(200, 60_000);
        const ethBars = makeSeries(200, 3_000);
        const loadCalls: string[] = [];
        const rangeCalls: string[] = [];

        const rawFeed: MarketDataFeed = {
            async load(cfg: MarketConfig): Promise<OHLCV[]> {
                loadCalls.push(cfg.symbol ?? '');
                const src = cfg.symbol?.includes('ETH') ? ethBars : btcBars;
                return src.slice(-(cfg.bars ?? 500));
            },
            async loadRange(cfg: MarketConfig, range: BarRange): Promise<OHLCV[]> {
                rangeCalls.push(cfg.symbol ?? '');
                const src = cfg.symbol?.includes('ETH') ? ethBars : btcBars;
                return src.filter((b) => (range.from == null || b.time >= range.from) && (range.to == null || b.time <= range.to));
            },
            subscribe: () => () => {},
        };

        const store = new BarStore();
        const cachingFeed = new CachingDataFeed(rawFeed, store);
        const renderer = new FakeRenderer();
        const chart = new Vela(
            {} as HTMLElement,
            { symbol: 'BTCUSDT', timeframe: '60', bars: 100, volume: false },
            { renderer, dataFeed: cachingFeed },
        );
        disposers.push(() => chart.destroy());
        await chart.ready();
        expect(loadCalls).toEqual(['BTCUSDT']);

        // Prefetch ETHUSDT while BTCUSDT is on screen.
        await chart.data.prefetch({ symbol: 'ETHUSDT', timeframe: '60', bars: 100 });
        expect(loadCalls).toEqual(['BTCUSDT', 'ETHUSDT']);
        // Active symbol's cache entry was NOT evicted by the prefetch!
        expect(store.get('|BTCUSDT|60')).toBeDefined();
        expect(store.get('|ETHUSDT|60')).toBeDefined();

        // Switching to ETHUSDT hits the warm cache (tail-only loadRange, NO full load!).
        await chart.setMarket({ symbol: 'ETHUSDT', timeframe: '60', bars: 100 });
        expect(loadCalls).toEqual(['BTCUSDT', 'ETHUSDT']);
        expect(rangeCalls).toEqual(['ETHUSDT']);
        expect(renderer.bars).toHaveLength(100);
        expect(renderer.bars[renderer.bars.length - 1]!.close).toBeCloseTo(ethBars[ethBars.length - 1]!.close);
    });

    it('MultiProviderFeed.prefetch warms bars and symbolInfo without hijacking primaryProvider or hanging on unknown symbols', async () => {
        const btcBars = makeSeries(120, 50_000);
        const aaplBars = makeSeries(120, 200);
        const fetches: Array<{ provider: string; symbol: string; limit?: number }> = [];
        const infoFetches: string[] = [];

        const makeProvider = (id: string, syms: string[], series: OHLCV[]): DataProvider => ({
            info: (): ProviderInfo => ({ name: id, displayName: id, capabilities: { enumerate: true, stream: false, symbolInfo: true } }),
            listSymbols: async (): Promise<SymbolDescriptor[]> => syms.map((ticker) => ({ ticker })),
            getBars: async (symbol, _tf, range) => {
                fetches.push({ provider: id, symbol, limit: range?.limit });
                let out = series;
                if (range?.from != null) out = out.filter((b) => b.time >= range.from!);
                if (range?.to != null) out = out.filter((b) => b.time <= range.to!);
                if (range?.limit != null) out = out.slice(-range.limit);
                return out;
            },
            getSymbolInfo: async (symbol): Promise<SymbolInfo> => {
                infoFetches.push(`${id}:${symbol}`);
                return { ticker: symbol, mintick: 0.01 };
            },
        });

        const store = new BarStore();
        const feed = new MultiProviderFeed(store);
        await feed.registerProvider('crypto', makeProvider('crypto', ['BTCUSDT'], btcBars));
        await feed.registerProvider('equities', makeProvider('equities', ['AAPL'], aaplBars));

        const renderer = new FakeRenderer();
        const chart = new Vela(
            {} as HTMLElement,
            { symbol: 'crypto:BTCUSDT', timeframe: '60', bars: 100, volume: false },
            { renderer, dataFeed: feed },
        );
        disposers.push(() => chart.destroy());
        await chart.ready();

        // Prefetch a symbol on another venue with paged history: fetches only pageBars (50) and warms symbolInfo.
        await chart.data.prefetch({ symbol: 'equities:AAPL', timeframe: '60', bars: 1000, history: { mode: 'paged', pageBars: 50 } });
        expect(fetches.some((f) => f.provider === 'equities' && f.symbol === 'AAPL' && f.limit === 50)).toBe(true);
        expect(infoFetches).toContain('equities:AAPL');
        // Primary provider stays 'crypto' (resolving a bare symbol still prefers crypto, not equities).
        expect(chart.data.resolve('BTCUSDT')?.provider).toBe('crypto');

        // Unresolvable symbol resolves cleanly instead of parking forever.
        await expect(chart.data.prefetch({ symbol: 'UNKNOWN:ZZZZ', timeframe: '60', bars: 100 })).resolves.toBeUndefined();
    });
});
