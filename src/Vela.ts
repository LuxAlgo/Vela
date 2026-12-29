import type { IChartRenderer, VisibleRange } from './core/ports/IChartRenderer';
import type { ScriptingEngine } from './core/ports/ScriptingEngine';
import type { MarketDataFeed, SymbolFacts } from './core/ports/MarketDataFeed';
import type { VisibleRangePreset } from './core/visible-range';
import type { VelaOptions, VelaTheme, MarketSwitch, MarketSnapshot, AddIndicatorOptions } from './core/options';
import { resolveAnimations } from './core/options';
import type { InputValue } from './core/model/inputs';
import type { IndicatorHandle } from './core/IndicatorHandle';
import type { EngineContextSnapshot } from './core/ports/ScriptingEngine';
import type { NativeIndicatorInfo } from './core/native-indicators';
import type { VelaEventMap } from './core/events/types';
import type { ScriptRun, ScriptRunResult } from './core/script-run';
import { EngineOrchestrator, type ResolvedConfig } from './core/engine/EngineOrchestrator';
import type { SceneInspection } from './core/engine/inspect';
import { resolveTheme } from './core/theme';
import { RendererControl } from './core/RendererControl';
import { rendererDefaults } from './core/renderer-defaults';
import { PanesControl } from './core/PanesControl';
import { DataControl } from './core/DataControl';
import { DrawingsControl } from './core/DrawingsControl';
import { MarksControl } from './core/MarksControl';
import { IndicatorPresetsControl } from './core/IndicatorPresetsControl';
import { ReplayControl } from './core/ReplayControl';
import { NativeRenderer } from './renderers/native/NativeRenderer';
import { MultiProviderFeed } from './data/MultiProviderFeed';
import { registerBuiltinChartTypes } from './chart-types/builtins';
import { registerVolume } from './core/native-indicators/volume';
import { registerVpvr } from './core/native-indicators/vpvr';
import { registerClassicIndicators } from './core/native-indicators/classics';
import { registerCompare } from './core/native-indicators/compare';
import { LocaleState, pickLocalization } from './core/i18n/translator';
import type { LocalizationOptions, Translator } from './core/i18n/types';
import type { OHLCV } from './core/model/ohlcv';

const asError = (err: unknown): Error => (err instanceof Error ? err : new Error(String(err)));

/** Outcome of {@link Vela.runIndicator}: success carries the live handle, failure the error. */
export interface RunIndicatorResult {
    ok: boolean;
    /** The mounted indicator on success; null on failure (it was removed again). */
    handle: IndicatorHandle | null;
    /** The compile/runtime error on failure; null on success. */
    error: Error | null;
    /** Post-mortem context snapshot on failure, when the engine had produced one (else null). */
    context: EngineContextSnapshot | null;
}

/** Optional dependency overrides — inject a different renderer, engines, or data feed (tests, swaps). */
export interface VelaDeps {
    renderer?: IChartRenderer;
    /** Scripting engines to register at construction (bulk form of `registerEngine`); default none. */
    engines?: ScriptingEngine[];
    /** Market-data source; default `new MultiProviderFeed()` (a provider registry; offline `data` needs no provider).
     *  A custom feed injected here is used bare — `chart.data` registration is then a no-op. */
    dataFeed?: MarketDataFeed;
}

/**
 * The public, imperative chart. Composition root: wires the built-in native
 * renderer (the default) + provider data feed and delegates orchestration.
 * Optional renderers (e.g. lightweight-charts) are passed in as a class via
 * `options.renderer` and instantiated here, so this module imports only the
 * built-in native renderer. Scripting engines are opt-in — register one with
 * `registerEngine` (no engine ⇒ candles only).
 */
export class Vela {
    private readonly orchestrator: EngineOrchestrator;
    private readonly rendererControl: RendererControl;
    private readonly panesControl: PanesControl;
    private readonly dataControl: DataControl;
    private readonly drawingsControl: DrawingsControl;
    private readonly marksControl: MarksControl;
    private readonly presetsControl: IndicatorPresetsControl;
    private readonly replayControl: ReplayControl;
    private readonly localeState: LocaleState;
    private readonly rendererPort: IChartRenderer;

