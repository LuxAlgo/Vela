import { describe, it, expect, vi, afterEach } from 'vitest';
import { DARK_THEME, Vela } from '../src/index';
import { ACCENT, BEARISH, BULLISH } from '../src/core/palette';
import type {
    IChartRenderer,
    RendererCapabilities,
    IndicatorRenderHandle,
    CrosshairEvent,
    ClickEvent,
    InputChangeEvent,
    VisibleRange,
} from '../src/core/ports/IChartRenderer';
import type {
    ScriptingEngine,
    EngineCapabilities,
    PreparedScript,
    ExecutionRequest,
    ExecutionHandlers,
    ExecutionSession,
    VisibleBarRange,
    EngineContextSnapshot,
    ContextSelect,
} from '../src/core/ports/ScriptingEngine';
import type { MarketDataFeed, BarRange } from '../src/core/ports/MarketDataFeed';
import type { StrategyState } from '../src/core/model/strategy';
import { MultiProviderFeed } from '../src/data/MultiProviderFeed';
import { BarStore } from '../src/data/BarStore';
import type { DataProvider, ProviderInfo, ProviderCapabilities, SymbolDescriptor } from '../src/core/ports/DataProvider';
import type { OHLCV } from '../src/core/model/ohlcv';
import { registerNativeIndicator, unregisterNativeIndicator } from '../src/core/native-indicators/NativeIndicator';
import { heikinAshiFull } from '../src/core/price-styles/heikin-ashi';
import { registerChartType, unregisterChartType, type SeriesDataEngineHost } from '../src/chart-types/registry';
import type { BarTransform } from '../src/core/price-styles/BarTransform';
import type { NativeIndicator, NativeIndicatorContext, NativeIndicatorDescriptor } from '../src/core/native-indicators/NativeIndicator';
import type { Pane } from '../src/core/model/scene';
import type { DrawingLine } from '../src/core/model/drawings';
import type { IndicatorModel } from '../src/core/model/indicator';
import type { CandleSeries } from '../src/core/model/series';
import type { ScenePatch } from '../src/core/model/patch';
import type { InputValue } from '../src/core/model/inputs';
import type { VelaTheme, PriceStyle } from '../src/core/options';
import type { Unsubscribe } from '../src/core/util/types';
import type { ScriptRun } from '../src/core/script-run';

const flush = async (): Promise<void> => {
    for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
};

function makeBars(n: number): OHLCV[] {
    const bars: OHLCV[] = [];
    let price = 100;
    for (let i = 0; i < n; i += 1) {
        price += Math.sin(i / 3);
        bars.push({ time: 1_700_000_000_000 + i * 3_600_000, open: price, high: price + 1, low: price - 1, close: price, volume: 10 });
    }
    return bars;
}

class FakeRenderer implements IChartRenderer {
    readonly capabilities: RendererCapabilities = {
        panes: true, paneManagement: false, fills: 'primitive', bgcolor: 'primitive', hline: 'native',
        markers: true, barcolor: 'approximated', perPointColor: true, drawings: true, userDrawings: false, tables: true, inputsUI: true,
    };
    mounted = false;
    bars: OHLCV[] = [];
    ctsCb: ((typeId: string, values: Record<string, unknown>) => void) | null = null;
    onChartTypeSettingsChange(cb: (typeId: string, values: Record<string, unknown>) => void): () => void {
        this.ctsCb = cb;
        return () => (this.ctsCb = null);
    }
    panes: Pane[] = [];
    mountedModels: IndicatorModel[] = [];
    removed: string[] = [];
    updatedIds: string[] = [];
    setBarsCalls: { n: number; preserveView: boolean }[] = [];
    private viewportCb: ((r: VisibleRange) => void) | null = null;
    private removeCb: ((id: string) => void) | null = null;

    mount(_c: HTMLElement, _t: VelaTheme): void { this.mounted = true; }
    themes: VelaTheme[] = [];
    setTheme(t: VelaTheme): void { this.themes.push(t); }
    resize(): void {}
    readonly name = 'fake';
    readonly features: readonly string[] = [];
    applyFeature(): void {}
    /** Test knob: what `readFeature('priceStyle')` reports (a chart CONSTRUCTED in a style). */
    priceStyleFeature: unknown = undefined;
    readFeature(key: string): unknown { return key === 'priceStyle' ? this.priceStyleFeature : undefined; }
    destroy(): void {}
    setBars(bars: OHLCV[], opts?: { preserveView?: boolean }): void { this.bars = bars; this.setBarsCalls.push({ n: bars.length, preserveView: !!opts?.preserveView }); }
    updatedBars: OHLCV[] = [];
    updateBar(bar: OHLCV): void { this.updatedBars.push(bar); }
    ensurePane(pane: Pane): void { this.panes.push(pane); }
    removedPanes: string[] = [];
    removePane(id: string): void { this.removedPanes.push(id); }
    mountIndicator(model: IndicatorModel): IndicatorRenderHandle { this.mountedModels.push(model); return { id: model.id }; }
    updatedPatches: ScenePatch[] = [];
    updateIndicator(h: IndicatorRenderHandle, p: ScenePatch): void { this.updatedIds.push(h.id); this.updatedPatches.push(p); }
    removeIndicator(h: IndicatorRenderHandle): void { this.removed.push(h.id); }
    setIndicatorInputs(_h: IndicatorRenderHandle, _v: Record<string, InputValue>): void {}
    indicatorVisible = new Map<string, boolean>();
    legendValues = new Map<string, boolean | null>();
    setLegendValuesVisible(h: IndicatorRenderHandle, visible: boolean | null): void { this.legendValues.set(h.id, visible); }
    editLegendValues?: (change: { id: string; visible: boolean } | null) => void;
    onLegendValuesChange(cb: NonNullable<FakeRenderer['editLegendValues']>): Unsubscribe {
        this.editLegendValues = cb;
        return () => { this.editLegendValues = undefined; };
    }
    setIndicatorVisible(h: IndicatorRenderHandle, visible: boolean): void { this.indicatorVisible.set(h.id, visible); }
    private inputChangeCb: ((e: InputChangeEvent) => void) | null = null;
    onInputChange(cb: (e: InputChangeEvent) => void): Unsubscribe { this.inputChangeCb = cb; return () => { this.inputChangeCb = null; }; }
    /** Test helper: simulate a settings-dialog edit (input or declaration prop). */
    fireInputChange(e: InputChangeEvent): void { this.inputChangeCb?.(e); }
    onRemoveIndicator(cb: (id: string) => void): Unsubscribe { this.removeCb = cb; return () => { this.removeCb = null; }; }
    private toggleVisibleCb: ((id: string, visible: boolean) => void) | null = null;
    onToggleIndicatorVisible(cb: (id: string, visible: boolean) => void): Unsubscribe { this.toggleVisibleCb = cb; return () => { this.toggleVisibleCb = null; }; }
    /** Test helper: simulate the in-chart legend eye toggle. */
    fireToggleVisible(id: string, visible: boolean): void { this.toggleVisibleCb?.(id, visible); }
    /** Test helper: simulate the in-chart legend ✕ on an indicator. */
    fireRemove(id: string): void { this.removeCb?.(id); }
    onCrosshairMove(_cb: (e: CrosshairEvent) => void): Unsubscribe { return () => {}; }
    onClick(_cb: (e: ClickEvent) => void): Unsubscribe { return () => {}; }
    getVisibleRange(): VisibleRange | null { return null; }
    visibleRangeCalls: VisibleRange[] = [];
    setVisibleRange(r: VisibleRange): void { this.visibleRangeCalls.push(r); }
    onViewportChange(cb: (r: VisibleRange) => void): Unsubscribe { this.viewportCb = cb; return () => { this.viewportCb = null; }; }
    /** Test helper: simulate a pan/zoom viewport change. */
    fireViewport(range: VisibleRange): void { this.viewportCb?.(range); }
    // Native-layer data: capture each push by type (presence of setNativeData also gates auto-add).
    volumePushes: unknown[] = [];
    vpvrPushes: unknown[] = [];
    pendingPushes: Array<ReadonlyArray<readonly [number, number]>> = [];
    nativePushes: Array<[string, unknown]> = [];
    setNativeData(type: string, data: unknown): void {
        this.nativePushes.push([type, data]);
        if (type === 'volume') this.volumePushes.push(data);
        else if (type === 'vpvr') this.vpvrPushes.push(data);
    }
    // Price-style change seam (style-driven data engines follow it).
    private priceStyleCb: ((style: PriceStyle) => void) | null = null;
    onPriceStyleChange(cb: (style: PriceStyle) => void): Unsubscribe { this.priceStyleCb = cb; return () => { this.priceStyleCb = null; }; }
    /** Test helper: simulate the chart-type dropdown / settings dialog switching the price style. */
    firePriceStyle(style: PriceStyle): void { this.priceStyleCb?.(style); }
    statuses: { id: string; status: string }[] = [];
    setIndicatorStatus(h: IndicatorRenderHandle, status: string): void { this.statuses.push({ id: h.id, status }); }
}

const FIVE_MIN = 300_000;

/** Market-data feed: synthesizes 50 bars, no live ticks. */
class MockDataFeed implements MarketDataFeed {
    load(): Promise<OHLCV[]> { return Promise.resolve(makeBars(50)); }
    subscribe(): Unsubscribe { return () => {}; }
}

/** A feed that honors `cfg.bars`, for exercising the preview→full split. */
/** One fixed 30k-bar universe: `load` serves the tail, `loadRange` a window — so the
 *  progressive head + its backfill extensions see one consistent market. */
class SizedDataFeed implements MarketDataFeed {
    private readonly all = makeBars(30_000);
    load(cfg: { bars?: number }): Promise<OHLCV[]> { return Promise.resolve(this.all.slice(-(cfg.bars ?? 500)).map((b) => ({ ...b }))); }
    subscribe(): Unsubscribe { return () => {}; }
    loadRange(_cfg: unknown, range: BarRange): Promise<OHLCV[]> {
        const to = range.to ?? Infinity;
        let out = this.all.filter((b) => b.time <= to);
        if (range.limit != null && out.length > range.limit) out = out.slice(-range.limit);
        return Promise.resolve(out.map((b) => ({ ...b })));
    }
}

/** One synthetic hourly bar (aligned with makeBars' time base). */
function mkBar(time: number, close = 100): OHLCV {
    return { time, open: close, high: close + 1, low: close - 1, close, volume: 1 };
}

/** A deep-history feed: `load` serves the most-recent N; `loadRange({to, limit})` the window ending at `to`. */
class DeepHistoryFeed implements MarketDataFeed {
    rangeCalls: BarRange[] = [];
    /** Test knob: every ranged fetch rejects (a failing backfill). */
    failRanges = false;
    /** Test knob: hold every ranged fetch until {@link release} (races destroy vs in-flight chunk). */
    gate = false;
    private gated: (() => void)[] = [];
    private readonly all: OHLCV[];
    constructor(total: number) { this.all = makeBars(total); }
    load(cfg: { bars?: number }): Promise<OHLCV[]> { return Promise.resolve(this.all.slice(-(cfg.bars ?? 500)).map((b) => ({ ...b }))); }
    async loadRange(_cfg: unknown, range: BarRange): Promise<OHLCV[]> {
        this.rangeCalls.push({ ...range });
        if (this.gate) await new Promise<void>((r) => this.gated.push(r));
        if (this.failRanges) throw new Error('backfill fetch failed');
        const to = range.to ?? Infinity;
        let out = this.all.filter((b) => b.time <= to);
        if (range.limit != null && out.length > range.limit) out = out.slice(-range.limit);
        return out.map((b) => ({ ...b }));
    }
    /** Release every gated ranged fetch. */
    release(): void { const g = this.gated; this.gated = []; for (const r of g) r(); }
    subscribe(): Unsubscribe { return () => {}; }
}

/** A live feed the test drives by hand: captures the subscriber + records ranged backfills. */
class GapFeed implements MarketDataFeed {
    push: ((bar: OHLCV) => void) | null = null;
    rangeCalls: BarRange[] = [];
    rangeResult: OHLCV[] = [];
    constructor(private readonly n: number) {}
    load(): Promise<OHLCV[]> { return Promise.resolve(makeBars(this.n)); }
    loadRange(_cfg: unknown, range: BarRange): Promise<OHLCV[]> {
        this.rangeCalls.push(range);
        return Promise.resolve(this.rangeResult);
    }
    subscribe(_cfg: unknown, onBar: (bar: OHLCV) => void): Unsubscribe {
        this.push = onBar;
        return () => { this.push = null; };
    }
}

class MockEngine implements ScriptingEngine {
    readonly language = 'pine';
    readonly capabilities: EngineCapabilities = { streaming: true, visibleRange: true, inputs: true };
    /** Test knob: defer static runs under historyState 'backfill' until the 'complete' poke (policy A). */
    policyA = false;
    /** Test knob: emit a strategy-style trade-execution pair with every model. */
    emitTrades = false;
    /** Test knob: prepare-time meta declares this compact shorttitle. */
    declareShortTitle: string | undefined;
    runCount: Record<string, number> = {};
    lastVisibleRange: Record<string, VisibleBarRange | undefined> = {};
    streamStarts: Record<string, number> = {};
    streamStops: Record<string, number> = {};
    private liveSinks: Record<string, { handlers: ExecutionHandlers; req: ExecutionRequest; inputs?: Record<string, InputValue> }> = {};

    prepare(source: string, instanceId: string): Promise<PreparedScript> {
        // A `// broken` marker fails to compile (the updateCode "keep the working script" path).
        if (/\/\/ broken/.test(source)) return Promise.reject(new Error('mock: syntax error'));
        const overlay = /overlay\s*=\s*true/.test(source);
        const reactsToViewport = /visible/i.test(source);
        // `// inputs: A,B` declares that input set (default: one `Length`) — how a code update
        // that renames/adds/drops inputs is expressed to this engine.
        const keys = /\/\/ inputs:\s*([\w,]+)/.exec(source)?.[1]?.split(',') ?? ['Length'];
        // `// default: N` declares every input's default (14 otherwise); `// runtime-broken`
        // compiles but fails as it runs — synchronously inside execute, or `-async` a turn later.
        const defval = Number(/\/\/ default:\s*(\d+)/.exec(source)?.[1] ?? 14);
        const runtimeBroken = /\/\/ runtime-broken-async/.test(source) ? 'async' : /\/\/ runtime-broken/.test(source) ? 'sync' : null;
        return Promise.resolve({
            language: 'pine',
            inputs: keys.map((key) => ({ key, title: key, type: 'int', defval })),
            meta: { title: 'Mock', overlay, ...(this.declareShortTitle ? { shorttitle: this.declareShortTitle } : {}) },
            reactsToViewport,
            token: { instanceId, overlay, runtimeBroken },
        });
    }

    /** The `Length` input each emitted run computed with, per instance — proves single passes. */
    runLengths: Record<string, number[]> = {};

    execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession {
        const token = req.prepared.token as { instanceId: string; overlay: boolean; runtimeBroken?: 'sync' | 'async' | null };
        const id = token.instanceId;
        let inputs = req.inputs;
        let stopped = false;
        const emit = (): void => {
            if (stopped) return;
            this.runCount[id] = (this.runCount[id] ?? 0) + 1;
            (this.runLengths[id] ??= []).push(Number(inputs?.Length ?? NaN));
            handlers.onModel(this.buildModel(req.prepared, req.getBars?.() ?? req.bars, inputs));
            handlers.onDone?.();
        };

        if (token.runtimeBroken) {
            const failNow = (): void => {
                if (!stopped) handlers.onError?.(new Error('mock: runtime error'));
            };
            if (token.runtimeBroken === 'sync') failNow();
            else queueMicrotask(failNow);
            return { stop: () => { stopped = true; }, update: () => {}, setVisibleRange: () => {}, notifyBars: () => {} };
        }

        // Live: don't emit until the test drives a tick via emitStream().
        if (req.mode === 'live') {
            this.streamStarts[id] = (this.streamStarts[id] ?? 0) + 1;
            const sink = { handlers, req, inputs };
            this.liveSinks[id] = sink;
            return {
                stop: () => {
                    stopped = true;
                    this.streamStops[id] = (this.streamStops[id] ?? 0) + 1;
                },
                update: (next) => { inputs = next; sink.inputs = next; },
                setVisibleRange: (r) => { this.lastVisibleRange[id] = r; },
                notifyBars: () => {},
            };
        }

        // Static: run now, and re-run whenever the session is poked. With the policyA knob
        // set, mirror the bundled engines: hold every run while the history backfill is in
        // progress and fire the first one on the 'complete' notification.
        let deferred = this.policyA && req.historyState === 'backfill';
        if (!deferred) emit();
        return {
            stop: () => { stopped = true; },
            update: (next) => { inputs = next; if (!deferred) emit(); },
            setVisibleRange: (r) => { this.lastVisibleRange[id] = r; if (!deferred) emit(); },
            notifyBars: (reason) => {
                if (this.policyA && reason === 'backfill') return;
                if (reason === 'complete') deferred = false;
                if (!deferred) emit();
            },
        };
    }

    /** Test helper: simulate a live stream emitting a fresh model (initial run or a live tick). */
    emitStream(instanceId: string): void {
        const s = this.liveSinks[instanceId];
        if (!s) return;
        (this.runLengths[instanceId] ??= []).push(Number(s.inputs?.Length ?? NaN));
        s.handlers.onModel(this.buildModel(s.req.prepared, s.req.getBars?.() ?? s.req.bars, s.inputs));
    }

    private buildModel(prepared: PreparedScript, bars: OHLCV[], inputs?: Record<string, InputValue>): IndicatorModel {
        const token = prepared.token as { instanceId: string; overlay: boolean };
        const length = Number(inputs?.Length ?? 14);
        const trades = this.emitTrades && bars.length >= 2
            ? {
                  trades: [
                      { time: bars[0]!.time, price: bars[0]!.close, side: 'buy' as const, kind: 'entry' as const, label: 'Long', qty: 2, tradeId: 't1' },
                      { time: bars[bars.length - 1]!.time, price: bars[bars.length - 1]!.close, side: 'sell' as const, kind: 'exit' as const, label: 'Exit', qty: 2, tradeId: 't1' },
                  ],
              }
            : {};
        return {
            ...trades,
            id: token.instanceId,
            title: 'Mock',
            overlay: token.overlay,
            paneHint: token.overlay ? 'price' : 'new',
            series: [
                {
                    id: `${token.instanceId}:line:mock#0`,
                    title: 'Mock',
                    paneId: 'unrouted',
                    kind: 'line',
                    points: bars.map((b) => ({ time: b.time, value: b.close + length })),
                    style: { color: '#f00', width: 2, lineStyle: 'solid' },
                },
            ],
            fills: [],
            backgrounds: [],
            priceLines: [],
            inputs: prepared.inputs,
            inputValues: inputs ?? {},
        };
    }
}

/** A test native indicator: records its lifecycle hook calls + emits one line series from the bars. */
class TestNativeIndicator implements NativeIndicator {
    calls = { start: 0, onBars: 0, onViewport: 0, setInputs: 0, suspend: 0, resume: 0, stop: 0 };
    private ctx: NativeIndicatorContext | null = null;
    private suspended = false;
    start(ctx: NativeIndicatorContext): void { this.calls.start += 1; this.ctx = ctx; this.emit(); }
    onBars(): void { this.calls.onBars += 1; this.emit(); }
    onViewport(): void { this.calls.onViewport += 1; this.emit(); }
    setInputs(): void { this.calls.setInputs += 1; if (!this.suspended) this.emit(); }
    suspend(): void { this.calls.suspend += 1; this.suspended = true; }
    resume(): void { this.calls.resume += 1; this.suspended = false; this.emit(); }
    stop(): void { this.calls.stop += 1; }
    private emit(): void {
        const bars = this.ctx?.bars() ?? [];
        this.ctx?.emit({
            series: [{ id: 'native:line:0', title: 'Native', paneId: 'unrouted', kind: 'line', points: bars.map((b) => ({ time: b.time, value: b.close })), style: { color: '#7d8aa0', width: 2, lineStyle: 'solid' } }],
        });
    }
}

let lastNative: TestNativeIndicator;
const testNativeDescriptor: NativeIndicatorDescriptor = {
    type: 'test-native', title: 'Native Test', paneHint: 'price', overlay: true, reactsToViewport: true,
    inputsSchema: () => [{ key: 'len', title: 'Length', type: 'int', defval: 5 }],
    defaultInputs: () => ({ len: 5 }),
    create: () => (lastNative = new TestNativeIndicator()),
};

describe('EngineOrchestrator', () => {
    it('loads bars, routes overlay to price + study to its own pane, and re-runs on setInput', async () => {
        const renderer = new FakeRenderer();
        const engine = new MockEngine();
        // volume:false — this test counts mounted models; keep the default-on volume indicator out of it.
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });

        const ema = chart.addIndicator('//@version=5\nindicator("EMA", overlay=true)\nplot(close)');
        chart.addIndicator('//@version=5\nindicator("RSI")\nplot(close)');

        // The handle exposes the source it was added with — what a host editor opens
        // from a legend action. Natives have none (see the native-indicator suites).
        expect(ema.source).toBe('//@version=5\nindicator("EMA", overlay=true)\nplot(close)');

        await chart.ready();
        await flush();

        expect(renderer.mounted).toBe(true);
        expect(renderer.bars.length).toBe(50);
        // Each indicator mounts twice: the immediate legend placeholder, then the computed model.
        expect(renderer.mountedModels.length).toBe(4);

        const computed = renderer.mountedModels.filter((m) => m.series.length > 0);
        expect(computed.length).toBe(2);
        const overlayModel = computed.find((m) => m.overlay);
        const paneModel = computed.find((m) => !m.overlay);
        expect(overlayModel?.paneId).toBe('price');
        expect(paneModel?.paneId).not.toBe('price');
        // every series inherits the routed pane id
        expect(overlayModel?.series.every((s) => s.paneId === 'price')).toBe(true);

        const beforeMounts = renderer.mountedModels.length;
        ema.setInput('Length', 50);
        await flush();
        // input change re-runs via mountIndicator (idempotent refresh) — no teardown,
        // so the legend/settings dialog stay alive
        expect(renderer.mountedModels.length).toBe(beforeMounts + 1);
        expect(renderer.mountedModels[renderer.mountedModels.length - 1]?.id).toBe(ema.id);
        expect(renderer.removed).toHaveLength(0);
    });

    it('setTheme re-skins the renderer and emits theme:changed; a same-theme call no-ops', async () => {
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
        await chart.ready();
        const seen: string[] = [];
        chart.on('theme:changed', (t) => seen.push(t.background));
        chart.setTheme('light');
        expect(renderer.themes.map((t) => t.background)).toEqual(['#ffffff']);
        expect(seen).toEqual(['#ffffff']);
        // Candle hues are shared across themes — a theme swap never recolors the series.
        expect(renderer.themes[0]!.upColor).toBe(BULLISH);
        expect(renderer.themes[0]!.downColor).toBe(BEARISH);
        chart.setTheme('light'); // already active → no re-skin, no event (breaks host echo loops)
        expect(renderer.themes).toHaveLength(1);
        expect(seen).toHaveLength(1);
        chart.setTheme('dark');
        expect(seen).toHaveLength(2);
    });

    it('starts the candles on the theme’s colors, unless upColor and downColor are given', () => {
        const display: Array<{ upColor?: string; downColor?: string }> = [];
        class Capturing extends FakeRenderer {
            constructor(opts: { upColor?: string; downColor?: string }) {
                super();
                display.push(opts);
            }
        }
        const theme = { ...DARK_THEME, upColor: '#00aaff', downColor: '#ff00aa' };
        new Vela({} as unknown as HTMLElement, { live: false, theme, renderer: Capturing as never }, { engines: [], dataFeed: new MockDataFeed() });
        new Vela({} as unknown as HTMLElement, { live: false, theme, upColor: '#111111', renderer: Capturing as never }, { engines: [], dataFeed: new MockDataFeed() });
        expect(display[0]).toMatchObject({ upColor: '#00aaff', downColor: '#ff00aa' });
        expect(display[1]).toMatchObject({ upColor: '#111111', downColor: '#ff00aa' });
    });

    it('the in-chart legend ✕ removes the indicator (renderer teardown + stream stop + event)', async () => {
        const renderer = new FakeRenderer();
        const engine = new MockEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: true }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const ind = chart.addIndicator('//@version=5\nindicator("Stream", overlay=true)\nplot(close)');
        await chart.ready();
        await flush();
        engine.emitStream(ind.id); // mount it
        await flush();

        const removedEvents: string[] = [];
        chart.on('indicator:removed', (e) => removedEvents.push(e.id));

        renderer.fireRemove(ind.id); // simulate the legend ✕

        expect(renderer.removed).toContain(ind.id); // renderer tore down its visuals + pane
        expect(engine.streamStops[ind.id]).toBe(1); // the engine stream was stopped
        expect(removedEvents).toEqual([ind.id]); // the public event fired (so a host UI can sync)
    });

    it('offline data with live: true shows the given bars unchanged — no invented ticks or candles', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        try {
            const data = makeBars(50);
            const snapshot = structuredClone(data);
            const chart = new Vela({} as unknown as HTMLElement, { data, timeframe: '60', live: true, volume: false }, { renderer: new FakeRenderer(), engines: [] });
            await chart.ready();
            const ticks: OHLCV[] = [];
            chart.on('bar', (bar) => ticks.push(bar));
            await vi.advanceTimersByTimeAsync(60_000);
            expect(ticks).toEqual([]);
            expect(data).toEqual(snapshot);
            chart.destroy();
        } finally {
            vi.useRealTimers();
        }
    });

    it('hide suspends an indicator (drops visuals, keeps the record); show re-runs + re-mounts it', async () => {
        const renderer = new FakeRenderer();
        const engine = new MockEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const ind = chart.addIndicator('//@version=5\nindicator("X", overlay=true)\nplot(close)');
        await chart.ready();
        await flush();

        expect(ind.visible).toBe(true);
        const mountsBefore = renderer.mountedModels.filter((m) => m.id === ind.id).length;
        expect(mountsBefore).toBeGreaterThan(0);

        ind.setVisible(false);
        expect(ind.visible).toBe(false);
        expect(renderer.indicatorVisible.get(ind.id)).toBe(false); // renderer told to hide the visuals
        expect(renderer.removed).not.toContain(ind.id); // hidden ≠ removed — still in the registry

        ind.setVisible(true);
        await flush();
        expect(ind.visible).toBe(true);
        expect(renderer.indicatorVisible.get(ind.id)).toBe(true);
        // Re-executed (a fresh model) → re-mounted on show.
        expect(renderer.mountedModels.filter((m) => m.id === ind.id).length).toBeGreaterThan(mountsBefore);
    });

    it('keeps a legend value override through first mount and remounts without suspending or rerunning the indicator', async () => {
        const renderer = new FakeRenderer();
        const engine = new MockEngine();
        const chart = new Vela({} as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const changes = vi.fn();
        chart.on('indicator:legendValues', changes);
        const ind = chart.addIndicator('indicator("Plot")');
        expect(ind.legendValuesVisible).toBeNull();
        ind.setLegendValuesVisible(false);
        await chart.ready();
        await flush();
        expect(renderer.legendValues.get(ind.id)).toBe(false);
        const runs = engine.runCount[ind.id];
        ind.setLegendValuesVisible(false);
        expect(changes).toHaveBeenCalledTimes(1);
        expect(changes).toHaveBeenCalledWith({ id: ind.id, visible: false });
        renderer.editLegendValues!({ id: ind.id, visible: true });
        expect(ind.legendValuesVisible).toBe(true);
        expect(ind.visible).toBe(true);
        expect(engine.runCount[ind.id]).toBe(runs);
        renderer.legendValues.clear();
        ind.setInputs({ length: 10 });
        await flush();
        expect(renderer.legendValues.get(ind.id)).toBe(true);
        ind.setLegendValuesVisible(null);
        expect(renderer.legendValues.get(ind.id)).toBeNull();
        expect(changes).toHaveBeenLastCalledWith({ id: ind.id, visible: null });
        chart.destroy();
    });

    it('a chart-wide values change resets mounted and pending overrides, including hidden ones', async () => {
        const renderer = new FakeRenderer();
        const chart = new Vela({} as HTMLElement, { live: false, volume: false }, { renderer, engines: [new MockEngine()], dataFeed: new MockDataFeed() });
        const volume = chart.addNativeIndicator('volume');
        volume.setVisible(false);
        volume.setLegendValuesVisible(true);
        const pending = chart.addIndicator('indicator("Pending")');
        pending.setLegendValuesVisible(false);
        renderer.editLegendValues!(null);
        expect(volume.legendValuesVisible).toBeNull();
        expect(volume.visible).toBe(false);
        expect(pending.legendValuesVisible).toBeNull();
        await chart.ready();
        await flush();
        expect(renderer.legendValues.get(pending.id) ?? null).toBeNull();
        chart.destroy();
        expect(renderer.editLegendValues).toBeUndefined();
    });

    it('an indicator ADDED hidden still mounts a dimmed legend row; showing runs + paints it', async () => {
        // The restored-hidden gap: a ledger/ext entry re-adds its indicator and hides it
        // before anything mounts. Without a row the indicator was invisible AND
        // unreachable — the legend eye that unhides it never existed.
        const renderer = new FakeRenderer();
        const engine = new MockEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const ind = chart.addIndicator('//@version=5\nindicator("Ghost", overlay=true)\nplot(close)');
        ind.setVisible(false); // hidden before prepare/execute — the restore ordering
        await chart.ready();
        await flush();

        // The row exists (one placeholder mount), marked hidden, with NO computed output —
        // and the indicator announced so host UIs (object tree) can list it.
        const rows = renderer.mountedModels.filter((m) => m.id === ind.id);
        expect(rows).toHaveLength(1);
        expect(rows[0]?.series).toHaveLength(0);
        expect(renderer.indicatorVisible.get(ind.id)).toBe(false);
        expect(engine.runCount[ind.id] ?? 0).toBe(0); // hidden ⇒ never executed

        // The eye click shows it: the session starts and the computed model remounts.
        renderer.fireToggleVisible(ind.id, true);
        await flush();
        expect(renderer.indicatorVisible.get(ind.id)).toBe(true);
        const computed = renderer.mountedModels.filter((m) => m.id === ind.id && m.series.length > 0);
        expect(computed.length).toBeGreaterThan(0);
    });

    it('a hidden indicator does not re-run on viewport changes (resource suspension); the legend eye toggles it', async () => {
        const renderer = new FakeRenderer();
        const engine = new MockEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const vr = chart.addIndicator('//@version=6\nindicator("VR", overlay=true)\nx = chart.right_visible_bar_time\nplot(close)');
        await chart.ready();
        await flush();

        renderer.fireToggleVisible(vr.id, false); // hide via the in-chart legend eye (renderer → core)
        expect(vr.visible).toBe(false);

        const runsBefore = engine.runCount[vr.id] ?? 0;
        renderer.fireViewport({ from: 1_700_000_036_000, to: 1_700_000_144_000 });
        await new Promise((r) => setTimeout(r, 220)); // > debounce
        await flush();
        expect(engine.runCount[vr.id]).toBe(runsBefore); // suspended: no session ⇒ no viewport re-run

        renderer.fireToggleVisible(vr.id, true); // show via the eye → re-executes
        await flush();
        expect(vr.visible).toBe(true);
        expect(engine.runCount[vr.id] ?? 0).toBeGreaterThan(runsBefore);
    });

    it('addNativeIndicator: mounts via the shared pipeline, is single-instance per type, and inspect tags it', async () => {
        registerNativeIndicator(testNativeDescriptor);
        try {
            const renderer = new FakeRenderer();
            const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
            const h1 = chart.addNativeIndicator('test-native');
            await chart.ready();
            await flush();

            expect(h1.visible).toBe(true);
            expect(lastNative.calls.start).toBe(1);
            // Mounted through the SAME path as a Pine indicator — with the native tag + the emitted series.
            const mounted = renderer.mountedModels.find((m) => m.id === h1.id);
            expect(mounted?.native?.type).toBe('test-native');
            expect(mounted?.series.length).toBe(1);
            // Settings schema reached the public handle.
            expect(h1.inputs.map((i) => i.key)).toEqual(['len']);

            // Single instance per type: a second add returns the SAME handle, no re-create.
            const h2 = chart.addNativeIndicator('test-native');
            expect(h2).toBe(h1);
            expect(lastNative.calls.start).toBe(1);

            // inspect() tags it native.
            const summary = chart.inspect().indicators.find((s) => s.id === h1.id);
            expect(summary?.native).toBe(true);
            expect(summary?.nativeType).toBe('test-native');
            // The handle tells which native type it is (scripts carry `source` instead).
            expect(h1.nativeType).toBe('test-native');
            expect(h1.source).toBeUndefined();
            expect(h1.language).toBeUndefined(); // no engine runs a native
        } finally {
            unregisterNativeIndicator('test-native');
        }
    });

    it('a script handle names its engine language: the chart default, else the language option, kept by updateCode', async () => {
        const renderer = new FakeRenderer();
        const other = new MockEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [new MockEngine()], dataFeed: new MockDataFeed() });
        chart.registerEngine('other', other);

        const byDefault = chart.addIndicator('//@version=5\nindicator("A", overlay=true)\nplot(close)');
        const explicit = chart.addIndicator('//@version=5\nindicator("B", overlay=true)\nplot(close)', { language: 'other' });
        // Synchronous: a host gate reads it before the script is even prepared.
        expect(byDefault.language).toBe('pine');
        expect(explicit.language).toBe('other');

        await chart.ready();
        await flush();
        expect(other.runCount[explicit.id]).toBeGreaterThan(0); // the named engine is the one that runs it
        expect(other.runCount[byDefault.id]).toBeUndefined();

        const result = await explicit.updateCode('//@version=5\nindicator("B2", overlay=true)\nplot(close)');
        expect(result.ok).toBe(true);
        expect(explicit.source).toContain('B2');
        expect(explicit.language).toBe('other');
    });

    it("a script without a language option takes the chart's defaultLanguage", () => {
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false, defaultLanguage: 'other' }, { renderer: new FakeRenderer(), engines: [new MockEngine()], dataFeed: new MockDataFeed() });
        chart.registerEngine('other', new MockEngine());
        expect(chart.addIndicator('//@version=5\nindicator("A", overlay=true)\nplot(close)').language).toBe('other');
        chart.destroy();
    });

    it('addNativeIndicator: a multiInstance type creates a fresh instance per add, each mounted and removable on its own', async () => {
        const instances: TestNativeIndicator[] = [];
        const multiDescriptor: NativeIndicatorDescriptor = {
            ...testNativeDescriptor, type: 'test-multi', title: 'Multi Native', multiInstance: true,
            create: () => { const n = new TestNativeIndicator(); instances.push(n); return n; },
        };
        registerNativeIndicator(multiDescriptor);
        try {
            const renderer = new FakeRenderer();
            const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
            const h1 = chart.addNativeIndicator('test-multi');
            const h2 = chart.addNativeIndicator('test-multi', { inputs: { len: 20 } });
            await chart.ready();
            await flush();

            // Two distinct instances, both started and mounted, each with its own inputs.
            expect(h2).not.toBe(h1);
            expect(h2.id).not.toBe(h1.id);
            expect(instances).toHaveLength(2);
            expect(instances.every((n) => n.calls.start === 1)).toBe(true);
            expect(renderer.mountedModels.filter((m) => m.native?.type === 'test-multi').map((m) => m.id).sort()).toEqual([h1.id, h2.id].sort());
            expect(h1.inputValues()).toEqual({ len: 5 });
            expect(h2.inputValues()).toEqual({ len: 20 });
            // Presence is per instance; the catalog flags the type.
            expect(chart.presentNativeIndicators()).toEqual(['test-multi', 'test-multi']);
            const info = (await chart.availableNativeIndicators()).find((i) => i.type === 'test-multi');
            expect(info?.present).toBe(true);
            expect(info?.multiInstance).toBe(true);

            // Removing one leaves the sibling untouched.
            h1.remove();
            expect(instances[0]!.calls.stop).toBe(1);
            expect(instances[1]!.calls.stop).toBe(0);
            expect(chart.presentNativeIndicators()).toEqual(['test-multi']);
            expect(chart.indicators().map((h) => h.id)).toEqual([h2.id]);
        } finally {
            unregisterNativeIndicator('test-multi');
        }
    });

    it('a removed native keeps its own teardown push, but its context goes dead after stop', async () => {
        class LateNative implements NativeIndicator {
            ctx: NativeIndicatorContext | null = null;
            start(ctx: NativeIndicatorContext): void { this.ctx = ctx; ctx.emit({}); ctx.pushData('live'); }
            onBars(): void {}
            onViewport(): void {}
            setInputs(): void {}
            suspend(): void {}
            resume(): void {}
            stop(): void { this.ctx!.pushData(null); }
        }
        let inst: LateNative | null = null;
        registerNativeIndicator({ ...testNativeDescriptor, type: 'late-native', title: 'Late', create: () => (inst = new LateNative()) });
        try {
            const renderer = new FakeRenderer();
            const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
            const h = chart.addNativeIndicator('late-native');
            await chart.ready();
            await flush();
            expect(renderer.nativePushes).toContainEqual(['late-native', 'live']);

            h.remove();
            expect(renderer.nativePushes[renderer.nativePushes.length - 1]).toEqual(['late-native', null]); // stop() still clears its layer
            const pushes = renderer.nativePushes.length;
            inst!.ctx!.pushData('late'); // work it left in flight resolves after the removal
            expect(renderer.nativePushes.length).toBe(pushes);
            chart.destroy();
        } finally {
            unregisterNativeIndicator('late-native');
        }
    });

    it('a native hidden before it started is neither suspended nor stopped — start runs when it is first shown', async () => {
        // An instance that assumes the contract: suspend/stop only after start (it reads
        // its context there, like the layer-backed natives that clear their channel).
        class StrictNative implements NativeIndicator {
            calls = { start: 0, suspend: 0, stop: 0 };
            private ctx: NativeIndicatorContext | null = null;
            start(ctx: NativeIndicatorContext): void { this.calls.start += 1; this.ctx = ctx; ctx.emit({}); }
            onBars(): void {}
            onViewport(): void {}
            setInputs(): void {}
            suspend(): void { this.calls.suspend += 1; this.ctx!.pushData(null); }
            resume(): void {}
            stop(): void { this.calls.stop += 1; this.ctx!.pushData(null); }
        }
        const made: StrictNative[] = [];
        // multiInstance so every add below mints a fresh instance to observe.
        registerNativeIndicator({ ...testNativeDescriptor, type: 'strict-native', title: 'Strict', multiInstance: true, create: () => { const n = new StrictNative(); made.push(n); return n; } });
        try {
            const renderer = new FakeRenderer();
            const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
            // The restored-ledger shape: add, then hide immediately — before ready/start.
            const h = chart.addNativeIndicator('strict-native');
            h.setVisible(false);
            await chart.ready();
            await flush();
            expect(made[0]!.calls).toEqual({ start: 0, suspend: 0, stop: 0 }); // never started ⇒ never suspended
            expect(renderer.mountedModels.some((m) => m.id === h.id)).toBe(true); // the hidden row still mounts

            h.setVisible(true);
            await flush();
            expect(made[0]!.calls.start).toBe(1); // first show STARTS it
            h.setVisible(false);
            expect(made[0]!.calls.suspend).toBe(1); // a running instance is suspended as usual

            // A second one, removed while still never-started: no stop() either.
            const h2 = chart.addNativeIndicator('strict-native');
            h2.setVisible(false);
            h2.remove();
            expect(made[1]!.calls).toEqual({ start: 0, suspend: 0, stop: 0 });

            // And destroy() only stops what ran.
            const h3 = chart.addNativeIndicator('strict-native');
            h3.setVisible(false);
            chart.destroy();
            expect(made[0]!.calls.stop).toBe(1);
            expect(made[2]!.calls.stop).toBe(0);
        } finally {
            unregisterNativeIndicator('strict-native');
        }
    });

    it('native context: each instance knows its own id; a multiInstance type pushes layer data on a per-instance channel stamped on its model', async () => {
        // A layer-backed native: pushes a payload tagged with its context id, and emits an
        // empty model (the legend row) like the built-in layer natives do.
        class LayerNative implements NativeIndicator {
            ctx: NativeIndicatorContext | null = null;
            start(ctx: NativeIndicatorContext): void { this.ctx = ctx; ctx.emit({}); ctx.pushData({ from: ctx.id }); }
            onBars(): void {}
            onViewport(): void {}
            setInputs(): void {}
            suspend(): void {}
            resume(): void {}
            stop(): void {}
        }
        const singles: LayerNative[] = [];
        const multis: LayerNative[] = [];
        registerNativeIndicator({ ...testNativeDescriptor, type: 'layer-single', title: 'Single', create: () => { const n = new LayerNative(); singles.push(n); return n; } });
        registerNativeIndicator({ ...testNativeDescriptor, type: 'layer-multi', title: 'Multi', multiInstance: true, create: () => { const n = new LayerNative(); multis.push(n); return n; } });
        try {
            const renderer = new FakeRenderer();
            const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
            const s = chart.addNativeIndicator('layer-single');
            const m1 = chart.addNativeIndicator('layer-multi');
            const m2 = chart.addNativeIndicator('layer-multi');
            await chart.ready();
            await flush();

            // The context id IS the handle id, per instance.
            expect(singles[0]!.ctx!.id).toBe(s.id);
            expect(multis.map((n) => n.ctx!.id)).toEqual([m1.id, m2.id]);

            // Single-instance: the type is the channel, the model names no channel of its own.
            expect(renderer.nativePushes).toContainEqual(['layer-single', { from: s.id }]);
            expect(renderer.mountedModels.find((mm) => mm.id === s.id)?.native).toEqual({ type: 'layer-single' });

            // Multi-instance: one channel per instance (never the bare type), and the model
            // carries it so the renderer can mount a dedicated layer reading it.
            const m1Channel = renderer.mountedModels.find((mm) => mm.id === m1.id)?.native?.channel;
            const m2Channel = renderer.mountedModels.find((mm) => mm.id === m2.id)?.native?.channel;
            expect(m1Channel).toBeTruthy();
            expect(m2Channel).toBeTruthy();
            expect(m1Channel).not.toBe(m2Channel);
            expect(renderer.nativePushes).toContainEqual([m1Channel, { from: m1.id }]);
            expect(renderer.nativePushes).toContainEqual([m2Channel, { from: m2.id }]);
            expect(renderer.nativePushes.some(([ch]) => ch === 'layer-multi')).toBe(false);
        } finally {
            unregisterNativeIndicator('layer-single');
            unregisterNativeIndicator('layer-multi');
        }
    });

    it("an output's paneAxis override is stamped onto the mounted model (and only then)", async () => {
        // A layer-painting native: series-less output declaring a categorical pane axis.
        class UnscaledNative implements NativeIndicator {
            private ctx: NativeIndicatorContext | null = null;
            start(ctx: NativeIndicatorContext): void { this.ctx = ctx; this.emit(); }
            onBars(): void { this.emit(); }
            onViewport(): void {}
            setInputs(): void { this.emit(); }
            suspend(): void {}
            resume(): void { this.emit(); }
            stop(): void {}
            private emit(): void {
                this.ctx?.emit({ paneAxis: { bands: [{ frac: 0.25, label: 'Top' }, { frac: 0.75, label: 'Bottom' }] } });
            }
        }
        const unscaledDescriptor: NativeIndicatorDescriptor = {
            ...testNativeDescriptor, type: 'test-unscaled', title: 'Unscaled Native', paneHint: 'new', overlay: false,
            create: () => new UnscaledNative(),
        };
        registerNativeIndicator(testNativeDescriptor);
        registerNativeIndicator(unscaledDescriptor);
        try {
            const renderer = new FakeRenderer();
            const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
            const plain = chart.addNativeIndicator('test-native');
            const unscaled = chart.addNativeIndicator('test-unscaled');
            await chart.ready();
            await flush();

            // The override rides the model so the renderer can relabel/suppress the pane's axis.
            const unscaledModel = renderer.mountedModels.find((m) => m.id === unscaled.id && m.native);
            expect(unscaledModel?.paneAxis).toEqual({ bands: [{ frac: 0.25, label: 'Top' }, { frac: 0.75, label: 'Bottom' }] });
            expect(unscaledModel?.series).toEqual([]);
            // An output without the override leaves the model without it (the renderer scales as usual).
            const plainModel = renderer.mountedModels.find((m) => m.id === plain.id && m.native);
            expect(plainModel?.paneAxis).toBeUndefined();
        } finally {
            unregisterNativeIndicator('test-native');
            unregisterNativeIndicator('test-unscaled');
        }
    });

    it('native indicators sort to the TOP of inspect().indicators (even when added last)', async () => {
        registerNativeIndicator(testNativeDescriptor);
        try {
            const renderer = new FakeRenderer();
            const engine = new MockEngine();
            const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
            const pine = chart.addIndicator('//@version=5\nindicator("P", overlay=true)\nplot(close)'); // added FIRST
            const nat = chart.addNativeIndicator('test-native'); // added SECOND
            await chart.ready();
            await flush();

            const ids = chart.inspect().indicators.map((s) => s.id);
            expect(ids[0]).toBe(nat.id); // native pinned to the top despite being added second
            expect(ids.indexOf(nat.id)).toBeLessThan(ids.indexOf(pine.id));
        } finally {
            unregisterNativeIndicator('test-native');
        }
    });

    it('availableNativeIndicators: catalogs registered types with supported/present/beta state', async () => {
        const betaDescriptor: NativeIndicatorDescriptor = {
            type: 'test-beta', title: 'Beta Native', paneHint: 'price', overlay: true, beta: true,
            inputsSchema: () => [], defaultInputs: () => ({}),
            create: () => new TestNativeIndicator(),
            isSupported: () => true, // has a gate, but this chart sets no symbol → treated as unsupported
        };
        registerNativeIndicator(testNativeDescriptor);
        registerNativeIndicator(betaDescriptor);
        try {
            const renderer = new FakeRenderer();
            const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
            await chart.ready();

            const before = await chart.availableNativeIndicators();
            const plain = before.find((n) => n.type === 'test-native');
            const beta = before.find((n) => n.type === 'test-beta');
            expect(plain).toMatchObject({ title: 'Native Test', supported: true, present: false }); // no isSupported ⇒ always supported
            expect(plain!.beta).toBeFalsy();
            expect(beta).toMatchObject({ supported: false, present: false, beta: true }); // has isSupported + no symbol ⇒ unsupported; beta passes through

            // Adding an instance flips its `present` to true.
            chart.addNativeIndicator('test-native');
            await flush();
            const after = await chart.availableNativeIndicators();
            expect(after.find((n) => n.type === 'test-native')!.present).toBe(true);
        } finally {
            unregisterNativeIndicator('test-native');
            unregisterNativeIndicator('test-beta');
        }
    });

    it('heals a live-bar gap: a discontinuous tick triggers a ranged backfill from the last known bar', async () => {
        const HOUR = 3_600_000;
        const feed = new GapFeed(10); // last loaded bar opens at T0 + 9h
        const chart = new Vela({} as unknown as HTMLElement, { live: true }, { renderer: new FakeRenderer(), engines: [], dataFeed: feed });
        const seen: number[] = [];
        chart.on('bar', (b) => seen.push(b.time));
        await chart.ready();
        await flush();
        const lastT = 1_700_000_000_000 + 9 * HOUR;

        // The backfill the provider would return: the last known bar (corrected), the two missed
        // bars, and the forming one.
        feed.rangeResult = [lastT, lastT + HOUR, lastT + 2 * HOUR, lastT + 3 * HOUR].map((t) => mkBar(t));
        // A live tick lands 3 intervals ahead — bars closed unseen (throttled tab / reconnect).
        feed.push!(mkBar(lastT + 3 * HOUR, 999));
        await flush();

        expect(feed.rangeCalls.length).toBe(1);
        expect(feed.rangeCalls[0]!.from).toBe(lastT); // re-fetch includes the last known bar
        // The missed bars were filled in order, then the buffered live tick replayed on top.
        expect(seen).toEqual([lastT, lastT + HOUR, lastT + 2 * HOUR, lastT + 3 * HOUR, lastT + 3 * HOUR]);
        expect(seen[seen.length - 1]).toBe(lastT + 3 * HOUR);
    });

    it('accepts a legitimate market gap after an empty heal (cooldown — no refetch loop)', async () => {
        const HOUR = 3_600_000;
        const feed = new GapFeed(10);
        const chart = new Vela({} as unknown as HTMLElement, { live: true }, { renderer: new FakeRenderer(), engines: [], dataFeed: feed });
        const seen: number[] = [];
        chart.on('bar', (b) => seen.push(b.time));
        await chart.ready();
        await flush();
        const lastT = 1_700_000_000_000 + 9 * HOUR;

        feed.rangeResult = []; // the provider has nothing in between — an empty interval, not a miss
        feed.push!(mkBar(lastT + 3 * HOUR));
        await flush();
        expect(feed.rangeCalls.length).toBe(1);
        expect(seen).toEqual([lastT + 3 * HOUR]); // the discontinuous bar was accepted as-is

        // Another discontinuity inside the cooldown applies directly — no second backfill.
        feed.push!(mkBar(lastT + 6 * HOUR));
        await flush();
        expect(feed.rangeCalls.length).toBe(1);
        expect(seen).toEqual([lastT + 3 * HOUR, lastT + 6 * HOUR]);
    });

    it('does not heal on contiguous live bars (the normal tick path stays fetch-free)', async () => {
        const HOUR = 3_600_000;
        const feed = new GapFeed(10);
        const chart = new Vela({} as unknown as HTMLElement, { live: true }, { renderer: new FakeRenderer(), engines: [], dataFeed: feed });
        await chart.ready();
        await flush();
        const lastT = 1_700_000_000_000 + 9 * HOUR;

        feed.push!(mkBar(lastT, 101)); // forming-bar update
        feed.push!(mkBar(lastT + HOUR)); // the next bar, exactly one interval on
        await flush();
        expect(feed.rangeCalls.length).toBe(0);
    });

    it('a heal notifies indicator sessions ONCE, not once per backfilled bar', async () => {
        registerNativeIndicator(testNativeDescriptor);
        try {
            const HOUR = 3_600_000;
            const feed = new GapFeed(10);
            const chart = new Vela({} as unknown as HTMLElement, { live: true }, { renderer: new FakeRenderer(), engines: [], dataFeed: feed });
            chart.addNativeIndicator('test-native');
            const barEvents: number[] = [];
            chart.on('bar', (b) => barEvents.push(b.time));
            await chart.ready();
            await flush();
            const lastT = 1_700_000_000_000 + 9 * HOUR;
            const base = lastNative.calls.onBars;

            // 4 missed bars + the forming one come back from the backfill; the live tick is buffered.
            feed.rangeResult = [0, 1, 2, 3, 4, 5].map((k) => mkBar(lastT + k * HOUR));
            feed.push!(mkBar(lastT + 5 * HOUR, 999));
            await flush();

            expect(lastNative.calls.onBars - base).toBe(1); // coalesced: one re-run for the whole heal
            expect(barEvents.length).toBeGreaterThan(1); // …while the public 'bar' event stays per-bar

            // A normal (contiguous) tick still notifies immediately, once.
            feed.push!(mkBar(lastT + 5 * HOUR, 1000));
            await flush();
            expect(lastNative.calls.onBars - base).toBe(2);
        } finally {
            unregisterNativeIndicator('test-native');
        }
    });

    /** A provider over a fixed 50-bar series: `getBars` serves the newest `limit` bars, and
     *  `fail(range, call)` decides which requests throw (a transient 5xx / network error). */
    function flakyProvider(fail: (range: BarRange, call: number) => boolean): { feed: MultiProviderFeed; limits: (number | undefined)[] } {
        const series = makeBars(50);
        const limits: (number | undefined)[] = [];
        const provider: DataProvider = {
            getBars(_ticker, _tf, range) {
                limits.push(range.limit);
                if (fail(range, limits.length)) return Promise.reject(new Error('503 Service Unavailable'));
                return Promise.resolve(series.slice(-(range.limit ?? series.length)));
            },
            listSymbols: () => Promise.resolve([{ ticker: 'BTCUSDT' }]),
        };
        const feed = new MultiProviderFeed(new BarStore());
        void feed.registerProvider('lux', provider);
        return { feed, limits };
    }

    it('a failed first history load is fetched again once the live poll delivers a bar', async () => {
        vi.useFakeTimers();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const { feed, limits } = flakyProvider((_range, call) => call === 1); // only the first request fails
            const renderer = new FakeRenderer();
            const chart = new Vela({} as unknown as HTMLElement, { symbol: 'LUX:BTCUSDT', bars: 50, live: true, volume: false }, { renderer, engines: [], dataFeed: feed });
            await chart.ready();
            expect(renderer.bars).toHaveLength(0); // the failed load reads as empty

            await vi.advanceTimersByTimeAsync(3_000); // the first live poll succeeds
            expect(limits).toEqual([50, 2, 50]); // load (failed), poll, history re-requested
            expect(renderer.bars).toHaveLength(50); // the full history, not the poll's two bars
            expect(renderer.setBarsCalls[renderer.setBarsCalls.length - 1]).toEqual({ n: 50, preserveView: false });

            await vi.advanceTimersByTimeAsync(3_000); // recovered: later polls stay polls
            expect(limits).toEqual([50, 2, 50, 2]);
            chart.destroy();
        } finally {
            warn.mockRestore();
            vi.useRealTimers();
        }
    });

    it('a history that keeps failing is re-requested with backoff while live bars still apply', async () => {
        vi.useFakeTimers();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const { feed, limits } = flakyProvider((range) => range.limit !== 2); // only the poll succeeds
            const renderer = new FakeRenderer();
            const chart = new Vela({} as unknown as HTMLElement, { symbol: 'LUX:BTCUSDT', bars: 50, live: true, volume: false }, { renderer, engines: [], dataFeed: feed });
            await chart.ready();

            await vi.advanceTimersByTimeAsync(3_000);
            expect(limits.filter((l) => l === 50)).toHaveLength(2); // the load + one retry
            expect(renderer.updatedBars.length).toBeGreaterThan(0); // the live bars still reach the chart

            await vi.advanceTimersByTimeAsync(3_000); // inside the backoff window: no retry
            expect(limits.filter((l) => l === 50)).toHaveLength(2);

            await vi.advanceTimersByTimeAsync(60_000); // retries continue, spaced further apart
            const retries = limits.filter((l) => l === 50).length - 1;
            expect(retries).toBeGreaterThan(1);
            expect(retries).toBeLessThan(limits.filter((l) => l === 2).length);
            chart.destroy();
        } finally {
            warn.mockRestore();
            vi.useRealTimers();
        }
    });

    it('a source that streams bars and serves no history is asked eight more times, then left alone', async () => {
        vi.useFakeTimers();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const { feed, limits } = flakyProvider((range) => range.limit !== 2); // the history never comes; live bars do
            const renderer = new FakeRenderer();
            const chart = new Vela({} as unknown as HTMLElement, { symbol: 'LUX:BTCUSDT', bars: 50, live: true, volume: false }, { renderer, engines: [], dataFeed: feed });
            await chart.ready();
            const historyAsks = (): number => limits.filter((l) => l === 50).length - 1; // past the load itself

            await vi.advanceTimersByTimeAsync(6 * 60_000); // the attempts span about five minutes
            expect(historyAsks()).toBe(8);

            const polls = limits.filter((l) => l === 2).length;
            await vi.advanceTimersByTimeAsync(60 * 60_000); // an hour on: not once a minute forever
            expect(historyAsks()).toBe(8);
            expect(limits.filter((l) => l === 2).length).toBeGreaterThan(polls); // the live poll goes on
            chart.destroy();
        } finally {
            warn.mockRestore();
            vi.useRealTimers();
        }
    });

    it('a history that arrives after an empty load is reported to the host as a load', async () => {
        vi.useFakeTimers();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const { feed } = flakyProvider((_range, call) => call === 1); // only the first request fails
            const renderer = new FakeRenderer();
            const chart = new Vela({} as unknown as HTMLElement, { symbol: 'LUX:BTCUSDT', bars: 50, live: true, volume: false }, { renderer, engines: [], dataFeed: feed });
            const told: string[] = [];
            chart.on('load:start', () => told.push('load:start'));
            chart.on('load:end', (e) => told.push(`load:end ${e.bars}`));
            chart.on('history:complete', (e) => told.push(`history:complete ${e.reason} ${e.barsLoaded}`));
            await chart.ready();
            // What the failed load said: no bars, and a complete history of none.
            expect(told).toEqual(['history:complete depth 0', 'load:end 0']);

            told.length = 0;
            await vi.advanceTimersByTimeAsync(3_000); // the live poll delivers a bar; the history is fetched again
            expect(renderer.bars).toHaveLength(50);
            expect(told).toEqual(['load:start', 'load:end 50', 'history:complete depth 50']);

            told.length = 0;
            await vi.advanceTimersByTimeAsync(60_000); // once only
            expect(told).toEqual([]);
            chart.destroy();
        } finally {
            warn.mockRestore();
            vi.useRealTimers();
        }
    });

    it('a streamed first load that failed gets the volume indicator with its history, like a load that worked', async () => {
        vi.useFakeTimers();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            // A provider that streams its history (`getBarsProgressive`); `failFirst` makes its first answer a 503.
            const run = async (failFirst: boolean): Promise<{ bars: number; natives: string[] }> => {
                const series = makeBars(50);
                let streamed = 0;
                const provider: DataProvider = {
                    getBars: (_ticker, _tf, range) => Promise.resolve(series.slice(-(range.limit ?? series.length))),
                    getBarsProgressive: (_ticker, _tf, range) => {
                        streamed += 1;
                        if (failFirst && streamed === 1) return Promise.reject(new Error('503 Service Unavailable'));
                        return Promise.resolve(series.slice(-(range.limit ?? series.length)));
                    },
                    listSymbols: () => Promise.resolve([{ ticker: 'BTCUSDT' }]),
                };
                const feed = new MultiProviderFeed(new BarStore());
                void feed.registerProvider('lux', provider);
                const renderer = new FakeRenderer();
                const chart = new Vela({} as unknown as HTMLElement, { symbol: 'LUX:BTCUSDT', bars: 50, live: true }, { renderer, engines: [], dataFeed: feed });
                await chart.ready();
                await vi.advanceTimersByTimeAsync(3_000); // the live poll delivers a bar
                const natives = chart.inspect().indicators.map((s) => s.title);
                const bars = renderer.bars.length;
                chart.destroy();
                return { bars, natives };
            };
            const worked = await run(false);
            const failed = await run(true);
            expect(worked.natives).toEqual(['Volume']);
            expect(failed).toEqual(worked); // the same candles and the same volume indicator, once
        } finally {
            warn.mockRestore();
            vi.useRealTimers();
        }
    });

    it('native indicator lifecycle: live tick + settings recompute; hide suspends, show resumes + re-mounts; remove stops it', async () => {
        registerNativeIndicator(testNativeDescriptor);
        try {
            const renderer = new FakeRenderer();
            const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
            const h = chart.addNativeIndicator('test-native');
            await chart.ready();
            await flush();
            const inst = lastNative;
            const mountsBefore = renderer.mountedModels.filter((m) => m.id === h.id).length;

            // settings edit → the instance recomputes
            h.setInput('len', 10);
            expect(inst.calls.setInputs).toBe(1);

            // hide → suspend (instance.suspend + renderer drops visuals), NOT removed
            h.setVisible(false);
            expect(h.visible).toBe(false);
            expect(inst.calls.suspend).toBe(1);
            expect(renderer.indicatorVisible.get(h.id)).toBe(false);
            expect(renderer.removed).not.toContain(h.id);

            // show → resume (re-emit) → re-mount
            h.setVisible(true);
            await flush();
            expect(h.visible).toBe(true);
            expect(inst.calls.resume).toBe(1);
            expect(renderer.mountedModels.filter((m) => m.id === h.id).length).toBeGreaterThan(mountsBefore);

            // remove → instance torn down + the public event fires
            const removed: string[] = [];
            chart.on('indicator:removed', (e) => removed.push(e.id));
            h.remove();
            expect(inst.calls.stop).toBe(1);
            expect(removed).toContain(h.id);
        } finally {
            unregisterNativeIndicator('test-native');
        }
    });

    it('addNativeIndicator with an unregistered type returns a fail-soft handle (no mount, a warning)', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
        const h = chart.addNativeIndicator('does-not-exist');
        await chart.ready();
        await flush();
        expect(renderer.mountedModels.some((m) => m.id === h.id)).toBe(false);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('no native indicator registered'));
        warn.mockRestore();
    });

    it('on viewport change, re-runs ONLY visible-range-dependent scripts (debounced), passing the new range', async () => {
        const renderer = new FakeRenderer();
        const engine = new MockEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });

        const vr = chart.addIndicator('//@version=6\nindicator("VR", overlay=true)\nx = chart.left_visible_bar_time\nplot(close)');
        const plain = chart.addIndicator('//@version=5\nindicator("Plain", overlay=true)\nplot(close)');
        await chart.ready();
        await flush();

        const before = { ...engine.runCount };
        renderer.fireViewport({ from: 1_700_000_036_000, to: 1_700_000_144_000 });
        await new Promise((r) => setTimeout(r, 220)); // > debounce
        await flush();

        // viewport-dependent script re-ran once with the new window…
        expect(engine.runCount[vr.id]).toBe((before[vr.id] ?? 0) + 1);
        expect(engine.lastVisibleRange[vr.id]).toEqual({ left: 1_700_000_036_000, right: 1_700_000_144_000 });
        // …the plain script did NOT re-run.
        expect(engine.runCount[plain.id]).toBe(before[plain.id] ?? 0);
        // the re-run went through the value-patch path (updateIndicator), not a remount.
        expect(renderer.updatedIds).toContain(vr.id);
        expect(renderer.updatedIds).not.toContain(plain.id);
    });

    it('coalesces a burst of viewport events into a single re-run', async () => {
        const renderer = new FakeRenderer();
        const engine = new MockEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const vr = chart.addIndicator('//@version=6\nindicator("VR", overlay=true)\nx = chart.right_visible_bar_time\nplot(close)');
        await chart.ready();
        await flush();

        const before = engine.runCount[vr.id] ?? 0;
        for (let i = 0; i < 8; i += 1) renderer.fireViewport({ from: 1_700_000_000_000 + i * 1000, to: 1_700_000_100_000 });
        await new Promise((r) => setTimeout(r, 220));
        await flush();
        expect(engine.runCount[vr.id]).toBe(before + 1); // 8 events → 1 re-run
    });

    it('live + non-visible-range → streams (mount on first emit, patch after); no full re-run on bar', async () => {
        const renderer = new FakeRenderer();
        const engine = new MockEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: true }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const ind = chart.addIndicator('//@version=5\nindicator("Stream", overlay=true)\nplot(close)');
        await chart.ready();
        await flush();

        // The orchestrator started a stream (not the full-run path). Until the first
        // emit, only the loading placeholder (no series) is mounted.
        expect(engine.streamStarts[ind.id]).toBe(1);
        expect(engine.runCount[ind.id] ?? 0).toBe(0);
        const preEmit = renderer.mountedModels.filter((m) => m.id === ind.id);
        expect(preEmit.length).toBe(1);
        expect(preEmit[0]?.series).toHaveLength(0);

        engine.emitStream(ind.id); // first 'data' → the computed model remounts over the placeholder
        await flush();
        expect(renderer.mountedModels.filter((m) => m.id === ind.id).length).toBe(2);

        engine.emitStream(ind.id); // subsequent tick → value patch (no remount)
        await flush();
        expect(renderer.mountedModels.filter((m) => m.id === ind.id).length).toBe(2);
        expect(renderer.updatedIds.filter((x) => x === ind.id).length).toBe(1);

        // Removing the indicator stops the stream.
        ind.remove();
        expect(engine.streamStops[ind.id]).toBe(1);
    });

    it('an ordinary depth arrives in ONE request — no head, no steps', async () => {
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { bars: 2000 }, { renderer, engines: [new MockEngine()], dataFeed: new SizedDataFeed() });
        await chart.ready();
        await chart.historyComplete();
        // Splitting this range only ever bought a faster FIRST candle, and nothing downstream
        // can use it: an indicator's first run is held until the full depth lands anyway.
        expect(renderer.setBarsCalls).toEqual([{ n: 2000, preserveView: false }]);
    });

    it('a progressive-capable feed paints every snapshot, completes on resolve — and null falls back', async () => {
        // The streaming source: two growing snapshots, then the final answer resolves.
        const all = makeBars(120);
        let emit: ((bars: OHLCV[]) => void) | null = null;
        let finish: ((bars: OHLCV[]) => void) | null = null;
        const feed: MarketDataFeed = {
            load: () => Promise.resolve([]),
            subscribe: () => () => {},
            loadProgressive: (_cfg, onBatch) => {
                emit = onBatch;
                return new Promise((res) => { finish = res; });
            },
        };
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { bars: 120 }, { renderer, engines: [new MockEngine()], dataFeed: feed });
        await Promise.resolve(); // let loadMarketInner reach the progressive await
        emit!(all.slice(-10)); // below the 20-bar first-paint hold — held, the frame it would set is unusable
        expect(renderer.setBarsCalls).toEqual([]);
        emit!(all.slice(-40)); // deep enough to carry the framing — paints, load resolves
        await chart.ready();
        expect(renderer.setBarsCalls).toEqual([{ n: 40, preserveView: false }]);
        emit!(all.slice(-110)); // deeper snapshot — repaints, viewport preserved
        expect(renderer.setBarsCalls).toEqual([{ n: 40, preserveView: false }, { n: 110, preserveView: true }]);
        finish!(all); // convergence — final paint + completion
        await chart.historyComplete();
        expect(renderer.setBarsCalls).toEqual([
            { n: 40, preserveView: false },
            { n: 110, preserveView: true },
            { n: 120, preserveView: true },
        ]);

        // NULL = the resolved provider lacks the capability: the classic single load runs.
        const fallback = new FakeRenderer();
        const legacy: MarketDataFeed = {
            load: () => Promise.resolve(makeBars(30)),
            subscribe: () => () => {},
            loadProgressive: () => Promise.resolve(null),
        };
        const b = new Vela({} as unknown as HTMLElement, { bars: 30 }, { renderer: fallback, engines: [new MockEngine()], dataFeed: legacy });
        await b.ready();
        await b.historyComplete();
        expect(fallback.setBarsCalls).toEqual([{ n: 30, preserveView: false }]);
    });

    it('a progressive FINAL answer below the first-paint hold still paints — a genesis symbol has no more', async () => {
        // Every snapshot stays under the hold: nothing paints until the source
        // resolves — and the resolution paints whatever depth actually exists.
        const renderer = new FakeRenderer();
        const feed: MarketDataFeed = {
            load: () => Promise.resolve([]),
            subscribe: () => () => {},
            loadProgressive: (_cfg, onBatch) => {
                onBatch(makeBars(10)); // held — a frame set from this would be unusable
                return Promise.resolve(makeBars(15)); // all the history there is
            },
        };
        const chart = new Vela({} as unknown as HTMLElement, { bars: 500 }, { renderer, engines: [new MockEngine()], dataFeed: feed });
        await chart.ready();
        await chart.historyComplete();
        expect(renderer.setBarsCalls).toEqual([{ n: 15, preserveView: false }]);
    });

    it('a progressive first load that comes back short is not the start of history when older candles exist', async () => {
        // The source answers a few candles short of the depth asked for while older history
        // exists (a server can do this on some markets): the chart asks for the older
        // candles, reaches the requested depth, and reports depth, not genesis.
        const all = makeBars(300);
        const ranges: BarRange[] = [];
        const feed: MarketDataFeed = {
            load: () => Promise.resolve([]),
            subscribe: () => () => {},
            loadProgressive: () => Promise.resolve(all.slice(-95)),
            loadRange: (_cfg, range) => {
                ranges.push(range);
                const older = all.filter((b) => b.time <= (range.to ?? Infinity));
                return Promise.resolve(range.limit != null ? older.slice(-range.limit) : older);
            },
        };
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { bars: 100 }, { renderer, engines: [new MockEngine()], dataFeed: feed });
        const completes: { reason: string; barsLoaded: number }[] = [];
        chart.on('history:complete', (e) => completes.push(e));
        await chart.ready();
        await chart.historyComplete();

        expect(ranges).toHaveLength(1);
        expect(renderer.bars.length).toBe(100);
        expect(completes).toEqual([{ reason: 'depth', oldestTime: renderer.bars[0]!.time, barsLoaded: 100 }]);
    });

    it('a progressive first load that comes back short is the start of history when nothing older exists', async () => {
        const all = makeBars(95);
        const feed: MarketDataFeed = {
            load: () => Promise.resolve([]),
            subscribe: () => () => {},
            loadProgressive: () => Promise.resolve(all),
            loadRange: (_cfg, range) => Promise.resolve(all.filter((b) => b.time <= (range.to ?? Infinity)).slice(-(range.limit ?? 500))),
        };
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { bars: 100 }, { renderer, engines: [new MockEngine()], dataFeed: feed });
        const completes: { reason: string; barsLoaded: number }[] = [];
        chart.on('history:complete', (e) => completes.push(e));
        await chart.ready();
        await chart.historyComplete();

        expect(renderer.bars.length).toBe(95);
        expect(completes).toEqual([{ reason: 'genesis', oldestTime: renderer.bars[0]!.time, barsLoaded: 95 }]);
    });

    it('switching markets ABORTS the in-flight progressive stream — the source stops polling', async () => {
        // An abandoned stream left polling its budget out starves the browser's per-host
        // connection pool — and the NEXT symbol's very first fetch with it (measured on a
        // live gateway switch). The bump must reach the source as an abort, promptly.
        const signals: AbortSignal[] = [];
        let emit: ((bars: OHLCV[]) => void) | null = null;
        const feed: MarketDataFeed = {
            load: () => Promise.resolve(makeBars(20)),
            subscribe: () => () => {},
            loadProgressive: (_cfg, onBatch, opts) => {
                signals.push(opts!.signal!);
                emit = onBatch;
                return new Promise(() => {}); // a slow source that never resolves on its own
            },
        };
        const chart = new Vela({} as unknown as HTMLElement, { bars: 100 }, { renderer: new FakeRenderer(), engines: [new MockEngine()], dataFeed: feed });
        await Promise.resolve();
        emit!(makeBars(100)); // first paint releases the load pipeline
        await chart.ready();
        expect(signals).toHaveLength(1);
        expect(signals[0]!.aborted).toBe(false);
        const switching = chart.setMarket({ symbol: 'OTHER' }); // supersede mid-stream
        await Promise.resolve(); // let the switch reach its own progressive await
        expect(signals[0]!.aborted).toBe(true); // the old stream was told to stop, promptly
        expect(signals).toHaveLength(2); // the new market got its own stream + fresh signal
        expect(signals[1]!.aborted).toBe(false);
        emit!(makeBars(100)); // the new stream paints — the switch resolves
        await switching;
    });

    it('the single-request depth boundary: 5000 in one pass, and 5001 still one (a chunk covers it)', async () => {
        const atLimit = new FakeRenderer();
        const a = new Vela({} as unknown as HTMLElement, { bars: 5000 }, { renderer: atLimit, engines: [new MockEngine()], dataFeed: new SizedDataFeed() });
        await a.ready();
        await a.historyComplete();
        expect(atLimit.setBarsCalls).toEqual([{ n: 5000, preserveView: false }]);

        // Past the line the load is chunked, but the first chunk is 10 000 bars — so any depth
        // up to that still lands in a single round trip.
        const past = new FakeRenderer();
        const b = new Vela({} as unknown as HTMLElement, { bars: 5001 }, { renderer: past, engines: [new MockEngine()], dataFeed: new SizedDataFeed() });
        await b.ready();
        await b.historyComplete();
        expect(past.setBarsCalls).toEqual([{ n: 5001, preserveView: false }]);
    });

    it('a requested initial window loads in ONE pass and is framed BEFORE the first paint', async () => {
        const renderer = new FakeRenderer();
        const chart = new Vela(
            {} as unknown as HTMLElement,
            { bars: 2000, visibleRange: '1D' }, // deep enough that it would normally preview-split
            { renderer, engines: [new MockEngine()], dataFeed: new SizedDataFeed() },
        );
        await chart.ready();
        await flush();
        // No preview pass: its recent-bars window would paint the WRONG range for a moment.
        expect(renderer.setBarsCalls).toEqual([{ n: 2000, preserveView: false }]);
        // …and the window was framed in the same turn as the bars (so the first paint has it).
        expect(renderer.visibleRangeCalls.length).toBe(1);
        const framed = renderer.visibleRangeCalls[0]!;
        expect(framed.to - framed.from).toBe(86_400_000); // exactly one day
    });

    it('an explicit initial {from,to} is framed as given', async () => {
        const renderer = new FakeRenderer();
        const range = { from: 1_000, to: 5_000 };
        const chart = new Vela(
            {} as unknown as HTMLElement,
            { bars: 2000, visibleRange: range },
            { renderer, engines: [new MockEngine()], dataFeed: new SizedDataFeed() },
        );
        await chart.ready();
        await flush();
        expect(renderer.visibleRangeCalls).toEqual([range]);
    });

    it('a RANGELESS feed keeps the preview-then-full shape (stepping would re-download the head)', async () => {
        const renderer = new FakeRenderer();
        const feed = {
            load: (cfg: { bars?: number }) => Promise.resolve(makeBars(cfg.bars ?? 500)),
            subscribe: (): Unsubscribe => () => {},
        };
        const chart = new Vela({} as unknown as HTMLElement, { bars: 8000 }, { renderer, engines: [new MockEngine()], dataFeed: feed });
        await chart.ready();
        await flush();
        expect(renderer.setBarsCalls).toEqual([
            { n: 300, preserveView: false },
            { n: 8000, preserveView: true },
        ]);
    });

    it('a small request loads in one shot', async () => {
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { bars: 200 }, { renderer, engines: [new MockEngine()], dataFeed: new SizedDataFeed() });
        await chart.ready();
        await flush();
        expect(renderer.setBarsCalls).toEqual([{ n: 200, preserveView: false }]);
    });

    it('a mid-sized chart loads in one pass and completes with reason depth', async () => {
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { bars: 500 }, { renderer, engines: [new MockEngine()], dataFeed: new SizedDataFeed() });
        const completes: { reason: string; barsLoaded: number }[] = [];
        chart.on('history:complete', (e) => completes.push(e));
        await chart.ready();
        await chart.historyComplete();
        expect(renderer.setBarsCalls).toEqual([{ n: 500, preserveView: false }]);
        expect(completes).toEqual([{ reason: 'depth', oldestTime: renderer.bars[0]!.time, barsLoaded: 500 }]);
    });

    it('very deep charts: a first chunk on screen, then flat 10k steps, remainder-bounded', async () => {
        const renderer = new FakeRenderer();
        const feed = new DeepHistoryFeed(40_000);
        feed.gate = true; // park the backfill so the interactive intermediate state is observable
        const chart = new Vela({} as unknown as HTMLElement, { bars: 25_000, volume: false }, { renderer, engines: [new MockEngine()], dataFeed: feed });
        const progress: { loaded: number; target: number }[] = [];
        const completes: { reason: string; barsLoaded: number }[] = [];
        chart.on('history:progress', (e) => progress.push(e));
        chart.on('history:complete', (e) => completes.push(e));

        await chart.ready(); // resolves at the FIRST paint — interactive on the first full chunk
        expect(renderer.setBarsCalls).toEqual([{ n: 10_000, preserveView: false }]);

        feed.gate = false;
        feed.release(); // let the parked backfill run to completion
        await chart.historyComplete();
        // Flat chunks behind the interactive chart, the last one bounded by the remainder.
        const sizes = [10_000, 20_000, 25_000];
        expect(renderer.setBarsCalls).toEqual(sizes.map((n, i) => ({ n, preserveView: i > 0 })));
        expect(progress).toEqual(sizes.slice(1).map((loaded) => ({ loaded, target: 25_000 })));
        expect(completes).toEqual([{ reason: 'depth', oldestTime: renderer.bars[0]!.time, barsLoaded: 25_000 }]);
        // Steps were requested backward, overlap-by-one, bounded by the remaining depth.
        expect(feed.rangeCalls.map((r) => r.limit)).toEqual([10_001, 5_001]);
        // Bars stay strictly monotonic across every seam.
        for (let i = 1; i < renderer.bars.length; i += 1) expect(renderer.bars[i]!.time).toBeGreaterThan(renderer.bars[i - 1]!.time);
    });

    it('the backfill stops at genesis when a chunk adds nothing older, and reports it', async () => {
        const renderer = new FakeRenderer();
        const feed = new DeepHistoryFeed(12_000); // less than requested exists
        const chart = new Vela({} as unknown as HTMLElement, { bars: 25_000, volume: false }, { renderer, engines: [new MockEngine()], dataFeed: feed });
        const completes: { reason: string; barsLoaded: number }[] = [];
        chart.on('history:complete', (e) => completes.push(e));

        await chart.ready();
        await chart.historyComplete();
        expect(renderer.bars.length).toBe(12_000); // everything that exists
        expect(completes).toEqual([{ reason: 'genesis', oldestTime: renderer.bars[0]!.time, barsLoaded: 12_000 }]);
    });

    it('a failing backfill fetch keeps the loaded bars and completes with reason aborted', async () => {
        const renderer = new FakeRenderer();
        const feed = new DeepHistoryFeed(40_000);
        feed.failRanges = true;
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const chart = new Vela({} as unknown as HTMLElement, { bars: 25_000, volume: false }, { renderer, engines: [new MockEngine()], dataFeed: feed });
        const completes: { reason: string }[] = [];
        chart.on('history:complete', (e) => completes.push(e));

        await chart.ready();
        await chart.historyComplete();
        expect(renderer.bars.length).toBe(10_000); // the painted first chunk survives
        expect(completes).toEqual([expect.objectContaining({ reason: 'aborted', barsLoaded: 10_000 })]);
        warn.mockRestore();
    });

    it('destroy mid-backfill abandons the loop and resolves historyComplete()', async () => {
        const renderer = new FakeRenderer();
        const feed = new DeepHistoryFeed(40_000);
        feed.gate = true; // hold every ranged fetch until released
        const chart = new Vela({} as unknown as HTMLElement, { bars: 25_000, volume: false }, { renderer, engines: [new MockEngine()], dataFeed: feed });
        await chart.ready();
        expect(renderer.bars.length).toBe(10_000);

        chart.destroy();
        feed.release(); // the in-flight step lands AFTER destroy — it must be discarded
        await chart.historyComplete(); // resolves (never hangs) even though the backfill never finished
        await flush();
        expect(renderer.setBarsCalls.length).toBe(1); // the head only — no post-destroy prepend
    });

    it('a policy-A engine executes exactly once, over the FULL backfilled history', async () => {
        const renderer = new FakeRenderer();
        const feed = new DeepHistoryFeed(40_000);
        const engine = new MockEngine();
        engine.policyA = true; // defer under historyState 'backfill' until the 'complete' notification
        const chart = new Vela({} as unknown as HTMLElement, { bars: 25_000, volume: false }, { renderer, engines: [engine], dataFeed: feed });
        const ind = chart.addIndicator('//@version=5\nindicator("Deep", overlay=true)\nplot(close)');

        await chart.ready();
        await chart.historyComplete();
        await flush();
        expect(engine.runCount[ind.id]).toBe(1); // held through both backfill chunks, ran once on 'complete'
        const computed = renderer.mountedModels.filter((m) => m.id === ind.id && m.series.length > 0);
        expect(computed).toHaveLength(1);
        // The single run saw the whole 25k-bar history, not the first chunk.
        expect((computed[0]!.series[0] as { points: unknown[] }).points).toHaveLength(25_000);
    });

    it('last engine registered for a language wins, warning on the replacement', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const renderer = new FakeRenderer();
        const first = new MockEngine();
        const second = new MockEngine(); // also 'pine' — replaces the first
        const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [first, second], dataFeed: new MockDataFeed() });

        const ind = chart.addIndicator('//@version=5\nindicator("X", overlay=true)\nplot(close)');
        await chart.ready();
        await flush();

        // Last-declared 'pine' engine ran it; the first was replaced (a swap, not a dupe-ignore).
        expect(second.runCount[ind.id] ?? 0).toBeGreaterThan(0);
        expect(first.runCount[ind.id] ?? 0).toBe(0);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('language "pine"'));
        warn.mockRestore();
    });

    it('registerEngine adds an engine after construction', async () => {
        const renderer = new FakeRenderer();
        const engine = new MockEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
        chart.registerEngine('pine', engine);

        const ind = chart.addIndicator('//@version=5\nindicator("X", overlay=true)\nplot(close)');
        await chart.ready();
        await flush();

        expect(engine.runCount[ind.id] ?? 0).toBeGreaterThan(0);
        expect(renderer.mountedModels.some((m) => m.id === ind.id)).toBe(true);
    });

    it('strategy trade executions ride the model into mounts, value patches and inspect()', async () => {
        const renderer = new FakeRenderer();
        const engine = new MockEngine();
        engine.emitTrades = true;
        const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });

        // 'visible' in the source flags the script viewport-dependent, so a viewport poke re-runs it.
        const ind = chart.addIndicator('//@version=6\nindicator("S", overlay=true)\nx = chart.left_visible_bar_time\nplot(close)');
        await chart.ready();
        await flush();

        // The retained model carries the executions (the first pre-bars emission may not
        // have had them yet — they ride every later emission, mount or value patch).
        const carried = renderer.mountedModels
            .filter((m) => m.id === ind.id)
            .flatMap((m) => m.trades ?? [])
            .concat(renderer.updatedPatches.flatMap((p) => (p.kind === 'value' && p.indicatorId === ind.id ? (p.trades ?? []) : [])));
        expect(carried.some((t) => t.side === 'buy' && t.kind === 'entry' && t.label === 'Long' && t.qty === 2 && t.tradeId === 't1')).toBe(true);

        // inspect() counts them — the oracle's deterministic signal.
        expect(chart.inspect().indicators.find((s) => s.id === ind.id)?.trades).toBe(2);
        expect(chart.inspect().totals.trades).toBe(2);

        // A non-structural re-run value-patches; the executions travel as a full snapshot.
        renderer.updatedPatches.length = 0;
        renderer.fireViewport({ from: 1_700_000_036_000, to: 1_700_000_144_000 });
        await new Promise((r) => setTimeout(r, 220)); // > viewport debounce
        await flush();
        const patch = renderer.updatedPatches.find((p) => p.kind === 'value' && p.indicatorId === ind.id);
        expect(patch?.kind === 'value' ? patch.trades : undefined).toHaveLength(2);
    });

    it('with no engine registered: candles still render, addIndicator raises an actionable error', async () => {
        const err = vi.spyOn(console, 'error').mockImplementation(() => {});
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });

        const errors: Error[] = [];
        chart.on('indicator:error', (e) => errors.push(e.error));

        const ind = chart.addIndicator('//@version=5\nindicator("X")\nplot(close)');
        await chart.ready();
        await flush();

        // Candles render — the engine isn't needed for market data.
        expect(renderer.bars.length).toBe(50);
        // …but the indicator fails with a message that tells you how to fix it.
        expect(errors.length).toBeGreaterThan(0);
        expect(errors[0]?.message).toContain('no scripting engine registered');
        expect(errors[0]?.message).toContain('registerEngine');
        expect(renderer.mountedModels.some((m) => m.id === ind.id)).toBe(false);
        expect(err).toHaveBeenCalled();
        err.mockRestore();
    });
});