    constructor(container: HTMLElement | string, options: VelaOptions = {}, deps: VelaDeps = {}) {
        registerBuiltinChartTypes(); // built-in chart types through the public SDK registry (idempotent)
        registerVolume(); // register the built-in native indicators (idempotent)
        registerVpvr();
        registerClassicIndicators();
        registerCompare();
        const element = resolveElement(container);
        // Before the renderer mounts, so its first measurement already sees the height.
        if (options.height !== undefined) element.style.height = typeof options.height === 'number' ? `${options.height}px` : options.height;
        const theme = resolveTheme(options.theme);
        const display = {
            currentPriceLine: options.currentPriceLine ?? true,
            logScale: options.logScale ?? false,
            nativeBackend: options.nativeBackend ?? 'auto',
            ...resolveAnimations(options.animations),
            glow: options.glow ?? 0,
            upColor: options.upColor ?? theme.upColor,
            downColor: options.downColor ?? theme.downColor,
            priceStyle: options.priceStyle ?? 'candles',
            priceAxisTicks: options.priceAxis?.ticks ?? null,
            freePan: options.freePan ?? false,
            maxDevicePixelRatio: options.maxDevicePixelRatio ?? null,
            webglAntialias: options.webglAntialias ?? false,
        };
        const RendererClass = options.renderer ?? NativeRenderer;
        if (typeof RendererClass !== 'function') {
            throw new Error(
                "[vela] options.renderer must be a renderer class, e.g. import { LwcRenderer } from " +
                    "'vela/renderers/lwc'. The 'lwc'/'native' string options were removed.",
            );
        }
        const renderer = deps.renderer ?? new RendererClass(display);
        this.rendererPort = renderer;
        this.localeState = new LocaleState(pickLocalization(options));
        const engines = deps.engines ?? [];
        // Default: a multi-provider registry feed (caches closed bars internally). No
        // provider is bundled — register one with `chart.data.registerProvider(...)`;
        // until then a symbol-backed chart parks its initial load. Inject
        // `deps.dataFeed` to source candles from your own feed (used bare, no registry).
        const feed = deps.dataFeed ?? new MultiProviderFeed();
        const config: ResolvedConfig = {
            market: {
                symbol: options.symbol,
                timeframe: options.timeframe,
                bars: options.bars,
                session: options.session,
                history: options.history,
                visibleRange: options.visibleRange,
                data: options.data,
            },
            live: options.live ?? false,
            theme,
            defaultLanguage: options.defaultLanguage ?? engines[0]?.language ?? 'pine',
            drawings: options.drawings,
            volume: options.volume ?? true, // the volume indicator is on by default
        };
        this.rendererControl = new RendererControl(renderer);
        // The settings-dialog visibility policy is instance state, not chart config —
        // it must never ride `getConfig()`/`applyConfig()` into exported templates.
        if (options.settings) this.rendererControl.setSettingsVisibility(options.settings);
        this.dataControl = new DataControl(feed);
        this.orchestrator = new EngineOrchestrator(element, renderer, feed, engines, config, this.dataControl);
        // Plugin-contributed renderer defaults (`registerRendererDefaults`), applied once the
        // orchestrator has mounted the renderer and before the first paint. Defaults only:
        // an explicit `renderer.set(...)` or a restored config afterwards still wins.
        const defaults = rendererDefaults();
        if (Object.keys(defaults).length > 0) this.rendererControl.set(defaults);
        this.panesControl = new PanesControl(this.orchestrator);
        this.drawingsControl = new DrawingsControl(this.orchestrator.drawings);
        this.marksControl = new MarksControl(this.orchestrator.marks);
        this.presetsControl = new IndicatorPresetsControl(
            this.orchestrator.presets,
            (id) => this.orchestrator.presetKeyOf(id),
            (id) => this.orchestrator.listIndicators().find((h) => h.id === id),
        );
        renderer.setIndicatorPresets?.(this.presetsControl);
        this.replayControl = new ReplayControl(this.orchestrator);
        this.orchestrator.setTranslator(this.localeState);
        this.pushLocalization();
    }

    /**
     * The chart's translator: its resolved locale and direction, `t()` for messages, and
     * `format` for numbers and dates in the chart's locale. The same object for the
     * chart's lifetime; it reads the new settings after {@link setLocale}.
     */
    get i18n(): Translator {
        return this.localeState;
    }