describe('EngineOrchestrator — per-bar candle colors in live value patches', () => {
    /** Adds a candle series over the request's bars to every model the mock emits; `palette` colors it per bar, `null` leaves it uncolored. */
    class CandleColorEngine extends MockEngine {
        palette: [string, string] | null = ['#0000ff', '#ff8800'];
        override execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession {
            const withCandles = (m: IndicatorModel): IndicatorModel => {
                const bars = req.getBars?.() ?? req.bars;
                const candles: CandleSeries = { id: `${m.id}:candle:trend#0`, title: 'Trend', paneId: 'unrouted', kind: 'candle', bars };
                const palette = this.palette;
                if (palette) candles.barColors = bars.map((_, i) => ({ color: palette[i % 2] }));
                return { ...m, series: [...m.series, candles] };
            };
            return super.execute(req, { ...handlers, onModel: (m) => handlers.onModel(withCandles(m)) });
        }
    }

    /** Mounts on the first emit, then returns the `bars` delta of the value patch a same-session tick sends. */
    async function tickDelta(engine: CandleColorEngine, beforeTick: () => void = () => {}) {
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: true }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const ind = chart.addIndicator('//@version=5\nindicator("Trend", overlay=true)\nplotcandle(open, high, low, close)');
        await chart.ready();
        await flush();

        engine.emitStream(ind.id); // first model → mount
        await flush();
        beforeTick();
        engine.emitStream(ind.id); // same-session tick → value patch
        await flush();

        const patch = renderer.updatedPatches.filter((p) => p.kind === 'value' && p.indicatorId === ind.id).pop();
        const delta = patch?.kind === 'value' ? patch.series.find((d) => d.kind === 'bars') : undefined;
        return delta?.kind === 'bars' ? delta : undefined;
    }

    it('a tick carries the colors its run set, together with the bars', async () => {
        const engine = new CandleColorEngine();
        const delta = await tickDelta(engine, () => {
            engine.palette = ['#00ff00', '#ff0000']; // the run after mount recolors every bar
        });

        expect(delta?.bars.length).toBeGreaterThan(0);
        expect(delta?.barColors).toEqual(delta?.bars.map((_, i) => ({ color: i % 2 === 0 ? '#00ff00' : '#ff0000' })));
    });

    it('a tick whose run emits no colors states an empty set, so the renderer clears the old one', async () => {
        const engine = new CandleColorEngine();
        const delta = await tickDelta(engine, () => {
            engine.palette = null;
        });

        expect(delta?.bars.length).toBeGreaterThan(0);
        expect(delta?.barColors).toEqual([]);
    });
});

/**
 * A MockEngine whose static execution does NOT emit until the test releases it —
 * models the window while a heavy script is still computing.
 */
class DeferredEngine extends MockEngine {
    private pending: Array<() => void> = [];
    private failers: Array<(e: Error) => void> = [];
    override execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession {
        const token = req.prepared.token as { instanceId: string; overlay: boolean };
        this.pending.push(() => {
            handlers.onModel(this.deferredModel(token.instanceId, this.emitOverlay ?? token.overlay));
            handlers.onDone?.();
        });
        this.failers.push((e) => handlers.onError?.(e));
        return { stop: () => {}, update: () => {}, setVisibleRange: () => {}, notifyBars: () => {} };
    }
    /** When set, emitted models carry THIS overlay flag (to diverge from the prepare-time guess). */
    emitOverlay: boolean | undefined;
    /** When set, emitted models carry THIS compact shorttitle. */
    emitShortTitle: string | undefined;
    /** Release every deferred execution (the "compute finished" moment). */
    finish(): void {
        const run = this.pending;
        this.pending = [];
        for (const emit of run) emit();
    }
    /** Fail every deferred execution. */
    failAll(message: string): void {
        const fail = this.failers;
        this.failers = [];
        this.pending = [];
        for (const f of fail) f(new Error(message));
    }
    private deferredModel(id: string, overlay: boolean): IndicatorModel {
        return {
            id, title: 'Mock', overlay, paneHint: overlay ? 'price' : 'new',
            ...(this.emitShortTitle ? { shorttitle: this.emitShortTitle } : {}),
            series: [{ id: `${id}:line:mock#0`, title: 'Mock', paneId: 'unrouted', kind: 'line', points: [{ time: 1, value: 1 }], style: { color: '#fff', width: 1, lineStyle: 'solid' } }],
            fills: [], backgrounds: [], priceLines: [], inputs: [], inputValues: {},
        };
    }
}