    /**
     * Change the chart's language, direction or formatting at runtime — a locale tag
     * (`chart.setLocale('de')`) or any {@link LocalizationOptions} fields. Fields you pass
     * replace their current value (an explicit `undefined` restores the default); the
     * others are kept. The chart re-renders its text, axes and readouts in place (no
     * indicator re-run) and emits `locale:changed`. Register the locale's pack
     * (`registerLocale`) first for translated text.
     */
    setLocale(next: string | LocalizationOptions): this {
        this.localeState.update(typeof next === 'string' ? { locale: next } : pickLocalization(next));
        this.orchestrator.relocalize();
        this.pushLocalization();
        this.orchestrator.events.emit('locale:changed', { locale: this.localeState.locale, direction: this.localeState.direction });
        return this;
    }

    /** Hand the renderer the translator and the root attributes the host asked for: `lang`
     *  once a locale is set, `dir` once a direction is (unset, the host page decides). */
    private pushLocalization(): void {
        const s = this.localeState;
        this.rendererPort.setLocalization?.(s, { lang: s.localeExplicit ? s.locale : null, dir: s.directionExplicit ? s.direction : null });
    }

    /**
     * Register a scripting engine so `addIndicator({ language })` can run that
     * language. Vela ships NO engine — install the one you need (Pine Script:
     * `@luxalgo/vela-pinets`) and register it, e.g.
     * `chart.registerEngine('pine', new PineEngine())`; without one the chart
     * displays candles, drawings and native indicators only. Re-registering a
     * language replaces it.
     */
    registerEngine(language: string, engine: ScriptingEngine): this {
        this.orchestrator.registerEngine(language, engine);
        return this;
    }

    /** Run an indicator script on the chart's market data and render it. */
    addIndicator(source: string, options?: AddIndicatorOptions): IndicatorHandle {
        return this.orchestrator.addIndicator(source, options);
    }

    /**
     * Add a built-in NATIVE indicator (core-computed, no scripting engine) by registered `type` —
     * e.g. `'vpvr'` or `'sma'`. It becomes a first-class indicator (legend row, settings, hide,
     * remove, events). Layer-backed types (`'volume'`, `'vpvr'`) are single-instance — a second
     * call returns the existing handle; the classic studies allow several instances, so each call
     * adds one more. Returns a fail-soft handle for an unregistered type. Native renderer only.
     * `presetDefault` starts a NEW copy from the user's saved default (`indicatorPresets`),
     * under any explicit `inputs`.
     */
    addNativeIndicator(type: string, options?: { inputs?: Record<string, InputValue>; presetDefault?: boolean }): IndicatorHandle {
        return this.orchestrator.addNativeIndicator(type, options);
    }

    /**
     * The catalog of built-in native indicators with their live state on this chart — each entry's
     * `type`, `title`, whether it `supported`s the current symbol, whether it's already `present`,
     * and whether it allows several instances (`multiInstance`; otherwise a second
     * `addNativeIndicator` is a no-op). Lets a host "add indicator" UI list them, gate unsupported
     * ones, and de-duplicate the single-instance ones. Async because support may probe the
     * provider (a type may need data the symbol lacks).
     */
    availableNativeIndicators(): Promise<NativeIndicatorInfo[]> {
        return this.orchestrator.availableNativeIndicators();
    }

    /**
     * The native-indicator types PRESENT on the chart right now, one entry per instance (a
     * multi-instance type repeats) — the synchronous slice of
     * {@link availableNativeIndicators} (only support probing is async; presence never is).
     * Persistence snapshots read this: an unload-time flush must see an add/remove that
     * happened microseconds ago, which an async catalog mirror cannot guarantee.
     */
    presentNativeIndicators(): string[] {
        return this.orchestrator.presentNativeIndicators();
    }

    /**
     * The native-indicator types the chart is about to add on its own and has not yet: the
     * volume indicator while the first market's symbol facts, which decide it, are still in
     * flight after the first candles (a source can state that a symbol has no volume). Empty
     * otherwise. Persistence snapshots report these beside {@link presentNativeIndicators},
     * so a save in that moment is not read back as the user removing the indicator.
     */
    pendingNativeIndicators(): string[] {
        return this.orchestrator.pendingNativeIndicators();
    }