describe('EngineOrchestrator — loading placeholder + legend status', () => {
    it('mounts a legend placeholder with a loading spinner immediately, before the first computed model', async () => {
        const renderer = new FakeRenderer();
        const engine = new DeferredEngine();
        // volume:false — this test asserts nothing else is announced/inspectable pre-compute.
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const added: string[] = [];
        chart.on('indicator:added', (e) => added.push(e.id));

        const ind = chart.addIndicator('//@version=5\nindicator("Slow")\nplot(close)');
        await chart.ready();
        await flush();

        // Compute still in flight: the placeholder is mounted (empty, routed to a study
        // pane, correct title), the spinner shows, but nothing is announced/inspectable.
        const placeholder = renderer.mountedModels.find((m) => m.id === ind.id);
        expect(placeholder).toBeDefined();
        expect(placeholder?.series).toHaveLength(0);
        expect(placeholder?.title).toBe('Mock');
        expect(placeholder?.paneId).not.toBe('price');
        expect(renderer.statuses[renderer.statuses.length - 1]).toEqual({ id: ind.id, status: 'loading' });
        expect(added).toHaveLength(0);
        expect(chart.inspect().indicators).toHaveLength(0);

        engine.finish();
        await flush();

        // Computed: remounted over the placeholder (same id → legend reused), spinner
        // cleared, announced exactly once, inspect() sees the real content.
        const last = renderer.mountedModels[renderer.mountedModels.length - 1];
        expect(last?.id).toBe(ind.id);
        expect(last?.series).toHaveLength(1);
        expect(renderer.statuses[renderer.statuses.length - 1]).toEqual({ id: ind.id, status: 'idle' });
        expect(added).toEqual([ind.id]);
        expect(chart.inspect().indicators).toHaveLength(1);
        expect(renderer.removed).toHaveLength(0);
    });

    it('keeps the FULL title while loading; the shorttitle arrives with the first computed model', async () => {
        const renderer = new FakeRenderer();
        const engine = new DeferredEngine();
        engine.declareShortTitle = 'MK'; // prepare-time meta already declares the compact name…
        engine.emitShortTitle = 'MK'; // …and the computed model carries it
        const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });

        const ind = chart.addIndicator('//@version=5\nindicator("Slow", "MK")\nplot(close)');
        await chart.ready();
        await flush();

        // Loading: the placeholder identifies the script by its full name — never the shorttitle.
        const placeholder = renderer.mountedModels.find((m) => m.id === ind.id);
        expect(placeholder?.title).toBe('Mock');
        expect(placeholder?.shorttitle).toBeUndefined();

        engine.finish();
        await flush();

        // Loaded: the computed remount carries the compact name (legend + settings dialog swap to it).
        const last = renderer.mountedModels[renderer.mountedModels.length - 1];
        expect(last?.id).toBe(ind.id);
        expect(last?.title).toBe('Mock');
        expect(last?.shorttitle).toBe('MK');

        // The pane listing carries the compact name alongside the full title, so the object
        // tree can label the row the way the legend chip does.
        const entry = chart.panes.list().flatMap((p) => p.indicators).find((i) => i.id === ind.id);
        expect(entry).toMatchObject({ title: 'Mock', shorttitle: 'MK' });
    });

    it('re-routes to the right pane when the computed overlay differs from the prepare-time guess', async () => {
        const renderer = new FakeRenderer();
        const engine = new DeferredEngine();
        engine.emitOverlay = true; // prepare (regex) sees no overlay=true, the REAL model is an overlay
        const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });

        const ind = chart.addIndicator('//@version=5\nindicator("Guess")\nplot(close)');
        await chart.ready();
        await flush();
        const placeholderPane = renderer.mountedModels.find((m) => m.id === ind.id)?.paneId;
        expect(placeholderPane).not.toBe('price');

        engine.finish();
        await flush();
        const last = renderer.mountedModels[renderer.mountedModels.length - 1];
        expect(last?.paneId).toBe('price'); // moved to the price pane
        expect(renderer.removedPanes).toContain(placeholderPane); // placeholder study pane torn down
    });

    it('an input change shows the spinner during the re-compute and clears it on the new model', async () => {
        const renderer = new FakeRenderer();
        const engine = new DeferredEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const ind = chart.addIndicator('//@version=5\nindicator("X")\nplot(close)');
        await chart.ready();
        await flush();
        engine.finish();
        await flush();
        expect(renderer.statuses[renderer.statuses.length - 1]?.status).toBe('idle');

        ind.setInput('Length', 50);
        await flush();
        expect(renderer.statuses[renderer.statuses.length - 1]).toEqual({ id: ind.id, status: 'loading' });
    });

    it('a failed compute stops the spinner and keeps the legend row (removable)', async () => {
        const err = vi.spyOn(console, 'error').mockImplementation(() => {});
        const renderer = new FakeRenderer();
        const engine = new DeferredEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const errors: Error[] = [];
        chart.on('indicator:error', (e) => errors.push(e.error));

        const ind = chart.addIndicator('//@version=5\nindicator("Boom")\nplot(close)');
        await chart.ready();
        await flush();
        expect(renderer.statuses[renderer.statuses.length - 1]?.status).toBe('loading');

        engine.failAll('kaboom');
        await flush();
        expect(errors.map((e) => e.message)).toContain('kaboom');
        expect(renderer.statuses[renderer.statuses.length - 1]).toEqual({ id: ind.id, status: 'idle' });
        expect(renderer.removed).toHaveLength(0); // the row stays; the user can ✕ it
        renderer.fireRemove(ind.id); // …and removing it still tears down cleanly
        await flush();
        expect(renderer.removed).toContain(ind.id);
        err.mockRestore();
    });
});

/**
 * An engine the test drives by hand: `prepare` declares the configured meta, `execute`
 * only captures the handlers — the test emits each model via {@link emit}. Static-only
 * (streaming: false), so the session shape is identical on live and non-live charts.
 */
class HandDrivenEngine implements ScriptingEngine {
    readonly language = 'pine';
    readonly capabilities: EngineCapabilities = { streaming: false, visibleRange: false, inputs: true };
    prepareMeta = { title: 'My Overlay', overlay: true };
    private sinks: Record<string, ExecutionHandlers> = {};
    prepare(_source: string, instanceId: string): Promise<PreparedScript> {
        return Promise.resolve({ language: 'pine', inputs: [], meta: { ...this.prepareMeta }, reactsToViewport: false, token: { instanceId } });
    }
    execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession {
        this.sinks[(req.prepared.token as { instanceId: string }).instanceId] = handlers;
        return { stop: () => {}, update: () => {}, setVisibleRange: () => {}, notifyBars: () => {} };
    }
    emit(id: string, model: IndicatorModel): void {
        this.sinks[id]?.onModel(model);
    }
}

/** The fabricated shape an engine run over ZERO bars produces: the script body never
 *  executed, so the metadata is defaults (generic title, overlay: false) and there is
 *  no output of any kind. */
function emptyRunModel(id: string): IndicatorModel {
    return { id, title: 'Indicator', overlay: false, paneHint: 'new', series: [], fills: [], backgrounds: [], priceLines: [], inputs: [], inputValues: {} };
}

/** A feed whose INITIAL load resolves empty (auth race / transient failure); the test
 *  pushes live bars by hand afterwards. */
class EmptyThenLiveFeed implements MarketDataFeed {
    push: ((bar: OHLCV) => void) | null = null;
    load(): Promise<OHLCV[]> { return Promise.resolve([]); }
    subscribe(_cfg: unknown, onBar: (bar: OHLCV) => void): Unsubscribe {
        this.push = onBar;
        return () => { this.push = null; };
    }
}

function realOverlayModel(id: string, overlay: boolean, title = 'My Overlay'): IndicatorModel {
    return {
        id, title, overlay, paneHint: overlay ? 'price' : 'new',
        series: [{ id: `${id}:line:out#0`, title: 'Out', paneId: 'unrouted', kind: 'line', points: [{ time: 1_700_000_000_000, value: 1 }], style: { color: '#fff', width: 1, lineStyle: 'solid' } }],
        fills: [], backgrounds: [], priceLines: [], inputs: [], inputValues: {},
    };
}

/** Holds every prepare until released: a server-side engine whose prepare is a network round trip. */
class SlowPrepareEngine extends MockEngine {
    private held: Array<() => void> = [];
    executed: string[] = [];
    override prepare(source: string, instanceId: string): Promise<PreparedScript> {
        return new Promise((resolve, reject) => {
            this.held.push(() => { super.prepare(source, instanceId).then(resolve, reject); });
        });
    }
    override execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession {
        this.executed.push((req.prepared.token as { instanceId: string }).instanceId);
        return super.execute(req, handlers);
    }
    /** Let every held prepare answer. */
    release(): void {
        const run = this.held;
        this.held = [];
        for (const answer of run) answer();
    }
}

describe('EngineOrchestrator — an indicator removed while its script is being prepared', () => {
    it('leaves nothing behind: no loading row, no pane, no run', async () => {
        const renderer = new FakeRenderer();
        const engine = new SlowPrepareEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });

        const ind = chart.addIndicator('//@version=5\nindicator("Server toolkit")\nplot(close)');
        await chart.ready();
        await flush();
        expect(renderer.mountedModels).toHaveLength(0); // still preparing

        ind.remove();
        engine.release();
        await flush();

        expect(renderer.mountedModels.filter((m) => m.id === ind.id)).toHaveLength(0);
        expect(renderer.statuses.filter((s) => s.id === ind.id)).toHaveLength(0);
        expect(renderer.panes.filter((p) => p.id !== 'price')).toHaveLength(0);
        expect(engine.executed).not.toContain(ind.id);
        expect(chart.indicators()).toHaveLength(0);
    });

    it('lets the copy added in its place load as the only one', async () => {
        const renderer = new FakeRenderer();
        const engine = new SlowPrepareEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const source = '//@version=5\nindicator("Server toolkit")\nplot(close)';

        // A saved workspace applied twice before its script answered: the first copy comes
        // off the chart and the same script goes back on.
        const first = chart.addIndicator(source);
        await chart.ready();
        await flush();
        first.remove();
        const second = chart.addIndicator(source);
        await flush();
        engine.release();
        await flush();

        const rows = new Set(renderer.mountedModels.map((m) => m.id));
        expect([...rows]).toEqual([second.id]);
        expect(engine.executed).toEqual([second.id]);
        expect(chart.indicators().map((h) => h.id)).toEqual([second.id]);
    });

    it('reports no error for a removed indicator whose prepare then fails', async () => {
        const renderer = new FakeRenderer();
        const engine = new SlowPrepareEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const errors: string[] = [];
        chart.on('indicator:error', (e) => errors.push(e.id));
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

        const ind = chart.addIndicator('//@version=5\nindicator("Server toolkit")\nplot(close) // broken');
        await chart.ready();
        await flush();
        ind.remove();
        engine.release();
        await flush();

        expect(errors).toHaveLength(0);
        expect(consoleError).not.toHaveBeenCalled();
        consoleError.mockRestore();
    });
});

describe('EngineOrchestrator — a no-output first model never finalizes routing', () => {
    it('keeps the prepared pane + loading state when the first run produced no output on a bar-less chart; the later real model lands normally', async () => {
        const renderer = new FakeRenderer();
        const engine = new HandDrivenEngine();
        // The chart's own initial load resolved EMPTY — the only window where a run can
        // produce nothing because the script never executed.
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new EmptyThenLiveFeed() });
        const added: string[] = [];
        chart.on('indicator:added', (e) => added.push(e.id));

        const ind = chart.addIndicator('//@version=5\nindicator("My Overlay", overlay=true)\nplot(close)');
        await chart.ready();
        await flush();

        // The prepared placeholder sits on the price pane with the declared title.
        const mountsFor = (): IndicatorModel[] => renderer.mountedModels.filter((m) => m.id === ind.id);
        expect(mountsFor()[0]?.paneId).toBe('price');
        expect(mountsFor()[0]?.title).toBe('My Overlay');

        // The first run resolved over zero bars: fabricated metadata, no output.
        engine.emit(ind.id, emptyRunModel(ind.id));
        await flush();

        // Nothing moved, nothing announced: still the placeholder on price, no study
        // pane exists, the spinner stays, and inspect() still excludes the record.
        expect(mountsFor()).toHaveLength(1);
        expect(mountsFor()[0]?.paneId).toBe('price');
        expect(mountsFor()[0]?.title).toBe('My Overlay');
        expect(renderer.panes.every((p) => p.id === 'price')).toBe(true);
        expect(chart.panes.list().map((p) => p.id)).toEqual(['price']);
        expect(renderer.statuses[renderer.statuses.length - 1]).toEqual({ id: ind.id, status: 'loading' });
        expect(added).toHaveLength(0);
        expect(chart.inspect().indicators).toHaveLength(0);

        // Bars arrived and the session re-ran for real: the model mounts on price with
        // its series, announced exactly once.
        engine.emit(ind.id, realOverlayModel(ind.id, true));
        await flush();
        const last = mountsFor()[mountsFor().length - 1];
        expect(last?.paneId).toBe('price');
        expect(last?.title).toBe('My Overlay');
        expect(last?.series).toHaveLength(1);
        expect(renderer.statuses[renderer.statuses.length - 1]).toEqual({ id: ind.id, status: 'idle' });
        expect(added).toEqual([ind.id]);
        expect(chart.inspect().indicators).toHaveLength(1);
        expect(chart.inspect().totals.series).toBe(1);
    });

    it('the one-shot self-heal still moves a REAL first model that disagrees with the prepare-time guess', async () => {
        const renderer = new FakeRenderer();
        const engine = new HandDrivenEngine(); // prepare says overlay:true — the wrong static guess
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const added: string[] = [];
        chart.on('indicator:added', (e) => added.push(e.id));

        const ind = chart.addIndicator('//@version=5\nindicator("My Overlay", overlay=true)\nplot(close)');
        await chart.ready();
        await flush();
        expect(renderer.mountedModels.find((m) => m.id === ind.id)?.paneId).toBe('price');

        // The first REAL model (it has output) says non-overlay: the re-route must fire.
        engine.emit(ind.id, realOverlayModel(ind.id, false));
        await flush();
        const last = renderer.mountedModels[renderer.mountedModels.length - 1];
        expect(last?.id).toBe(ind.id);
        expect(last?.paneId).toBe(`pane-${ind.id}`);
        expect(renderer.statuses[renderer.statuses.length - 1]).toEqual({ id: ind.id, status: 'idle' });
        expect(added).toEqual([ind.id]);
        // The indicator lives on its study pane only — no price-pane residue.
        expect(chart.panes.list().find((p) => p.id === 'price')?.indicators).toHaveLength(0);
        expect(chart.panes.list().find((p) => p.id === `pane-${ind.id}`)?.indicators.map((i) => i.id)).toEqual([ind.id]);
    });

    it('an output-free run over REAL bars still completes the load: spinner stops, indicator announced', async () => {
        const renderer = new FakeRenderer();
        const engine = new HandDrivenEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const added: string[] = [];
        chart.on('indicator:added', (e) => added.push(e.id));

        const ind = chart.addIndicator('//@version=5\nindicator("My Overlay", overlay=true)\nalertcondition(close > open)');
        await chart.ready();
        await flush();
        expect(renderer.statuses[renderer.statuses.length - 1]).toEqual({ id: ind.id, status: 'loading' });

        // The script RAN (the chart has bars) — it just plots nothing (e.g. alerts only).
        // Loading ends with the run, not with output.
        engine.emit(ind.id, { ...emptyRunModel(ind.id), title: 'My Overlay', overlay: true, paneHint: 'price' });
        await flush();
        expect(renderer.statuses[renderer.statuses.length - 1]).toEqual({ id: ind.id, status: 'idle' });
        expect(added).toEqual([ind.id]);
        expect(chart.inspect().indicators).toHaveLength(1);
        expect(chart.inspect().totals.series).toBe(0);
        const last = renderer.mountedModels[renderer.mountedModels.length - 1];
        expect(last?.id).toBe(ind.id);
        expect(last?.paneId).toBe('price'); // stays on its declared pane
    });

    it('late bars end-to-end: an empty initial load, then bars — the indicator ends on price with its plots', async () => {
        // The feed resolves the INITIAL load empty (auth race / transient failure) and
        // only later pushes live bars — the workspace-restore window users actually hit.
        // A pinets-shaped engine: every run derives its model from the CURRENT bars —
        // over zero bars the fabricated empty shape, over real bars the declared one.
        class ZeroBarEngine extends HandDrivenEngine {
            override execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession {
                const id = (req.prepared.token as { instanceId: string }).instanceId;
                const run = (): void => {
                    const bars = req.getBars?.() ?? req.bars;
                    handlers.onModel(bars.length === 0 ? emptyRunModel(id) : realOverlayModel(id, true));
                    handlers.onDone?.();
                };
                run();
                return { stop: () => {}, update: run, setVisibleRange: run, notifyBars: run };
            }
        }
        const renderer = new FakeRenderer();
        const engine = new ZeroBarEngine();
        const feed = new EmptyThenLiveFeed();
        const chart = new Vela({} as unknown as HTMLElement, { live: true, volume: false }, { renderer, engines: [engine], dataFeed: feed });
        const added: string[] = [];
        chart.on('indicator:added', (e) => added.push(e.id));

        const ind = chart.addIndicator('//@version=5\nindicator("My Overlay", overlay=true)\nplot(close)');
        await chart.ready();
        await flush();

        // The empty first run left the placeholder untouched: price pane, still loading.
        const mountsFor = (): IndicatorModel[] => renderer.mountedModels.filter((m) => m.id === ind.id);
        expect(mountsFor()).toHaveLength(1);
        expect(mountsFor()[0]?.paneId).toBe('price');
        expect(added).toHaveLength(0);
        expect(renderer.statuses[renderer.statuses.length - 1]).toEqual({ id: ind.id, status: 'loading' });

        // Bars arrive; the session re-runs over them.
        for (const b of makeBars(3)) feed.push!(b);
        await flush();

        const last = mountsFor()[mountsFor().length - 1];
        expect(last?.paneId).toBe('price');
        expect(last?.title).toBe('My Overlay');
        expect(last?.series).toHaveLength(1);
        expect(added).toEqual([ind.id]);
        expect(renderer.statuses[renderer.statuses.length - 1]).toEqual({ id: ind.id, status: 'idle' });
        expect(chart.inspect().totals.series).toBe(1);
        expect(chart.panes.list().map((p) => p.id)).toEqual(['price']);
    });
});

/** MockEngine that additionally captures every ExecutionRequest (market metadata / fetchSeries). */
class RequestCaptureEngine extends MockEngine {
    requests: ExecutionRequest[] = [];
    override execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession {
        this.requests.push(req);
        return super.execute(req, handlers);
    }
}

describe('EngineOrchestrator — heikin ashi price style (bar transform)', () => {
    const HOUR = 3_600_000;

    it('switching to heikinashi rebuilds the view (viewport preserved) and re-executes indicators on it', async () => {
        const renderer = new FakeRenderer();
        const engine = new RequestCaptureEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const ind = chart.addIndicator('//@version=5\nindicator("X", overlay=true)\nplot(close)');
        await chart.ready();
        await flush();

        const raw = makeBars(50);
        const ha = heikinAshiFull(raw);
        const runsBefore = engine.runCount[ind.id]!;
        expect(renderer.bars).toEqual(raw);

        renderer.firePriceStyle('heikinashi');
        await flush();
        // The renderer got the DERIVED series without a viewport jump…
        expect(renderer.bars).toEqual(ha);
        expect(renderer.setBarsCalls[renderer.setBarsCalls.length - 1]).toEqual({ n: 50, preserveView: true });
        // …and the indicator re-executed ON the derived series (its plot follows HA closes).
        expect(engine.runCount[ind.id]).toBeGreaterThan(runsBefore);
        const model = renderer.mountedModels[renderer.mountedModels.length - 1]!;
        const points = (model.series[0] as { points: Array<{ value: number | null }> }).points;
        expect(points.map((p) => p.value)).toEqual(ha.map((b) => b.close + 14)); // MockEngine plots close + Length
        expect(engine.requests[engine.requests.length - 1]!.market.chartStyle).toBe('heikinashi');

        // Switching back restores the RAW series (untouched underneath) + re-executes again.
        renderer.firePriceStyle('candles');
        await flush();
        expect(renderer.bars).toEqual(raw);
        expect(engine.requests[engine.requests.length - 1]!.market.chartStyle).toBe('candles');
    });

    it('a chart CONSTRUCTED in heikinashi style loads the derived view from the start', async () => {
        const renderer = new FakeRenderer();
        renderer.priceStyleFeature = 'heikinashi';
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
        await chart.ready();
        await flush();
        expect(renderer.bars).toEqual(heikinAshiFull(makeBars(50)));
        void chart;
    });

    it('live ticks derive the HA forming bar incrementally; the bar EVENT stays raw', async () => {
        const feed = new GapFeed(10);
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: true, volume: false }, { renderer, engines: [], dataFeed: feed });
        const seen: OHLCV[] = [];
        chart.on('bar', (b) => seen.push(b));
        await chart.ready();
        await flush();
        renderer.firePriceStyle('heikinashi');
        await flush();

        const raw = makeBars(10);
        const lastT = raw[9]!.time;
        // Replace the forming bar, then append a new one.
        const corrected = mkBar(lastT, 105);
        const appended = mkBar(lastT + HOUR, 106);
        feed.push!(corrected);
        feed.push!(appended);
        await flush();

        // The renderer received DERIVED bars, exactly matching a full recompute of the raw stream.
        const expected = heikinAshiFull([...raw.slice(0, 9), corrected, appended]);
        expect(renderer.updatedBars.slice(-2)).toEqual([expected[9], expected[10]]);
        // The 'bar' event carried the RAW bars — the data plane never sees synthetic values.
        expect(seen.slice(-2)).toEqual([corrected, appended]);
    });

    it('fetchSeries: the extended-ticker modifier decides — plain symbols stay raw, ";heikinashi" transforms', async () => {
        const renderer = new FakeRenderer();
        const engine = new RequestCaptureEngine();
        const chart = new Vela(
            {} as unknown as HTMLElement,
            { symbol: 'TEST', live: false, volume: false },
            { renderer, engines: [engine], dataFeed: new MockDataFeed() },
        );
        chart.addIndicator('//@version=5\nindicator("X", overlay=true)\nplot(close)');
        await chart.ready();
        await flush();
        renderer.firePriceStyle('heikinashi');
        await flush();

        const gateway = engine.requests[engine.requests.length - 1]!.fetchSeries!;
        const raw = makeBars(50); // MockDataFeed serves the same series for any symbol
        const ha = heikinAshiFull(raw);
        // The engine composes the modifier (syminfo.tickerid carries ";heikinashi" on an HA
        // chart); the gateway itself is explicit-only — a plain symbol is a standard-data
        // request even for the chart's own symbol (ticker.standard() semantics).
        await expect(gateway('TEST', '60', { limit: 50 })).resolves.toEqual(raw); // plain → raw, chart symbol or not
        await expect(gateway('OTHER', '60', { limit: 50 })).resolves.toEqual(raw);
        await expect(gateway('TEST;heikinashi', '60', { limit: 50 })).resolves.toEqual(ha); // explicit opt-in
        await expect(gateway('OTHER;heikinashi', '60', { limit: 50 })).resolves.toEqual(ha);
        await expect(gateway('TEST;standard', '60', { limit: 50 })).resolves.toEqual(raw); // explicit opt-out marker
    });
});