    /**
     * The facts the chart applies about its symbol, from its data source's `SymbolInfo`:
     * `ohlc: false` for one value per bar, `volume: false` for no volume, and `mintick`
     * for price precision. Returns `null` while info is unknown, or `{}` when the info
     * has no display facts. Changes fire `symbol:facts`.
     */
    symbolFacts(): SymbolFacts | null {
        return this.orchestrator.symbolFacts();
    }

    /** Live handles of every indicator currently on the chart (script + native) — drive
     *  host panels (object trees, indicator lists) with per-id visibility/removal. */
    indicators(): IndicatorHandle[] {
        return this.orchestrator.listIndicators();
    }

    /**
     * Execute an indicator script and INJECT it only if the run succeeds — the seam for
     * host editors and consoles. Resolves `{ ok: true, handle }` after the first
     * successful evaluation, or `{ ok: false, error }` after a compile/runtime failure —
     * in which case the failed indicator is removed again (no dead legend row).
     * Never rejects.
     */
    /**
     * Execute a script and resolve its FIRST computed run — the data-out door for host
     * editors, consoles and dashboards. The script is injected only if it runs (a failure
     * removes it again, leaving no dead legend row), and the result carries the run itself
     * plus the controls for what it put on the chart: `onUpdate` to follow later runs,
     * `remove` to take it off. Never rejects.
     *
     * `runScript` is `runIndicator` with the run as its payload rather than a handle to go
     * fetch from — the same relationship `script:run` has to `context:changed`.
     */
    runScript(source: string, options?: AddIndicatorOptions): Promise<ScriptRunResult> {
        let handle: IndicatorHandle;
        try {
            handle = this.addIndicator(source, options);
        } catch (err) {
            // A rejected `options.id` (already live) — the "never rejects" contract turns
            // it into a structured failure, and nothing was mounted to remove.
            return Promise.resolve({ ok: false, run: null, error: asError(err), onUpdate: () => () => undefined, remove: () => undefined });
        }
        const updates = new Set<(run: ScriptRun) => void>();
        const drop = (): void => {
            try {
                handle.remove();
            } catch {
                /* already torn down */
            }
        };
        return new Promise<ScriptRunResult>((resolve) => {
            let settled = false;
            // Resolving on the RUN, not on `ready`: the handle is announced while the model
            // mounts, whereas the run is assembled a turn later (its execution-context pull
            // may cross a worker). Waiting for the run is what makes `result.run` non-null.
            // The subscription outlives the resolution — it feeds `onUpdate` too.
            const offRun = this.on('script:run', (run) => {
                if (run.id !== handle.id) return;
                if (settled) {
                    for (const handler of updates) handler(run);
                    return;
                }
                settled = true;
                offError();
                resolve({
                    ok: true,
                    run,
                    error: null,
                    onUpdate: (handler) => {
                        updates.add(handler);
                        return () => updates.delete(handler);
                    },
                    remove: () => {
                        offRun();
                        updates.clear();
                        drop();
                    },
                });
            });
            const offError = handle.on('error', ({ error }) => {
                if (settled) return;
                settled = true;
                offRun();
                offError();
                drop(); // a failed script leaves no dead legend row
                resolve({ ok: false, run: null, error, onUpdate: () => () => undefined, remove: () => undefined });
            });
        });
    }

    runIndicator(source: string, options?: AddIndicatorOptions): Promise<RunIndicatorResult> {
        let handle: IndicatorHandle;
        try {
            handle = this.addIndicator(source, options);
        } catch (err) {
            return Promise.resolve({ ok: false, handle: null, error: asError(err), context: null });
        }
        return new Promise((resolve) => {
            const offReady = handle.on('ready', () => {
                offReady();
                offError();
                resolve({ ok: true, handle, error: null, context: null });
            });
            const offError = handle.on('error', ({ error }) => {
                offReady();
                offError();
                void handle
                    .context()
                    .catch(() => null)
                    .then((context) => {
                        try {
                            handle.remove();
                        } catch {
                            /* already torn down */
                        }
                        resolve({ ok: false, handle: null, error, context });
                    });
            });
        });
    }

    /**
     * Switch the chart's market IN PLACE — symbol, provider, timeframe, depth, or offline
     * data — WITHOUT destroying the chart: indicators re-execute over the new bars, native
     * indicators restart, and panes, user drawings, renderer config and event
     * subscriptions all survive. Resolves once the new market's history is painted (a
     * deep backfill continues behind it — await {@link historyComplete}); a call
     * superseded by a newer `setMarket` resolves silently. Emits `market:changed`
     * (with the previous identity) when the market identity changed.
     */
    setMarket(next: MarketSwitch): Promise<void> {
        return this.orchestrator.setMarket(next);
    }