describe('EngineOrchestrator — built-in volume native indicators', () => {
    async function makeChart(options: { volume?: boolean } = {}): Promise<{ chart: Vela; renderer: FakeRenderer }> {
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, ...options }, { renderer, engines: [], dataFeed: new MockDataFeed() });
        await chart.ready();
        await flush();
        return { chart, renderer };
    }

    it('auto-adds the volume indicator by default and pushes its layer config', async () => {
        const { chart, renderer } = await makeChart();
        const model = renderer.mountedModels.find((m) => m.native?.type === 'volume');
        expect(model).toBeDefined(); // legend row mounted (no series — the layer draws outside the model)
        expect(model!.series).toHaveLength(0);
        expect(model!.paneId).toBe('price');
        expect(renderer.volumePushes).toEqual([{ upColor: BULLISH, downColor: BEARISH, heightFrac: 0.2 }]);
        const summary = chart.inspect().indicators.find((s) => s.nativeType === 'volume');
        expect(summary?.native).toBe(true);
        expect(summary?.inputs).toBe(3); // colors + height% drive the settings dialog
    });

    it('volume: false opts out; a manual add still works and stays single-instance', async () => {
        const { chart, renderer } = await makeChart({ volume: false });
        expect(renderer.volumePushes).toHaveLength(0);
        expect(chart.inspect().indicators.some((s) => s.nativeType === 'volume')).toBe(false);

        const h1 = chart.addNativeIndicator('volume');
        await flush();
        expect(renderer.volumePushes).toHaveLength(1);
        const h2 = chart.addNativeIndicator('volume'); // second add returns the existing handle
        expect(h2.id).toBe(h1.id);
        expect(renderer.mountedModels.filter((m) => m.native?.type === 'volume')).toHaveLength(1);
    });

    it('an input change re-pushes the resolved config (percent → fraction, clamped)', async () => {
        const { chart, renderer } = await makeChart();
        const handle = chart.addNativeIndicator('volume'); // existing (auto-added) handle
        handle.setInputs({ upColor: '#112233', heightPct: 35 });
        await flush();
        const last = renderer.volumePushes[renderer.volumePushes.length - 1] as { upColor: string; downColor: string; heightFrac: number };
        expect(last).toEqual({ upColor: '#112233', downColor: BEARISH, heightFrac: 0.35 });
    });

    it('the VPVR is not auto-added; adding it mounts a legend row and pushes its config', async () => {
        const { chart, renderer } = await makeChart();
        expect(renderer.vpvrPushes).toHaveLength(0);

        chart.addNativeIndicator('vpvr');
        await flush();
        const model = renderer.mountedModels.find((m) => m.native?.type === 'vpvr');
        expect(model).toBeDefined();
        expect(model!.title).toBe('Visible Range Volume Profile');
        expect(model!.shorttitle).toBe('VRVP');
        expect(model!.series).toHaveLength(0);
        expect(model!.paneId).toBe('price');
        expect(renderer.vpvrPushes).toEqual([
            { rows: 24, widthFrac: 0.3, upColor: ACCENT, downColor: BEARISH, showPoc: true, valueAreaFrac: 0.7 },
        ]);
        expect(chart.inspect().indicators.some((s) => s.nativeType === 'vpvr')).toBe(true);
    });

    it('hide suspends via the renderer flag; show re-pushes the config', async () => {
        const { chart, renderer } = await makeChart();
        const native = chart.inspect().indicators.find((s) => s.nativeType === 'volume')!;
        const pushesBefore = renderer.volumePushes.length;

        renderer.fireToggleVisible(native.id, false); // the legend eye
        await flush();
        expect(renderer.indicatorVisible.get(native.id)).toBe(false); // layer suppressed, row kept

        renderer.fireToggleVisible(native.id, true);
        await flush();
        expect(renderer.indicatorVisible.get(native.id)).toBe(true);
        expect(renderer.volumePushes.length).toBeGreaterThan(pushesBefore); // resume re-pushed the config
    });

    it('remove tears the indicator down (legend + registry)', async () => {
        const { chart, renderer } = await makeChart();
        const native = chart.inspect().indicators.find((s) => s.nativeType === 'volume')!;
        renderer.fireRemove(native.id);
        await flush();
        expect(renderer.removed).toContain(native.id);
        expect(chart.inspect().indicators.some((s) => s.nativeType === 'volume')).toBe(false);
    });
});

describe('EngineOrchestrator — the volume auto-add follows the symbol facts', () => {
    /**
     * One provider: `MACRO` is stated to carry no volume, `BTCUSDT` states nothing about it.
     * By default the bars wait a macrotask, so the facts are known when the first candles
     * paint; `holdFacts` keeps the facts in flight until released, so the candles win.
     */
    function factsFeed(opts: { holdFacts?: boolean } = {}): { feed: MultiProviderFeed; releaseFacts: () => void; factCalls: () => number } {
        let release: () => void = () => {};
        const gate = opts.holdFacts ? new Promise<void>((r) => (release = r)) : Promise.resolve();
        let factCalls = 0;
        const provider: DataProvider = {
            getBars: async () => {
                if (!opts.holdFacts) await new Promise((r) => setTimeout(r, 0));
                return makeBars(50);
            },
            listSymbols: () => Promise.resolve([{ ticker: 'MACRO' }, { ticker: 'BTCUSDT' }]),
            getSymbolInfo: async (ticker) => {
                factCalls += 1;
                await gate;
                return ticker === 'MACRO' ? { ticker, volume: false, timeframes: { finest: '1M', default: '1M' } } : { ticker };
            },
        };
        const feed = new MultiProviderFeed(new BarStore());
        void feed.registerProvider('lux', provider);
        return { feed, releaseFacts: () => release(), factCalls: () => factCalls };
    }

    async function chartOn(symbol: string, feed: MultiProviderFeed): Promise<{ chart: Vela; renderer: FakeRenderer }> {
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { symbol, live: false }, { renderer, engines: [], dataFeed: feed });
        await chart.ready();
        await flush();
        return { chart, renderer };
    }

    const hasVolume = (chart: Vela): boolean => chart.presentNativeIndicators().includes('volume');

    it('adds no volume indicator for a symbol whose source has no volume; adding one by hand still works', async () => {
        const { feed } = factsFeed();
        const { chart, renderer } = await chartOn('LUX:MACRO', feed);
        expect(renderer.setBarsCalls.some((c) => c.n > 0)).toBe(true);
        expect(hasVolume(chart)).toBe(false);
        expect(renderer.volumePushes).toHaveLength(0);
        expect(chart.pendingNativeIndicators()).toEqual([]);

        chart.addNativeIndicator('volume');
        await flush();
        expect(hasVolume(chart)).toBe(true);
        chart.destroy();
    });

    it('still adds it for a symbol whose facts say nothing about volume', async () => {
        const { feed } = factsFeed();
        const { chart } = await chartOn('LUX:BTCUSDT', feed);
        expect(hasVolume(chart)).toBe(true);
        chart.destroy();
    });

    it('facts that land after the first candles decide the add without holding the paint', async () => {
        for (const [symbol, expected] of [['LUX:BTCUSDT', true], ['LUX:MACRO', false]] as const) {
            const { feed, releaseFacts, factCalls } = factsFeed({ holdFacts: true });
            const { chart, renderer } = await chartOn(symbol, feed);
            // The candles are painted while the facts are still in flight; the add is owed.
            expect(renderer.setBarsCalls.some((c) => c.n > 0)).toBe(true);
            expect(hasVolume(chart)).toBe(false);
            expect(chart.pendingNativeIndicators()).toEqual(['volume']);

            releaseFacts();
            await flush();
            expect(hasVolume(chart)).toBe(expected);
            expect(chart.pendingNativeIndicators()).toEqual([]);
            expect(factCalls()).toBe(1); // the add rode the load's own request
            chart.destroy();
        }
    });

    it('a switch to another symbol while the facts are in flight drops the add', async () => {
        const { feed, releaseFacts } = factsFeed({ holdFacts: true });
        const { chart } = await chartOn('LUX:BTCUSDT', feed);
        expect(chart.pendingNativeIndicators()).toEqual(['volume']);

        void chart.setMarket({ symbol: 'LUX:MACRO' });
        expect(chart.pendingNativeIndicators()).toEqual([]); // the owed add belonged to the first market
        releaseFacts();
        await flush();
        expect(hasVolume(chart)).toBe(false);
        chart.destroy();
    });
});

describe('EngineOrchestrator — chart-type SDK (registerChartType)', () => {
    afterEach(() => unregisterChartType('doubled'));

    const DOUBLE: BarTransform = {
        full: (raw) => raw.map((b) => ({ ...b, open: b.open * 2, high: b.high * 2, low: b.low * 2, close: b.close * 2 })),
        next: (raw) => ({ ...raw, open: raw.open * 2, high: raw.high * 2, low: raw.low * 2, close: raw.close * 2 }),
    };

    it('a registered bar-transform type rides the same path as the built-in heikinashi', async () => {
        registerChartType({ id: 'doubled', barTransform: DOUBLE });
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
        await chart.ready();
        await flush();
        const raw = makeBars(50);
        expect(renderer.bars).toEqual(raw);

        renderer.firePriceStyle('doubled');
        await flush();
        expect(renderer.bars).toEqual(DOUBLE.full(raw)); // the view is the plugin's derived series
        expect(renderer.setBarsCalls[renderer.setBarsCalls.length - 1]).toEqual({ n: 50, preserveView: true });

        renderer.firePriceStyle('candles');
        await flush();
        expect(renderer.bars).toEqual(raw); // raw underneath, untouched
        void chart;
    });

    it('a data-engine type starts on entry, pushes through its channels, suspends/resumes, stops at destroy', async () => {
        const calls: string[] = [];
        let host: SeriesDataEngineHost | null = null;
        registerChartType({
            id: 'doubled',
            dataEngine: () => ({
                start(h) {
                    calls.push('start');
                    host = h;
                    h.pushData(['payload']);
                    h.pushPending([[1, 2]]);
                },
                suspend() { calls.push('suspend'); },
                resume() { calls.push('resume'); },
                stop() { calls.push('stop'); },
                onViewport(r) { calls.push(`viewport:${r.from}`); },
            }),
        });
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
        await chart.ready();
        await flush();

        renderer.firePriceStyle('doubled');
        await flush();
        expect(calls).toEqual(['start']); // created lazily, started after ready
        expect(renderer.nativePushes).toContainEqual(['doubled', ['payload']]); // data channel = the style id
        expect(renderer.nativePushes).toContainEqual(['doubled-pending', [[1, 2]]]); // the loading protocol channel
        expect(host!.bars().length).toBe(50); // the host serves the chart's current view bars
        expect(host!.live).toBe(false);

        // Pan/zoom pokes the ACTIVE engine (debounced).
        renderer.fireViewport({ from: 123, to: 456 });
        await new Promise((r) => setTimeout(r, 220));
        expect(calls).toContain('viewport:123');

        renderer.firePriceStyle('candles');
        await flush();
        expect(calls[calls.length - 1]).toBe('suspend'); // leaving the style suspends, never stops

        renderer.firePriceStyle('doubled');
        await flush();
        expect(calls[calls.length - 1]).toBe('resume'); // re-entry is a cheap resume

        chart.destroy();
        expect(calls[calls.length - 1]).toBe('stop'); // destroy releases the engine
    });

    it('a suspended engine pushes nothing until it resumes; a stopped engine stays silent', async () => {
        let host: SeriesDataEngineHost | null = null;
        registerChartType({
            id: 'doubled',
            dataEngine: () => ({
                start(h) { host = h; },
                suspend() {},
                resume() { host!.pushData(['resumed']); },
                stop() {},
            }),
        });
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
        await chart.ready();
        await flush();
        renderer.firePriceStyle('doubled');
        await flush();
        renderer.firePriceStyle('candles');
        await flush();

        renderer.nativePushes.length = 0;
        host!.pushData(['late']); // a fetch resolving after the style was left
        host!.pushPending([[1, 2]]);
        expect(renderer.nativePushes).toEqual([]);

        renderer.firePriceStyle('doubled');
        await flush();
        expect(renderer.nativePushes).toEqual([['doubled', ['resumed']]]); // the resume re-push lands

        chart.destroy();
        renderer.nativePushes.length = 0;
        host!.pushData(['after-destroy']);
        expect(renderer.nativePushes).toEqual([]);
    });

    it('a chart CONSTRUCTED in an engine style starts the engine once ready', async () => {
        const calls: string[] = [];
        registerChartType({ id: 'doubled', dataEngine: () => ({ start: () => { calls.push('start'); }, suspend() {}, resume() {}, stop() {} }) });
        const renderer = new FakeRenderer();
        renderer.priceStyleFeature = 'doubled';
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
        await chart.ready();
        await flush();
        expect(calls).toEqual(['start']);
        chart.destroy();
    });
});

describe('Vela.runIndicator — execute-and-inject with structured failure', () => {
    async function makeChart(engine: MockEngine) {
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        await chart.ready();
        await flush();
        return { chart, renderer };
    }

    it('resolves ok with the live handle after the first successful evaluation', async () => {
        const { chart } = await makeChart(new MockEngine());
        const result = await chart.runIndicator('plot(close)');
        expect(result.ok).toBe(true);
        expect(result.error).toBeNull();
        expect(result.handle).not.toBeNull();
        expect(chart.indicators().some((h) => h.id === result.handle!.id)).toBe(true);
    });

    it('resolves ok:false with the error and removes the failed indicator again', async () => {
        const engine = new DeferredEngine();
        const { chart } = await makeChart(engine);
        const before = chart.indicators().length; // the auto-added volume indicator
        const pending = chart.runIndicator('plot(close)');
        await flush();
        expect(chart.indicators().length).toBe(before + 1); // mounted while running
        engine.failAll('boom: bad script');
        const result = await pending;
        expect(result.ok).toBe(false);
        expect(result.handle).toBeNull();
        expect(result.error?.message).toContain('boom: bad script');
        await flush();
        expect(chart.indicators().length).toBe(before); // no dead legend row left behind
    });
});

// The optional risk and benchmark figures ride along: every path below hands the host the
// engine's state as it is.
const STRATEGY_STATE: StrategyState = {
    position: 2,
    avgPrice: 100,
    equity: 10_500,
    openPnl: 250,
    netPnl: 500,
    grossProfit: 700,
    grossLoss: 200,
    wins: 3,
    losses: 1,
    even: 0,
    maxDrawdown: 80,
    maxRunup: 300,
    initialCapital: 10_000,
    cagr: 12.5,
    sharpe: 0.84,
    sortino: 1.21,
    buyHoldPnl: 320,
    buyHoldPct: 3.2,
    outperformance: 180,
};

describe('handle.context — positive proof the capability is wired end to end', () => {
    class ContextEngine extends MockEngine {
        override execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession {
            const base = super.execute(req, handlers);
            return {
                ...base,
                getContext: (select): Promise<EngineContextSnapshot | null> =>
                    Promise.resolve({
                        language: 'pine',
                        phase: 'idle' as const,
                        barIndex: 9,
                        meta: { title: 'Ctx', overlay: false },
                        plots: (select && !select.includes('plots') ? {} : { a: [{ time: 1, value: 2 }] }) as EngineContextSnapshot['plots'],
                        variables: {},
                        strategy: STRATEGY_STATE,
                        warnings: [],
                    }),
            };
        }
    }

    it('resolves a snapshot through handle.context and fires context:changed', async () => {
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [new ContextEngine()], dataFeed: new MockDataFeed() });
        await chart.ready();
        const changed: string[] = [];
        chart.on('context:changed', ({ id }) => changed.push(id));
        const handle = chart.addIndicator('plot(close)');
        await flush();
        const snap = await handle.context();
        expect(snap).not.toBeNull(); // would FAIL if the session wiring silently vanished
        expect(snap!.strategy).toEqual(STRATEGY_STATE);
        expect(snap!.barIndex).toBe(9);
        const filtered = await handle.context(['strategy']);
        expect(filtered!.plots).toEqual({}); // select honored
        expect(changed).toContain(handle.id); // the notification fired for a capable session
        chart.destroy();
    });

    it('resolves null (not a hang, not a throw) on an engine without the capability', async () => {
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [new MockEngine()], dataFeed: new MockDataFeed() });
        await chart.ready();
        const handle = chart.addIndicator('plot(close)');
        await flush();
        expect(await handle.context()).toBeNull();
        chart.destroy();
    });
});

describe('chart.panBy — the drag-equivalent keyboard pan', () => {
    class PanRenderer extends FakeRenderer {
        range: VisibleRange | null = { from: 10_000, to: 20_000 };
        override getVisibleRange(): VisibleRange | null {
            return this.range;
        }
        panCalls: number[] = [];
        panBy(fraction: number): void {
            this.panCalls.push(fraction);
        }
    }

    it("prefers the renderer's own drag-clamped pan when it has one", async () => {
        const renderer = new PanRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
        await chart.ready();
        const before = renderer.visibleRangeCalls.length;
        chart.panBy(0.2);
        chart.panBy(-0.2);
        expect(renderer.panCalls).toEqual([0.2, -0.2]); // fraction passes through untouched
        expect(renderer.visibleRangeCalls.length).toBe(before); // never the range fallback
        chart.destroy();
    });

    it('falls back to an instant range shift on a renderer without panBy', async () => {
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
        await chart.ready();
        const before = renderer.visibleRangeCalls.length;
        chart.panBy(0.5); // FakeRenderer.getVisibleRange() is null → nothing to shift, no throw
        expect(renderer.visibleRangeCalls.length).toBe(before);

        class RangedRenderer extends FakeRenderer {
            override getVisibleRange(): VisibleRange | null {
                return { from: 10_000, to: 20_000 };
            }
        }
        const ranged = new RangedRenderer();
        const chart2 = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer: ranged, engines: [], dataFeed: new MockDataFeed() });
        await chart2.ready();
        const n = ranged.visibleRangeCalls.length;
        chart2.panBy(0.5); // span 10000 × 0.5 → shift +5000
        expect(ranged.visibleRangeCalls.length).toBe(n + 1);
        expect(ranged.visibleRangeCalls[n]).toEqual({ from: 15_000, to: 25_000 });
        chart2.panBy(-0.5);
        expect(ranged.visibleRangeCalls[n + 1]).toEqual({ from: 5_000, to: 15_000 });
        chart.destroy();
        chart2.destroy();
    });
});

describe('chart-type SDK settings — renderer edits reach the type engine', () => {
    it('forwards onChartTypeSettingsChange to the ACTIVE type engine onSettings', async () => {
        const received: Array<Record<string, unknown>> = [];
        registerChartType({
            id: 'settings-type',
            dataEngine: () => ({
                start() {},
                suspend() {},
                resume() {},
                stop() {},
                onSettings: (values) => received.push(values),
            }),
        });
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
        await chart.ready();
        await flush();
        renderer.firePriceStyle('settings-type'); // enter the style → the engine starts
        await flush();
        renderer.ctsCb?.('settings-type', { levels: 12 });
        expect(received).toEqual([{ levels: 12 }]); // positive proof of the whole path
        renderer.ctsCb?.('other-type', { x: 1 });
        expect(received).toHaveLength(1); // only the matching engine hears it
        unregisterChartType('settings-type');
        chart.destroy();
    });
});

// ── script:run — the run IS the payload ────────────────────────────────────────────
/** A MockEngine that also answers `getContext`, so a run can carry vars/strategy/trades. */
class RunEngine extends MockEngine {
    contextCalls: ContextSelect[] = [];
    strategy: typeof STRATEGY_STATE | undefined = STRATEGY_STATE;

    override execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession {
        const base = super.execute(req, handlers);
        return {
            ...base,
            getContext: (select): Promise<EngineContextSnapshot | null> => {
                this.contextCalls.push(select ?? []);
                return Promise.resolve({
                    language: 'pine',
                    phase: 'idle' as const,
                    barIndex: 49,
                    meta: { title: 'Ctx', overlay: false },
                    plots: { Mock: [{ time: 1, value: 2 }] },
                    variables: { posSize: 2, len: 14 },
                    ...(this.strategy ? { strategy: this.strategy } : {}),
                    trades: [
                        { id: 't1', side: 'long' as const, qty: 2, entry: { id: 'Long', time: 1, price: 100 }, open: true },
                        {
                            id: 't0',
                            side: 'short' as const,
                            qty: 1,
                            entry: { id: 'Short', time: 0, price: 110 },
                            exit: { id: 'Cover', time: 1, price: 100 },
                            open: false,
                            pnl: 9.5,
                            commission: 0.5,
                            maxDrawdown: 2.5,
                            maxRunup: 12,
                        },
                    ],
                    warnings: [],
                });
            },
        };
    }
}

describe('script:run — the run carries the data, not a signal to go fetch it', () => {
    it('the first run reports the declared title, its plots, and cause "history"', async () => {
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer: new FakeRenderer(), engines: [new RunEngine()], dataFeed: new MockDataFeed() });
        await chart.ready();
        const runs: ScriptRun[] = [];
        chart.on('script:run', (run) => runs.push(run));
        chart.addIndicator('plot(close)');
        await flush();

        expect(runs).toHaveLength(1);
        const run = runs[0]!;
        expect(run.title).toBe('Mock'); // the DECLARED title, not the 'Indicator' placeholder
        expect(run.cause).toBe('history');
        expect(run.first).toBe(true);
        expect(run.kind).toBe('strategy'); // the engine reported broker state
        expect(run.strategy).toEqual(STRATEGY_STATE);
        expect(run.vars).toEqual({ posSize: 2, len: 14 }); // source names, at the current bar
        expect(typeof run.plots.Mock).toBe('number'); // the plot's value at the last bar
        expect(run.forming).toBe(false); // not a live chart
        expect(run.complete).toBe(true);
        chart.destroy();
    });

    it('costs nothing when nobody listens — no context pull without a subscriber', async () => {
        const engine = new RunEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer: new FakeRenderer(), engines: [engine], dataFeed: new MockDataFeed() });
        await chart.ready();
        chart.addIndicator('plot(close)');
        await flush();
        expect(engine.contextCalls).toHaveLength(0); // would FAIL if the payload were built eagerly

        chart.on('script:run', () => undefined);
        chart.indicators()[0]!.setInput('Length', 21);
        await flush();
        expect(engine.contextCalls.length).toBeGreaterThan(0);
        chart.destroy();
    });

    it('the unbounded parts stay off the event: trades() is a separate, explicit pull', async () => {
        const engine = new RunEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer: new FakeRenderer(), engines: [engine], dataFeed: new MockDataFeed() });
        await chart.ready();
        const runs: ScriptRun[] = [];
        chart.on('script:run', (run) => runs.push(run));
        chart.addIndicator('plot(close)');
        await flush();

        expect(engine.contextCalls.every((s) => !s.includes('trades'))).toBe(true); // never rides the run
        const trades = await runs[0]!.trades();
        expect(trades).toHaveLength(2);
        expect(engine.contextCalls.some((s) => s.includes('trades'))).toBe(true); // pulled on demand
        // The per-trade ledger is optional and travels untouched: present on the closed
        // trade that reported it, absent on the open one that did not.
        const closed = trades.find((t) => t.id === 't0')!;
        expect(closed).toMatchObject({ pnl: 9.5, commission: 0.5, maxDrawdown: 2.5, maxRunup: 12 });
        const open = trades.find((t) => t.id === 't1')!;
        expect(open.pnl).toBeUndefined();
        expect(open.maxDrawdown).toBeUndefined();
        chart.destroy();
    });

    it('attributes an input edit to "inputs" and a market switch to "market"', async () => {
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer: new FakeRenderer(), engines: [new RunEngine()], dataFeed: new MockDataFeed() });
        await chart.ready();
        const causes: string[] = [];
        chart.on('script:run', (run) => causes.push(run.cause));
        chart.addIndicator('plot(close)');
        await flush();
        causes.length = 0;

        chart.indicators()[0]!.setInput('Length', 21);
        await flush();
        expect(causes).toContain('inputs');

        causes.length = 0;
        await chart.setMarket({ timeframe: '240' });
        await flush();
        expect(causes).toContain('market');
        chart.destroy();
    });

    it('a new bar is "bar" and is never throttled away; forming-bar ticks collapse', async () => {
        const feed = new GapFeed(50);
        const engine = new RunEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: true, volume: false }, { renderer: new FakeRenderer(), engines: [engine], dataFeed: feed });
        await chart.ready();
        const runs: ScriptRun[] = [];
        chart.on('script:run', (run) => runs.push(run));
        const handle = chart.addIndicator('plot(close)');
        await flush();
        runs.length = 0;

        const last = makeBars(50)[49]!;
        // Three refinements of the SAME bar, back to back: the stream emits one model each.
        for (let i = 1; i <= 3; i += 1) {
            feed.push!({ ...last, close: last.close + i });
            engine.emitStream(handle.id);
            await flush();
        }
        expect(runs.filter((r) => r.cause === 'tick')).toHaveLength(1); // collapsed to ~1/s

        // A NEW bar opens: the previous one is final, and this must never be dropped.
        feed.push!({ ...last, time: last.time + 3_600_000 });
        engine.emitStream(handle.id);
        await flush();
        const closed = runs.filter((r) => r.cause === 'bar');
        expect(closed).toHaveLength(1); // would FAIL if the throttle treated it like a tick
        expect(closed[0]!.forming).toBe(true); // the newly opened bar is itself provisional
        chart.destroy();
    });

    it('never fires for a native indicator — there is no script to run', async () => {
        registerNativeIndicator(testNativeDescriptor);
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer: new FakeRenderer(), engines: [new RunEngine()], dataFeed: new MockDataFeed() });
        await chart.ready();
        const runs: ScriptRun[] = [];
        chart.on('script:run', (run) => runs.push(run));
        chart.addNativeIndicator('test-native');
        await flush();
        expect(runs).toHaveLength(0);
        unregisterNativeIndicator('test-native');
        chart.destroy();
    });
});