    /** The current market identity — the read counterpart of {@link setMarket}. A snapshot
     *  of the REQUESTED market: it reflects an in-flight switch immediately (before the
     *  new bars land). Listen to `market:changed` for committed identity changes. */
    get market(): MarketSnapshot {
        return this.orchestrator.marketSnapshot();
    }

    /**
     * Read a defensive copy of the chart's canonical provider-neutral OHLCV bars.
     * Pass `limit` to retain only the newest bars. This is a read-only data surface;
     * mutating the returned bars does not change the chart.
     */
    bars(limit?: number): OHLCV[] {
        return this.orchestrator.chartBars(limit);
    }

    /** Resolves once the chart is painted and interactive. For a symbol-backed chart this
     *  awaits a provider being registered that resolves the symbol (the parked load). On a
     *  ranged feed the first paint is a small recent head (~200 bars) and the rest of the
     *  history keeps backfilling BEHIND this — await {@link historyComplete} for the full
     *  depth. Distinct from `chart.data.ready()`, which awaits only the provider symbol
     *  indexes. */
    ready(): Promise<void> {
        return this.orchestrator.ready();
    }

    /** Resolves once the FULL requested history has loaded (immediately for small/offline
     *  charts; after the backward backfill for deep ones — see the `history:progress` /
     *  `history:complete` events). Never rejects: on destroy or a failed backfill it
     *  resolves with whatever depth loaded. */
    historyComplete(): Promise<void> {
        return this.orchestrator.historyComplete();
    }

    /**
     * A renderer-agnostic snapshot of the graphic elements the core has generated
     * (series, fills, drawings, tables, …) — a deterministic check that a feature was
     * produced, independent of which renderer drew it.
     */
    inspect(): SceneInspection {
        return this.orchestrator.inspect();
    }

    /**
     * The active renderer's control surface. Set/read render features at runtime —
     * common ones (candle colors, `logScale`, `currentPriceLine`) and renderer-specific
     * ones (native `glow`) — with **no indicator re-run**. Unsupported keys warn and no-op:
     * `chart.renderer.set('glow', 0.6)`, `chart.renderer.set({ logScale: true })`.
     */
    get renderer(): RendererControl {
        return this.rendererControl;
    }

    /**
     * The chart's pane control surface. List panes with the indicators each holds and
     * move/merge/reorder/collapse/maximize them: `chart.panes.list()`,
     * `chart.panes.moveIndicator(id, { newPane: true })`, `chart.panes.collapse(id)`.
     * On a renderer without pane management the mutators warn and no-op.
     */
    get panes(): PanesControl {
        return this.panesControl;
    }

    /**
     * The chart's data control surface. Register market-data providers and query the
     * registry: `chart.data.registerProvider('binance', new BinanceProvider())`,
     * `chart.data.resolve('BTCUSDT')`, `chart.data.symbols('binance')`, and
     * `chart.data.ready()` (provider indexes settled). No provider is bundled —
     * registering the one that resolves the chart symbol fires the parked initial load
     * (await it with `chart.ready()`).
     */
    get data(): DataControl {
        return this.dataControl;
    }

    /**
     * The chart's user-drawings control surface. Activate tools, create/mutate
     * drawings programmatically, and persist them:
     * `chart.drawings.setTool('trendline')`, `chart.drawings.add('hline', { … })`,
     * `chart.drawings.toJSON()/fromJSON(doc)`. Always present; on a renderer without
     * the `userDrawings` capability the interactive methods warn + no-op while
     * persistence still round-trips. Enable the on-chart toolbar with
     * `new Vela(el, { drawings: true })` or `chart.drawings.showToolbar()`.
     */
    get drawings(): DrawingsControl {
        return this.drawingsControl;
    }

    /**
     * The chart's timeline-marks control surface: host events pinned to a bar and shown
     * as glyphs on a lane above the time axis, each opening a popup on click —
     * `chart.marks.add({ id, time, glyph, title, content })`, `chart.marks.set(list)`,
     * `chart.marks.defineGroup({ id, label })`. Marks are data, not user state: re-supply
     * them on `market:changed`. On a renderer without the `timelineMarks` capability the
     * model still fills but nothing paints (`chart.marks.supported`).
     */
    get marks(): MarksControl {
        return this.marksControl;
    }