describe('chart.runScript — execute and receive the run', () => {
    it('can finish accepted runs while hidden, but discards a late snapshot after replacement', async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        class DelayedEngine extends MockEngine {
            override execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession {
                return { ...super.execute(req, handlers), getContext: async () => { await gate; return null; } };
            }
        }
        const engine = new DelayedEngine();
        const chart = new Vela({} as HTMLElement, { live: true, volume: false }, { renderer: new FakeRenderer(), engines: [engine], dataFeed: new MockDataFeed() });
        await chart.ready();
        const settled = vi.fn();
        const runs: ScriptRun[] = [];
        chart.on('script:run', (run) => runs.push(run));
        void chart.runScript('study', { id: 'hidden' }).then(settled);
        const replaced = chart.addIndicator('study', { id: 'replaced' });
        await flush();
        engine.emitStream('hidden');
        engine.emitStream('replaced');
        await flush();
        engine.emitStream('hidden');
        await flush();
        chart.indicators()[0]!.setVisible(false);
        replaced.replaceInputs({ Length: 15 });
        engine.emitStream('replaced');
        release();
        await flush();
        expect(settled).toHaveBeenCalledWith(expect.objectContaining({ ok: true, run: expect.objectContaining({ first: true }) }));
        expect(runs.filter((r) => r.id === 'replaced').map((r) => r.cause)).toEqual(['inputs']);
        chart.destroy();
    });

    it('delivers an accepted first model even if the host hides it during indicator:added', async () => {
        const chart = new Vela({} as HTMLElement, { live: false, volume: false }, { renderer: new FakeRenderer(), engines: [new RunEngine()], dataFeed: new MockDataFeed() });
        await chart.ready();
        chart.on('indicator:added', () => chart.indicators()[0]!.setVisible(false));
        const settled = vi.fn();
        void chart.runScript('plot(close)').then(settled);
        await flush();
        expect(settled).toHaveBeenCalledWith(expect.objectContaining({ ok: true, run: expect.objectContaining({ first: true }) }));
        expect(chart.indicators()[0]!.visible).toBe(false);
        chart.destroy();
    });

    it('resolves the FIRST run, then follows later ones through onUpdate', async () => {
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer: new FakeRenderer(), engines: [new RunEngine()], dataFeed: new MockDataFeed() });
        await chart.ready();
        const result = await chart.runScript('plot(close)');

        expect(result.ok).toBe(true);
        expect(result.run).not.toBeNull(); // would FAIL if it resolved on `ready` instead of the run
        expect(result.run!.title).toBe('Mock');
        expect(result.run!.strategy).toEqual(STRATEGY_STATE);

        const later: ScriptRun[] = [];
        result.onUpdate((run) => later.push(run));
        chart.indicators()[0]!.setInput('Length', 21);
        await flush();
        expect(later.map((r) => r.cause)).toContain('inputs');

        result.remove();
        await flush();
        expect(chart.indicators()).toHaveLength(0);
        chart.destroy();
    });

    it('a failing script resolves ok:false and leaves no dead legend row', async () => {
        class FailingEngine extends RunEngine {
            override prepare(): Promise<PreparedScript> {
                return Promise.reject(new Error('compile blew up'));
            }
        }
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer: new FakeRenderer(), engines: [new FailingEngine()], dataFeed: new MockDataFeed() });
        await chart.ready();
        const result = await chart.runScript('bad(');
        expect(result.ok).toBe(false);
        expect(result.run).toBeNull();
        expect(result.error?.message).toBe('compile blew up');
        expect(chart.indicators()).toHaveLength(0);
        chart.destroy();
    });
});

describe('host-supplied indicator ids (AddIndicatorOptions.id)', () => {
    async function makeChart(engine: MockEngine = new RunEngine()) {
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        await chart.ready();
        return { chart, renderer };
    }

    it('the supplied id IS the indicator id on every surface: handle, indicators(), events, script:run, the mounted model and its pane', async () => {
        const { chart, renderer } = await makeChart();
        const added: string[] = [];
        const runs: string[] = [];
        chart.on('indicator:added', (e) => added.push(e.id));
        chart.on('script:run', (run) => runs.push(run.id));

        const handle = chart.addIndicator('//@version=5\nindicator("RSI")\nplot(close)', { id: 'doc:rsi-1' });
        expect(handle.id).toBe('doc:rsi-1');
        await flush();

        expect(chart.indicators().map((h) => h.id)).toEqual(['doc:rsi-1']);
        expect(added).toEqual(['doc:rsi-1']);
        expect(runs).toEqual(['doc:rsi-1']);
        const model = renderer.mountedModels.find((m) => m.id === 'doc:rsi-1' && m.series.length > 0);
        expect(model).toBeDefined();
        expect(model!.paneId).toBe('pane-doc:rsi-1'); // the pane id is derived from the indicator id (data-vela-pane)

        const removed: string[] = [];
        chart.on('indicator:removed', (e) => removed.push(e.id));
        handle.remove();
        expect(removed).toEqual(['doc:rsi-1']);
        expect(renderer.removed).toContain('doc:rsi-1');
        chart.destroy();
    });

    it('omitting the id mints one as before, and a minted id never collides with a host id already live', async () => {
        const { chart } = await makeChart();
        // Claim the id the counter would mint SECOND; the second mint must skip over it.
        const host = chart.addIndicator('plot(close)', { id: 'ind-2' });
        const first = chart.addIndicator('plot(close)');
        const second = chart.addIndicator('plot(close)');
        expect(host.id).toBe('ind-2');
        expect(first.id).toBe('ind-1');
        expect(second.id).toBe('ind-3');
        expect(new Set(chart.indicators().map((h) => h.id)).size).toBe(3);
        chart.destroy();
    });

    it('addIndicator THROWS on an id already live on the chart and leaves the live indicator untouched', async () => {
        const { chart } = await makeChart();
        const first = chart.addIndicator('plot(close)', { id: 'dup' });
        await flush();
        expect(() => chart.addIndicator('plot(close)', { id: 'dup' })).toThrow(/"dup" is already live/);
        expect(chart.indicators()).toHaveLength(1);
        expect(chart.indicators()[0]).toBe(first);
        // Freed by removal, the id can be claimed again.
        first.remove();
        expect(chart.addIndicator('plot(close)', { id: 'dup' }).id).toBe('dup');
        chart.destroy();
    });

    it('addIndicator rejects an empty id', async () => {
        const { chart } = await makeChart();
        expect(() => chart.addIndicator('plot(close)', { id: '' })).toThrow(TypeError);
        expect(chart.indicators()).toHaveLength(0);
        chart.destroy();
    });

    it('runIndicator / runScript resolve ok:false on a duplicate id — never reject, never touch the live one', async () => {
        const { chart } = await makeChart();
        const live = await chart.runIndicator('plot(close)', { id: 'editor-tab-3' });
        expect(live.ok).toBe(true);
        expect(live.handle!.id).toBe('editor-tab-3');

        const viaRun = await chart.runIndicator('plot(close)', { id: 'editor-tab-3' });
        expect(viaRun.ok).toBe(false);
        expect(viaRun.handle).toBeNull();
        expect(viaRun.error?.message).toMatch(/"editor-tab-3" is already live/);

        const viaScript = await chart.runScript('plot(close)', { id: 'editor-tab-3' });
        expect(viaScript.ok).toBe(false);
        expect(viaScript.run).toBeNull();
        expect(viaScript.error?.message).toMatch(/"editor-tab-3" is already live/);

        // The live indicator is still there and still the original — the failed calls
        // mounted nothing, so their cleanup had nothing to remove.
        await flush();
        expect(chart.indicators().map((h) => h.id)).toEqual(['editor-tab-3']);
        expect(chart.indicators()[0]).toBe(live.handle);

        // runScript resolves with the host id on the run itself.
        live.handle!.remove();
        const fresh = await chart.runScript('plot(close)', { id: 'editor-tab-3' });
        expect(fresh.ok).toBe(true);
        expect(fresh.run!.id).toBe('editor-tab-3');
        chart.destroy();
    });
});

/** A study engine whose model carries `force_overlay`-flagged items next to own ones. */
class ForcedOverlayEngine extends MockEngine {
    override execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession {
        const token = req.prepared.token as { instanceId: string };
        const id = token.instanceId;
        const bars = req.getBars?.() ?? req.bars;
        const points = bars.map((b) => ({ time: b.time, value: b.close }));
        const line = (name: string, overlay: boolean): DrawingLine => ({
            id: `${id}:line-drawing:${name}`, paneId: 'unrouted', xloc: 'bar_time',
            x1: bars[0]!.time, y1: 100, x2: bars[1]!.time, y2: 101, extend: 'none',
            invisible: false, width: 1, style: 'solid', arrowLeft: false, arrowRight: false, overlay,
        });
        handlers.onModel({
            id, title: 'Mock', overlay: false, paneHint: 'new',
            series: [
                { id: `${id}:line:own#0`, title: 'own', paneId: 'unrouted', kind: 'line', points, style: { color: '#fff', width: 1, lineStyle: 'solid' } },
                { id: `${id}:line:forced#0`, title: 'forced', paneId: 'unrouted', kind: 'line', points, overlay: true, style: { color: '#0f0', width: 1, lineStyle: 'solid' } },
            ],
            fills: [],
            backgrounds: [{ id: `${id}:bg#0`, paneId: 'unrouted', from: bars[0]!.time, to: bars[1]!.time, color: '#123456', overlay: true }],
            priceLines: [],
            lines: [line('own', false), line('forced', true)],
            boxes: [
                { id: `${id}:box:own`, paneId: 'unrouted', xloc: 'bar_time', left: bars[0]!.time, top: 105, right: bars[1]!.time, bottom: 95, extend: 'none', borderWidth: 1, borderStyle: 'solid', textSize: 'auto', hAlign: 'center', vAlign: 'center', wrap: false, fontFamily: 'default', bold: false, italic: false, overlay: false },
                { id: `${id}:box:forced`, paneId: 'unrouted', xloc: 'bar_time', left: bars[0]!.time, top: 105, right: bars[1]!.time, bottom: 95, extend: 'none', borderWidth: 1, borderStyle: 'solid', textSize: 'auto', hAlign: 'center', vAlign: 'center', wrap: false, fontFamily: 'default', bold: false, italic: false, overlay: true },
            ],
            labels: [
                { id: `${id}:label:own`, paneId: 'unrouted', xloc: 'bar_time', x: bars[0]!.time, y: 100, yloc: 'price', style: 'label_down', size: 'normal', textAlign: 'center', fontFamily: 'default', overlay: false },
                { id: `${id}:label:forced`, paneId: 'unrouted', xloc: 'bar_time', x: bars[0]!.time, y: 100, yloc: 'price', style: 'label_down', size: 'normal', textAlign: 'center', fontFamily: 'default', overlay: true },
            ],
            polylines: [
                { id: `${id}:poly:own`, paneId: 'unrouted', points: [{ xloc: 'bar_time', x: bars[0]!.time, price: 100 }, { xloc: 'bar_time', x: bars[1]!.time, price: 101 }], curved: false, closed: false, lineWidth: 1, lineStyle: 'solid', arrowLeft: false, arrowRight: false, overlay: false },
                { id: `${id}:poly:forced`, paneId: 'unrouted', points: [{ xloc: 'bar_time', x: bars[0]!.time, price: 100 }, { xloc: 'bar_time', x: bars[1]!.time, price: 101 }], curved: false, closed: false, lineWidth: 1, lineStyle: 'solid', arrowLeft: false, arrowRight: false, overlay: true },
            ],
            linefills: [
                { id: `${id}:lf:own`, paneId: 'unrouted', line1: line('lf-own-a', false), line2: line('lf-own-b', false), color: '#123456', overlay: false },
                { id: `${id}:lf:forced`, paneId: 'unrouted', line1: line('lf-forced-a', true), line2: line('lf-forced-b', true), color: '#654321', overlay: true },
            ],
            tables: [{ id: `${id}:tb#0`, paneId: 'unrouted', position: 'top_right', columns: 1, rows: 1, frameWidth: 0, borderWidth: 0, cells: [[null]], merges: [], overlay: true }],
            inputs: [], inputValues: {},
        });
        handlers.onDone?.();
        return { stop: () => {}, update: () => {}, setVisibleRange: () => {}, notifyBars: () => {} };
    }
}

/** An engine that exposes a declaration-props schema and records what it receives. */
class PropsEngine extends MockEngine {
    executeProps: Array<Record<string, InputValue> | undefined> = [];
    updates: Array<{ inputs: Record<string, InputValue>; props?: Record<string, InputValue> }> = [];

    override prepare(_source: string, instanceId: string): Promise<PreparedScript> {
        return Promise.resolve({
            language: 'pine',
            inputs: [{ key: 'Length', title: 'Length', type: 'int', defval: 14 }],
            props: [
                { key: 'initial_capital', title: 'Initial capital', type: 'float', defval: 50000 },
                { key: 'pyramiding', title: 'Pyramiding', type: 'int', defval: 0 },
            ],
            meta: { title: 'Props', overlay: false },
            reactsToViewport: false,
            token: { instanceId, overlay: false },
        });
    }

    override execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession {
        const token = req.prepared.token as { instanceId: string };
        this.executeProps.push(req.props);
        const emit = (): void => {
            handlers.onModel({
                id: token.instanceId,
                title: 'Props',
                overlay: false,
                paneHint: 'new',
                series: [],
                fills: [],
                backgrounds: [],
                priceLines: [],
                inputs: req.prepared.inputs,
                inputValues: req.inputs ?? {},
            });
            handlers.onDone?.();
        };
        emit();
        return {
            stop: () => {},
            update: (inputs, props) => {
                this.updates.push({ inputs, ...(props ? { props } : {}) });
                emit();
            },
            setVisibleRange: () => {},
            notifyBars: () => {},
        };
    }
}

describe('EngineOrchestrator — declaration props', () => {
    it('merges schema defaults with add-time overrides and passes them to execute', async () => {
        const renderer = new FakeRenderer();
        const engine = new PropsEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const ind = chart.addIndicator('indicator("P")', { props: { initial_capital: 25000 } });
        await chart.ready();
        await flush();

        // Schema defaults fill the gaps; the add-time override wins on its key.
        expect(engine.executeProps[0]).toEqual({ initial_capital: 25000, pyramiding: 0 });
        // The handle exposes the props schema once prepared.
        expect(ind.props.map((p) => p.key)).toEqual(['initial_capital', 'pyramiding']);
        chart.destroy();
    });

    it('setProps re-runs the session with merged prop overrides', async () => {
        const renderer = new FakeRenderer();
        const engine = new PropsEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const ind = chart.addIndicator('indicator("P")');
        await chart.ready();
        await flush();

        ind.setProps({ pyramiding: 3 });
        expect(engine.updates).toHaveLength(1);
        expect(engine.updates[0]!.props).toEqual({ initial_capital: 50000, pyramiding: 3 });
        // Inputs travel alongside — the session re-runs with both bags current.
        expect(engine.updates[0]!.inputs).toEqual({ Length: 14 });

        // setProp (singular) merges on top of the previous overrides.
        ind.setProp('initial_capital', 10000);
        expect(engine.updates[1]!.props).toEqual({ initial_capital: 10000, pyramiding: 3 });
        chart.destroy();
    });

    it("routes a renderer 'prop' edit to the props bag and an input edit to inputs", async () => {
        const renderer = new FakeRenderer();
        const engine = new PropsEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        const ind = chart.addIndicator('indicator("P")');
        await chart.ready();
        await flush();

        renderer.fireInputChange({ indicatorId: ind.id, key: 'initial_capital', value: 75000, kind: 'prop' });
        expect(engine.updates[0]!.props).toEqual({ initial_capital: 75000, pyramiding: 0 });

        renderer.fireInputChange({ indicatorId: ind.id, key: 'Length', value: 21 });
        expect(engine.updates[1]!.inputs).toEqual({ Length: 21 });
        // An input edit re-runs through update(inputs) — prop overrides are not resent
        // but stay intact for the NEXT props-driven update.
        renderer.fireInputChange({ indicatorId: ind.id, key: 'pyramiding', value: 1, kind: 'prop' });
        expect(engine.updates[2]!.props).toEqual({ initial_capital: 75000, pyramiding: 1 });
        chart.destroy();
    });
});

describe('EngineOrchestrator — force_overlay routing', () => {
    it('stamps force_overlay items with the price pane while own items keep the study pane', async () => {
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [new ForcedOverlayEngine()], dataFeed: new MockDataFeed() });
        const ind = chart.addIndicator('//@version=5\nindicator("Study")\nplot(close)');
        await chart.ready();
        await flush();

        // The loading placeholder mounts first (empty series); the computed model remounts last.
        const mounted = renderer.mountedModels.filter((x) => x.id === ind.id);
        const m = mounted[mounted.length - 1]!;
        const studyPane = m.paneId!;
        expect(studyPane).not.toBe('price'); // the indicator itself still routes to its own pane

        expect(m.series.find((s) => s.title === 'own')?.paneId).toBe(studyPane);
        expect(m.series.find((s) => s.title === 'forced')?.paneId).toBe('price');
        expect(m.backgrounds[0]?.paneId).toBe('price');
        expect(m.tables?.[0]?.paneId).toBe('price');
        // Every drawing kind: the forced instance routes to price, the own one stays put.
        for (const kind of ['lines', 'boxes', 'labels', 'polylines', 'linefills'] as const) {
            const items = m[kind]!;
            expect(items.find((d) => d.id.endsWith(':own'))?.paneId).toBe(studyPane);
            expect(items.find((d) => d.id.endsWith(':forced'))?.paneId).toBe('price');
        }

        // The deterministic oracle signal: inspect() counts the flagged items.
        const summary = chart.inspect().indicators.find((s) => s.id === ind.id)!;
        // forced series + background + table + one of each drawing kind (line, box, label, polyline, linefill)
        expect(summary.forcedOverlay).toBe(8);
        chart.destroy();
    });
});

describe('native indicators — legend: false (host-owned chrome)', () => {
    const legendless: NativeIndicatorDescriptor = {
        ...testNativeDescriptor,
        type: 'test-native-legendless',
        title: 'Host markers',
        legend: false,
        create: () => new TestNativeIndicator(),
    };
    afterEach(() => unregisterNativeIndicator(legendless.type));

    async function makeChart(): Promise<{ chart: Vela; renderer: FakeRenderer }> {
        registerNativeIndicator(legendless);
        const renderer = new FakeRenderer();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer, engines: [], dataFeed: new MockDataFeed() });
        await chart.ready();
        await flush();
        return { chart, renderer };
    }

    it('paints its output but mounts with no legend row and no pane listing', async () => {
        const { chart, renderer } = await makeChart();
        const handle = chart.addNativeIndicator(legendless.type);
        await flush();
        const model = renderer.mountedModels.find((m) => m.id === handle.id);
        expect(model).toBeDefined();
        expect(model!.legend).toBe(false); // the renderer skips the legend row on this flag
        expect(model!.series).toHaveLength(1); // the output still reaches the scene
        expect(chart.panes.list().flatMap((p) => p.indicators.map((i) => i.id))).not.toContain(handle.id);
    });

    it('the host still controls it through its handle', async () => {
        const { chart, renderer } = await makeChart();
        const handle = chart.addNativeIndicator(legendless.type);
        await flush();
        handle.setVisible(false);
        await flush();
        expect(renderer.indicatorVisible.get(handle.id)).toBe(false);
        handle.remove();
        await flush();
        expect(renderer.removed).toContain(handle.id);
        expect(chart.inspect().indicators.some((s) => s.id === handle.id)).toBe(false);
    });

    it('an ordinary native keeps its legend row and pane listing', async () => {
        const { chart, renderer } = await makeChart();
        registerNativeIndicator(testNativeDescriptor);
        try {
            const handle = chart.addNativeIndicator(testNativeDescriptor.type);
            await flush();
            expect(renderer.mountedModels.find((m) => m.id === handle.id)!.legend).toBeUndefined();
            expect(chart.panes.list().flatMap((p) => p.indicators.map((i) => i.id))).toContain(handle.id);
        } finally {
            unregisterNativeIndicator(testNativeDescriptor.type);
        }
    });
});

describe('handle.replaceInputs', () => {
    function setup(engine = new MockEngine()) {
        const renderer = new FakeRenderer();
        const chart = new Vela({} as HTMLElement, { live: false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        return { chart, renderer, engine };
    }

    it('drops old and incoming typos even in a merging engine, keeping the handle, props, pane and style', async () => {
        class MergeEngine extends MockEngine {
            values: Record<string, InputValue> = {};
            override async prepare(source: string, id: string): Promise<PreparedScript> {
                const prepared = await super.prepare(source, id);
                prepared.inputs[0]!.title = 'Lookback';
                return prepared;
            }
            override execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession {
                this.values = { ...req.inputs };
                const session = super.execute(req, handlers);
                const update = session.update;
                session.update = (patch) => update(Object.assign(this.values, patch));
                return session;
            }
        }
        const engine = new MergeEngine();
        const prepare = vi.spyOn(engine, 'prepare');
        const { chart, renderer } = setup(engine);
        const handle = chart.addIndicator('// inputs: Length,Slow', { props: { precision: 3 } });
        await chart.ready();
        await flush();
        handle.setInputs({ Lenght: 40, Slow: 75 });
        handle.setInput('Length', 30);
        handle.setLegendValuesVisible(false);
        await flush();
        expect(engine.values).toEqual({ Length: 30, Slow: 75, Lenght: 40 });
        const before = renderer.mountedModels[renderer.mountedModels.length - 1]!;
        const changed = vi.fn();
        const runs = vi.fn();
        chart.on('indicator:inputs', changed);
        chart.on('script:run', runs);
        handle.replaceInputs({ Lookback: 20, typo: 42 });
        await flush();
        expect(handle.inputValues()).toEqual({ Length: 20, Slow: 14 });
        expect(engine.values).toEqual(handle.inputValues());
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(handle.propValues()).toEqual({ precision: 3 });
        expect(handle.legendValuesVisible).toBe(false);
        expect(chart.indicators()[0]).toBe(handle);
        expect(renderer.removed).toEqual([]);
        const after = renderer.mountedModels[renderer.mountedModels.length - 1]!;
        expect(after).toMatchObject({ id: before.id, paneId: before.paneId });
        expect(after.series[0]).toMatchObject({ id: before.series[0]!.id, style: { color: '#f00', width: 2 } });
        expect(changed).toHaveBeenCalledExactlyOnceWith({ id: handle.id });
        expect(runs).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: handle.id, cause: 'inputs' }));
        handle.replaceInputs({ Lookback: 9, Length: 0 });
        handle.setInput('Slow', 5);
        expect(handle.inputValues()).toEqual({ Length: 0, Slow: 5 });
        handle.replaceInputs({});
        expect(engine.values).toEqual({ Length: 14, Slow: 14 });
        chart.destroy();
    });

    it('uses the last pre-prepare replacement on the first run, ignoring saved and add-time inputs', async () => {
        const { chart, engine } = setup();
        chart.indicatorPresets.setDefault('script:pine:Mock', { inputs: { Length: 30 } });
        const handle = chart.addIndicator('// inputs: Length,Slow', { presetDefault: true, inputs: { Length: 60, old: 1 } });
        handle.replaceInputs({ Length: 42 });
        const desired = { Slow: 20, typo: 99 };
        handle.replaceInputs(desired);
        desired.Slow = 70;
        await chart.ready();
        await flush();
        expect(engine.runLengths[handle.id]).toEqual([14]);
        expect(handle.inputValues()).toEqual({ Length: 14, Slow: 20 });
        chart.destroy();
    });

    it('applies an early replacement if a source edit wins the first prepare', async () => {
        const { chart, engine } = setup();
        await chart.ready();
        const handle = chart.addIndicator('before', { inputs: { Length: 29 } });
        const changed = handle.updateCode('after');
        handle.replaceInputs({ Length: 9, typo: 5 });
        expect((await changed).ok).toBe(true);
        await flush();
        expect(engine.runLengths[handle.id]).toEqual([9]);
        expect(handle.inputValues()).toEqual({ Length: 9 });
        chart.destroy();
    });

    it('paints synchronous replacements in history:complete on both a market switch and an in-place trim', async () => {
        const { chart, engine, renderer } = setup();
        const handle = chart.addIndicator('script');
        await chart.ready();
        await flush();
        let length = 22;
        chart.on('history:complete', () => handle.replaceInputs({ Length: length }));
        await chart.setMarket({ symbol: 'BBB' });
        length = 11;
        await chart.setMarket({ bars: 20 });
        expect(engine.runLengths[handle.id]).toEqual([14, 22, 11]);
        expect(renderer.mountedModels[renderer.mountedModels.length - 1]!.inputValues).toEqual({ Length: 11 });
        chart.destroy();
    });

    it('a hidden script waits for show, and a removed handle cannot edit a new owner of the same id', async () => {
        const { chart, engine } = setup();
        const handle = chart.addIndicator('study', { id: 'my-study', inputs: { typo: true } });
        await chart.ready();
        await flush();
        handle.setVisible(false);
        handle.replaceInputs({ Length: 20 });
        expect(handle.visible).toBe(false);
        expect(handle.inputValues()).toEqual({ Length: 20 });
        expect(engine.runLengths[handle.id]).toEqual([14]);
        handle.setVisible(true);
        expect(engine.runLengths[handle.id]).toEqual([14, 20]);
        handle.remove();
        const next = chart.addIndicator('other', { id: handle.id });
        await flush();
        handle.replaceInputs({ Length: 50 });
        expect(next.inputValues()).toEqual({ Length: 14 });
        chart.destroy();
    });

    it('ignores callbacks from a retired session, even when replacing inside a synchronous ready handler', async () => {
        const { chart, engine, renderer } = setup();
        const execute = vi.spyOn(engine, 'execute');
        const handle = chart.addIndicator('script');
        handle.on('ready', () => handle.replaceInputs({ Length: 30 }));
        await chart.ready();
        await flush();
        expect(engine.runLengths[handle.id]).toEqual([14, 30]);
        const old = execute.mock.calls[0]![1];
        const failed = vi.fn();
        handle.on('error', failed);
        const before = renderer.mountedModels.length;
        old.onModel({ ...renderer.mountedModels[before - 1]!, series: [] });
        old.onError?.(new Error('stale'));
        expect(failed).not.toHaveBeenCalled();
        expect(renderer.mountedModels).toHaveLength(before);
        handle.setInput('Length', 45);
        expect(engine.runLengths[handle.id]).toEqual([14, 30, 45]);
        chart.destroy();
    });
});

// ── handle.updateCode — replace the script in place ────────────────────────────────

describe('handle.updateCode — the same indicator runs new code', () => {
    const OVERLAY = '//@version=5\nindicator("A", overlay=true)\nplot(close)';
    const OVERLAY_V2 = '//@version=5\nindicator("A", overlay=true)\nplot(open)';
    const STUDY = '//@version=5\nindicator("A")\nplot(close)';

    async function makeChart(opts: { live?: boolean } = {}) {
        const renderer = new FakeRenderer();
        const engine = new MockEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: opts.live ?? false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        await chart.ready();
        await flush();
        return { chart, renderer, engine };
    }

    it('keeps the id, handle and legend row: the new source re-runs and remounts idempotently', async () => {
        const { chart, renderer, engine } = await makeChart();
        const causes: string[] = [];
        chart.on('script:run', (run) => causes.push(run.cause));
        const ind = chart.addIndicator(OVERLAY);
        await flush();
        const mountsBefore = renderer.mountedModels.filter((m) => m.id === ind.id).length;
        const runsBefore = engine.runCount[ind.id] ?? 0;

        ind.updateCode(OVERLAY_V2);
        await flush();

        expect(ind.source).toBe(OVERLAY_V2); // the handle reports what runs now
        expect(engine.runCount[ind.id]).toBe(runsBefore + 1); // one fresh execution of the new source
        expect(renderer.mountedModels.filter((m) => m.id === ind.id).length).toBe(mountsBefore + 1); // remount, same id
        expect(renderer.removed).not.toContain(ind.id); // never torn down — the row and the handle survive
        expect(chart.indicators().map((h) => h.id)).toEqual([ind.id]); // no second instance appeared
        expect(causes[causes.length - 1]).toBe('code'); // the run says why it happened
    });

    it('stops the previous live session and streams the new script under the same id', async () => {
        const { renderer, engine, chart } = await makeChart({ live: true });
        const ind = chart.addIndicator(OVERLAY);
        await flush();
        engine.emitStream(ind.id);
        await flush();
        expect(engine.streamStarts[ind.id]).toBe(1);

        ind.updateCode(OVERLAY_V2);
        await flush();
        expect(engine.streamStops[ind.id]).toBe(1); // the old stream is stopped…
        expect(engine.streamStarts[ind.id]).toBe(2); // …and a new one opened for the new code
        const mountsBefore = renderer.mountedModels.filter((m) => m.id === ind.id).length;
        engine.emitStream(ind.id);
        await flush();
        expect(renderer.mountedModels.filter((m) => m.id === ind.id).length).toBe(mountsBefore + 1); // its first model remounts
    });

    it('a source that fails to compile leaves the running script untouched and reports through error', async () => {
        const { engine, chart } = await makeChart({ live: true });
        const ind = chart.addIndicator(OVERLAY);
        await flush();
        engine.emitStream(ind.id);
        await flush();
        const errors: string[] = [];
        ind.on('error', ({ error }) => errors.push(error.message));
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            ind.updateCode(OVERLAY_V2 + '\n// broken');
            await flush();
        } finally {
            errorSpy.mockRestore();
        }
        expect(errors).toEqual(['mock: syntax error']);
        expect(ind.source).toBe(OVERLAY); // still the working code
        expect(engine.streamStops[ind.id] ?? 0).toBe(0); // the working session was never stopped
        expect(engine.streamStarts[ind.id]).toBe(1);
        expect(chart.indicators()).toHaveLength(1);
    });

    it('keeps input values the new script still declares, drops the rest, seeds new ones with their defaults', async () => {
        const { chart } = await makeChart();
        const ind = chart.addIndicator(OVERLAY);
        await flush();
        ind.setInput('Length', 50);
        await flush();

        ind.updateCode(OVERLAY_V2 + '\n// inputs: Length,Speed');
        await flush();
        expect(ind.inputs.map((i) => i.key)).toEqual(['Length', 'Speed']); // the schema follows the code
        expect(ind.inputValues()).toEqual({ Length: 50, Speed: 14 }); // kept where declared, default where new

        ind.updateCode(OVERLAY_V2 + '\n// inputs: Speed');
        await flush();
        expect(ind.inputValues()).toEqual({ Speed: 14 }); // a dropped input leaves no stale value behind
    });

    it('re-routes the pane when the new script flips overlay, and drops the pane it leaves empty', async () => {
        const { chart, renderer } = await makeChart();
        const ind = chart.addIndicator(STUDY);
        await flush();
        const studyPane = renderer.mountedModels.filter((m) => m.id === ind.id).pop()!.paneId!;
        expect(studyPane).not.toBe('price');

        ind.updateCode(OVERLAY);
        await flush();
        expect(renderer.mountedModels.filter((m) => m.id === ind.id).pop()!.paneId).toBe('price');
        expect(renderer.removedPanes).toContain(studyPane); // its old pane had nothing else in it
        expect(chart.panes.list().map((p) => p.id)).not.toContain(studyPane);

        ind.updateCode(STUDY);
        await flush();
        expect(renderer.mountedModels.filter((m) => m.id === ind.id).pop()!.paneId).toBe(studyPane); // back on its own pane
    });

    it('while hidden it stays suspended; showing runs the NEW source', async () => {
        const { chart, engine } = await makeChart();
        const ind = chart.addIndicator(OVERLAY);
        await flush();
        ind.setVisible(false);
        const runsBefore = engine.runCount[ind.id] ?? 0;

        ind.updateCode(OVERLAY_V2);
        await flush();
        expect(ind.source).toBe(OVERLAY_V2); // prepared and adopted…
        expect(engine.runCount[ind.id] ?? 0).toBe(runsBefore); // …but a hidden indicator computes nothing

        ind.setVisible(true);
        await flush();
        expect(engine.runCount[ind.id]).toBe(runsBefore + 1);
    });

    it('is a no-op for the same source and for a native indicator', async () => {
        const { chart, engine } = await makeChart();
        const ind = chart.addIndicator(OVERLAY);
        await flush();
        const runsBefore = engine.runCount[ind.id]!;
        ind.updateCode(OVERLAY);
        await flush();
        expect(engine.runCount[ind.id]).toBe(runsBefore);

        registerNativeIndicator(testNativeDescriptor);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const native = chart.addNativeIndicator(testNativeDescriptor.type);
            await flush();
            native.updateCode(OVERLAY);
            await flush();
            expect(native.source).toBeUndefined();
            expect(warn).toHaveBeenCalledWith(expect.stringContaining('native indicator has no script'));
        } finally {
            warn.mockRestore();
            unregisterNativeIndicator(testNativeDescriptor.type);
        }
    });

    it('two quick edits: only the LATEST source lands', async () => {
        const { chart, engine } = await makeChart();
        const ind = chart.addIndicator(OVERLAY);
        await flush();
        const runsBefore = engine.runCount[ind.id]!;
        ind.updateCode(OVERLAY_V2 + '\n// inputs: A');
        ind.updateCode(OVERLAY_V2 + '\n// inputs: B');
        await flush();
        expect(ind.source).toBe(OVERLAY_V2 + '\n// inputs: B');
        expect(ind.inputs.map((i) => i.key)).toEqual(['B']);
        expect(engine.runCount[ind.id]).toBe(runsBefore + 1); // the superseded edit never executed
    });
});

describe('handle.updateCode — the outcome, rollback and declared defaults', () => {
    const V1 = '//@version=5\nindicator("A", overlay=true)\nplot(close)';
    const V2 = '//@version=5\nindicator("A", overlay=true)\nplot(open)';

    async function makeChart(opts: { live?: boolean } = {}) {
        const renderer = new FakeRenderer();
        const engine = new MockEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: opts.live ?? false, volume: false }, { renderer, engines: [engine], dataFeed: new MockDataFeed() });
        await chart.ready();
        await flush();
        return { chart, renderer, engine };
    }

    /** Run `fn` with console.error silenced — failures log by design. */
    async function quietly<T>(fn: () => Promise<T>): Promise<T> {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            return await fn();
        } finally {
            spy.mockRestore();
        }
    }

    it('resolves ok once the new code has run, and an unchanged source resolves at once', async () => {
        const { chart, engine } = await makeChart();
        const ind = chart.addIndicator(V1);
        await flush();
        const runsBefore = engine.runCount[ind.id]!;
        await expect(ind.updateCode(V2)).resolves.toEqual({ ok: true, error: null });
        expect(engine.runCount[ind.id]).toBe(runsBefore + 1);
        await expect(ind.updateCode(V2)).resolves.toEqual({ ok: true, error: null });
        expect(engine.runCount[ind.id]).toBe(runsBefore + 1);
    });

    it('an edited input survives; one still on its old default takes the NEW default — computed once', async () => {
        const { chart, engine } = await makeChart();
        const ind = chart.addIndicator(V1 + '\n// inputs: Length,Speed');
        await flush();
        ind.setInput('Speed', 21); // the user's edit
        await flush();
        const runsBefore = engine.runLengths[ind.id]!.length;

        const result = await ind.updateCode(V2 + '\n// inputs: Length,Speed\n// default: 20');
        expect(result.ok).toBe(true);
        expect(ind.inputValues()).toEqual({ Length: 20, Speed: 21 });
        // Exactly one run of the new code, already with its final values — never a pass
        // with the old default first.
        expect(engine.runLengths[ind.id]!.slice(runsBefore)).toEqual([20]);
    });

    it('a runtime failure on trial puts the previous code back with its values — no second instance', async () => {
        const { chart, renderer, engine } = await makeChart();
        const ind = chart.addIndicator(V1);
        await flush();
        ind.setInput('Length', 21);
        await flush();
        const errors: string[] = [];
        ind.on('error', ({ error }) => errors.push(error.message));
        const runsBefore = engine.runCount[ind.id]!;

        const result = await quietly(() => ind.updateCode(V2 + '\n// default: 20\n// runtime-broken'));
        await flush();
        expect(result.ok).toBe(false);
        expect(result.error?.message).toBe('mock: runtime error');
        expect(errors).toEqual(['mock: runtime error']);
        expect(ind.source).toBe(V1); // the working code is back…
        expect(ind.inputValues()).toEqual({ Length: 21 }); // …with the user's values
        expect(ind.inputs.map((i) => i.defval)).toEqual([14]); // …and its own schema
        expect(engine.runCount[ind.id]).toBe(runsBefore + 1); // and it runs again
        expect(engine.runLengths[ind.id]!.slice(-1)).toEqual([21]);
        expect(chart.indicators().map((h) => h.id)).toEqual([ind.id]);
        expect(renderer.removed).not.toContain(ind.id);
    });

    it('an asynchronous runtime failure on a live chart restarts the previous stream', async () => {
        const { chart, engine } = await makeChart({ live: true });
        const ind = chart.addIndicator(V1);
        await flush();
        engine.emitStream(ind.id);
        await flush();

        const result = await quietly(() => ind.updateCode(V2 + '\n// runtime-broken-async'));
        expect(result.ok).toBe(false);
        expect(ind.source).toBe(V1);
        expect(engine.streamStops[ind.id]).toBe(1); // the original stream stopped for the trial…
        expect(engine.streamStarts[ind.id]).toBe(2); // …and was opened again afterwards
        engine.emitStream(ind.id);
        await flush();
        expect(chart.indicators()).toHaveLength(1);
    });

    it('a compile failure resolves ok: false and never touches the running script', async () => {
        const { chart, engine } = await makeChart({ live: true });
        const ind = chart.addIndicator(V1);
        await flush();
        engine.emitStream(ind.id);
        await flush();
        const result = await quietly(() => ind.updateCode(V2 + '\n// broken'));
        expect(result).toEqual({ ok: false, error: expect.objectContaining({ message: 'mock: syntax error' }) });
        expect(engine.streamStops[ind.id] ?? 0).toBe(0);
        expect(ind.source).toBe(V1);
    });

    it('a hidden indicator resolves after the compile check, without computing', async () => {
        const { chart, engine } = await makeChart();
        const ind = chart.addIndicator(V1);
        await flush();
        ind.setVisible(false);
        const runsBefore = engine.runCount[ind.id]!;
        await expect(ind.updateCode(V2)).resolves.toEqual({ ok: true, error: null });
        expect(ind.source).toBe(V2);
        expect(engine.runCount[ind.id]).toBe(runsBefore);
        // …and a hidden update that does not compile still says so.
        const failed = await quietly(() => ind.updateCode(V2 + '\n// broken'));
        expect(failed.ok).toBe(false);
        expect(ind.source).toBe(V2);
    });

    it('hiding or removing mid-trial settles the pending update', async () => {
        const { chart, engine } = await makeChart({ live: true });
        const a = chart.addIndicator(V1);
        const b = chart.addIndicator(V1);
        await flush();
        engine.emitStream(a.id);
        engine.emitStream(b.id);
        await flush();

        const hidden = a.updateCode(V2); // live: on trial until the stream emits
        const removed = b.updateCode(V2);
        await flush();
        a.setVisible(false);
        b.remove();
        await expect(hidden).resolves.toEqual({ ok: true, error: null });
        expect((await removed).ok).toBe(false);
    });

    it('two quick edits settle together, with the outcome of the latest', async () => {
        const { chart } = await makeChart();
        const ind = chart.addIndicator(V1);
        await flush();
        const first = ind.updateCode(V2 + '\n// inputs: A');
        const second = ind.updateCode(V2 + '\n// inputs: B');
        await expect(Promise.all([first, second])).resolves.toEqual([
            { ok: true, error: null },
            { ok: true, error: null },
        ]);
        expect(ind.inputs.map((i) => i.key)).toEqual(['B']);
    });

    it('a native indicator resolves ok: false', async () => {
        const { chart } = await makeChart();
        registerNativeIndicator(testNativeDescriptor);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const native = chart.addNativeIndicator(testNativeDescriptor.type);
            await flush();
            expect((await native.updateCode(V1)).ok).toBe(false);
        } finally {
            warn.mockRestore();
            unregisterNativeIndicator(testNativeDescriptor.type);
        }
    });
});

describe('saved indicator defaults (chart.indicatorPresets)', () => {
    const SRC = '//@version=5\nindicator("Mock")\nplot(close)';

    it('a new script copy added with presetDefault runs once, already on the saved default', async () => {
        const engine = new MockEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer: new FakeRenderer(), engines: [engine], dataFeed: new MockDataFeed() });
        chart.indicatorPresets.setDefault('script:pine:Mock', { inputs: { Length: 30 } });
        const ind = chart.addIndicator(SRC, { presetDefault: true });
        await chart.ready();
        await flush();
        expect(ind.inputValues().Length).toBe(30);
        expect(engine.runLengths[ind.id]).toEqual([30]);
        expect(chart.indicatorPresets.keyOf(ind)).toBe('script:pine:Mock');
        chart.destroy();
    });

    it('a script put back without presetDefault keeps its own values, not the saved default', async () => {
        const engine = new MockEngine();
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer: new FakeRenderer(), engines: [engine], dataFeed: new MockDataFeed() });
        chart.indicatorPresets.setDefault('script:pine:Mock', { inputs: { Length: 30 } });
        const restored = chart.addIndicator(SRC);
        const explicit = chart.addIndicator(SRC, { presetDefault: true, inputs: { Length: 7 } });
        await chart.ready();
        await flush();
        expect(restored.inputValues().Length).toBe(14);
        // An explicit input beats the saved default.
        expect(explicit.inputValues().Length).toBe(7);
        chart.destroy();
    });

    it('a new native copy takes the saved default; a saved value of the wrong kind is skipped', async () => {
        const multi: NativeIndicatorDescriptor = { ...testNativeDescriptor, type: 'test-native-multi', multiInstance: true };
        registerNativeIndicator(multi);
        try {
            const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer: new FakeRenderer(), engines: [], dataFeed: new MockDataFeed() });
            chart.indicatorPresets.setDefault('native:test-native-multi', { inputs: { len: 9 } });
            expect(chart.addNativeIndicator('test-native-multi', { presetDefault: true }).inputValues().len).toBe(9);
            expect(chart.addNativeIndicator('test-native-multi').inputValues().len).toBe(5);
            chart.indicatorPresets.setDefault('native:test-native-multi', { inputs: { len: 'nine' } });
            expect(chart.addNativeIndicator('test-native-multi', { presetDefault: true }).inputValues().len).toBe(5);
            chart.destroy();
        } finally {
            unregisterNativeIndicator(multi.type);
        }
    });

    it('every change to the saved settings is announced with the indicator key', () => {
        const chart = new Vela({} as unknown as HTMLElement, { live: false, volume: false }, { renderer: new FakeRenderer(), engines: [], dataFeed: new MockDataFeed() });
        const keys: string[] = [];
        chart.on('indicator:presets', ({ key }) => keys.push(key));
        chart.indicatorPresets.saveTemplate('native:sma', 'Fast', { inputs: { length: 9 } });
        chart.indicatorPresets.setDefault('native:sma', { inputs: { length: 9 } });
        chart.indicatorPresets.setDefault('native:sma', { inputs: { length: 9 } }); // unchanged: silent
        chart.indicatorPresets.removeTemplate('native:sma', 'fast');
        expect(keys).toEqual(['native:sma', 'native:sma', 'native:sma']);
        chart.destroy();
    });
});