    /**
     * The chart's saved indicator settings: named templates per indicator and the settings a
     * freshly added copy starts from — what the settings dialog's Templates menu reads and
     * writes. `chart.indicatorPresets.get()` / `.set(saved)` persist them (a `VelaWorkspace`
     * keeps them in its state document); `indicator:presets` reports every change.
     */
    get indicatorPresets(): IndicatorPresetsControl {
        return this.presetsControl;
    }

    /**
     * The chart's bar-replay control surface: rewind to a past bar and reveal the
     * following ones by hand or on a timer, from the history already loaded —
     * `await chart.replay.start({ from })`, `chart.replay.play(2000)`, `chart.replay.step()`,
     * `chart.replay.stop()`. Revealed bars behave like live bars for indicators; live
     * updates pause meanwhile. Follow it with the `replay:*` events.
     */
    get replay(): ReplayControl {
        return this.replayControl;
    }

    on<K extends keyof VelaEventMap>(event: K, handler: (payload: VelaEventMap[K]) => void): () => void {
        return this.orchestrator.events.on(event, handler);
    }

    /** The current visible time range (`from`/`to` in epoch-ms), or null before data loads. */
    getVisibleRange(): VisibleRange | null {
        return this.orchestrator.getVisibleRange();
    }

    /** Set the visible time range explicitly (epoch-ms). Use for a custom date range. */
    setVisibleRange(range: VisibleRange): this {
        this.orchestrator.setVisibleRange(range);
        return this;
    }

    /**
     * Pan the view by a fraction of the visible width — positive ⇒ toward the latest
     * bars, negative ⇒ into history. Behaves exactly like dragging the chart: constant
     * zoom, the same pan limits (forward stops at the newest candle plus the bounded
     * empty space), and eased on renderers that animate pans. Repeated calls stack into
     * one continuous scroll.
     */
    panBy(fraction: number): this {
        this.orchestrator.panBy(fraction);
        return this;
    }

    /**
     * Frame a named date-range preset over the loaded bars: `'1D'`, `'1W'`, `'1M'`,
     * `'3M'`, `'6M'`, `'1Y'`, `'YTD'`, or `'ALL'`. A preset deeper than the loaded
     * history simply frames everything (it doesn't fetch more bars).
     */
    setVisibleRangePreset(preset: VisibleRangePreset): this {
        this.orchestrator.setVisibleRangePreset(preset);
        return this;
    }

    resize(): void {
        this.orchestrator.resize();
    }

    /**
     * Swap the app theme at runtime — `'dark'`, `'light'`, a full custom
     * {@link VelaTheme}, or a `createTheme` result. Re-skins the chart surface, axes, legends and in-chart chrome
     * live (no indicator re-run, no rebuild) and emits `theme:changed` with the resolved
     * theme so host chrome around the chart can follow. Explicitly customized plot
     * cosmetics (a config-set background or series color) are re-based only when they
     * were inherited from the previous theme.
     */
    setTheme(theme: NonNullable<VelaOptions['theme']>): this {
        this.orchestrator.setTheme(resolveTheme(theme));
        return this;
    }

    /** Whether the chart is currently suspended via {@link suspend}. */
    get suspended(): boolean {
        return this.orchestrator.isSuspended();
    }

    /**
     * Suspend live data sessions and shrink rendering canvases to minimal backing stores
     * while pausing frame scheduling. Safe to call repeatedly; resume with {@link resume}.
     */
    suspend(): this {
        this.orchestrator.suspend();
        return this;
    }

    /**
     * Resume a suspended chart: restore rendering canvases and repaint, restart live data
     * sessions, and backfill any bars that closed while suspended without relying on page
     * visibility events.
     */
    resume(): this {
        this.orchestrator.resume();
        return this;
    }

    destroy(): void {
        this.orchestrator.destroy();
    }
}

function resolveElement(container: HTMLElement | string): HTMLElement {
    if (typeof container !== 'string') return container;
    const element = document.querySelector(container);
    if (!element) throw new Error(`[vela] container not found for selector "${container}"`);
    return element as HTMLElement;
}
