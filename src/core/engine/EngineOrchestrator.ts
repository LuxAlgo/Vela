import type { IChartRenderer, VisibleRange } from '../ports/IChartRenderer';
import type { MarketDataFeed, BarRange, SymbolFacts, SymbolInfo } from '../ports/MarketDataFeed';
import { tickDecimals } from '../format/numbers';
import type { ScriptingEngine, ExecutionMarket, VisibleBarRange, BarsChangeReason, PreparedScript } from '../ports/ScriptingEngine';
import type { Unsubscribe } from '../util/types';
import { barTiming, closedBarIndex, isSameBar, isNewerBar, sameBarValues, type OHLCV } from '../model/ohlcv';
import type { IndicatorModel } from '../model/indicator';
import type { ValuePatch, SeriesValueDelta } from '../model/patch';
import { isLineLikeSeries, seriesShownOn } from '../model/series';
import type { InputSchema, InputValue } from '../model/inputs';
import { normalizeSession, effectiveSession, type MarketSession, type VelaTheme, type MarketConfig, type MarketSwitch, type MarketSnapshot, type AddIndicatorOptions, type PriceStyle, type MoveTarget, type PaneInfo } from '../options';
import type { PaneController } from '../PanesControl';
import type { PaneAction } from '../ports/IChartRenderer';
import type { CodeUpdateResult, IndicatorHandle } from '../IndicatorHandle';
import type { ContextSelect, EngineContextSnapshot } from '../ports/ScriptingEngine';
import type { ScriptRun, ScriptRunCause } from '../script-run';
import type { StrategyTrade } from '../model/strategy';
import type { VelaEventMap } from '../events/types';
import { TypedEventBus } from '../events/EventBus';
import { IndicatorRegistry, type CodeSnapshot, type IndicatorRecord } from './IndicatorRegistry';
import {
    nativeIndicatorEntry,
    nativeIndicatorEntries,
    nativeInstanceChannel,
    type NativeIndicatorContext,
    type NativeIndicatorInfo,
    type NativeIndicatorOutput,
} from '../native-indicators/NativeIndicator';
import { LiveSession } from './LiveSession';
import { IndicatorHandleImpl, type IndicatorController } from './IndicatorHandleImpl';
import { inspectModels, type SceneInspection } from './inspect';
import { presetToRange, type VisibleRangePreset } from '../visible-range';
import { DrawingController } from '../drawings/DrawingController';
import { MarksController } from '../marks/MarksController';
import { DrawingSeriesService } from './DrawingSeriesService';
import type { DrawingsOption } from '../drawings/toolbar';
import type { DataControl } from '../DataControl';
import { isVariableDurationTimeframe, timeframeToMs } from '../../data/timeframe';
import { parseSymbol } from '../../data/ProviderRegistry';
import { isDataUnavailableError, type DataUnavailableError } from '../data-unavailable';
import { barTransformFor, parseExtendedTicker, type BarTransform } from '../price-styles/BarTransform';
import { chartType, type SeriesDataEngine } from '../../chart-types/registry';
import { resolveTheme } from '../theme';
import { englishTranslator } from '../i18n/translator';
import { textOf } from '../i18n/text';
import type { Translator } from '../i18n/types';
import { messageOnly } from '../native-indicators/localize';
import type { ReplayBounds, ReplayController, ReplayEndReason, ReplayStartOptions, ReplayState, ReplayTick, ReplayTickSource } from '../ReplayControl';
import { IndicatorPresetStore, nativePresetKey, presetValuesFor, scriptPresetKey } from '../indicator-presets';

export interface ResolvedConfig {
    market: MarketConfig;
    live: boolean;
    theme: VelaTheme;
    /** Language used when `addIndicator` doesn't specify one. */
    defaultLanguage: string;
    /** Interactive user-drawings configuration (toolbar/tools/groups). */
    drawings?: DrawingsOption;
    /** Auto-add the built-in volume indicator (bottom-anchored bars on the price pane). */
    volume?: boolean;
}

/** Coalesce rapid pan/zoom viewport events into one re-run (ms). */
const VIEWPORT_DEBOUNCE_MS = 150;
/** `script:run` collapse window for FORMING-bar runs only — a stream re-executes the open
 *  candle several times a second, and a dashboard cannot use that rate. Every other cause
 *  (a new bar above all) is emitted unconditionally. */
const RUN_EMIT_THROTTLE_MS = 1_000;

/** Bars in the quick recent-window preview a RANGELESS feed paints before the deep fetch. */
const PREVIEW_BARS = 300;
/**
 * Depth a ranged feed serves in ONE request. A round trip costs far more than the extra
 * rows: splitting this range into a small head plus a stream of widening chunks paid for
 * itself only in time-to-first-candle, and nothing downstream can use those first candles
 * anyway — an indicator's first run is held until the whole depth has landed (Pine is
 * causal, so running it per chunk would repaint a different curve each time). Below this
 * line, one request wins outright. (Feeds with `loadProgressive` never reach this split:
 * their SOURCE decides what is paintable, snapshot by snapshot.)
 */
const SINGLE_LOAD_BARS = 5_000;
/**
 * Beyond {@link SINGLE_LOAD_BARS} the history loads BACKWARD in chunks of this many bars:
 * the chart is interactive after the first chunk while older ones stream in behind it
 * (each a bounded request the data source answers quickly, instead of one giant fetch that
 * stalls silently and lands as a single main-thread-freezing parse).
 */
const CHUNK_BARS = 10_000;
/**
 * A progressive source's FIRST paint waits for at least this many bars (or the full ask,
 * whichever is smaller): the first paint is the frame the renderer sizes the view against,
 * and framing onto a 2-3 bar head draws a few giant candles that later view-preserved
 * repaints never fix. The FINAL answer always paints whatever exists — a genesis-era
 * symbol may simply have fewer bars than this. The number's history: 100 starved short
 * monthly contracts for the provider's whole poll budget (~90 s measured); briefly 1
 * (no hold), which framed unusable slivers; 20 frames a readable view on every timeframe
 * now that the server converges small monthlies in seconds.
 */
const FIRST_PAINT_BARS = 20;
/**
 * A live bar more than this many intervals ahead of the last one signals MISSED bars (a throttled
 * background tab, a socket reconnect, system sleep) → backfill. 1.5 tolerates timestamp drift and
 * variable-length periods (a 31-day month on the ~30-day 'M' interval) without false positives.
 */
const GAP_FACTOR = 1.5;
/**
 * Minimum time between gap heals. A heal that comes back EMPTY (a legitimately tradeless interval
 * on an illiquid symbol — providers omit empty candles) must not re-trigger on every tick; within
 * the cooldown a discontinuous bar is accepted as a real market gap.
 */
const HEAL_COOLDOWN_MS = 5_000;
/**
 * Spacing between attempts to fetch a history that came back EMPTY while live bars arrive
 * (a first load that failed on a transient error reads as empty). The first live bar
 * re-requests at once; each attempt that is still empty doubles the wait, up to the cap.
 */
const REFILL_MIN_MS = 5_000;
const REFILL_MAX_MS = 60_000;
/**
 * How many times an empty history is asked for again before the chart takes the answer for
 * what it is: a source that streams live bars and serves no history. About five minutes of
 * attempts, which outlasts a brief outage without asking such a source once a minute forever.
 */
const REFILL_MAX_ATTEMPTS = 8;

/** Floor between two intrabar updates of a replayed bar (~one frame) — at a faster pace,
 *  ticks are folded into one update rather than painted faster than the screen refreshes. */
const MIN_TICK_UPDATE_MS = 16;
/**
 * Bars of past a replay opens with when it has to load older history first: about one
 * screen, so the cut lands with candles to read on its left instead of the one or two a
 * history deepened exactly to the start time leaves. A wider view asks for what it shows,
 * up to {@link REPLAY_CONTEXT_MAX_BARS}.
 */
const REPLAY_CONTEXT_BARS = 300;
const REPLAY_CONTEXT_MAX_BARS = 2_000;

/**
 * Renderer- and engine-agnostic orchestration: owns market data (via the injected
 * `MarketDataFeed`), runs/streams indicators through registered `ScriptingEngine`s
 * (selected by language), routes panes, and drives the injected `IChartRenderer`.
 * Imports neither a concrete renderer nor a concrete scripting engine.
 */
export class EngineOrchestrator implements IndicatorController, PaneController, ReplayController {
    readonly events = new TypedEventBus<VelaEventMap>();
    /** Saved indicator settings: named templates and each indicator's default. */
    readonly presets = new IndicatorPresetStore((key) => this.events.emit('indicator:presets', { key }));
    private readonly registry = new IndicatorRegistry();
    /** Top-to-bottom pane display order (price always first). The routing + `chart.panes`
     *  source of truth; the renderer mirrors it via `orderPanes`. */
    private readonly paneOrder: string[] = ['price'];
    /** Panes currently collapsed to a strip (mirror of the renderer's visual state). */
    private readonly collapsedPanes = new Set<string>();
    /** The maximized pane (mirror), or null when the split is normal. */
    private maximizedPaneId: string | null = null;
    private paneActionUnsub: Unsubscribe | null = null;
    private readonly legendValuesUnsub?: Unsubscribe;
    /** The chart's translator: native indicators' names read in its language. */
    private i18n: Translator = englishTranslator();
    private readonly handles = new Map<string, IndicatorHandleImpl>();
    private readonly engines = new Map<string, ScriptingEngine>();
    private readonly defaultLanguage: string;
    private live: LiveSession | null = null;
    /**
     * The chart's bar VIEW — what the renderer, engines, and natives consume. With no bar
     * transform active it IS {@link rawBars} (same reference, zero cost); under a transforming
     * price style (Heikin Ashi) it's the derived series, index-aligned 1:1 with the raw one.
     */
    private bars: OHLCV[] = [];
    /** The RAW market data, exactly as the feed served it — the source of truth. The `'bar'`
     *  event, gap-heal reconciliation, and `chart.data` stay on this plane; nothing synthetic
     *  is ever stored or emitted as data. */
    private rawBars: OHLCV[] = [];
    /** The active price style's 1:1 bar transform (null ≡ raw view). */
    private barTransform: BarTransform | null = null;
    // ── chart-type data engines (SDK): one lazily-created engine per style id ──
    private readonly typeEngines = new Map<string, SeriesDataEngine>();
    /** Engines suspended by the chart — their host pushes are dropped until they resume. */
    private readonly suspendedEngines = new WeakSet<SeriesDataEngine>();
    /** Last-seen chart-type settings per type id (dialog edits + persisted restores) —
     *  replayed into a data engine whenever one is (re)created. */
    private readonly typeSettings = new Map<string, Record<string, unknown>>();
    /** The style id whose data engine is currently ACTIVE (drives suspend/resume + pokes). */
    private activeEngineStyle: string | null = null;
    /** The chart's current price style (tracked from the renderer's change events + initial read). */
    private priceStyle: PriceStyle = 'candles';
    private priceStyleWillChangeUnsub: Unsubscribe | null = null;
    private readonly readyPromise: Promise<void>;
    private unresolvedUnsub: Unsubscribe | null = null;
    /** Latest chart visible range (left/right bar times), fed to viewport-dependent scripts. */
    private visibleRange: VisibleBarRange | null = null;
    private viewportUnsub: Unsubscribe | null = null;
    private viewportTimer: ReturnType<typeof setTimeout> | null = null;
    // ── live gap-heal state (missed bars while a tab was backgrounded/frozen) ──
    /** A backfill fetch is in flight; live ticks arriving meanwhile buffer + replay after it. */
    private healing = false;
    private healBuffer: OHLCV[] = [];
    private lastHealAt = 0;
    // ── history refill (a load that came back empty while the source streams bars) ──
    /** The load ended with no bars from a provider-backed source; live bars re-request it. */
    private historyMissing = false;
    /** A refill fetch is in flight; live bars apply as usual and are kept here to re-apply. */
    private refilling = false;
    private refillBuffer: OHLCV[] = [];
    private lastRefillAt = 0;
    private refillDelayMs = REFILL_MIN_MS;
    private refillAttempts = 0;
    /** The layers that start on the chart's first candles have started (see {@link activateBarLayers}).
     *  A streamed first load that ends with no candle never starts them. */
    private barLayersActive = false;
    /** The `visibilitychange` catch-up listener (removed on destroy). */
    private onVisible: (() => void) | null = null;
    // ── bar replay: `rawBars` holds the history up to the cursor, the rest waits here ──
    /** Bars still hidden right of the replay cursor, oldest first; null ≡ replay off. */
    private replayQueue: OHLCV[] | null = null;
    /** A replay started with 'wait' keeps that policy across switches and uses its requested
     *  open time as the cursor until it has a revealed bar. */
    private replayWaitFrom: number | null = null;
    private replayTimer: ReturnType<typeof setTimeout> | null = null;
    private replayPlaying = false;
    private replayIntervalMs = 1_000;
    /** The depth (`market.bars`) before a replay deepened the history — restored when it ends. */
    private replayDepth: { bars: number | undefined } | null = null;
    /** A start is loading older history before it can cut; `seek` = a replay was running
     *  (and left silently to deepen), so abandoning the load must announce its end. */
    private replayLoading: { seek: boolean } | null = null;
    /** A replay carried over a timeframe/session switch, between the old series' silent end
     *  and the cut of the new one: still ACTIVE for the outside (`replayState`), resumed
     *  at `revealedEnd` once the new bars land, unless stopped (`cancelled`) meanwhile. */
    private replayCarrying: { revealedEnd: number; playing: boolean; cancelled: boolean } | null = null;
    /** Intrabar prices for the bars replay reveals — null ≡ whole bars. */
    private replayTickSource: ReplayTickSource | null = null;
    /** The bar being revealed tick by tick: its stored form (what it settles on), its ticks,
     *  the next tick to apply, the candle built so far, the volume each tick adds when the
     *  ticks carry none, and its pacing (ticks per update, ms between updates — one play
     *  interval per tick — and the clock time tick 0 is due at, so late timers catch up). */
    private replayForming: {
        bar: OHLCV;
        ticks: readonly ReplayTick[];
        next: number;
        candle: OHLCV | null;
        volumeEach: number | null;
        batch: number;
        delayMs: number;
        origin: number;
    } | null = null;
    /** Tick requests by bar time, shared by prefetch and playback; `ticks` once they landed. */
    private replayTickFetches = new Map<number, { ticks: readonly ReplayTick[] | null; done: Promise<void> }>();
    /** Aborts the tick requests in flight — renewed whenever the replay moves on. */
    private replayTickAbort: AbortController | null = null;
    /** What the last applied bar did: refine the open candle, or open a new one (which
     *  settles the previous). Read by the `script:run` cause attribution. */
    private barCause: 'tick' | 'bar' = 'tick';
    // ── deep-history backfill (older chunks streaming in behind the interactive chart) ──
    /** Where the history load stands. Stamped into new sessions + every bar notification. */
    private historyState: 'backfill' | 'complete' = 'complete';
    /** Invalidates detached async work (backfill loops, in-flight loads, gap heals):
     *  bumped by init(), setMarket() and destroy(). */
    private generation = 0;
    /** Aborts the in-flight PROGRESSIVE load's source polling on supersession — an
     *  abandoned stream left polling to its own budget starves the browser's per-host
     *  connection pool, and the NEXT symbol's very first fetch with it (measured). */
    private progressiveAbort: AbortController | null = null;
    /** Awaiters racing a superseded load (setMarket callers) — released on every bump so they never hang. */
    private readonly supersedeWaiters: Array<() => void> = [];
    /** `history:complete` fired for the CURRENT load. Each market load re-arms the cycle
     *  (see {@link resetHistoryTracking}) — `historyComplete()` is per-load, not per-chart. */
    private historyCompleted = false;
    /** Reason of the most recent history completion or page load — gates paged history growth. */
    private lastHistoryReason: 'depth' | 'genesis' | 'aborted' | null = null;
    /** True while a paged-history older page is currently being fetched. */
    private pagingHistory = false;
    /** True while the chart is explicitly suspended via {@link suspend}. */
    private suspended = false;
    private resolveHistoryComplete!: () => void;
    private historyCompletePromise = new Promise<void>((resolve) => {
        this.resolveHistoryComplete = resolve;
    });
    /** Both operations hold automatic bar and viewport updates. Only a reload
     *  retires the sessions. A depth change keeps them and can accept input edits. */
    private switchingMarket: 'reload' | 'depth' | null = null;
    /** A history reload can supersede or retry a symbol switch. Until it succeeds or a
     *  different switch replaces it, listeners are still waiting for the market change. */
    private pendingPreviousMarket: VelaEventMap['market:changed']['prev'] | null = null;
    /** A load is in flight with nothing painted — the state behind the renderer's loading
     *  affordance and the `load:start`/`load:end` event pair (transition-guarded). */
    private loadingUp = false;
    /** The load generation whose market the source refused for good (`data:unavailable`):
     *  nothing streams, heals or re-asks until the next load. A new generation clears it. */
    private unavailableGen = -1;

    constructor(
        container: HTMLElement,
        private readonly renderer: IChartRenderer,
        private readonly feed: MarketDataFeed,
        engines: ScriptingEngine[],
        private readonly config: ResolvedConfig,
        private readonly dataControl: DataControl,
    ) {
        // Register the construction-time engines (bulk sugar for registerEngine).
        for (const engine of engines) this.registerEngine(engine.language, engine);
        this.defaultLanguage = config.defaultLanguage;
        this.renderer.mount(container, config.theme);
        // The renderer's in-chart settings dialog reports edits here → re-run that indicator.
        this.renderer.onInputChange((e) =>
            e.kind === 'prop' ? this.applyProps(e.indicatorId, { [e.key]: e.value }) : this.applyInputs(e.indicatorId, { [e.key]: e.value }),
        );
        // The renderer's in-chart legend ✕ reports a removal here → tear the indicator down.
        this.renderer.onRemoveIndicator((id) => this.removeIndicator(id));
        // The renderer's in-chart legend eye reports a hide/show here → suspend/resume the indicator.
        this.renderer.onToggleIndicatorVisible?.((id, visible) => this.setVisible(id, visible));
        this.legendValuesUnsub = this.renderer.onLegendValuesChange?.((change) => {
            if (change) this.handles.get(change.id)?.setLegendValuesVisible(change.visible);
            // A chart-wide change also applies to rows still waiting for their first model.
            else for (const handle of this.handles.values()) handle.setLegendValuesVisible(null);
        });
        // Pane hover buttons + double-clicks report layout intents here (delete tears down the
        // pane's indicators; the rest are already applied by the renderer — this keeps the
        // `chart.panes` view + collapse/maximize mirror in sync).
        this.paneActionUnsub = this.renderer.onPaneAction?.((a) => this.handlePaneAction(a)) ?? null;
        // Chart-type SDK settings edited in the renderer's dialog (or replayed by
        // applyConfig on a persisted restore) → remember them AND forward to the
        // type's data engine. The cache matters: the engine may not exist yet (a
        // restored config lands before the style's first activation) or may be
        // recreated later (a market switch) — `startChartTypeEngine` replays the
        // last-seen values into every fresh engine, so one never fetches on schema
        // defaults the user has edited away.
        this.renderer.onChartTypeSettingsChange?.((typeId, values) => {
            this.typeSettings.set(typeId, values);
            this.typeEngines.get(typeId)?.onSettings?.(values);
        });
        // The renderer's legend "Move to" menu / row drag reports a move here → route it.
        this.renderer.onMoveIndicator?.((id, target) => this.moveIndicator(id, target));
        // The renderer's in-chart theme control (settings dialog Canvas → Theme) reports a
        // request here — the core owns the canonical theme, applies it, and announces it.
        this.renderer.onThemeSelect?.((name) => this.setTheme(resolveTheme(name)));
        // Pan/zoom → re-run ONLY visible-range-dependent scripts (e.g. visible-range
        // volume profile) with the new window. Debounced so a drag re-runs once.
        this.viewportUnsub = this.renderer.onViewportChange((range) => this.onViewportChange(range));
        // Price-style changes (feature set / settings dialog / config template) — a chart
        // type may carry a DATA requirement beyond drawing: a bar-stream transform
        // (heikinashi) and/or a registered data engine (SDK chart types).
        this.renderer.onPriceStyleChange?.((style) => this.syncPriceStyle(style));
        // Announced from the same write path BEFORE the renderer repaints, so a host can
        // capture the outgoing frame (style-switch transitions).
        this.priceStyleWillChangeUnsub =
            this.renderer.onPriceStyleWillChange?.((from, to) => this.events.emit('priceStyle:change', { from, to })) ?? null;
        // Seed the bar transform from the CONSTRUCTED style (a chart created with
        // `priceStyle: 'heikinashi'`) so the initial load already produces the view.
        const initialStyle = this.renderer.readFeature('priceStyle');
        if (typeof initialStyle === 'string') this.priceStyle = initialStyle as PriceStyle;
        this.barTransform = barTransformFor(initialStyle);
        // User drawings: owns the model + tool/selection state, drives the renderer's
        // drawings port (inert when the renderer lacks the `userDrawings` capability).
        // The series service backs data-driven drawings that read a finer timeframe:
        // it rides the feed's cache-backed ranged fetch, same path as `request.security`.
        const drawingSeries = new DrawingSeriesService({
            fetchBars: (tf, range) => this.fetchSeries(this.config.market.symbol ?? '', tf, range),
            canFetch: () => !!this.feed.loadRange && !this.config.market.data?.length && !!this.config.market.symbol,
            chartTimeframe: () => this.config.market.timeframe ?? '60',
            marketKey: () => `${this.config.market.symbol ?? ''}|${this.config.market.session ?? ''}`,
        });
        this.drawings = new DrawingController(this.renderer, this.events, config.drawings, drawingSeries, () => this.i18n);
        this.marks = new MarksController(this.renderer, this.events);
        // A symbol nothing can serve leaves the load PARKED; publish it so a host can say so
        // instead of showing a blank chart forever (it still resumes if a provider registers).
        // A parked load also ends the loading state — nothing is coming, and an endless
        // animation over the empty chart would promise otherwise.
        this.unresolvedUnsub =
            this.feed.onUnresolved?.((info) => {
                this.endLoad();
                this.events.emit('data:unresolved', info);
            }) ?? null;
        this.readyPromise = this.init();
        // Seed a constructed chart-type DATA engine only now — `startChartTypeEngine`
        // awaits `readyPromise`, so this MUST come after the assignment above. Seeding
        // earlier awaited `undefined`: the engine started before the first load, could
        // not resolve its provider surfaces (e.g. a footprint feed), and a later
        // style re-select only RESUMED the empty engine — a restored plugin style
        // painted nothing until a market switch recreated it.
        if (chartType(initialStyle)?.dataEngine) this.syncChartTypeEngine(initialStyle);
    }

    /** The user-drawings manager (backs `chart.drawings`). */
    readonly drawings: DrawingController;
    /** The timeline-marks manager (backs `chart.marks`). */
    readonly marks: MarksController;

    /**
     * The visible range to feed a run. Prefer the latest viewport-change event, but
     * fall back to querying the renderer directly — the native renderer doesn't emit
     * a viewport-change for its initial fitContent, so on the first run the event
     * hasn't fired yet and a visible-range script (e.g. `chart.left_visible_bar_time`)
     * would otherwise see the whole dataset instead of the visible window.
     */
    private currentVisibleRange(): VisibleBarRange | undefined {
        if (this.visibleRange) return this.visibleRange;
        const r = this.renderer.getVisibleRange();
        return r ? { left: r.from, right: r.to } : undefined;
    }

    /** Resolve the engine for a language, defaulting when unspecified. */
    private engineFor(language?: string): ScriptingEngine {
        const lang = language ?? this.defaultLanguage;
        const engine = this.engines.get(lang);
        if (!engine) {
            throw new Error(
                `[vela] no scripting engine registered for language "${lang}". Vela ships none — ` +
                    `install one (Pine Script: @luxalgo/vela-pinets) and register it before addIndicator, ` +
                    `e.g. chart.registerEngine('pine', new PineEngine()).`,
            );
        }
        return engine;
    }

    /**
     * The session the chart's bars actually run on — what every consumer context carries:
     * `all` on a symbol that declares no `session_all` is `extended` (the feed loaded that
     * tape). Read from the feed's metadata, which the load that precedes any consumer warmed.
     */
    private servedSession(): MarketSession | undefined {
        const session = this.config.market.session;
        return session === 'all' ? effectiveSession(session, this.feed.symbolInfo?.(this.config.market)) : session;
    }

    /** Market metadata for an execution (Vela owns the bars). */
    private market(): ExecutionMarket {
        return {
            symbol: this.config.market.symbol ?? 'TEST',
            timeframe: this.config.market.timeframe ?? '60',
            symbolInfo: this.feed.symbolInfo?.(this.config.market),
            chartStyle: this.priceStyle,
            session: this.servedSession(),
        };
    }

    /**
     * The data gateway handed to engines: fetch ANY `(symbol, timeframe)` series
     * through the feed + cache. Used for secondary series (request.security
     * HTF/LTF/cross-symbol). The symbol is passed through so the feed resolves its
     * OWN `provider:` prefix (cross-exchange) — falling back to the chart's provider
     * for a bare symbol. No aggregation; timeframes stay separate.
     *
     * Chart-type modifiers: providers only ever serve RAW market data — any transform
     * is applied here, above them, on the fetched series' OWN timeframe. The EXTENDED
     * ticker decides, explicitly: `"SYM;heikinashi"` fetches the derived series,
     * anything else (including `"SYM;standard"`) fetches raw. The engine composes the
     * modifier — on a Heikin Ashi chart `syminfo.tickerid` carries `";heikinashi"`, so
     * default same-symbol `request.security` calls inherit the chart type, while a
     * plain/`ticker.standard()` symbol explicitly opts back into standard data.
     */
    private async fetchSeries(symbol: string, timeframe: string, range: BarRange): Promise<OHLCV[]> {
        const parsed = parseExtendedTicker(symbol);
        const session = normalizeSession(range.session);
        const cfg: MarketConfig = { symbol: parsed.symbol, timeframe, ...(session ? { session } : {}) };
        const bars = await (this.feed.loadRange ? this.feed.loadRange(cfg, range) : this.feed.load({ ...cfg, bars: range.limit }));
        return parsed.transform ? parsed.transform.full(bars) : bars;
    }

    private onViewportChange(range: VisibleRange): void {
        this.visibleRange = { left: range.from, right: range.to };
        this.events.emit('viewport:changed', { from: range.from, to: range.to });
        this.maybePageHistory(range.from);
        if (this.viewportTimer != null) clearTimeout(this.viewportTimer);
        this.viewportTimer = setTimeout(() => {
            this.viewportTimer = null;
            if (this.switchingMarket) return; // old sessions must not re-run mid-switch
            const window = this.visibleRange;
            if (!window) return;
            for (const record of this.registry.all()) {
                if (!record.renderHandle || record.hidden) continue;
                // range-aware indicators re-run / refetch with the new window
                if (record.session && record.prepared?.reactsToViewport) {
                    record.pendingCause = 'viewport';
                    record.session.setVisibleRange(window);
                } else if (record.native?.descriptor.reactsToViewport) record.native.instance.onViewport({ from: window.left, to: window.right });
            }
            // An active chart-type data engine streams in newly-visible data as the user scrolls.
            if (this.activeEngineStyle) this.typeEngines.get(this.activeEngineStyle)?.onViewport?.({ from: window.left, to: window.right });
        }, VIEWPORT_DEBOUNCE_MS);
    }

    private async init(): Promise<void> {
        const gen = this.bumpGeneration();
        this.beginLoad(true); // first load — nothing painted until the first batch
        await this.loadMarket(gen, { firstLoad: true });
        if (this.generation !== gen) return; // superseded mid-load (a setMarket, or destroy)
        this.startLive();
        this.events.emit('ready', undefined);
    }

    /** Bump the generation — superseding every detached continuation — and release
     *  superseded setMarket awaiters so their promises resolve instead of hanging. */
    private bumpGeneration(): number {
        const gen = ++this.generation;
        this.pagingHistory = false;
        this.progressiveAbort?.abort(); // the superseded load's source stops polling promptly
        this.progressiveAbort = null;
        for (const w of this.supersedeWaiters.splice(0)) w();
        return gen;
    }

    /**
     * The source refused THIS chart's market for good. Only the chart's own pipeline lands
     * here — the initial/switch load, the history backfill and the gap heal, each tagged with
     * its load generation; the engines' `fetchSeries` gateway never does (its promise rejects
     * to the script instead). Ends the load like an empty answer would, stops live updates so
     * nothing keeps polling a series that will never come, and reports once per load. The
     * timeframe stays as set: falling back is the host's policy, not the core's.
     */
    private marketUnavailable(gen: number, e: DataUnavailableError): void {
        if (this.generation !== gen || this.unavailableGen === gen) return;
        this.unavailableGen = gen;
        console.warn(`[vela] ${e.message}`);
        this.stopLive();
        this.completeHistory('aborted');
        this.endLoad();
        const m = this.config.market;
        this.events.emit('data:unavailable', {
            symbol: m.symbol ?? 'TEST',
            timeframe: m.timeframe ?? '60',
            reason: e.reason,
            ...(e.finest !== undefined ? { finest: e.finest } : {}),
            ...(e.default !== undefined ? { default: e.default } : {}),
        });
    }

    /**
     * Enter the loading state: raise the renderer's affordance and tell the plugins
     * (`load:start`) — BEFORE the series is blanked or fetched, so extensions and custom
     * indicators can hide or reset their own visuals first. Transition-guarded: a switch
     * superseding a still-loading switch re-enters silently.
     */
    private beginLoad(firstLoad: boolean): void {
        if (this.loadingUp) return;
        this.loadingUp = true;
        this.renderer.setLoading?.(true);
        const m = this.config.market;
        this.events.emit('load:start', { symbol: m.symbol ?? 'TEST', timeframe: m.timeframe ?? '60', firstLoad });
    }

    /** Leave the loading state (first bars painted, or a load that ended with none) —
     *  drops the affordance and fires the matching `load:end`. */
    private endLoad(): void {
        if (!this.loadingUp) return;
        this.loadingUp = false;
        this.renderer.setLoading?.(false);
        const m = this.config.market;
        this.events.emit('load:end', { symbol: m.symbol ?? 'TEST', timeframe: m.timeframe ?? '60', bars: this.bars.length });
    }

    /**
     * Load the configured market's history into the chart — THE shared load pipeline
     * behind {@link init} and {@link setMarket}. Up to {@link SINGLE_LOAD_BARS} the whole
     * depth comes in ONE request: a round trip dominates the row count, and splitting the
     * range buys a faster first candle that nothing can use — an indicator's first run is
     * held until the full depth lands anyway. DEEPER than that, the load is progressive:
     * the newest {@link CHUNK_BARS} paint immediately and the rest streams in behind them
     * through the shared backfill loop, so the pipeline resolves at the first paint (await
     * {@link historyComplete} for the full depth) and sessions started meanwhile are
     * stamped 'backfill' until 'complete'. Offline data is a single fetch; a rangeless
     * feed keeps the preview-then-full shape, since it cannot fetch a range at all.
     * EVERY await is followed by a generation check so a superseded load (newer
     * setMarket, destroy) abandons without touching the chart. `firstLoad` activates the
     * bar-following layers once (volume auto-add) — a market SWITCH must not re-add what
     * the user has since removed.
     */
    private async loadMarket(gen: number, opts: { firstLoad: boolean }): Promise<void> {
        try {
            await this.loadMarketInner(gen, opts);
        } catch (e) {
            if (!isDataUnavailableError(e)) throw e;
            this.marketUnavailable(gen, e);
        } finally {
            // The owning load always ends the loading state — this is the belt for the paths
            // that never hand the renderer a non-empty series (a failed fetch, an empty
            // market). A superseded load leaves the state to its successor.
            if (this.generation === gen) this.endLoad();
        }
    }

    private async loadMarketInner(gen: number, opts: { firstLoad: boolean }): Promise<void> {
        const market = this.config.market;
        // The new market's facts decide the style its first candles draw in: known ones apply
        // now, the rest as soon as they land (the load's own metadata request, usually ahead
        // of the bars). A symbol switch starts from unknown, so the chosen style comes back.
        this.syncSymbolFacts();
        const cap = market.bars ?? 500;
        const initialRange = market.visibleRange;
        const paged = this.pagedConfig();
        // In paged mode (without an explicit initial visibleRange), load only the first page
        // up front; older pages stream in on demand as the user pans toward the oldest bar.
        const requested = paged && initialRange == null ? Math.min(paged.cap, paged.pageBars) : cap;
        const loadCfg = requested !== cap ? { ...market, bars: requested } : market;
        // Only a DEEP request is worth splitting, and only when a requested initial window
        // does not pin the frame (a chunked load would paint the wrong range, then jump).
        const deep = !market.data?.length && initialRange == null && requested > SINGLE_LOAD_BARS;
        // PROGRESSIVE-CAPABLE source first: paint every snapshot it emits while it heals —
        // first candles in seconds on a cold symbol, depth growing behind them — and
        // complete when the final answer resolves. The pipeline returns at the FIRST paint
        // (exactly the deep head + backfill shape below); the remainder streams in,
        // generation-checked. Snapshots are cumulative and confirmed-from-the-newest-bar
        // by the port contract, so each paint replaces the series with a superset,
        // viewport preserved. A NULL resolution means the resolved provider lacks the
        // capability — no snapshot was emitted, and the classic paths below run untouched.
        let progressiveServed = false;
        if (!market.data?.length && initialRange == null && this.feed.loadProgressive) {
            let painted = false;
            const paint = (bars: OHLCV[], final: boolean): void => {
                if (this.generation !== gen || (!final && bars.length === 0)) return;
                if (!painted && !final && bars.length < Math.min(requested, FIRST_PAINT_BARS)) return; // hold the framing paint until it can carry the view

                if (painted && this.replayQueue) {
                    this.mergeHistoryIntoReplay(bars); // a replay started before the history converged keeps its cut
                    return;
                }
                const repaint = painted;
                this.setBarSeries(bars, repaint ? { preserveView: true } : undefined);
                if (!painted && bars.length > 0) {
                    painted = true;
                    if (opts.firstLoad) this.activateBarLayers();
                    if (!final) this.historyState = 'backfill';
                }
                // A deeper snapshot is a prepend like any backfill chunk: the consumers that
                // follow the history as it grows re-run over it. The final one is followed by
                // the completion, which pokes everyone anyway.
                if (repaint && !final) this.notifySessionsBars('backfill');
            };
            const abort = new AbortController();
            this.progressiveAbort = abort;
            progressiveServed = await new Promise<boolean>((firstPaint) => {
                let signaled = false;
                const signal = (served: boolean): void => {
                    if (!signaled) {
                        signaled = true;
                        firstPaint(served);
                    }
                };
                // Supersession must release THIS wait immediately (the newer switch owns the
                // chart) — the provider's own resolution can lag its abort by one poll.
                abort.signal.addEventListener('abort', () => signal(true), { once: true });
                this.feed.loadProgressive!(
                    loadCfg,
                    (bars) => {
                        paint(bars, false);
                        if (painted) signal(true);
                    },
                    { signal: abort.signal },
                )
                    .then((full) => {
                        if (this.progressiveAbort === abort) this.progressiveAbort = null;
                        if (full == null) return signal(false); // incapable — classic paths take over
                        if (this.generation !== gen) return signal(true);
                        paint(full, true);
                        if (full.length > 0 && full.length < requested && this.feed.loadRange && !this.replayQueue) {
                            // A short answer is no proof that nothing older exists: a source can
                            // answer a few candles short of the depth asked for. Ask for the older
                            // candles, as a deep load does; genesis is reported only when a
                            // chunk brings nothing older.
                            this.historyState = 'backfill';
                            void this.backfillHistory(gen, requested);
                        } else {
                            this.completeHistory(full.length >= requested ? 'depth' : 'genesis');
                        }
                        signal(true);
                    })
                    .catch((e: unknown) => {
                        if (this.progressiveAbort === abort) this.progressiveAbort = null;
                        if (isDataUnavailableError(e)) this.marketUnavailable(gen, e);
                        else if (this.generation === gen) this.completeHistory('aborted');
                        signal(true);
                    });
            });
        }
        if (progressiveServed) {
            /* painted above; the final snapshot and completion stream in behind */
        } else if (deep && this.feed.loadRange) {
            // Paint the newest chunk, stream the rest in behind it. The first chunk is a full
            // CHUNK_BARS, not a token head: at this depth the round trips are what cost, so
            // each one carries as much as the source answers well.
            const head = await this.feed.load({ ...loadCfg, bars: Math.min(requested, CHUNK_BARS) });
            if (this.generation !== gen) return;
            this.setBarSeries(head);
            if (opts.firstLoad) this.activateBarLayers(); // bar-following layers ride the FIRST candles
            if (head.length > 0 && requested > head.length) {
                this.historyState = 'backfill';
                void this.backfillHistory(gen, requested);
            } else {
                this.completeHistory('depth'); // the source had no more than one chunk of history
            }
        } else if (deep) {
            // RANGELESS feed at depth: it cannot fetch a range, so chunking would re-download
            // the head every time — keep the two-fetch shape, a quick preview then everything.
            const preview = await this.feed.load({ ...loadCfg, bars: PREVIEW_BARS });
            if (this.generation !== gen) return;
            this.setBarSeries(preview);
            if (opts.firstLoad) this.activateBarLayers(); // bar-following layers follow the FIRST candles, not the deep fetch
            const full = await this.feed.load(loadCfg);
            if (this.generation !== gen) return;
            this.setBarSeries(full, { preserveView: true });
            this.completeHistory('depth');
        } else {
            const bars = await this.feed.load(loadCfg);
            if (this.generation !== gen) return;
            this.setBarSeries(bars);
            if (opts.firstLoad) this.activateBarLayers();
            this.completeHistory('depth');
        }
        // Frame the requested window NOW: `setBarSeries` only invalidated, so this lands in the
        // very first painted frame — no wrong-window flash, no re-frame jump.
        if (initialRange != null) {
            if (typeof initialRange === 'string') this.setVisibleRangePreset(initialRange);
            else this.renderer.setVisibleRange(initialRange);
        }
        // The bar load may have resolved a provider or started refreshing expired metadata.
        this.syncSymbolFacts({ refresh: true });
    }

    /** Start the live tick subscription + the tab-restore catch-up listener — never for a
     *  market the source refused (nothing would ever stream) or while explicitly suspended. */
    private startLive(): void {
        if (this.suspended || !this.config.live || this.unavailableGen === this.generation) return;
        // A provider-backed load that painted nothing: either the market has no history or
        // the fetch failed (a provider error reads as empty). Live bars tell the two apart.
        this.historyMissing = this.rawBars.length === 0 && !this.config.market.data?.length;
        this.live = new LiveSession(this.feed, this.config.market, (bar) => this.onBar(bar));
        this.live.start();
        // Tab-restore catch-up: browsers throttle hidden tabs (timers → 1/min, sockets can
        // freeze), so bars close unseen while backgrounded. On return, backfill from the last
        // known bar IMMEDIATELY instead of waiting for the next tick to expose the hole (on a
        // quiet symbol that could be many seconds away).
        if (typeof document !== 'undefined') {
            this.onVisible = () => {
                if (this.suspended || document.visibilityState !== 'visible') return;
                const last = this.bars[this.bars.length - 1];
                if (!last || this.healing || !this.canHeal() || Date.now() - this.lastHealAt <= HEAL_COOLDOWN_MS) return;
                void this.healGap(last.time);
            };
            document.addEventListener('visibilitychange', this.onVisible);
        }
    }

    /** Stop live ticks + the visibility listener and clear the gap-heal state (switch/destroy). */
    private stopLive(): void {
        this.live?.stop();
        this.live = null;
        if (this.onVisible && typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisible);
        this.onVisible = null;
        this.healing = false;
        this.healBuffer = [];
        this.lastHealAt = 0;
        this.historyMissing = false;
        this.refilling = false;
        this.refillBuffer = [];
        this.lastRefillAt = 0;
        this.refillDelayMs = REFILL_MIN_MS;
        this.refillAttempts = 0;
    }

    /** Re-arm per-load history tracking: resolve the PREVIOUS load's promise (awaiters must
     *  never hang on a superseded load), then start a fresh completed-once cycle. */
    private resetHistoryTracking(): void {
        this.resolveHistoryComplete();
        this.historyCompleted = false;
        this.lastHistoryReason = null;
        this.pagingHistory = false;
        this.historyState = 'complete';
        this.historyCompletePromise = new Promise<void>((resolve) => {
            this.resolveHistoryComplete = resolve;
        });
    }

    /** The current market identity — a snapshot of the REQUESTED market, so it reflects
     *  an in-flight `setMarket` immediately (the config mutates before the load). */
    marketSnapshot(): MarketSnapshot {
        const m = this.config.market;
        return {
            symbol: m.symbol,
            provider: parseSymbol(m.symbol ?? '').provider ?? undefined,
            timeframe: m.timeframe,
            bars: m.bars,
            session: m.session,
            offline: m.data !== undefined,
        };
    }

    /**
     * Switch the chart's market IN PLACE — no destroy/recreate. The renderer stays
     * mounted (canvases, viewport policy, cosmetic config), panes and indicator records
     * survive, and user drawings are untouched (per-symbol drawing documents are a HOST
     * policy via `chart.drawings.toJSON()/fromJSON()`, keyed off `market:changed`) unless
     * the chart was told its drawings belong to the symbol (`clearOnSymbolChange`). The
     * bars reload through the shared {@link loadMarket} pipeline, then every consumer
     * restarts over the new market: Pine sessions re-execute, native indicators restart
     * with a fresh context, the active chart-type data engine is rebuilt, and the live
     * subscription re-targets.
     *
     * Resolves once the new market's history is painted — a deep backfill continues
     * BEHIND it (await {@link historyComplete} for full depth). A call superseded by a
     * newer setMarket (or destroy) resolves silently. Emits `market:changed` (with
     * `prev`) when the market IDENTITY changed; a depth-only reload (`bars`) is silent.
     */
    async setMarket(next: MarketSwitch): Promise<void> {
        const m = this.config.market;
        const identityChanged =
            next.force === true ||
            (next.symbol !== undefined && next.symbol !== m.symbol) ||
            (next.timeframe !== undefined && next.timeframe !== m.timeframe) ||
            // A session switch changes WHICH bars exist (RTH vs ETH) — a full reload,
            // exactly like a timeframe change; the cache keys the sessions apart.
            (next.session !== undefined && next.session !== m.session) ||
            next.data !== undefined;
        const depthChanged = next.bars !== undefined && next.bars !== m.bars;
        // A switch that keeps the symbol and its clock (timeframe, session) carries a running
        // replay over: the new series is cut where the old one stood — see `carryReplay`.
        const sameClock =
            identityChanged &&
            next.data === undefined &&
            (next.symbol === undefined || next.symbol === m.symbol) &&
            (next.timeframe !== undefined || next.session !== undefined);
        // A switch landing while an earlier carry still waits for its bars takes the carry
        // over (same clock) or ends it (another symbol); a depth-only reload — the carry's
        // own deepening among them — leaves it be.
        const pending = identityChanged ? this.replayCarrying : null;
        if (pending) {
            this.replayCarrying = null;
            if (!sameClock) {
                pending.cancelled = true;
                this.events.emit('replay:end', { reason: 'market' });
            }
        }
        const replayOpen = this.rawBars[this.rawBars.length - 1]?.time ?? this.replayWaitFrom;
        const replayCarry =
            this.replayQueue && sameClock && replayOpen != null
                ? { revealedEnd: replayOpen + this.barIntervalMs(), playing: this.replayPlaying, cancelled: false }
                : pending && sameClock
                  ? { revealedEnd: pending.revealedEnd, playing: pending.playing, cancelled: false }
                  : null;
        if (pending) pending.cancelled = true; // superseded: whatever it was waiting on is moot
        if (replayCarry) this.replayCarrying = replayCarry;
        if (replayCarry && this.replayQueue) {
            this.endReplay(null, { restore: false, resume: false }); // silent: the replay resumes on the new series
            const depth = this.replayDepth;
            this.replayDepth = null;
            if (depth && next.bars === undefined) {
                if (depth.bars === undefined) delete m.bars;
                else m.bars = depth.bars;
            }
        }
        // A reload replaces the history a replay walks. A depth-only change keeps the market,
        // so the full history comes back first and the new depth applies to all of it.
        if (this.replayQueue && (identityChanged || depthChanged)) this.endReplay('market', { restore: !identityChanged, resume: false });
        // A switch during a start's history load abandons it — and must not load the new
        // market at the depth that start borrowed.
        if (this.replayLoading && (identityChanged || depthChanged)) {
            const depth = this.replayDepth;
            this.abandonReplayLoad('market');
            if (depth && next.bars === undefined) {
                if (depth.bars === undefined) delete m.bars;
                else m.bars = depth.bars;
            }
        }
        // Same market, only deeper/shallower, with bars already on screen: handled by moving
        // the array's oldest edge instead of reloading (see `extendDepth`). An offline `data`
        // series has no source to extend from, and GROWING needs a ranged feed to fetch the
        // missing older bars — without one the reload is the only way to get them. Shrinking
        // needs no source at all: it is a trim of what is already held.
        const depthOnly =
            depthChanged &&
            !identityChanged &&
            this.rawBars.length > 0 &&
            !m.data?.length &&
            ((next.bars ?? 0) <= this.rawBars.length || typeof this.feed.loadRange === 'function');
        if (!identityChanged && !depthChanged) {
            if (next.history !== undefined) m.history = next.history;
            // Nothing to reload — honor at most a framing request.
            if (typeof next.visibleRange === 'string') this.setVisibleRangePreset(next.visibleRange);
            else if (next.visibleRange) this.renderer.setVisibleRange(next.visibleRange);
            return;
        }
        // Drawings that belong to the symbol go as the switch STARTS, not once the new bars
        // are in: until then they would sit on another instrument's prices. Synchronous, so
        // a caller that loads the new symbol's document right after this call keeps it.
        if (next.symbol !== undefined && next.symbol !== m.symbol) {
            this.drawings.onSymbolChange();
            // The same ticker on a different exchange has a different order book.
            if (this.renderer.features.includes('quote')) this.renderer.applyFeature('quote', null);
        }
        // A SESSION-ONLY flip (RTH↔ETH) changes WHICH bars exist but not the time axis:
        // the user's zoom/position carries over to the reload — captured here, before the
        // quiesce below discards it — unless the caller framed a window of its own. Any
        // other identity change keeps today's re-frame (a new symbol's clock is new).
        // What carries is the VIEW, not the wall clock: the sessions' bar densities
        // differ ~2.5×, so preserving the raw time window would fatten/thin every candle
        // (a perceived zoom change) — instead the BAR COUNT on screen and the time of
        // the newest visible bar anchor the reframe against the INCOMING series (see
        // the post-load refinement below). The time window still frames the first
        // paint provisionally.
        const sessionOnly =
            identityChanged &&
            next.session !== undefined &&
            next.data === undefined &&
            (next.symbol === undefined || next.symbol === m.symbol) &&
            (next.timeframe === undefined || next.timeframe === m.timeframe);
        const carried = sessionOnly && next.visibleRange === undefined ? this.currentVisibleRange() : undefined;
        // How many bars the user is LOOKING at — the pixel zoom, in series-neutral form.
        const carriedCount = carried ? this.rawBars.filter((b) => b.time >= carried.left && b.time <= carried.right).length : 0;

        const gen = this.bumpGeneration();
        this.switchingMarket = depthOnly ? 'depth' : 'reload';
        if (identityChanged) this.pendingPreviousMarket = { symbol: m.symbol ?? 'TEST', timeframe: m.timeframe ?? '60' };
        try {
            // Quiesce the OLD market's inbound flow before touching the config.
            this.stopLive();
            if (this.viewportTimer != null) {
                clearTimeout(this.viewportTimer);
                this.viewportTimer = null;
            }
            this.visibleRange = null; // the old market's window means nothing on the new one
            this.resetHistoryTracking();

            // Mutate the market in place (the config object is what every reader holds).
            if (next.symbol !== undefined) m.symbol = next.symbol;
            if (next.timeframe !== undefined) m.timeframe = next.timeframe;
            if (next.bars !== undefined) m.bars = next.bars;
            if (next.session !== undefined) m.session = next.session;
            if (next.history !== undefined) m.history = next.history;
            // Carrying the window is not enough — the incoming series must REACH it, or
            // the viewport clamp throws the user somewhere else (sessions cover very
            // different wall-clock spans for the same bar count: an RTH tape reaches
            // ~2.5× further back than ETH). Bar density is at most one per interval, so
            // this count always covers the window's left edge; capped so a view parked
            // years back never triggers a mega-load (the clamp is the honest fallback
            // there). Deepening only — the user's own depth is never shrunk.
            if (carried) {
                const needed = Math.min(Math.ceil((Date.now() - carried.left) / this.barIntervalMs()) + 50, 5000);
                if (needed > (m.bars ?? 500)) m.bars = needed;
            }
            if (next.data !== undefined) m.data = next.data;
            else if (next.symbol !== undefined) delete m.data; // offline → provider switch
            // Consumed by THIS load only (overwritten every switch); a session-only flip
            // re-frames the window the user was looking at.
            m.visibleRange = next.visibleRange ?? (carried ? { from: carried.left, to: carried.right } : undefined);

            // An identity switch blanks the chart NOW: the old market's candles must not sit
            // under the new market's name while its bars load — the loading affordance owns
            // the gap. `load:start` goes out first (with the NEW identity, hence after the
            // config mutation) so plugins hide their own visuals before the blank. A
            // depth-only reload keeps the bars (same market, more history).
            if (identityChanged) {
                this.beginLoad(false);
                this.setBarSeries([], { clearing: true });
                // Mounted indicator models are stale the moment the identity changes, but
                // their re-runs land only AFTER the new bars paint. Index-aligned series
                // stop on their own (their anchor matches no new bar) — time-anchored
                // content (drawings, bgcolor spans) and price-anchored hlines would
                // re-project onto the incoming axis and linger. Blank them all now.
                this.blankIndicatorVisuals();
                // The active style's DATA ENGINE still rides the old market — its rebuild only
                // follows the load. Silence it for the gap (its live pushes are stale the moment
                // the identity changed) and blank its channels: per-bar payloads are keyed by
                // bucket open-time, so on a same-timeframe switch the old market's cells would
                // land exactly on the new market's first candles.
                if (this.activeEngineStyle) {
                    this.suspendTypeEngine(this.typeEngines.get(this.activeEngineStyle));
                    this.renderer.setNativeData?.(this.activeEngineStyle, undefined);
                    this.renderer.setNativeData?.(`${this.activeEngineStyle}-pending`, []);
                }
                // Native indicators ride the old market too, and a layer payload is just as
                // time-keyed: with no bars on the axis, every entry maps to the same slot. Release
                // them now (the post-load restart builds fresh instances) and blank their channels.
                for (const record of this.registry.all()) {
                    if (!record.native?.started) continue;
                    this.stopNativeInstance(record.native);
                    this.renderer.setNativeData?.(this.nativeChannel(record), undefined);
                }
            }

            // A DEPTH-ONLY change is an extension, never a reload: the bars on screen are the
            // same series, so the requested history is a superset (growing) or a suffix
            // (shrinking) of what is already loaded. Re-entering the loader would hand the
            // renderer a fresh short head — a shorter, LATER-starting array — which re-frames
            // the viewport and strands every mounted model's anchor behind the new first bar.
            if (depthOnly) {
                this.extendDepth(gen, m.bars ?? 500);
            } else {
                // Reload through the shared pipeline. The race lets a superseded caller resolve
                // promptly (e.g. a parked load on an unresolvable symbol) instead of hanging.
                await Promise.race([this.loadMarket(gen, { firstLoad: false }), new Promise<void>((resolve) => this.supersedeWaiters.push(resolve))]);
            }
            if (this.generation !== gen) return; // superseded — the newer switch owns the chart
        } finally {
            // A superseding call set its own flag — only the owning generation clears it.
            if (this.generation === gen) this.switchingMarket = null;
        }

        // The carried view's REFINEMENT: the provisional time window framed the first
        // paint, but sessions differ in bar density (~2.5×), so the same wall clock
        // would fatten/thin every candle — a perceived zoom change. Re-derive the
        // window from the bars that actually LOADED: same BAR COUNT on screen (the
        // pixel zoom), the newest visible time as the anchor. Skipped when the old
        // view held no bars (whitespace) — the time window is the only truth there.
        // The frame never ends past the incoming series: a session that closed earlier
        // than the old one (extended after an overnight tape) has no bars out there, and
        // every interval of that wall clock would frame as an empty slot.
        if (carried && carriedCount >= 2 && this.rawBars.length > 0) {
            const bars = this.rawBars;
            let idx = bars.length - 1;
            while (idx > 0 && bars[idx]!.time > carried.right) idx -= 1;
            const from = bars[Math.max(0, idx - (carriedCount - 1))]!.time;
            const to = Math.min(Math.max(carried.right, bars[idx]!.time + 1), bars[bars.length - 1]!.time + 1);
            this.renderer.setVisibleRange({ from, to });
        }

        // A carried replay whose point is inside the new bars cuts them right here (no history
        // to wait for: the cut is synchronous); its restart of every consumer over the cut
        // replaces the one below, and live updates stay off. A point OLDER than the new bars
        // has to deepen first — the switch completes as usual and the replay resumes after.
        const carry = replayCarry && !replayCarry.cancelled ? replayCarry : null; // stopped during the load ⇒ gone
        const carryOpts: ReplayStartOptions = {
            from: carry ? carry.revealedEnd - this.barIntervalMs() : 0,
            beforeHistory: this.replayWaitFrom == null ? 'clamp' : 'wait',
        };
        const carryNow = carry != null && this.rawBars.length > 0 && carryOpts.from >= this.rawBars[0]!.time;
        const replayBack = carryNow && this.resumeCarriedReplay(this.replayStart(carryOpts), carry);

        // Restart every consumer over the new market (records/panes/drawings survive). A
        // depth-only change is NOT a new market: the bars kept their identity and their
        // indices, so tearing the sessions down would recompute everything and flash a
        // stale plot for the whole load. The backfill pokes them per prepend instead —
        // the same path the initial progressive load already uses.
        if (!depthOnly && !replayBack) {
            this.restartNativeIndicators();
            this.restartChartTypeEngine();
            this.reexecuteIndicators();
        }
        if (depthOnly) this.releaseHeldNatives();
        if (!replayBack) this.startLive(); // stopped above on every path, depth-only included
        if (this.generation === gen && this.pendingPreviousMarket) {
            const prev = this.pendingPreviousMarket;
            this.pendingPreviousMarket = null; // a listener can synchronously request another reload
            this.events.emit('market:changed', { symbol: m.symbol ?? 'TEST', timeframe: m.timeframe ?? '60', prev });
        }
        if (carry && !carryNow) this.resumeCarriedReplay(this.replayStart(carryOpts), carry);
    }

    /**
     * Restart every native indicator over the new market: a `NativeIndicatorContext`
     * captures symbol/timeframe at start, so the old instance is stopped and a fresh one
     * created from the descriptor — same record, same id, same legend row. Hidden natives
     * are only re-instantiated and marked STALE; showing them starts the fresh instance
     * (a resume() would revive the OLD market's compute).
     */
    private restartNativeIndicators(): void {
        for (const record of this.registry.all()) {
            if (!record.native) continue;
            this.stopNativeInstance(record.native);
            record.native.instance = record.native.descriptor.create();
            record.pendingStructural = true; // the next emitted model remounts over the old visuals
            if (record.hidden) {
                record.native.stale = true;
            } else {
                const handle = this.handles.get(record.id);
                if (handle) void this.startNativeIndicator(record.id, handle);
            }
        }
    }

    /** Chart-type data engines capture their host (symbol/timeframe) at start — stop them
     *  all on a market switch and rebuild the active style's engine against the new market. */
    private restartChartTypeEngine(): void {
        for (const engine of this.typeEngines.values()) engine.stop();
        this.typeEngines.clear();
        if (this.activeEngineStyle) void this.startChartTypeEngine(this.activeEngineStyle);
    }

    /** Suspend a chart-type engine. Its host drops every push until the engine resumes:
     *  work it left in flight lands in its own state, never on the scene. */
    private suspendTypeEngine(engine: SeriesDataEngine | undefined): void {
        if (!engine) return;
        engine.suspend();
        this.suspendedEngines.add(engine);
    }

    /** Stop a running native instance, then revoke its context: the teardown inside `stop()`
     *  still reaches its layer, but work it left in flight (a fetch resolving later) does not. */
    private stopNativeInstance(native: NonNullable<IndicatorRecord['native']>): void {
        if (native.started) native.instance.stop();
        native.started = false;
        native.revokeContext?.();
        native.revokeContext = undefined;
    }

    /**
     * The FIRST candles just painted (the quick preview, or the only load): activate the
     * layers that need bars but NOT full history. The volume layer reads the chart's bars
     * each frame and a chart-type data engine follows later chunks/prepends through its own
     * cycle — waiting for the deep chunk (as the end of init() used to) only delayed them.
     */
    private activateBarLayers(): void {
        this.barLayersActive = true;
        // Auto-add the built-in volume indicator (default on).
        this.maybeAutoAddVolume();
        // The initial price style may already carry a data requirement (a chart constructed
        // with a chart-type style) — style CHANGES arrive via onPriceStyleChange. Seed
        // ONLY from what the feature reads: a change event may already have set the state
        // (and a renderer without the feature reads undefined) — the seed must never undo it.
    }

    /**
     * A depth-only reconfigure (`setMarket({ bars })` on the same market): move the array's
     * OLDEST edge, never rebuild it. Growing re-enters the same backfill loop the initial load
     * uses, so the extra history arrives as prepends with the viewport preserved; shrinking
     * trims in place. Both keep the newest bars — the viewport is right-anchored, so what the
     * user is looking at does not move, and mounted indicators keep their alignment (the
     * renderer re-derives each model's anchor offset against the new indices, negative when
     * the head moved forward).
     *
     * Sessions are NOT restarted here: the backfill pokes them per prepend (`'backfill'`), and
     * a trim leaves every value they already computed valid.
     */
    private extendDepth(gen: number, requested: number): void {
        if (this.rawBars.length > requested) {
            this.setBarSeries(this.rawBars.slice(this.rawBars.length - requested), { preserveView: true });
            this.completeHistory('depth');
            return;
        }
        if (this.rawBars.length === requested) {
            this.completeHistory('depth');
            return;
        }
        // Detached, exactly like the initial load: `setMarket` resolves on what is already
        // painted while the extra depth streams in behind it.
        this.historyState = 'backfill';
        void this.backfillHistory(gen, requested);
    }

    /** Active paged-history parameters, or null when eager/offline/rangeless. */
    private pagedConfig(): { pageBars: number; edgeBars: number; cap: number } | null {
        const m = this.config.market;
        if (m.history?.mode !== 'paged') return null;
        if (m.data?.length || typeof this.feed.loadRange !== 'function') return null;
        const cap = m.bars ?? 500;
        const pageBars = Math.max(1, Math.floor(m.history.pageBars ?? 2000));
        const edgeBars = Math.max(0, Math.floor(m.history.edgeBars ?? 50));
        return { pageBars, edgeBars, cap };
    }

    /**
     * In `'paged'` history mode, grow history by one page when the visible left edge approaches
     * the oldest loaded bar — gated on completed history with reason `'depth'`, no replay, no
     * concurrent page/switch, and below the configured `bars` cap.
     */
    private maybePageHistory(from: number): void {
        const paged = this.pagedConfig();
        if (!paged || this.pagingHistory || this.historyState !== 'complete' || this.lastHistoryReason !== 'depth') return;
        if (this.replayQueue || this.replayLoading || this.replayCarrying || this.switchingMarket || this.rawBars.length === 0) return;
        if (this.rawBars.length >= paged.cap) return;
        const edgeIdx = Math.min(paged.edgeBars, this.rawBars.length - 1);
        const edgeTime = this.rawBars[edgeIdx]!.time;
        if (from > edgeTime) return;
        const next = Math.min(paged.cap, this.rawBars.length + paged.pageBars);
        if (next <= this.rawBars.length) return;
        this.pagingHistory = true;
        this.events.emit('history:page', { loaded: this.rawBars.length, cap: paged.cap });
        void this.backfillHistory(this.generation, next, { paging: true });
    }

    /**
     * The detached backward backfill: fetch chunks strictly older than the current oldest
     * bar until the requested depth (reason `'depth'`), the oldest bar the source serves
     * (`'genesis'` — a chunk added nothing older: the market's start, or the source's limit), or a fetch error (`'aborted'` — the chart keeps what
     * loaded). Runs BEHIND the interactive chart; every prepend keeps the viewport put and
     * pokes the sessions with `'backfill'` so run policy stays with the engines. The
     * generation check after each await abandons the loop when the chart is superseded.
     */
    private async backfillHistory(gen: number, requested: number, opts?: { paging?: boolean }): Promise<void> {
        const paging = opts?.paging === true;
        const finish = (reason: 'depth' | 'genesis' | 'aborted'): void => {
            if (paging) {
                this.pagingHistory = false;
                this.lastHistoryReason = reason;
                return;
            }
            this.completeHistory(reason);
        };
        try {
            while (this.generation === gen && (!paging || !this.replayQueue) && this.rawBars.length < requested && this.rawBars.length > 0) {
                const remaining = requested - this.rawBars.length;
                // A flat chunk per request: only depths past SINGLE_LOAD_BARS reach this loop,
                // so there is no small near-window to fill quickly — every remaining round trip
                // should carry as much as the source answers well.
                const step = CHUNK_BARS;
                const chunk = await this.feed.loadRange!(this.config.market, {
                    to: this.rawBars[0]!.time, // overlap-by-one: the boundary bar dedupes below
                    limit: Math.min(step, remaining) + 1,
                });
                if (this.generation !== gen) return; // superseded mid-fetch (switch/destroy)
                if (paging && this.replayQueue) {
                    this.pagingHistory = false;
                    return;
                }
                // Merge against the CURRENT array — live ticks appended during the fetch —
                // keeping only genuinely older bars (the existing boundary bar wins).
                const oldest = this.rawBars[0]!.time;
                const head = chunk.filter((b) => b.time < oldest);
                if (head.length === 0) {
                    finish('genesis'); // the source serves nothing older: its first bar, or its limit
                    return;
                }
                for (let i = 1; i < head.length; i += 1) {
                    // Ordered as live bars are: by time, then by `seq` within one millisecond.
                    if (!isNewerBar(head[i]!, head[i - 1]!)) {
                        console.warn('[vela] non-monotonic history chunk — stopping the backfill');
                        finish('aborted');
                        return;
                    }
                }
                this.setBarSeries([...head, ...this.rawBars], { preserveView: true });
                this.notifySessionsBars('backfill');
                this.events.emit('history:progress', { loaded: this.rawBars.length, target: requested });
            }
            if (this.generation === gen) {
                if (paging && this.replayQueue) this.pagingHistory = false;
                else finish('depth');
            }
        } catch (e) {
            if (isDataUnavailableError(e)) {
                if (paging && this.generation === gen) this.pagingHistory = false;
                return this.marketUnavailable(gen, e);
            }
            console.warn(`[vela] history backfill failed — keeping ${this.rawBars.length} bars (${e instanceof Error ? e.message : String(e)})`);
            if (this.generation === gen) finish('aborted');
        }
    }

    /**
     * Mark the history load finished (exactly once): flip the state, fire the sessions'
     * `'complete'` (their held first run executes now — during a non-chunked init no
     * session exists yet, so this is a no-op there), emit the event, resolve the promise.
     */
    private completeHistory(reason: 'depth' | 'genesis' | 'aborted'): void {
        if (this.historyCompleted) return;
        this.historyCompleted = true;
        this.lastHistoryReason = reason;
        this.historyState = 'complete';
        this.notifySessionsBars('complete');
        this.events.emit('history:complete', { reason, oldestTime: this.rawBars[0]?.time ?? 0, barsLoaded: this.rawBars.length });
        this.resolveHistoryComplete();
    }

    /** Resolves once the full requested history has loaded (immediately for small/offline charts). */
    historyComplete(): Promise<void> {
        return this.historyCompletePromise;
    }

    // ── bar replay ──────────────────────────────────────────────

    /**
     * Enter replay — or seek, when already replaying — keeping every bar opened at or before
     * `opts.from` and queueing the rest. A `from` inside the loaded bars cuts at once, even
     * while older history is still streaming in: what lands later joins the tape's head
     * (see {@link mergeHistoryIntoReplay}) and leaves the cut alone. An older `from` waits
     * for that load, then deepens if it still has to — a screen of bars past `from`, so the
     * cut opens with candles on its left. Consumers restart over the cut exactly as on a
     * market switch — their models describe bars that are now hidden — and the active
     * chart-type engine is rebuilt without live data.
     *
     * A `from` the source still cannot reach (its history starts later, or stops at what it
     * lets this chart load) never cuts at the oldest bar: the replay starts a screen of bars
     * in and says so on `replay:start` (`clamped`). With `beforeHistory: 'wait'` the chart
     * shows nothing instead and reveals its first bar on the first step.
     */
    async replayStart(opts: ReplayStartOptions): Promise<void> {
        if (this.tapeOldest() === undefined) {
            console.warn('[vela] chart.replay.start() ignored — the chart has no bars yet');
            return;
        }
        let gen = this.generation;
        if (opts.from < this.tapeOldest()!) {
            await this.historyCompletePromise;
            if (this.generation !== gen || this.tapeOldest() === undefined) return; // a market switch superseded the request
        }
        const oldest = this.tapeOldest()!;
        // Sized before any reload, on the view the user is looking at.
        const context = this.replayContextBars();
        if (opts.from < oldest && this.canHeal() && typeof this.feed.loadRange === 'function') {
            // Deepen through the depth-only path, `context` bars past the start. Bars per
            // interval overestimates on session-bound markets, which only over-fetches; the
            // source's own limit clamps the rest (below).
            const held = this.rawBars.length + (this.replayQueue?.length ?? 0);
            const bars = held + Math.ceil((oldest - opts.from) / this.barIntervalMs()) + context;
            const seek = this.replayQueue !== null;
            if (seek) this.endReplay(null, { restore: true, resume: false }); // a seek, not an end
            this.replayDepth ??= { bars: this.config.market.bars };
            // Flagged only once the deepening call has read its arguments: its own depth
            // change must not count as a switch abandoning the load.
            const deepened = this.setMarket({ bars });
            this.replayLoading = { seek };
            await deepened;
            gen = this.generation;
            await this.historyCompletePromise;
            if (!this.replayLoading || this.generation !== gen || this.rawBars.length === 0) return; // cancelled or superseded
            this.replayLoading = null;
        }
        this.settleFormingBar();
        this.dropTickFetches();
        const tape = this.replayQueue ? [...this.rawBars, ...this.replayQueue] : this.rawBars;
        let cut = 0;
        while (cut < tape.length && tape[cut]!.time <= opts.from) cut += 1;
        // Older than every bar the source serves: cutting at the oldest one would show a lone
        // candle and move the cursor without a word. Start a screen in (half the history when
        // there is less than two screens of it), or show nothing and wait, as asked.
        const before = cut === 0 && tape.length > 0;
        const waiting = before && opts.beforeHistory === 'wait';
        if (before && !waiting) cut = Math.max(1, Math.min(context, Math.ceil(tape.length / 2)));
        if (cut >= tape.length) {
            console.warn('[vela] chart.replay.start() ignored — no bar opens after the requested time');
            return;
        }
        const wasPlaying = this.replayPlaying;
        this.clearReplayTimer();
        if (!this.replayQueue) this.stopLive();
        this.replayWaitFrom = opts.beforeHistory === 'wait' ? opts.from : null;
        this.replayQueue = tape.slice(cut);
        this.setBarSeries(tape.slice(0, cut));
        this.restartBarConsumers({ blank: true });
        if (wasPlaying) this.events.emit('replay:pause', undefined);
        const remaining = this.replayQueue.length;
        if (waiting) this.events.emit('replay:start', { cursorTime: opts.from, remaining, waiting: true, requestedFrom: opts.from, oldest: tape[0]!.time });
        else if (before) this.events.emit('replay:start', { cursorTime: tape[cut - 1]!.time, remaining, clamped: true, requestedFrom: opts.from, oldest: tape[0]!.time });
        else this.events.emit('replay:start', { cursorTime: tape[cut - 1]!.time, remaining });
        this.prefetchTicks();
    }

    /** Open time of the oldest bar a replay can walk — hidden bars included (a chart waiting
     *  for its first bar holds them all in the queue). */
    private tapeOldest(): number | undefined {
        return (this.rawBars[0] ?? this.replayQueue?.[0])?.time;
    }

    /** Bars of past a replay that loads older history opens with: what the view shows, at
     *  least {@link REPLAY_CONTEXT_BARS}, at most {@link REPLAY_CONTEXT_MAX_BARS}. */
    private replayContextBars(): number {
        const view = this.currentVisibleRange();
        let shown = 0;
        if (view) for (const b of this.rawBars) if (b.time >= view.left && b.time <= view.right) shown += 1;
        return Math.min(REPLAY_CONTEXT_MAX_BARS, Math.max(REPLAY_CONTEXT_BARS, shown));
    }

    /** Reveal the next queued bar through the live-bar path — or complete the bar forming
     *  tick by tick; the last one ends the replay. */
    replayStep(): boolean {
        if (this.replayForming) {
            this.finishFormingBar();
            return true;
        }
        const queue = this.replayQueue;
        const bar = queue?.shift();
        if (!queue || !bar) return false;
        this.replayTickFetches.delete(bar.time);
        if (this.rawBars.length === 0) {
            // A chart that waited for its first bar: a fresh series the renderer frames, and
            // consumers that start over it — not a tick appended to nothing.
            this.setBarSeries([bar]);
            this.restartBarConsumers({ blank: false });
            this.events.emit('bar', bar);
        } else {
            this.applyBar(bar);
        }
        this.completeReveal(bar);
        this.prefetchTicks();
        return true;
    }

    /**
     * Follow up a replay carried onto a new series of the same symbol (another timeframe or
     * session). The cut asked for keeps the bars that CLOSED by the end of what was revealed —
     * every finer bar of the last revealed one, never a coarser bar still open at that point
     * (no look-ahead). Once it settles: playback resumes if it was on; if the replay did not
     * come back (nothing left after that point, or a later switch took over), it ends as a
     * market switch would. Returns whether the replay is back already — a start with no
     * history to wait for cuts synchronously (an async function runs up to its first await).
     */
    private resumeCarriedReplay(start: Promise<void>, carry: { playing: boolean; cancelled: boolean }): boolean {
        if (this.replayQueue && this.replayCarrying === carry) this.replayCarrying = null; // back already
        void start.then(() => {
            if (this.replayCarrying === carry) this.replayCarrying = null;
            if (carry.cancelled) return; // stopped or superseded meanwhile — already announced
            if (!this.replayQueue) this.events.emit('replay:end', { reason: 'market' });
            else if (carry.playing) this.replayPlay();
        });
        return this.replayQueue !== null;
    }

    replayStepUpdate(): boolean {
        if (!this.replayQueue) return false;
        if (this.replayForming) {
            this.applyReplayTicks(1);
            return true;
        }
        const bar = this.replayQueue[0];
        if (!bar) return false;
        if (this.rawBars.length === 0) return this.replayStep(); // a waiting chart's first bar lands whole
        const entry = this.replayTickSource ? this.requestTicks(bar) : null;
        if (entry && !entry.ticks) {
            const epoch = this.replayTickAbort;
            // Timed playback, when on, opens the bar itself once the ticks land.
            void entry.done.then(() => {
                if (!this.replayPlaying && !this.replayForming && this.replayTickAbort === epoch && this.replayQueue?.[0] === bar) this.replayStepUpdate();
            });
            return true;
        }
        if (!entry?.ticks?.length) return this.replayStep();
        this.openFormingBar(entry.ticks, 1);
        return true;
    }

    replaySetTicks(source: ReplayTickSource | null): void {
        this.finishFormingBar();
        this.dropTickFetches();
        this.replayTickSource = source;
        this.prefetchTicks();
    }

    replayPlay(intervalMs?: number): void {
        if (!this.replayQueue) return;
        if (intervalMs !== undefined) {
            if (!(Number.isFinite(intervalMs) && intervalMs > 0)) {
                console.warn(`[vela] chart.replay.play(${intervalMs}) ignored — the interval must be a positive number of ms`);
                return;
            }
            this.replayIntervalMs = intervalMs;
        }
        this.clearReplayTimer();
        this.replayPlaying = true;
        if (this.replayForming) this.paceFormingBar(this.replayForming);
        this.scheduleReplayStep(this.replayForming?.delayMs);
        this.events.emit('replay:play', { intervalMs: this.replayIntervalMs });
    }

    replayPause(): void {
        if (!this.replayPlaying) return;
        this.clearReplayTimer();
        this.events.emit('replay:pause', undefined);
    }

    replayStop(): void {
        const carrying = this.replayCarrying;
        if (carrying) {
            // Carried over a switch and not back yet: it must not resume once the bars land.
            carrying.cancelled = true;
            this.replayCarrying = null;
            this.events.emit('replay:end', { reason: 'stopped' });
        }
        if (this.replayLoading) {
            // A start still loading older history: shrinking back to the borrowed depth
            // supersedes the backfill, and that reload resumes live updates itself.
            const depth = this.replayDepth;
            this.abandonReplayLoad('stopped');
            void this.setMarket({ bars: depth?.bars ?? 500 });
            return;
        }
        this.endReplay('stopped', { restore: true, resume: true });
    }

    private abandonReplayLoad(reason: ReplayEndReason): void {
        const loading = this.replayLoading;
        if (!loading) return;
        this.replayLoading = null;
        this.replayDepth = null;
        if (loading.seek) this.events.emit('replay:end', { reason });
    }

    replayState(): ReplayState {
        const active = this.replayQueue !== null;
        return {
            active: active || this.replayCarrying !== null, // a replay carried over a switch stays on while the new bars load
            playing: this.replayCarrying?.playing ?? this.replayPlaying,
            cursorTime: active ? (this.rawBars[this.rawBars.length - 1]?.time ?? null) : null,
            remaining: this.replayQueue?.length ?? 0,
            nextTime: this.replayForming?.bar.time ?? this.replayQueue?.[0]?.time ?? null,
            intervalMs: this.replayIntervalMs,
        };
    }

    replayBounds(): ReplayBounds | null {
        const first = this.rawBars[0] ?? this.replayQueue?.[0];
        const last = this.replayQueue?.[this.replayQueue.length - 1] ?? this.rawBars[this.rawBars.length - 1];
        return first && last ? { first: first.time, last: last.time } : null;
    }

    private scheduleReplayStep(delayMs = this.replayIntervalMs): void {
        this.replayTimer = setTimeout(() => {
            this.replayTimer = null;
            this.replayAdvance();
        }, delayMs);
    }

    /** One beat of timed playback: the forming bar's next ticks, else the next bar — whole,
     *  or opened from its ticks (waiting for them when they have not landed yet). */
    private replayAdvance(): void {
        if (!this.replayPlaying || !this.replayQueue) return;
        const forming = this.replayForming;
        if (forming) {
            // Every tick due by the clock — a timer that fired late (throttling, a busy
            // frame) catches up instead of stretching the bar past its interval.
            const due = Math.floor((now() - forming.origin) / this.replayIntervalMs) + 1;
            this.applyReplayTicks(Math.max(forming.batch, due - forming.next));
            if (this.replayPlaying) this.scheduleReplayStep(forming.delayMs);
            return;
        }
        const bar = this.replayQueue[0];
        if (!bar) return;
        const entry = this.replayTickSource && this.rawBars.length > 0 ? this.requestTicks(bar) : null;
        if (entry && !entry.ticks) {
            const epoch = this.replayTickAbort;
            void entry.done.then(() => {
                if (this.replayPlaying && this.replayTimer == null && this.replayTickAbort === epoch && this.replayQueue?.[0] === bar) this.replayAdvance();
            });
            return;
        }
        if (!entry?.ticks?.length) {
            if (this.replayStep() && this.replayPlaying) this.scheduleReplayStep();
            return;
        }
        this.openFormingBar(entry.ticks);
        if (this.replayPlaying) this.scheduleReplayStep(this.replayForming?.delayMs);
    }

    /** Take the next queued bar off the tape and open it at its first tick (the first
     *  `count` ticks — default: one timed update's worth). */
    private openFormingBar(ticks: readonly ReplayTick[], count?: number): void {
        const bar = this.replayQueue!.shift()!;
        const volumeEach = ticks.every((t) => t.volume === undefined) ? (bar.volume ?? 0) / ticks.length : null;
        const forming = { bar, ticks, next: 0, candle: null, volumeEach, batch: 1, delayMs: this.replayIntervalMs, origin: 0 };
        this.paceFormingBar(forming);
        this.replayForming = forming;
        this.applyReplayTicks(count ?? forming.batch);
        this.prefetchTicks();
    }

    /** One tick per interval, batched when the interval is shorter than a frame; the clock
     *  is anchored on the ticks already applied (a resume or a pace change carries on from
     *  there, never jumps). */
    private paceFormingBar(f: NonNullable<EngineOrchestrator['replayForming']>): void {
        f.batch = Math.max(1, Math.ceil(MIN_TICK_UPDATE_MS / this.replayIntervalMs));
        f.delayMs = this.replayIntervalMs * f.batch;
        f.origin = now() - Math.max(0, f.next - 1) * this.replayIntervalMs;
    }

    /** Fold the next `count` ticks into the forming candle; the last one settles the bar. */
    private applyReplayTicks(count: number): void {
        const f = this.replayForming;
        if (!f) return;
        let c = f.candle;
        const stop = Math.min(f.ticks.length, f.next + count);
        for (; f.next < stop; f.next += 1) {
            const t = f.ticks[f.next]!;
            const v = f.volumeEach ?? t.volume ?? 0;
            const hi = Math.max(t.high ?? t.price, t.price);
            const lo = Math.min(t.low ?? t.price, t.price);
            if (c) {
                c = { ...c, high: Math.max(c.high, hi), low: Math.min(c.low, lo), close: t.price, volume: (c.volume ?? 0) + v };
            } else {
                const open = t.open ?? t.price;
                c = { ...barTiming(f.bar), open, high: Math.max(open, hi), low: Math.min(open, lo), close: t.price, volume: v };
            }
        }
        f.candle = c;
        if (f.next >= f.ticks.length) {
            this.finishFormingBar();
            return;
        }
        this.applyBar(c!);
        this.events.emit('replay:tick', { cursorTime: f.bar.time, index: f.next - 1, count: f.ticks.length });
    }

    /** Settle the forming bar on its stored values and announce it revealed. */
    private finishFormingBar(): void {
        const f = this.replayForming;
        if (!f) return;
        this.replayForming = null;
        this.replayTickFetches.delete(f.bar.time);
        this.applyBar(f.bar);
        this.events.emit('replay:tick', { cursorTime: f.bar.time, index: f.ticks.length - 1, count: f.ticks.length });
        this.completeReveal(f.bar);
    }

    /** Put the forming bar back in its stored form, silently — a seek or an end rebuilds
     *  from the tape, which must hold the stored bar. */
    private settleFormingBar(): void {
        const f = this.replayForming;
        if (!f) return;
        this.replayForming = null;
        this.applyBar(f.bar);
    }

    /**
     * A history answer landing mid-replay (a progressive snapshot — the whole answer so far):
     * the tape keeps its cut and its hidden queue; bars older than the tape join its head,
     * bars newer than it join the queue's end.
     */
    private mergeHistoryIntoReplay(bars: OHLCV[]): void {
        const queue = this.replayQueue;
        const head = this.rawBars[0];
        if (!queue || !head) return;
        const tail = queue[queue.length - 1] ?? this.rawBars[this.rawBars.length - 1]!;
        let older = 0;
        while (older < bars.length && bars[older]!.time < head.time) older += 1;
        let newer = bars.length;
        while (newer > older && bars[newer - 1]!.time > tail.time) newer -= 1;
        if (newer < bars.length) queue.push(...bars.slice(newer));
        if (older > 0) {
            this.setBarSeries([...bars.slice(0, older), ...this.rawBars], { preserveView: true });
            this.notifySessionsBars('backfill');
        }
    }

    /** A bar is fully on screen: announce it, and end the replay if it was the last. */
    private completeReveal(bar: OHLCV): void {
        const queue = this.replayQueue;
        if (!queue) return;
        this.events.emit('replay:step', { cursorTime: bar.time, remaining: queue.length });
        if (queue.length === 0) this.endReplay('finished', { restore: true, resume: true });
    }

    /** Ask for the ticks of the next hidden bar ahead of time. */
    private prefetchTicks(): void {
        const next = this.replayQueue?.[0];
        if (next && this.replayTickSource) this.requestTicks(next);
    }

    /** The (shared) tick request of a queued bar — the source runs once per bar. */
    private requestTicks(bar: OHLCV): { ticks: readonly ReplayTick[] | null; done: Promise<void> } {
        const known = this.replayTickFetches.get(bar.time);
        if (known) return known;
        const source = this.replayTickSource!;
        this.replayTickAbort ??= new AbortController();
        const signal = this.replayTickAbort.signal;
        const queue = this.replayQueue ?? [];
        const end = queue[queue.indexOf(bar) + 1]?.time ?? bar.time + this.barIntervalMs();
        const entry: { ticks: readonly ReplayTick[] | null; done: Promise<void> } = { ticks: null, done: Promise.resolve() };
        const land = (ticks: unknown): void => {
            entry.ticks = usableTicks(ticks);
        };
        const fail = (e: unknown): void => {
            if (!signal.aborted) console.warn(`[vela] replay tick source failed — revealing the bar whole (${e instanceof Error ? e.message : String(e)})`);
            land([]);
        };
        try {
            const out = source(bar, { end, signal });
            if (Array.isArray(out)) land(out);
            else entry.done = Promise.resolve(out).then(land, fail);
        } catch (e) {
            fail(e);
        }
        this.replayTickFetches.set(bar.time, entry);
        return entry;
    }

    /** Abort the tick requests in flight and forget the landed ones. */
    private dropTickFetches(): void {
        this.replayTickAbort?.abort();
        this.replayTickAbort = null;
        this.replayTickFetches.clear();
    }

    private clearReplayTimer(): void {
        if (this.replayTimer != null) clearTimeout(this.replayTimer);
        this.replayTimer = null;
        this.replayPlaying = false;
    }

    /**
     * Leave replay. `restore` puts the queued bars back and restarts the consumers over the
     * full history (a market switch skips it: its load replaces everything anyway); `resume`
     * restarts live updates and heals the bars that closed while replaying. A null reason
     * leaves silently — a seek that re-enters right after.
     */
    private endReplay(reason: ReplayEndReason | null, opts: { restore: boolean; resume: boolean }): void {
        const queue = this.replayQueue;
        if (!queue) return;
        this.clearReplayTimer();
        if (opts.restore) this.settleFormingBar();
        else this.replayForming = null;
        this.dropTickFetches();
        this.replayQueue = null;
        // A real end hands back the depth the replay borrowed; a seek keeps it for the re-entry.
        const depth = reason ? this.replayDepth : null;
        if (reason) this.replayDepth = null;
        if (depth) {
            if (depth.bars === undefined) delete this.config.market.bars;
            else this.config.market.bars = depth.bars;
        }
        if (opts.restore) {
            const keep = depth ? (depth.bars ?? 500) : Infinity;
            if (queue.length > 0 || this.rawBars.length > keep) {
                const full = [...this.rawBars, ...queue];
                this.setBarSeries(full.length > keep ? full.slice(full.length - keep) : full);
                this.restartBarConsumers({ blank: false });
            } else if (this.config.live) {
                // Nothing to put back, but natives and the chart-type engine run a replay-time
                // (non-live) form — rebuild them live.
                this.restartNativeIndicators();
                this.restartChartTypeEngine();
            }
        }
        if (opts.resume && this.config.live) {
            this.startLive();
            const last = this.rawBars[this.rawBars.length - 1];
            if (last && this.canHeal()) void this.healGap(last.time);
        }
        if (reason) this.events.emit('replay:end', { reason });
    }

    /**
     * The bars were replaced by a cut or a restore of the SAME market: every consumer re-runs.
     * A cut also blanks the mounted models first — they still paint the hidden bars' values,
     * which must not show until the re-runs land.
     */
    private restartBarConsumers(opts: { blank: boolean }): void {
        if (opts.blank) this.blankIndicatorVisuals();
        this.restartNativeIndicators();
        this.restartChartTypeEngine();
        this.reexecuteIndicators();
    }

    /** The primary symbol as the data layer resolves it, or null if no symbol is set. */
    private qualifiedSymbol(): string | null {
        const market = this.config.market;
        if (!market.symbol) return null;
        // The symbol travels BARE. The `provider` option is a preference the feed already applies
        // (it resolves with the chart's provider as first candidate), never a prefix: welding it
        // here made a hard requirement out of it, so metadata and capability probes were aimed at
        // the configured venue even for a symbol only another venue lists — a 502 on the tick-size
        // request and a capability verdict from the wrong venue after every cross-venue switch.
        return market.symbol;
    }

    /** The user removed the volume indicator — the auto-add must never override that. */
    private volumeOptedOut = false;
    /** The volume auto-add waiting for its symbol's facts (they landed after the first candles). */
    private volumeFactsWait: { symbol: string } | null = null;

    /**
     * Auto-add the built-in volume indicator, unless the symbol's facts say its source has no
     * volume (`SymbolInfo.volume === false`). The load prefetches those facts beside the bars,
     * so they are usually known by now; when they are still in flight the add waits for them
     * rather than holding the first paint, and {@link pendingNativeIndicators} reports it.
     */
    private maybeAutoAddVolume(): void {
        if (!this.config.volume || this.volumeOptedOut || !this.renderer.setNativeData) return; // off, opted out, or no layer
        if (!nativeIndicatorEntry('volume')) return;
        const known = this.feed.symbolInfo?.(this.config.market);
        const symbol = this.qualifiedSymbol();
        if (known === undefined && symbol && this.symbolFactsComing(symbol)) {
            const wait = { symbol };
            this.volumeFactsWait = wait;
            void this.dataControl
                .symbolInfo(symbol)
                .catch(() => undefined)
                .then((info) => {
                    if (this.volumeFactsWait !== wait) return; // destroyed meanwhile
                    this.volumeFactsWait = null;
                    // A switch to another symbol meanwhile drops the add, as a switch before
                    // the first candles does: only the first market gets one.
                    if (this.qualifiedSymbol() !== symbol || this.volumeOptedOut) return;
                    if (info?.volume !== false) this.addNativeIndicator('volume');
                });
            return;
        }
        if (known?.volume !== false) this.addNativeIndicator('volume');
    }

    /** Whether `symbol`'s facts will still arrive: the registry routes it to a provider that
     *  answers them. Offline data and a custom feed state facts synchronously or not at all. */
    private symbolFactsComing(symbol: string): boolean {
        if (this.config.market.data?.length) return false;
        const resolved = this.dataControl.resolve(symbol);
        return !!resolved && typeof this.dataControl.providerInstance(resolved.provider)?.getSymbolInfo === 'function';
    }

    /** The facts the renderer was last handed (see {@link syncSymbolFacts}); null = unknown. */
    private facts: SymbolFacts | null = null;
    /** Bumped per facts probe and at destroy: only the latest probe may apply its answer. */
    private factsProbe = 0;

    /** The facts in force for the chart's symbol (a copy), null while unknown. */
    symbolFacts(): SymbolFacts | null {
        return this.facts ? { ...this.facts } : null;
    }

    /**
     * Apply cached display facts immediately. After the bar load, also await the provider's
     * refresh so a cached tick size can change once new metadata lands. Ignore an answer
     * superseded by a symbol switch or a newer probe.
     */
    private syncSymbolFacts({ refresh = false } = {}): void {
        const probe = ++this.factsProbe;
        const symbol = this.qualifiedSymbol();
        this.renderer.setSymbolName?.(symbol ? parseSymbol(symbol).ticker : undefined);
        const known = this.feed.symbolInfo?.(this.config.market);
        this.applySymbolFacts(symbolFactsOf(known));
        if (!symbol || this.config.market.data?.length || (known !== undefined && !refresh)) return;
        void this.dataControl
            .symbolInfo(symbol)
            .catch(() => undefined)
            .then((info) => {
                if (this.factsProbe !== probe || this.qualifiedSymbol() !== symbol) return;
                if (info !== undefined) this.applySymbolFacts(symbolFactsOf(info));
            });
    }

    private applySymbolFacts(facts: SymbolFacts | null): void {
        const prev = this.facts;
        const mintickChanged = prev?.mintick !== facts?.mintick;
        if (prev === facts || (prev && facts && prev.ohlc === facts.ohlc && prev.volume === facts.volume && prev.pipsize === facts.pipsize && !mintickChanged)) return;
        this.facts = facts;
        if (mintickChanged) this.renderer.setPricePrecision?.(facts?.mintick);
        this.renderer.setSymbolFacts?.(facts);
        this.events.emit('symbol:facts', { symbol: this.config.market.symbol ?? 'TEST', facts: this.symbolFacts() });
    }

    /** The native types the chart is about to add on its own — the volume auto-add while it
     *  waits for its symbol's facts. SYNC, for persistence snapshots (see the facade). */
    pendingNativeIndicators(): string[] {
        const wait = this.volumeFactsWait;
        if (!wait || wait.symbol !== this.qualifiedSymbol() || this.volumeOptedOut) return [];
        return this.presentNativeIndicators().includes('volume') ? [] : ['volume'];
    }

    /**
     * React to a price-style change. Two styles carry requirements beyond drawing:
     * a plugin style may need its data engine running, `'heikinashi'` a bar-stream
     * transform. Both syncs are idempotent, so the umbrella just fans out.
     */
    private syncPriceStyle(style: unknown): void {
        if (typeof style === 'string') this.priceStyle = style as PriceStyle;
        this.syncBarTransform(style);
        this.syncChartTypeEngine(style);
    }

    /**
     * Drive a chart type's DATA engine from the price style: entering a style whose
     * registered definition carries `dataEngine` starts (or resumes) that engine; leaving
     * suspends it. Engines are per-chart, created lazily on first entry, and stopped only
     * at destroy — a style flip is a cheap suspend/resume, not a rebuild.
     */
    private syncChartTypeEngine(style: unknown): void {
        const id = typeof style === 'string' ? style : null;
        const def = chartType(id);
        const want = def?.dataEngine ? id : null;
        if (want === this.activeEngineStyle) return;
        if (this.activeEngineStyle) this.suspendTypeEngine(this.typeEngines.get(this.activeEngineStyle));
        this.activeEngineStyle = want;
        if (want) void this.startChartTypeEngine(want);
    }

    /** Start (or resume) the active style's data engine, once bars are loaded. */
    private async startChartTypeEngine(id: string): Promise<void> {
        if (!this.renderer.setNativeData) return; // a renderer without native layers — the style draws plain
        await this.readyPromise;
        if (this.activeEngineStyle !== id) return; // the style left again while loading
        const existing = this.typeEngines.get(id);
        if (existing) {
            this.suspendedEngines.delete(existing); // before resume(): its re-push must land
            existing.resume();
            return;
        }
        const def = chartType(id);
        if (!def?.dataEngine) return;
        const engine = def.dataEngine();
        this.typeEngines.set(id, engine);
        // Seed the stored settings BEFORE start (a pre-start onSettings is pure
        // configuration by contract), so the engine's first fetch already runs on
        // the user's values — never on schema defaults they edited away.
        const stored = this.typeSettings.get(id);
        if (stored) engine.onSettings?.(stored);
        // Only the chart's current, unsuspended engine reaches the scene — an engine stopped
        // by a rebuild (market switch, replay) or suspended mid-fetch still holds this host.
        const reachesScene = (): boolean => this.typeEngines.get(id) === engine && !this.suspendedEngines.has(engine);
        engine.start({
            symbol: this.config.market.symbol ?? 'TEST',
            timeframe: this.config.market.timeframe ?? '60',
            live: (this.config.live ?? false) && this.replayQueue === null,
            session: this.servedSession(),
            bars: () => this.bars,
            data: this.dataControl,
            pushData: (data) => {
                if (reachesScene()) this.renderer.setNativeData?.(id, data);
            },
            pushPending: (ranges) => {
                if (reachesScene()) this.renderer.setNativeData?.(`${id}-pending`, ranges);
            },
        });
    }

    /**
     * Apply (or drop) the style's bar transform. The transform field flips SYNCHRONOUSLY —
     * a pre-load style change is picked up by init's `setBarSeries`. With bars loaded, the
     * view is rebuilt in place (viewport preserved) and every Pine indicator re-executes:
     * its input data changed wholesale, which a streaming session's incremental context
     * cannot absorb. Natives computed from `ctx.bars()` re-run over the new candles (a
     * synthetic price style is their source too); layer natives that read the renderer's
     * bars per frame ignore the poke.
     */
    private syncBarTransform(style: unknown): void {
        const transform = barTransformFor(style);
        if (transform === this.barTransform) return; // singletons per style — identity is enough
        this.barTransform = transform;
        if (this.rawBars.length === 0) return;
        this.bars = transform ? transform.full(this.rawBars) : this.rawBars;
        this.renderer.setBars(this.bars, { preserveView: true });
        this.reexecuteIndicators();
        if (this.switchingMarket) return; // the restart after the load computes over the new view anyway
        for (const record of this.registry.all()) {
            if (record.native?.started && record.renderHandle && !record.hidden) this.pokeNative(record);
        }
    }

    /**
     * Blank every mounted indicator's painted output — series data, fills, backgrounds,
     * price lines, drawings, bar colors, trades — while keeping the mount (legend row,
     * pane, settings) intact, via the same idempotent-by-id remount an input edit uses.
     * Called on a market identity switch: the fresh models arrive only after the new
     * bars load, so nothing blanked here is ever restored — each consumer's re-run
     * remounts a full model over it.
     */
    private blankIndicatorVisuals(): void {
        for (const record of this.registry.all()) {
            if (record.hidden || !record.renderHandle || !record.model) continue;
            record.model = blankedModel(record.model);
            record.renderHandle = this.mountIndicator(record.model);
            record.pendingStructural = true; // the next model remounts; never a patch over the blank
            this.setLoading(record, true);
        }
    }

    /** Stop + re-run every visible Pine indicator (its input bars changed wholesale). */
    private reexecuteIndicators(): void {
        for (const record of this.registry.all()) {
            if (record.hidden || !record.session) continue;
            this.stopSession(record);
            record.pendingStructural = true; // every value changed → full remount, not a patch
            record.pendingCause = 'market';
            this.setLoading(record, true);
            const handle = this.handles.get(record.id);
            if (handle) this.executeIndicator(record.id, handle);
        }
    }

    private onBar(bar: OHLCV): void {
        // A live bar on a chart whose load came back empty means the source does have data:
        // the load most likely failed on a transient error, so ask for the history again.
        // The bar itself still applies below — a refill never holds live updates back.
        if (this.refilling) this.refillBuffer.push(bar);
        else if (this.historyMissing && Date.now() - this.lastRefillAt >= this.refillDelayMs) {
            this.refillBuffer = [bar];
            void this.refillHistory();
        }
        if (this.healing) {
            this.healBuffer.push(bar); // replayed once the backfill lands (ordering preserved)
            return;
        }
        // Continuity check: a bar far ahead of the last one means live updates were MISSED —
        // browsers throttle timers in hidden tabs (and can freeze sockets), so bars close unseen
        // and the poll/stream only ever carries the newest one. Backfill the hole through the
        // feed's ranged fetch instead of pushing a discontinuous bar. Provider-agnostic: every
        // provider serves `getBars({ from })`. Within the cooldown a discontinuity is accepted
        // as a real market gap (an empty interval on an illiquid symbol) — no refetch loop.
        const last = this.rawBars[this.rawBars.length - 1];
        if (last && this.canHeal() && bar.time > last.time + this.barIntervalMs() * GAP_FACTOR && Date.now() - this.lastHealAt > HEAL_COOLDOWN_MS) {
            this.healBuffer.push(bar);
            void this.healGap(last.time);
            return;
        }
        this.applyBar(bar);
    }

    /**
     * THE outbound bar seam for a full series load: store the raw series, derive the view
     * (identity when no transform), and hand the view to the renderer. Everything downstream
     * (engines via `getBars`, natives, visible-range presets) reads `this.bars` — the view.
     */
    private setBarSeries(raw: OHLCV[], opts?: { preserveView?: boolean; clearing?: boolean }): void {
        this.rawBars = raw;
        this.bars = this.barTransform ? this.barTransform.full(raw) : raw;
        this.renderer.setBars(this.bars, {
            preserveView: opts?.preserveView,
            variableDuration: isVariableDurationTimeframe(this.config.market.timeframe ?? ''),
        });
        // The first PAINTED batch ends the loading state — on a deep history that is the quick
        // preview, well before the load pipeline completes. Only a non-empty series counts: the
        // switch-time CLEARING call says so explicitly, and an empty COMPLETED load is closed
        // by loadMarket's finally instead (a style re-derivation over empty bars mid-load must
        // not end a load still in flight).
        if (!opts?.clearing && this.bars.length > 0) this.endLoad();
    }

    /**
     * Reconcile one live bar into the canonical array + renderer (no gap detection). The raw
     * bar lands in {@link rawBars}; the VIEW bar is derived incrementally (a transform needs
     * only the previous view bar — O(1) per tick) and index-stays aligned with the raw series.
     * The `'bar'` event carries the RAW bar (a data event, not a display event). `notify`
     * signals the indicator sessions too — a heal passes false and notifies ONCE for the whole
     * batch instead (a session re-run is a full re-execution over the canonical array, so per-bar
     * notifications during a backfill are pure waste).
     */
    private applyBar(bar: OHLCV, notify = true): void {
        const last = this.rawBars[this.rawBars.length - 1];
        let viewBar = bar;
        if (last && isSameBar(last, bar)) {
            this.rawBars[this.rawBars.length - 1] = bar;
            // The forming candle refined — its values are still provisional.
            this.barCause = 'tick';
            if (this.barTransform) {
                // Replacing the FORMING bar: the previous view bar is the one BEFORE it.
                viewBar = this.barTransform.next(bar, this.bars[this.bars.length - 2]);
                this.bars[this.bars.length - 1] = viewBar;
            }
        } else if (!last || isNewerBar(bar, last)) {
            this.rawBars.push(bar);
            // A new bar opened, so the one before it is now FINAL — the distinction
            // `script:run` carries as `cause: 'bar'`.
            this.barCause = 'bar';
            if (this.barTransform) {
                viewBar = this.barTransform.next(bar, this.bars[this.bars.length - 1]);
                this.bars.push(viewBar);
            }
        } else {
            this.reviseClosedBar(bar);
            return;
        }

        this.renderer.updateBar(viewBar);
        this.events.emit('bar', bar);
        // During a backfill a tick is tagged 'backfill' too — policy-A sessions hold their
        // run either way, and the eventual 'complete' run reads the tick from the array.
        if (notify) this.notifySessionsBars(this.historyState === 'backfill' ? 'backfill' : undefined);
    }

    /**
     * A bar for a candle that already closed: its final values, which some sources confirm
     * only after the next candle has opened. It replaces that candle, so the live chart ends
     * up matching what a reload of the history shows. No `'bar'` event (hosts read the latest
     * price from it) and no session notification: scripts read the corrected candle from the
     * canonical array on their next run. A bar that matches no held candle is dropped.
     */
    private reviseClosedBar(bar: OHLCV): void {
        if (isVariableDurationTimeframe(this.config.market.timeframe ?? '')) return;
        const i = closedBarIndex(this.rawBars, bar);
        if (i < 0 || sameBarValues(this.rawBars[i]!, bar)) return;
        this.rawBars[i] = bar;
        if (!this.barTransform) {
            this.renderer.updateBar(bar);
            return;
        }
        // A derived bar opens from the one before it: every view bar from the revised one on changes.
        for (let k = i; k < this.rawBars.length; k += 1) {
            this.bars[k] = this.barTransform.next(this.rawBars[k]!, this.bars[k - 1]);
            this.renderer.updateBar(this.bars[k]!);
        }
    }

    /**
     * Signal every live session that the bars changed: streamed sessions markDirty (re-execute
     * the forming bar), static-live sessions (visible-range scripts) full-re-run with the new
     * tail. Both value-patch the result. The reason travels to the ENGINE (which owns run
     * policy): no reason = live tick, `'backfill'`/`'complete'` bracket a history backfill.
     */
    private notifySessionsBars(reason?: BarsChangeReason): void {
        if (this.switchingMarket) return; // old sessions must not run over the incoming market's bars
        // A backfill chunk (or the run released by its completion) is still the script's
        // FIRST look at the history, whichever bar arrived last.
        const cause: ScriptRunCause = reason ? 'history' : this.barCause;
        for (const record of this.registry.all()) {
            if (!record.renderHandle || record.hidden) continue;
            if (record.session) {
                record.pendingCause = cause;
                record.session.notifyBars(reason);
            } else if (record.native) this.pokeNative(record);
        }
        if (this.activeEngineStyle) this.typeEngines.get(this.activeEngineStyle)?.onBars?.();
    }

    /**
     * Tell a native its bars changed. A `waitsForHistory` native ignores every change while
     * the history is still loading — a backfill chunk, a deeper snapshot, a tick arriving
     * meanwhile — and its output stays on its bars through the anchor its emit carried.
     * Once the history is complete, a held one starts and a running one re-runs.
     */
    private pokeNative(record: IndicatorRecord): void {
        const native = record.native!;
        if (!native.descriptor.waitsForHistory) {
            native.instance.onBars();
            return;
        }
        if (this.historyState === 'backfill') return;
        if (native.heldForHistory) {
            native.heldForHistory = false;
            const handle = this.handles.get(record.id);
            if (handle) void this.startNativeIndicator(record.id, handle);
            return;
        }
        if (native.started) native.instance.onBars();
    }

    /** Start the natives still held for a history that has completed without poking them
     *  (a depth-only switch finishes its trim while the switch gates every poke). */
    private releaseHeldNatives(): void {
        if (this.historyState === 'backfill') return;
        for (const record of this.registry.all()) {
            if (record.native?.heldForHistory && !record.hidden) this.pokeNative(record);
        }
    }

    /** Gap healing needs a ranged feed, a provider-backed series (offline `data` has no
     *  source), and a fixed-duration timeframe (variable-duration series have no fixed
     *  bar interval to detect missed bars against). */
    private canHeal(): boolean {
        return !!this.feed.loadRange && !this.config.market.data?.length && !isVariableDurationTimeframe(this.config.market.timeframe ?? '');
    }

    /** Duration of one chart bar in ms (for live-bar continuity checks). */
    private barIntervalMs(): number {
        return timeframeToMs(this.config.market.timeframe ?? '60');
    }

    /**
     * Backfill missed live bars: re-fetch from the LAST KNOWN bar's open time (so its stale
     * mid-formation close is corrected too) through "now", and replay the result — plus any live
     * ticks that arrived during the fetch — through the normal reconciler. Heals every miss cause
     * the same way: background-tab throttling, socket reconnects, system sleep, network blips.
     */
    private async healGap(fromMs: number): Promise<void> {
        const gen = this.generation;
        this.healing = true;
        this.lastHealAt = Date.now();
        try {
            const bars = await this.feed.loadRange!(this.config.market, { from: fromMs });
            if (this.generation !== gen) return; // market switched / chart destroyed mid-heal — drop the stale bars
            if (this.replayQueue) return; // replay began mid-heal — these bars lie past its cursor
            for (const b of bars) this.applyBar(b, false);
        } catch (e) {
            // Transient — the buffered ticks still apply; a later discontinuity re-triggers the
            // heal. A permanent refusal ends the market's updates instead.
            if (isDataUnavailableError(e)) this.marketUnavailable(gen, e);
        } finally {
            // A superseded heal leaves the state alone: setMarket/destroy already reset it,
            // and replaying its buffer would push the OLD market's bars into the new array.
            if (this.generation === gen && !this.replayQueue) {
                this.healing = false;
                const pending = this.healBuffer;
                this.healBuffer = [];
                for (const b of pending) this.applyBar(b, false);
                // ONE session notification for the whole heal: bars applied per-bar above (renderer +
                // 'bar' events keep their per-bar granularity), but the engines re-execute just once.
                this.notifySessionsBars(this.historyState === 'backfill' ? 'backfill' : undefined);
            }
        }
    }

    /**
     * Fetch the history again after a load that came back empty while live bars arrive. On
     * success the history replaces the bars streamed so far (those received meanwhile are
     * re-applied on top) and every consumer re-runs over it, as after a load. An answer that
     * is still empty leaves the live bars in place and doubles the wait before the next try;
     * after {@link REFILL_MAX_ATTEMPTS} of them the source is taken to have no history.
     */
    private async refillHistory(): Promise<void> {
        const gen = this.generation;
        this.refilling = true;
        this.lastRefillAt = Date.now();
        this.refillAttempts += 1;
        try {
            let bars: OHLCV[] = [];
            try {
                bars = await this.feed.load(this.config.market);
            } catch (e) {
                if (isDataUnavailableError(e)) return this.marketUnavailable(gen, e);
                // Any other failure is one more empty answer.
            }
            // A switch, destroy, replay or refusal meanwhile owns the chart now.
            if (this.generation !== gen || !this.refilling || this.replayQueue) return;
            if (bars.length === 0) {
                if (this.refillAttempts >= REFILL_MAX_ATTEMPTS) this.historyMissing = false;
                else this.refillDelayMs = Math.min(this.refillDelayMs * 2, REFILL_MAX_MS);
                return;
            }
            this.historyMissing = false;
            const streamed = this.refillBuffer;
            // The host was told this load ended with no bars and a complete, empty history.
            // The same market loads again here, so it is told again: a `load:start` /
            // `load:end` pair around the new series, then a second `history:complete`.
            this.beginLoad(false);
            this.setBarSeries(bars);
            for (const b of streamed) this.applyBar(b, false);
            // These are the chart's first candles when the load that failed was a streamed one.
            if (!this.barLayersActive) this.activateBarLayers();
            this.restartBarConsumers({ blank: false });
            this.events.emit('history:complete', { reason: 'depth', oldestTime: this.rawBars[0]?.time ?? 0, barsLoaded: this.rawBars.length });
        } finally {
            if (this.generation === gen) {
                this.refilling = false;
                this.refillBuffer = [];
            }
        }
    }

    /**
     * Register a scripting engine for a language. Last registration wins:
     * re-registering replaces the engine (with a dev-console warning). Running
     * indicators keep the engine they were started with — only later addIndicator
     * calls use the replacement, so a swap never disrupts live work.
     */
    registerEngine(language: string, engine: ScriptingEngine): void {
        const existing = this.engines.get(language);
        if (existing && existing !== engine) {
            console.warn(
                `[vela] re-registering scripting engine for language "${language}"; ` +
                    `replacing ${existing.constructor.name} with ${engine.constructor.name}.`,
            );
        }
        this.engines.set(language, engine);
    }

    addIndicator(source: string, options: AddIndicatorOptions = {}): IndicatorHandle {
        const id = this.claimIndicatorId(options.id);
        const title = options.title ?? 'Indicator';
        // The same resolution `engineFor` applies at prepare: `defaultLanguage` never changes.
        const handle = new IndicatorHandleImpl(id, title, this, source, undefined, options.language ?? this.defaultLanguage);
        this.handles.set(id, handle);
        this.registry.add({ id, title, source, options, inputValues: { ...(options.inputs ?? {}) }, propValues: { ...(options.props ?? {}) } });
        void this.startIndicator(id, source, options, handle);
        return handle;
    }

    /**
     * Add a NATIVE (core-computed, no Pine engine) indicator by registered type — a first-class
     * indicator that shares the registry, handle, legend, settings, and lifecycle events. SINGLE
     * INSTANCE per type unless the descriptor opts into `multiInstance`: a second add of a
     * single-instance type returns the existing handle; a multi-instance type gets a fresh
     * instance every time. Unknown type ⇒ a fail-soft handle that never mounts (mirrors
     * addIndicator). Built-in single-instance types: `'volume'`, `'vpvr'`.
     */
    addNativeIndicator(type: string, options: { inputs?: Record<string, InputValue>; presetDefault?: boolean } = {}): IndicatorHandle {
        const descriptor = nativeIndicatorEntry(type);
        if (!descriptor?.multiInstance) {
            const existing = this.registry.all().find((r) => r.native?.type === type);
            if (existing) return this.handles.get(existing.id) ?? new IndicatorHandleImpl(existing.id, existing.title, this, undefined, type);
        }

        const id = this.registry.nextId('native', (candidate) => this.handles.has(candidate));
        const title = descriptor ? textOf(this.i18n, descriptor.title) : type;
        const handle = new IndicatorHandleImpl(id, title, this, undefined, type);
        this.handles.set(id, handle);
        if (!descriptor) {
            console.warn(`[vela] addNativeIndicator("${type}") — no native indicator registered for this type.`);
            return handle;
        }
        // A fresh add takes the user's saved default (see `presets`), under any explicit input.
        const saved = options.presetDefault ? this.presets.defaultOf(nativePresetKey(type)) : null;
        const declared = descriptor.defaultInputs();
        const fromPreset = saved ? presetValuesFor(descriptor.inputsSchema(), saved.inputs, (inp) => declared[inp.key] ?? inp.defval) : {};
        const inputValues = { ...declared, ...fromPreset, ...(options.inputs ?? {}) };
        this.registry.add({ id, title, source: type, inputValues, propValues: {}, native: { type, instance: descriptor.create(), descriptor } });
        handle.setSchema(descriptor.inputsSchema());
        void this.startNativeIndicator(id, handle);
        return handle;
    }

    /** The key an indicator's saved settings are filed under (see `presets`): its native type,
     *  or a script's language and declared title. Null for an unknown id, or a script that has
     *  not been prepared yet. */
    presetKeyOf(id: string): string | null {
        const record = this.registry.get(id);
        if (!record) return null;
        if (record.native) return nativePresetKey(record.native.type);
        return record.prepared ? scriptPresetKey(record.prepared.language, record.prepared.meta.title) : null;
    }

    /** The native types present on the chart, one entry per INSTANCE in registry order (a
     *  multi-instance type repeats) — SYNC (registry state; no support probe). */
    presentNativeIndicators(): string[] {
        return this.registry
            .all()
            .map((r) => r.native?.type)
            .filter((t): t is string => !!t);
    }

    /**
     * The catalog of registered native-indicator types with their live state on THIS chart: each
     * entry's `supported` (applies to the current symbol) and `present` (at least one instance
     * added — a second add of a single-instance type is a no-op). Powers a host "add native
     * indicator" menu that can gate + de-duplicate. Async because a descriptor's `isSupported` may
     * probe the provider for a required capability.
     */
    async availableNativeIndicators(): Promise<NativeIndicatorInfo[]> {
        const symbol = this.qualifiedSymbol();
        const present = new Set(this.presentNativeIndicators());
        return Promise.all(
            nativeIndicatorEntries()
                .filter((d) => d.catalog !== false)
                .map(async (d) => ({
                    type: d.type,
                    title: textOf(this.i18n, d.title),
                    supported: await this.isNativeSupported(d, symbol),
                    present: present.has(d.type),
                    beta: d.beta,
                    ...(d.multiInstance ? { multiInstance: true } : {}),
                })),
        );
    }

    /**
     * Resolve a descriptor's support for the current symbol: no `isSupported` ⇒ always supported;
     * an `isSupported` but no symbol set ⇒ can't decide, treat as unsupported; a throw ⇒ unsupported.
     */
    private async isNativeSupported(
        descriptor: { isSupported?(symbol: string, data: DataControl): boolean | Promise<boolean> },
        symbol: string | null,
    ): Promise<boolean> {
        if (!descriptor.isSupported) return true;
        if (!symbol) return false;
        try {
            return await descriptor.isSupported(symbol, this.dataControl);
        } catch {
            return false;
        }
    }

    /** IndicatorController: re-run an indicator with merged input overrides (Pine session OR native instance). */
    applyInputs(id: string, values: Record<string, InputValue>): void {
        const record = this.registry.get(id);
        if (!record || (!record.session && !record.native)) return;
        record.inputValues = { ...record.inputValues, ...values };
        this.inputsChanged(record);
    }

    replaceInputs(handle: IndicatorHandleImpl, values: Record<string, InputValue>): void {
        const record = this.registry.get(handle.id);
        if (!record || this.handles.get(handle.id) !== handle) return;
        if (!record.native && !record.prepared) {
            record.pendingInputs = { ...values };
            return;
        }
        record.inputValues = replacementValues(handle.inputs, values, record.native?.descriptor.defaultInputs());
        this.inputsChanged(record, handle);
    }

    private inputsChanged(record: IndicatorRecord, replacement?: IndicatorHandleImpl): void {
        const { id, native } = record;
        // Reflect the new value in the open dialog immediately (the model arrives async).
        if (record.renderHandle) this.renderer.setIndicatorInputs(record.renderHandle, record.inputValues, undefined, replacement ? 'replace' : undefined);
        // The next emitted model structurally remounts (input changes can restructure).
        record.pendingStructural = true;
        // Spinner during the re-compute (Pine only — native indicators drive their own status).
        if (!record.hidden && !record.native) this.setLoading(record, true);
        record.pendingCause = 'inputs';
        if (!replacement) {
            if (record.session) record.session.update(record.inputValues);
            else if (native && !record.hidden) native.instance.setInputs(record.inputValues);
        } else if (native) {
            if (record.hidden && native.started) {
                // A suspended instance would resume its old settings. Start fresh on show.
                this.stopNativeInstance(native);
                native.instance = native.descriptor.create();
            } else if (!record.hidden && native.started) {
                native.instance.setInputs(record.inputValues);
            }
        } else if (!record.hidden && this.switchingMarket !== 'reload') {
            // Session.update may merge its argument into private engine state. Only a
            // fresh session can forget old keys. A market switch already starts one.
            this.stopSession(record);
            this.executeIndicator(id, replacement);
        }
        this.events.emit('indicator:inputs', { id });
    }

    /** IndicatorController: the CURRENT stored input values (defaults merged with edits). */
    inputValuesOf(id: string): Record<string, InputValue> {
        return { ...this.registry.get(id)?.inputValues };
    }

    /** IndicatorController: the CURRENT declaration-prop overrides. */
    propValuesOf(id: string): Record<string, InputValue> {
        return { ...this.registry.get(id)?.propValues };
    }

    /** IndicatorController: re-run an indicator with merged declaration-prop overrides.
     *  Same lifecycle as {@link applyInputs} — a prop change replays the whole script.
     *  Script indicators only: natives have no declaration props. */
    applyProps(id: string, values: Record<string, InputValue>): void {
        const record = this.registry.get(id);
        if (!record?.session) return;
        record.propValues = { ...record.propValues, ...values };
        // Reflect the new value in the open dialog immediately (the model arrives async).
        if (record.renderHandle) this.renderer.setIndicatorInputs(record.renderHandle, record.inputValues, record.propValues);
        record.pendingStructural = true;
        if (!record.hidden) this.setLoading(record, true);
        record.pendingCause = 'inputs';
        record.session.update(record.inputValues, record.propValues);
        this.events.emit('indicator:inputs', { id });
    }

    /**
     * IndicatorController: replace a SCRIPT indicator's source in place (see
     * {@link IndicatorHandle.updateCode}). Prepare-first: the running session keeps
     * computing until the new source has compiled; then the new code runs on TRIAL until
     * its first model lands, and a failure before that puts the previous code back.
     * Natives have no script — warn and leave them alone.
     */
    updateCode(id: string, source: string): Promise<CodeUpdateResult> {
        const record = this.registry.get(id);
        const handle = this.handles.get(id);
        if (!record || !handle) return Promise.resolve({ ok: false, error: new Error(`[vela] updateCode("${id}") — the indicator is no longer on the chart.`) });
        if (record.native) {
            console.warn(`[vela] updateCode("${id}") — a native indicator has no script to update.`);
            return Promise.resolve({ ok: false, error: new Error(`[vela] updateCode("${id}") — a native indicator has no script to update.`) });
        }
        const busy = record.pendingSource !== undefined || record.codeTrial !== undefined;
        if (!busy && source === record.source) return Promise.resolve({ ok: true, error: null });
        return new Promise<CodeUpdateResult>((resolve) => {
            (record.codeWaiters ??= []).push(resolve);
            // Already on its way (being prepared, or on trial with nothing newer pending):
            // this call simply joins the chain.
            if (record.pendingSource === source || (record.pendingSource === undefined && record.codeTrial && record.source === source)) return;
            record.pendingSource = source;
            void this.swapSource(id, source, handle);
        });
    }

    private async swapSource(id: string, source: string, handle: IndicatorHandleImpl): Promise<void> {
        const engine = this.registry.get(id)?.engine ?? this.engineFor(this.registry.get(id)?.options?.language);
        let prepared: PreparedScript;
        try {
            prepared = await engine.prepare(source, id);
        } catch (err) {
            const record = this.registry.get(id);
            // Only the LATEST pending edit reports; a superseded one failing is noise.
            if (record?.pendingSource === source) {
                record.pendingSource = undefined;
                this.rejectCode(id, record, handle, err);
            }
            return;
        }
        const record = this.registry.get(id);
        // Removed, or superseded by a later updateCode, while preparing.
        if (!record || record.pendingSource !== source) return;
        record.pendingSource = undefined;
        // The restore point is the last code KNOWN to run: an edit landing while another
        // is still on trial keeps that trial's restore point, not the unproven trial.
        const previous: CodeSnapshot = record.codeTrial?.previous ?? {
            source: record.source,
            engine: record.engine,
            prepared: record.prepared,
            inputValues: record.inputValues,
            propValues: record.propValues,
            inputs: [...handle.inputs],
            props: [...handle.props],
        };
        // Values survive on the keys (or titles) the new schema still declares, unless they
        // still sit on the OLD declared default — those follow the declaration. Settled
        // here, before the first run, so the new code computes once with its final values.
        record.inputValues = record.pendingInputs
            ? replacementValues(prepared.inputs, record.pendingInputs)
            : valuesOnSchema(prepared.inputs, record.inputValues, record.prepared?.inputs);
        record.pendingInputs = undefined;
        record.propValues = valuesOnSchema(prepared.props ?? [], record.propValues, record.prepared?.props);
        record.source = source;
        record.engine = engine;
        record.prepared = prepared;
        handle.setSource(source);
        handle.setSchema(prepared.inputs);
        handle.setPropsSchema(prepared.props ?? []);
        this.stopSession(record);
        record.pendingStructural = true; // the first model of the new source remounts over the old visuals
        record.pendingCause = 'code';
        // A hidden indicator computes nothing, so the compile check is all there is to wait
        // for: it adopts the new code now, and showing runs it.
        if (record.hidden) {
            record.codeTrial = undefined;
            if (record.renderHandle) this.renderer.setIndicatorInputs(record.renderHandle, record.inputValues, record.propValues);
            this.settleCode(record, { ok: true, error: null });
            return;
        }
        record.codeTrial = { previous };
        if (record.renderHandle) {
            this.renderer.setIndicatorInputs(record.renderHandle, record.inputValues, record.propValues);
            this.setLoading(record, true);
        } else {
            this.mountLoadingPlaceholder(id, record); // updated before its first prepare ever landed
        }
        this.executeIndicator(id, handle);
        // No bars, no run: the session emits nothing until bars land, so there is no first
        // model to wait for — the compile check stands in for it, as for a hidden one.
        if (this.bars.length === 0 && record.codeTrial) {
            record.codeTrial = undefined;
            this.settleCode(record, { ok: true, error: null });
        }
    }

    /** Resolve every `updateCode` caller waiting on this record's chain of edits. */
    private settleCode(record: IndicatorRecord, result: CodeUpdateResult): void {
        const waiters = record.codeWaiters;
        record.codeWaiters = undefined;
        if (waiters) for (const resolve of waiters) resolve(result);
    }

    /**
     * An update failed — at prepare, or on trial before its first model. A trial puts the
     * previous code back (source, engine, prepared script, values, schema) and restarts it;
     * its visuals were never dropped, so the chart keeps painting throughout. Then the
     * failure reports the usual way and every waiting caller learns it.
     */
    private rejectCode(id: string, record: IndicatorRecord, handle: IndicatorHandleImpl, err: unknown): void {
        const trial = record.codeTrial;
        record.codeTrial = undefined;
        this.fail(id, handle, err);
        if (trial) {
            const p = trial.previous;
            this.stopSession(record);
            record.source = p.source;
            record.engine = p.engine;
            record.prepared = p.prepared;
            record.inputValues = p.inputValues;
            record.propValues = p.propValues;
            handle.setSource(p.source);
            handle.setSchema(p.inputs);
            handle.setPropsSchema(p.props);
            record.pendingStructural = true;
            record.pendingCause = undefined;
            if (record.renderHandle) this.renderer.setIndicatorInputs(record.renderHandle, record.inputValues, record.propValues);
            if (!record.hidden) this.executeIndicator(id, handle);
        }
        const error = err instanceof Error ? err : new Error(String(err));
        this.settleCode(record, { ok: false, error });
    }

    /** IndicatorController: tear down an indicator and (if now empty) its pane. */
    /** Live handles of every indicator on the chart (script + native), insertion order. */
    listIndicators(): IndicatorHandle[] {
        return [...this.handles.values()];
    }

    /** Read-only engine-context snapshot for one indicator (null: no capability / not run). */
    getIndicatorContext(id: string, select?: ContextSelect): Promise<EngineContextSnapshot | null> {
        const session = this.registry.get(id)?.session;
        return session?.getContext?.(select) ?? Promise.resolve(null);
    }

    removeIndicator(id: string): void {
        const record = this.registry.remove(id);
        // Removing the auto-added volume is a USER decision — make it stick: the
        // auto-add fires on every load (first paint of every market), so without the
        // opt-out a removed volume resurrected on the next symbol/timeframe switch.
        if (record?.native?.type === 'volume') this.volumeOptedOut = true;
        if (record) this.settleCode(record, { ok: false, error: new Error(`[vela] updateCode("${id}") — the indicator was removed.`) });
        if (record) this.stopSession(record);
        // A native added hidden and never started (a restored ledger entry) has nothing
        // to tear down — and its `stop()` may not expect to run without a context.
        if (record?.native) this.stopNativeInstance(record.native);
        this.handles.delete(id);
        if (record?.renderHandle) this.renderer.removeIndicator(record.renderHandle);
        const paneId = record?.model?.paneId;
        // A pane can now hold several indicators — only drop it when the last one leaves.
        if (paneId && paneId !== 'price' && !this.paneStillUsed(paneId)) {
            this.renderer.removePane(paneId);
            this.forgetPane(paneId);
            this.events.emit('pane:changed', undefined);
        }
        this.events.emit('indicator:removed', { id });
    }

    /**
     * IndicatorController: hide or show an indicator. Hiding **suspends** it — a Pine indicator's
     * session is stopped (and a native instance suspended), so it's never poked on bar/viewport/input
     * and consumes no resources, while the renderer drops its visuals and keeps the legend row marked
     * hidden. Showing resumes: a Pine indicator re-executes (cached prepared), a native instance
     * resumes + re-emits. Visuals were dropped on hide, so the next model re-mounts.
     */
    setVisible(id: string, visible: boolean): void {
        const record = this.registry.get(id);
        if (!record || record.hidden === !visible) return;
        record.hidden = !visible;
        this.handles.get(id)?.setVisibleState(visible);
        if (!visible) {
            this.stopSession(record);
            // Hidden mid-trial: the code compiled and a hidden indicator computes nothing,
            // so the update stands — the same outcome as updating a hidden indicator.
            if (record.codeTrial) {
                record.codeTrial = undefined;
                this.settleCode(record, { ok: true, error: null });
            }
            // Only a RUNNING instance is suspended: a record hidden right after its add
            // (a restored hidden ledger entry) has not started yet, so there is nothing
            // to suspend — and the instance's suspend() is entitled to assume start() ran.
            if (record.native?.started) record.native.instance.suspend();
            if (record.renderHandle) this.renderer.setIndicatorVisible?.(record.renderHandle, false);
            // Hidden before anything mounted (a restored ledger entry hides the record
            // right after add, before start): the row must exist anyway, or the
            // indicator is unreachable — there is no eye to unhide it with. Natives
            // mount here; a Pine record mounts via mountLoadingPlaceholder once its
            // prepare completes (prepare runs regardless of visibility).
            else if (record.native) this.mountHiddenNativeRow(id, record);
        } else {
            if (record.renderHandle) this.renderer.setIndicatorVisible?.(record.renderHandle, true);
            record.pendingStructural = true; // visuals dropped on hide → next model re-mounts
            if (record.native) {
                if (record.native.stale || !record.native.started) {
                    // The instance was re-created for a NEW market while hidden (`stale`),
                    // or was ADDED hidden and never started (a restored hidden ledger entry —
                    // startNativeIndicator bails on hidden records): resume() would either
                    // revive the old market's compute or poke a context-less instance.
                    // Start the instance instead.
                    record.native.stale = false;
                    const handle = this.handles.get(id);
                    if (handle) void this.startNativeIndicator(id, handle);
                } else {
                    record.native.instance.resume();
                }
            } else {
                this.setLoading(record, true); // spinner on the kept legend row while re-executing
                const handle = this.handles.get(id);
                if (handle) this.executeIndicator(id, handle);
            }
        }
        // Announce the change so host UIs (object tree, custom legends) reflect the new
        // eye/dim state immediately — the toggle can come from the in-chart legend, so a
        // tree that only re-renders on its own actions would otherwise lag until a poll.
        this.events.emit('indicator:visibility', { id, visible });
    }

    setLegendValuesVisible(handle: IndicatorHandleImpl, visible: boolean | null): void {
        const { id } = handle;
        if (this.handles.get(id) !== handle || handle.legendValuesVisible === visible) return;
        handle.setLegendValuesState(visible);
        const mounted = this.registry.get(id)?.renderHandle;
        if (mounted) this.renderer.setLegendValuesVisible?.(mounted, visible);
        this.events.emit('indicator:legendValues', { id, visible });
    }

    /** An override can be restored before a row exists and outlive any individual mount. */
    private mountIndicator(model: IndicatorModel) {
        const mounted = this.renderer.mountIndicator(model);
        const override = this.handles.get(model.id)?.legendValuesVisible;
        if (override != null) this.renderer.setLegendValuesVisible?.(mounted, override);
        return mounted;
    }

    ready(): Promise<void> {
        return this.readyPromise;
    }

    /** A renderer-agnostic snapshot of the graphic elements generated so far (the deterministic oracle signal). */
    inspect(): SceneInspection {
        // Native indicators sort to the top of the list (stable otherwise). A record still
        // loading holds only its legend placeholder — it has generated nothing yet, so skip it.
        const records = [...this.registry.all()].filter((r) => !r.loading).sort((a, b) => (b.native ? 1 : 0) - (a.native ? 1 : 0));
        return inspectModels(records.map((r) => r.model).filter((m): m is IndicatorModel => m != null));
    }

    resize(): void {
        this.renderer.resize();
    }

    /**
     * Swap the app theme live: re-skins the renderer (surfaces, axes, legends, in-chart
     * chrome) and emits `theme:changed` so host chrome around the chart follows. No-ops
     * when the resolved theme is already active — which also breaks the echo when a host
     * reacts to `theme:changed` by calling back into `setTheme`.
     */
    setTheme(theme: VelaTheme): void {
        const cur = this.config.theme;
        const keys = new Set([...Object.keys(theme), ...Object.keys(cur)] as Array<keyof VelaTheme>);
        if ([...keys].every((k) => theme[k] === cur[k])) return;
        this.config.theme = theme;
        this.renderer.setTheme(theme);
        this.events.emit('theme:changed', theme);
    }

    /** The current visible time range (left/right bar times), or null before data loads. */
    getVisibleRange(): VisibleRange | null {
        return this.renderer.getVisibleRange();
    }

    /** Set the visible time range explicitly (epoch-ms `from`/`to`). */
    setVisibleRange(range: VisibleRange): void {
        this.renderer.setVisibleRange(range);
    }

    /** Pan by a fraction of the visible width (positive ⇒ toward the latest bars).
     *  Prefers the renderer's drag-equivalent pan; falls back to an instant shift of
     *  the visible range for renderers without one. */
    panBy(fraction: number): void {
        if (this.renderer.panBy) {
            this.renderer.panBy(fraction);
            return;
        }
        const r = this.renderer.getVisibleRange();
        if (!r) return;
        const delta = (r.to - r.from) * fraction;
        this.renderer.setVisibleRange({ from: r.from + delta, to: r.to + delta });
    }

    /** Frame a named preset (e.g. `'1M'`, `'YTD'`, `'ALL'`) over the loaded bars. Every
     *  preset ends on the newest bar, so the frame keeps the configured right margin past it
     *  (as scroll-to-latest and the first fit do) — "Reset chart view" frames `'ALL'`. */
    setVisibleRangePreset(preset: VisibleRangePreset): void {
        const range = presetToRange(preset, this.bars);
        if (range) this.renderer.setVisibleRange(range, { rightMargin: true });
    }

    /** Whether this chart is currently suspended via {@link suspend}. */
    isSuspended(): boolean {
        return this.suspended;
    }

    /**
     * Suspend live data updates and shrink renderer backing stores while pausing frame
     * scheduling. Live connections will not reopen until {@link resume}.
     */
    suspend(): void {
        if (this.suspended) return;
        this.suspended = true;
        this.stopLive();
        this.renderer.setSuspended?.(true);
    }

    /**
     * Resume a suspended chart: restore renderer backing stores, restart live updates,
     * and backfill any bars that closed while suspended without relying on visibility events.
     */
    resume(): void {
        if (!this.suspended) return;
        this.suspended = false;
        this.renderer.setSuspended?.(false);
        if (this.switchingMarket || this.replayQueue) return;
        this.startLive();
        if (this.config.live && this.unavailableGen !== this.generation) {
            const last = this.rawBars[this.rawBars.length - 1];
            if (last && !this.healing && this.canHeal()) void this.healGap(last.time);
        }
    }

    destroy(): void {
        this.bumpGeneration(); // abandon backfill loops/loads mid-flight + release superseded setMarket awaiters
        this.volumeFactsWait = null;
        this.factsProbe += 1; // a facts answer landing after destroy must not reach the renderer
        this.resolveHistoryComplete(); // never leave historyComplete() awaiters hanging
        this.clearReplayTimer();
        this.replayQueue = null;
        this.replayForming = null;
        this.replayCarrying = null;
        this.dropTickFetches();
        this.replayDepth = null;
        this.replayLoading = null;
        this.stopLive();
        if (this.viewportTimer != null) clearTimeout(this.viewportTimer);
        this.viewportUnsub?.();
        this.paneActionUnsub?.();
        this.legendValuesUnsub?.();
        this.priceStyleWillChangeUnsub?.();
        this.priceStyleWillChangeUnsub = null;
        // native instances free their own caches/timers in stop()
        for (const record of this.registry.all()) {
            this.settleCode(record, { ok: false, error: new Error('[vela] updateCode — the chart was destroyed.') });
            this.stopSession(record);
            if (record.native) this.stopNativeInstance(record.native);
        }
        for (const engine of this.typeEngines.values()) engine.stop(); // chart-type data engines (SDK)
        this.typeEngines.clear();
        this.activeEngineStyle = null;
        this.unresolvedUnsub?.();
        this.unresolvedUnsub = null;
        this.feed.destroy?.(); // parked waits would otherwise outlive the chart
        this.drawings.destroy();
        this.marks.destroy();
        this.renderer.destroy();
        this.events.clear();
    }

    // ── internals ───────────────────────────────────────────────

    /**
     * The id a new script indicator runs under: the host's when supplied, else a minted
     * one. A host id is opaque but must be a non-empty string, and it must not be live
     * on this chart — a duplicate is a programming error surfaced synchronously, never
     * renamed behind the caller's back (the whole point of supplying one is that
     * `handle.id` equals what was passed). "Live" reads both the records and the handle
     * map: a fail-soft handle never enters the registry but still owns its id.
     */
    private claimIndicatorId(requested: string | undefined): string {
        if (requested === undefined) return this.registry.nextId('ind', (candidate) => this.handles.has(candidate));
        if (typeof requested !== 'string' || requested.length === 0) {
            throw new TypeError('[vela] addIndicator: `id` must be a non-empty string');
        }
        if (this.handles.has(requested) || this.registry.get(requested)) {
            throw new Error(`[vela] addIndicator: indicator id "${requested}" is already live on this chart`);
        }
        return requested;
    }

    private async startIndicator(id: string, source: string, options: AddIndicatorOptions, handle: IndicatorHandleImpl): Promise<void> {
        try {
            await this.readyPromise;
            if (!this.registry.get(id)) return;

            // Let the renderer paint the post-fetch frame (e.g. the "Running…" status)
            // before the engine's synchronous transpile + execution monopolizes the
            // main thread — otherwise the UI stays frozen on the pre-execution frame
            // for the whole run.
            await yieldToPaint();
            const record = this.registry.get(id);
            if (!record) return; // removed during the yield

            const engine = this.engineFor(options.language);
            record.engine = engine;

            const prepared = await engine.prepare(source, id);
            // Removed while preparing (a host re-applying a saved chart takes its scripts off
            // and puts them back): a placeholder mounted now would be a loading row no one
            // owns, never run and never removed. A server-side engine's prepare is a network
            // round trip, so this window is real.
            if (this.registry.get(id) !== record) return;
            // An updateCode that landed during this prepare owns the record now — the
            // original source must not overwrite the replacement's schema and session.
            if (record.source !== source) return;
            record.prepared = prepared;
            // A fresh add takes the user's saved default for this script (see `presets`),
            // under any explicit input — before the first run, so it computes once.
            const presetKey = options.presetDefault ? scriptPresetKey(prepared.language, prepared.meta.title) : null;
            const saved = presetKey ? this.presets.defaultOf(presetKey) : null;
            if (record.pendingInputs) {
                record.inputValues = replacementValues(prepared.inputs, record.pendingInputs);
                record.pendingInputs = undefined;
            } else {
                record.inputValues = { ...presetValuesFor(prepared.inputs, saved?.inputs), ...record.inputValues };
            }
            handle.setSchema(prepared.inputs);
            const propDefaults: Record<string, InputValue> = saved?.props ? presetValuesFor(prepared.props ?? [], saved.props) : {};
            if (!saved?.props) for (const prop of prepared.props ?? []) propDefaults[prop.key] = prop.defval;
            record.propValues = { ...propDefaults, ...record.propValues };
            handle.setPropsSchema(prepared.props ?? []);

            // Mount a legend-only placeholder BEFORE the (possibly long) execution, so
            // the indicator appears immediately with a loading spinner instead of the
            // UI staying blank until the first computed model lands.
            this.mountLoadingPlaceholder(id, record);
            this.executeIndicator(id, handle);
        } catch (err) {
            // A removed indicator's failure is nobody's to report.
            if (this.handles.get(id) !== handle) return;
            this.fail(id, handle, err);
        }
    }

    private stopSession(record: IndicatorRecord): void {
        if (record.execution) record.execution.stopped = true;
        const session = record.session;
        record.session = undefined;
        session?.stop();
    }

    /**
     * Start (or restart) the engine session for an already-prepared indicator and route its
     * models to {@link applyModel}. Used by the initial run and by {@link setVisible} on show.
     * No-op while the indicator is hidden — a hidden indicator must not hold a live session.
     */
    private executeIndicator(id: string, handle: IndicatorHandleImpl): void {
        const record = this.registry.get(id);
        if (!record || !record.engine || !record.prepared || record.hidden) return;
        // Stream only when the chart is live, the script is NOT viewport-dependent, and the
        // engine can stream. Viewport scripts + non-streaming engines take the static path.
        const mode: 'static' | 'live' = this.config.live && !record.prepared.reactsToViewport && record.engine.capabilities.streaming ? 'live' : 'static';
        const execution = { stopped: false };
        record.execution = execution;
        const active = () => !execution.stopped && record.execution === execution;
        const session = record.engine.execute(
            {
                prepared: record.prepared,
                market: this.market(),
                bars: this.bars,
                getBars: () => this.bars,
                fetchSeries: (sym, tf, range) => this.fetchSeries(sym, tf, range),
                inputs: record.inputValues,
                props: record.propValues,
                visibleRange: this.currentVisibleRange(),
                mode,
                // Mid-backfill session starts (add / re-show / price-style re-execute) let the
                // ENGINE decide whether to run now or hold for the 'complete' notification.
                historyState: this.historyState,
            },
            {
                onModel: (model) => {
                    if (!active()) return;
                    // Read BEFORE applyModel: it is what announces the indicator, and the
                    // consumed cause must not leak into the next model.
                    const first = !record.announced;
                    const cause = record.pendingCause ?? 'history';
                    // A deferred (output-free while loading) model counts as no run at all:
                    // the pending cause stays for the real run, and no events fire.
                    if (!this.applyModel(id, model) || record.execution !== execution) return;
                    record.pendingCause = undefined;
                    if (record.codeTrial) {
                        record.codeTrial = undefined; // the new code ran: it is the code now
                        this.settleCode(record, { ok: true, error: null });
                    }
                    this.emitContextChanged(id); // throttled — streamed ticks collapse to ~1/s
                    if (record.execution === execution) this.emitScriptRun(id, cause, first);
                },
                onAlert: (a) => {
                    if (!active()) return;
                    // A replayed bar runs the live path, so a script alerts on it as on a live
                    // bar — but it is history: announcing it would pass the past off as a
                    // live signal (toasts, bell, host notifications).
                    if (this.replayQueue || this.replayCarrying) return;
                    // The chart-level event names its source — the indicator's effective
                    // display title (host override, else the script's own; the same rule
                    // the legend announce uses) — hosts render alerts from many
                    // indicators on one surface (the shells' bell menu).
                    const indicator = record.options?.title ?? record.prepared?.meta.title ?? record.title;
                    this.events.emit('alert', { ...a, indicator });
                    handle.emit('alert', { id: a.id, message: a.message, title: a.title, time: a.time });
                },
                onWarning: (w) => {
                    if (active()) this.events.emit('warning', w);
                },
                onError: (err) => {
                    if (!active()) return;
                    // A failure while the code is on trial (before its first model) rolls
                    // the update back; any later failure is the code's own.
                    if (record.codeTrial) this.rejectCode(id, record, handle, err);
                    else this.fail(id, handle, err);
                },
            },
        );
        // A synchronous error can roll back a code trial, or a ready handler can
        // replace inputs before execute returns. Keep the newer session in both cases.
        if (!active()) {
            session.stop();
            return;
        }
        record.session = session;
        // A synchronous engine can emit its model DURING the execute call above — before
        // record.session exists, so the gated emit inside onModel missed. Fire once now
        // that the session (and its optional getContext) is attached; throttling dedupes.
        this.emitContextChanged(id);
    }

    /**
     * Start a native indicator's compute (after first bars are loaded). It pushes its visuals via
     * `ctx.emit`, which the orchestrator wraps into a full {@link IndicatorModel} and routes through
     * the SAME {@link applyModel} mount/patch path as a Pine indicator — so the legend, pane routing,
     * settings dialog, and events all come for free. No engine, no `prepared`, no `session`.
     */
    private async startNativeIndicator(id: string, handle: IndicatorHandleImpl): Promise<void> {
        try {
            await this.readyPromise;
            const record = this.registry.get(id);
            if (!record?.native || record.hidden) return; // removed/hidden during the await
            const native = record.native;
            if (native.started) return; // a release raced another start of the same instance
            if (native.descriptor.waitsForHistory && this.historyState === 'backfill') {
                native.heldForHistory = true;
                this.mountNativePlaceholder(id, record);
                return;
            }
            native.heldForHistory = false;
            const channel = this.nativeChannel(record);
            // One context per start: once the instance is stopped, nothing it left in flight
            // may reach the scene (a stopped market's payload, or a removed indicator's).
            let alive = true;
            const secondaryUnsubs: Unsubscribe[] = [];
            native.revokeContext = () => {
                alive = false;
                for (const off of secondaryUnsubs.splice(0)) off();
            };
            const ctx: NativeIndicatorContext = {
                id,
                symbol: this.config.market.symbol ?? 'TEST',
                timeframe: this.config.market.timeframe ?? '60',
                live: this.config.live && this.replayQueue === null,
                session: this.servedSession(),
                bars: () => this.bars,
                data: this.dataControl,
                fetchSeries: (symbol, timeframe, range) =>
                    this.fetchSeries(symbol, timeframe, { ...(this.servedSession() ? { session: this.servedSession() } : {}), ...range }),
                subscribeSeries: (symbol, timeframe, onBar) => {
                    if (!alive || !this.config.live || this.replayQueue !== null) return () => {};
                    const parsed = parseExtendedTicker(symbol);
                    const cfg: MarketConfig = {
                        symbol: parsed.symbol,
                        timeframe,
                        ...(this.servedSession() ? { session: this.servedSession() } : {}),
                    };
                    const rawOff = this.feed.subscribe(cfg, (bar) => {
                        if (alive) onBar(bar);
                    });
                    const off: Unsubscribe = () => {
                        const idx = secondaryUnsubs.indexOf(off);
                        if (idx >= 0) secondaryUnsubs.splice(idx, 1);
                        rawOff();
                    };
                    secondaryUnsubs.push(off);
                    return off;
                },
                emit: (out) => {
                    if (alive) this.applyModel(id, this.buildNativeModel(record, out, this.bars[0]?.time));
                },
                pushData: (data) => {
                    if (alive) this.renderer.setNativeData?.(channel, data);
                },
                setStatus: (status) => {
                    if (alive && record.renderHandle && !record.hidden) this.renderer.setIndicatorStatus?.(record.renderHandle, status);
                },
            };
            // A synchronous first emit can hide or replace the instance from a ready handler.
            native.started = true;
            native.instance.start(ctx, record.inputValues);
        } catch (err) {
            this.fail(id, handle, err);
        }
    }

    /** The renderer-layer channel a native instance's `pushData` lands on: the type itself
     *  for a single-instance type (the layer id doubles as the channel), a per-instance
     *  channel for a `multiInstance` type — otherwise every instance would overwrite the
     *  one layer. Stamped on the model so the renderer mounts a dedicated layer for it. */
    private nativeChannel(record: IndicatorRecord): string {
        const { type, descriptor } = record.native!;
        return descriptor.multiInstance ? nativeInstanceChannel(type, record.id) : type;
    }

    /**
     * Wrap a native indicator's emitted visuals into a full IndicatorModel, tagged `native`.
     * `anchorTime` is the first bar the output is index-aligned to — the chart's first bar
     * when it emitted. Without it the renderer pins the output's first slot to whatever the
     * first bar is NOW, so history landing in front of a computed output (or the oldest
     * bars trimmed under it) would slide the whole plot by that many bars.
     */
    private buildNativeModel(record: IndicatorRecord, out: NativeIndicatorOutput, anchorTime?: number): IndicatorModel {
        const d = record.native!.descriptor;
        const type = record.native!.type;
        const channel = this.nativeChannel(record);
        const titleSrc = out.title ?? d.title;
        const shortSrc = out.shortTitle !== undefined ? out.shortTitle : out.title !== undefined ? undefined : d.shortTitle;
        const title = out.title !== undefined ? textOf(this.i18n, out.title) : record.title;
        if (out.title !== undefined) {
            record.title = title;
            const h = this.handles.get(record.id);
            if (h) h.title = title;
        }
        const displayTitle = messageOnly(titleSrc);
        const displayShorttitle = messageOnly(shortSrc);
        const paneHint = out.paneHint ?? d.paneHint;
        const overlay = out.paneHint !== undefined ? out.paneHint === 'price' : d.overlay;
        return {
            id: record.id,
            title,
            ...(shortSrc !== undefined ? { shorttitle: textOf(this.i18n, shortSrc) } : {}),
            ...(displayTitle ? { displayTitle } : {}),
            ...(displayShorttitle ? { displayShorttitle } : {}),
            overlay,
            paneHint,
            ...(out.ownScale ? { ownScale: true } : {}),
            ...(out.percentBaseline !== undefined ? { percentBaseline: out.percentBaseline } : {}),
            ...(out.priceAxisLabel ? { priceAxisLabel: true } : {}),
            native: { type, ...(channel !== type ? { channel } : {}) },
            ...(anchorTime != null ? { anchorTime } : {}),
            ...(d.legend === false ? { legend: false } : {}),
            ...(out.paneAxis != null ? { paneAxis: out.paneAxis } : {}),
            series: out.series ?? [],
            fills: out.fills ?? [],
            backgrounds: out.backgrounds ?? [],
            priceLines: out.priceLines ?? [],
            ...(out.lines ? { lines: out.lines } : {}),
            ...(out.boxes ? { boxes: out.boxes } : {}),
            ...(out.labels ? { labels: out.labels } : {}),
            ...(out.polylines ? { polylines: out.polylines } : {}),
            ...(out.linefills ? { linefills: out.linefills } : {}),
            ...(out.tables ? { tables: out.tables } : {}),
            inputs: d.inputsSchema(),
            inputValues: record.inputValues,
        };
    }

    /**
     * Mount an EMPTY model for a just-prepared Pine indicator: the legend row (title,
     * gear, eye, ✕ — all functional) and its routed pane appear immediately with a
     * loading spinner, while the engine computes. The first computed model remounts
     * over it in place (`pendingStructural`), clears the spinner, and only THEN fires
     * `indicator:added`/`ready` — so event semantics and `inspect()` (which skips
     * loading records) still mean "the indicator produced output".
     *
     * A HIDDEN record mounts too — dimmed, no spinner (its session never starts while
     * hidden, so nothing is computing and no model will ever arrive to mount the row
     * later). Without this an indicator ADDED hidden (a restored ledger/ext entry) had
     * no legend row at all: invisible AND unreachable — the eye that unhides it never
     * existed. The hidden mount announces immediately for the same reason: the "first
     * computed model" that normally announces cannot come until the indicator is shown,
     * and host UIs (object tree, landing watchers) must know it exists NOW.
     */
    private mountLoadingPlaceholder(id: string, record: IndicatorRecord): void {
        if (record.renderHandle || !record.prepared) return;
        const meta = record.prepared.meta;
        const model: IndicatorModel = {
            id,
            // Deliberately the FULL title, never a shorttitle: while the script loads the
            // legend identifies it by its full name; the compact shorttitle arrives with
            // the first computed model and takes over from there.
            title: record.options?.title ?? meta.title,
            overlay: meta.overlay,
            paneHint: meta.overlay ? 'price' : 'new',
            series: [],
            fills: [],
            backgrounds: [],
            priceLines: [],
            inputs: record.prepared.inputs,
            inputValues: record.inputValues,
            ...(record.prepared.props ? { props: record.prepared.props, propValues: record.propValues } : {}),
        };
        const paneId = this.routePane(id, model, record.options ?? {});
        this.placeModel(model, id, paneId);
        record.model = model; // keeps pane routing + remove-time pane cleanup consistent
        const paneCreated = this.ensurePaneFor(paneId);
        record.renderHandle = this.mountIndicator(model);
        if (paneCreated) this.events.emit('pane:changed', undefined);
        record.pendingStructural = true; // the first computed model remounts over the placeholder
        if (record.hidden) {
            this.renderer.setIndicatorVisible?.(record.renderHandle, false);
            this.announce(record, this.handles.get(id));
            return;
        }
        this.setLoading(record, true);
    }

    /**
     * Mount the legend row for a NATIVE indicator that is being hidden BEFORE it ever
     * started (a restored-hidden ledger entry: `startNativeIndicator` bails on hidden
     * records, so no model — and therefore no row — would ever mount). The native
     * counterpart of {@link mountLoadingPlaceholder}'s hidden branch: an empty model
     * carries the title + inputs schema, the renderer marks the row hidden, and the
     * announce makes the indicator visible to host UIs. Showing later STARTS the
     * instance (the `started` flag path) and its first emit remounts over this row.
     */
    private mountHiddenNativeRow(id: string, record: IndicatorRecord): void {
        if (record.renderHandle || !record.native) return;
        const model = this.buildNativeModel(record, {});
        const paneId = this.routePane(id, model, record.options ?? {});
        this.placeModel(model, id, paneId);
        record.model = model;
        const paneCreated = this.ensurePaneFor(paneId);
        record.renderHandle = this.mountIndicator(model);
        if (paneCreated) this.events.emit('pane:changed', undefined);
        record.pendingStructural = true; // the first emit after show remounts over this row
        this.renderer.setIndicatorVisible?.(record.renderHandle, false);
        this.announce(record, this.handles.get(id));
    }

    /**
     * The legend row of a native HELD for the history (see `waitsForHistory`): an empty
     * model with the title and inputs schema, spinning, not announced — exactly a script
     * indicator's loading placeholder, so `ready`/`indicator:added` and `inspect()` still
     * mean "it produced output". A record that already has a row (restarted over a new
     * market, or shown again) keeps it and only spins. The first emit remounts over it.
     */
    private mountNativePlaceholder(id: string, record: IndicatorRecord): void {
        record.pendingStructural = true;
        if (!record.renderHandle) {
            const model = this.buildNativeModel(record, {});
            const paneId = this.routePane(id, model, record.options ?? {});
            this.placeModel(model, id, paneId);
            record.model = model;
            const paneCreated = this.ensurePaneFor(paneId);
            record.renderHandle = this.mountIndicator(model);
            if (paneCreated) this.events.emit('pane:changed', undefined);
        }
        this.setLoading(record, true);
    }

    /** Flip the record's loading state and reflect it in the legend row (spinner on/off). */
    private setLoading(record: IndicatorRecord, loading: boolean): void {
        record.loading = loading;
        if (record.renderHandle && !record.hidden) this.renderer.setIndicatorStatus?.(record.renderHandle, loading ? 'loading' : 'idle');
    }

    /** Make sure the renderer has the pane; true when it is new to the layout (the caller
     *  emits `pane:changed` once the indicator's model sits on it, so `list()` shows it). */
    private ensurePaneFor(paneId: string): boolean {
        const created = !this.paneOrder.includes(paneId);
        if (created) this.paneOrder.push(paneId);
        // No heightWeight: the renderer keeps the weight an existing pane already has.
        this.renderer.ensurePane({
            id: paneId,
            kind: paneId === 'price' ? 'price' : 'study',
            order: this.paneOrder.indexOf(paneId),
        });
        return created;
    }

    /** True when any (still-registered) indicator sits on the given pane. */
    private paneStillUsed(paneId: string): boolean {
        for (const r of this.registry.all()) if (r.model?.paneId === paneId) return true;
        return false;
    }

    /** Drop a now-empty pane from the order + collapse/maximize mirror. */
    private forgetPane(paneId: string): void {
        const i = this.paneOrder.indexOf(paneId);
        if (i > 0) this.paneOrder.splice(i, 1); // never remove 'price' (index 0)
        this.collapsedPanes.delete(paneId);
        if (this.maximizedPaneId === paneId) this.maximizedPaneId = null;
    }

    /** Adopt the chart's translator (one object for the chart's lifetime). */
    setTranslator(i18n: Translator): void {
        this.i18n = i18n;
        this.drawings.relocalize(); // the toolbar went out before the chart's translator arrived
    }

    /** The chart's language changed: the drawing toolbar's labels and native indicators'
     *  names, as the handles, the pane listing and script runs report them, follow it. The
     *  renderer re-reads the display names it shows on its own. */
    relocalize(): void {
        this.drawings.relocalize();
        for (const r of this.registry.all()) {
            const d = r.native?.descriptor;
            if (!d) continue;
            // Preserve per-instance dynamic string titles (e.g. a compared symbol's ticker)
            // — only re-translate titles backed by a translatable MessageDescriptor.
            const titleMsg = r.model ? r.model.displayTitle : d.title;
            if (titleMsg !== undefined) {
                r.title = textOf(this.i18n, titleMsg);
                const handle = this.handles.get(r.id);
                if (handle) handle.title = r.title;
                if (r.model) r.model.title = r.title;
            }
            if (r.model) {
                const shortMsg = r.model.displayShorttitle;
                if (shortMsg !== undefined) r.model.shorttitle = textOf(this.i18n, shortMsg);
            }
        }
    }

    // ── pane management (PaneController — backs chart.panes) ──────

    paneManagementSupported(): boolean {
        return this.renderer.capabilities.paneManagement === true && typeof this.renderer.setIndicatorPane === 'function';
    }

    listPanes(): PaneInfo[] {
        const byPane = new Map<string, PaneInfo['indicators']>();
        for (const r of this.registry.all()) {
            const model = r.model;
            if (!model) continue;
            if (model.legend === false) continue; // host-owned chrome: no row anywhere, the handle is the control
            const paneId = model.paneId ?? 'price';
            if (!byPane.has(paneId)) byPane.set(paneId, []);
            byPane.get(paneId)!.push({
                id: r.id,
                title: model.title || r.title,
                ...(model.shorttitle ? { shorttitle: model.shorttitle } : {}),
                ownScale: model.ownScale === true,
            });
        }
        const panes: PaneInfo[] = [];
        for (const paneId of this.paneOrder) {
            // The price pane always shows; a study pane only while it holds indicators.
            if (paneId !== 'price' && !byPane.has(paneId)) continue;
            const heightWeight = this.renderer.paneHeightWeight?.(paneId) ?? null;
            panes.push({
                id: paneId,
                kind: paneId === 'price' ? 'price' : 'study',
                order: panes.length,
                collapsed: this.collapsedPanes.has(paneId),
                maximized: this.maximizedPaneId === paneId,
                ...(heightWeight !== null ? { heightWeight } : {}),
                indicators: byPane.get(paneId) ?? [],
            });
        }
        return panes;
    }

    movePane(paneId: string, dir: 'up' | 'down'): void {
        if (paneId === 'price') return; // price stays pinned on top
        const existing = this.existingPaneIds();
        const i = existing.indexOf(paneId);
        if (i < 0) return;
        const j = dir === 'up' ? i - 1 : i + 1;
        // Never move above the price pane (index 0) or past the last pane.
        if (j <= 0 || j >= existing.length) return;
        [existing[i], existing[j]] = [existing[j]!, existing[i]!];
        this.reorderPanes(existing);
        this.events.emit('pane:moved', { paneId, dir });
    }

    removePaneAndIndicators(paneId: string): void {
        if (paneId === 'price') return;
        for (const r of [...this.registry.all()]) if (r.model?.paneId === paneId) this.removeIndicator(r.id);
    }

    collapsePane(paneId: string, collapsed: boolean): void {
        // Collapsing the maximized pane restores the split first: a pane is never collapsed
        // and maximized at once (it would paint nothing but its legend strip).
        if (collapsed && this.maximizedPaneId === paneId) {
            this.maximizedPaneId = null;
            this.renderer.setPaneMaximized?.(null);
        }
        if (collapsed) this.collapsedPanes.add(paneId);
        else this.collapsedPanes.delete(paneId);
        this.renderer.setPaneCollapsed?.(paneId, collapsed);
        this.events.emit('pane:changed', undefined);
    }

    maximizePane(paneId: string | null): void {
        // Maximizing a collapsed pane expands it first; restoring the split later leaves it
        // expanded.
        if (paneId !== null && this.collapsedPanes.delete(paneId)) this.renderer.setPaneCollapsed?.(paneId, false);
        this.maximizedPaneId = paneId;
        this.renderer.setPaneMaximized?.(paneId);
        this.events.emit('pane:changed', undefined);
    }

    setPaneHeightWeight(paneId: string, weight: number): void {
        if (!this.renderer.setPaneHeightWeight) {
            console.warn('[vela] the active renderer does not support pane sizing — chart.panes.setHeightWeight ignored.');
            return;
        }
        if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0) {
            console.warn(`[vela] chart.panes.setHeightWeight: weight must be a positive number (got ${String(weight)}).`);
            return;
        }
        if (!this.existingPaneIds().includes(paneId)) {
            console.warn(`[vela] chart.panes.setHeightWeight: no pane "${paneId}".`);
            return;
        }
        this.renderer.setPaneHeightWeight(paneId, weight);
        this.events.emit('pane:changed', undefined);
    }

    /** IndicatorController/PaneController: move (or merge) an indicator to another pane. */
    moveIndicator(id: string, target: MoveTarget): void {
        if (!this.paneManagementSupported() || !this.renderer.setIndicatorPane) {
            console.warn('[vela] the active renderer does not support moving indicators between panes.');
            return;
        }
        const record = this.registry.get(id);
        if (!record?.renderHandle || !record.model) return;
        const model = record.model;
        const oldPaneId = model.paneId ?? 'price';
        const resolved = this.resolveMoveTarget(id, model, target);
        if (!resolved) return;
        const { paneId, ownScale, insert } = resolved;
        if (paneId === oldPaneId && (model.ownScale === true) === ownScale) return; // no-op

        if (insert) this.insertPaneOrder(paneId, insert);
        else if (!this.paneOrder.includes(paneId)) this.paneOrder.push(paneId);

        model.ownScale = ownScale;
        record.paneLocked = true; // recomputes must honor this placement, not re-route by default
        this.placeModel(model, id, paneId);
        this.ensurePaneFor(paneId);
        this.renderer.setIndicatorPane(record.renderHandle, paneId, { ownScale });

        if (oldPaneId !== 'price' && oldPaneId !== paneId && !this.paneStillUsed(oldPaneId)) {
            this.renderer.removePane(oldPaneId);
            this.forgetPane(oldPaneId);
        }
        this.reorderPanes(this.existingPaneIds());
        this.events.emit('indicator:moved', { id, paneId });
        this.events.emit('pane:changed', undefined);
    }

    /** Resolve a move target to a concrete pane id + own-scale flag + optional insertion. */
    private resolveMoveTarget(
        id: string,
        model: IndicatorModel,
        target: MoveTarget,
    ): { paneId: string; ownScale: boolean; insert?: { before?: string; after?: string } } | null {
        if (target === 'price' || (typeof target === 'object' && 'pane' in target && target.pane === 'price')) {
            // Merge onto price: a price-unit overlay (declared overlay=true) keeps sharing the
            // price scale; anything else gets its own scale column.
            return { paneId: 'price', ownScale: !model.overlay };
        }
        if ('pane' in target) {
            if (!this.existingPaneIds().includes(target.pane)) return null;
            return { paneId: target.pane, ownScale: true };
        }
        // A brand-new pane: the indicator owns it (shares its scale with itself → no own-scale column).
        // The natural name `pane-${id}` collides with this indicator's OWN pane when it is the
        // master (that pane was seeded from its id), which the move's no-op guard would then reject —
        // so pick an id distinct from both the current pane and every existing pane.
        const spec = target.newPane === true ? {} : target.newPane;
        return { paneId: this.freshPaneId(id, model.paneId ?? 'price'), ownScale: false, insert: spec };
    }

    /** A study-pane id unique among existing panes and distinct from `avoid` (the indicator's current pane). */
    private freshPaneId(id: string, avoid: string): string {
        const taken = new Set(this.existingPaneIds());
        let paneId = `pane-${id}`;
        for (let n = 2; paneId === avoid || taken.has(paneId); n += 1) paneId = `pane-${id}-${n}`;
        return paneId;
    }

    /** Splice a pane id into the order relative to a neighbor (default: bottom). */
    private insertPaneOrder(paneId: string, at: { before?: string; after?: string }): void {
        const i = this.paneOrder.indexOf(paneId);
        if (i > 0) this.paneOrder.splice(i, 1);
        let idx = this.paneOrder.length;
        if (at.before && this.paneOrder.includes(at.before)) idx = this.paneOrder.indexOf(at.before);
        else if (at.after && this.paneOrder.includes(at.after)) idx = this.paneOrder.indexOf(at.after) + 1;
        if (idx < 1) idx = 1; // never above the price pane
        this.paneOrder.splice(idx, 0, paneId);
    }

    /** Pane ids that currently exist (price + study panes holding ≥1 indicator), in order. */
    private existingPaneIds(): string[] {
        return this.paneOrder.filter((p) => p === 'price' || this.paneStillUsed(p));
    }

    /** Apply a new pane order to the mirror + renderer. */
    private reorderPanes(order: string[]): void {
        this.paneOrder.length = 0;
        this.paneOrder.push(...order);
        this.renderer.orderPanes?.(order);
        this.events.emit('pane:changed', undefined);
    }

    /** React to a renderer-initiated pane action (hover buttons / double-clicks). */
    private handlePaneAction(a: PaneAction): void {
        switch (a.type) {
            case 'remove':
                this.removePaneAndIndicators(a.paneId);
                break;
            case 'move': {
                // The renderer already reordered — mirror it (swap with the neighbor).
                const existing = this.existingPaneIds();
                const i = existing.indexOf(a.paneId);
                const j = a.dir === 'up' ? i - 1 : i + 1;
                if (i > 0 && j > 0 && j < existing.length) {
                    [existing[i], existing[j]] = [existing[j]!, existing[i]!];
                    this.paneOrder.length = 0;
                    this.paneOrder.push(...existing);
                    this.events.emit('pane:changed', undefined);
                    this.events.emit('pane:moved', { paneId: a.paneId, dir: a.dir });
                }
                break;
            }
            case 'collapse':
                if (a.collapsed) this.collapsedPanes.add(a.paneId);
                else this.collapsedPanes.delete(a.paneId);
                // Never record a pane as both collapsed and maximized, whatever order a renderer reports in.
                if (a.collapsed && this.maximizedPaneId === a.paneId) this.maximizedPaneId = null;
                this.events.emit('pane:changed', undefined);
                break;
            case 'maximize':
                this.maximizedPaneId = a.maximized ? a.paneId : null;
                if (a.maximized) this.collapsedPanes.delete(a.paneId);
                this.events.emit('pane:changed', undefined);
                break;
            case 'resize':
                // The renderer holds the weights; `list()` reads them back.
                this.events.emit('pane:changed', undefined);
                break;
        }
    }

    /** Fire `indicator:added` + the handle's `ready` once, on the first computed model. */
    private announce(record: IndicatorRecord, handle: IndicatorHandleImpl | undefined): void {
        if (record.announced) return;
        record.announced = true;
        this.events.emit('indicator:added', { id: record.id });
        this.emitContextChanged(record.id);
        handle?.emit('ready', undefined);
    }

    /**
     * Apply an emitted model. First emission mounts (and routes the pane). Structural
     * changes remount by id, and ordinary ticks and re-runs use value patches.
     *
     * Returns false when the model was DEFERRED — an output-free model arriving while
     * the record is still loading and the chart has no bars (see below); every other
     * outcome, including the hidden drop, returns true so the caller's event semantics
     * stay unchanged.
     */
    private applyModel(id: string, model: IndicatorModel): boolean {
        const record = this.registry.get(id);
        if (!record || record.hidden) return true; // a model arriving for a just-hidden indicator is dropped

        // A model arriving MID-SWITCH was computed over the outgoing market (a run already
        // in flight when setMarket quiesced — every poke is gated and the re-executions
        // only start after the load): applying it would repaint the just-blanked scene
        // with stale content. It counts as no run at all — the pending cause stays for
        // the post-load re-execution, whose model paints the new market.
        if (this.switchingMarket === 'reload') return false;

        // While the CHART ITSELF has no bars, an output-free model is the signature of a
        // run over zero bars (empty initial load: auth race, unresolved symbol, transient
        // feed failure) — an engine may then fabricate default metadata (generic title,
        // overlay: false) because the script body never executed. Letting it through
        // while loading would finalize pane routing off fabricated flags and clear the
        // spinner, stranding the indicator on the wrong pane with a value patch (no
        // title, no pane, unmounted series ids) as its only future. Keep the prepared
        // placeholder up and the one-shot pane re-route unconsumed; the session re-runs
        // when bars arrive and the first REAL model still routes. The bars check keeps
        // the guard narrow on purpose: loading ends when the run completes, not when it
        // produces output — a script that ran over real bars and legitimately emitted
        // nothing visual (e.g. alerts only) still clears its spinner and announces.
        if (record.loading && this.bars.length === 0 && !EngineOrchestrator.modelHasOutput(model)) return false;

        const handle = this.handles.get(id);

        if (!record.renderHandle) {
            const paneId = this.routePane(id, model, record.options ?? {});
            this.placeModel(model, id, paneId);
            record.model = model;
            const paneCreated = this.ensurePaneFor(paneId);
            record.renderHandle = this.mountIndicator(model);
            record.pendingStructural = false;
            if (paneCreated) this.events.emit('pane:changed', undefined);
            this.announce(record, handle);
            return true;
        }

        let paneId = record.model?.paneId ?? 'price';
        const prevModel = record.model;
        const prevOwnScale = prevModel?.ownScale === true;
        let rerouted = false;
        if (!record.paneLocked && (record.loading || record.native)) {
            // Re-derive pane routing when a placeholder resolves, or when a native indicator
            // changes its emitted paneHint (e.g. compare switching between price pane and new pane).
            const routed = this.routePane(id, model, record.options ?? {});
            if (routed !== paneId) {
                if (paneId !== 'price' && !this.registry.all().some((r) => r.id !== id && r.model?.paneId === paneId)) {
                    this.renderer.removePane(paneId);
                    this.forgetPane(paneId); // keep core paneOrder in sync (was left stale → desynced list()/anchors/undo)
                }
                this.ensurePaneFor(routed);
                record.pendingStructural = true;
                paneId = routed;
                rerouted = true;
            }
        }
        this.placeModel(model, id, paneId);
        if (record.paneLocked) model.ownScale = prevOwnScale; // carry the merge across the recompute
        if (
            !record.pendingStructural &&
            prevModel &&
            (model.title !== prevModel.title ||
                model.shorttitle !== prevModel.shorttitle ||
                (model.ownScale === true) !== prevOwnScale ||
                model.percentBaseline !== prevModel.percentBaseline ||
                model.priceAxisLabel !== prevModel.priceAxisLabel ||
                seriesStructureChanged(prevModel.series, model.series))
        ) {
            record.pendingStructural = true;
        }
        record.model = model;
        if (record.pendingStructural) {
            // Idempotent-by-id remount: refresh visuals while keeping the legend + open
            // settings dialog intact (an input change can restructure series/drawings).
            record.renderHandle = this.mountIndicator(model);
            this.renderer.setIndicatorInputs(record.renderHandle, record.inputValues, record.propValues);
            record.pendingStructural = false;
        } else {
            this.renderer.updateIndicator(record.renderHandle, modelToValuePatch(model));
        }
        if (rerouted) this.events.emit('pane:changed', undefined);
        if (record.loading) this.setLoading(record, false);
        this.announce(record, handle);
        return true;
    }

    /** True when the model carries ANY executed output — series, drawings, bar colors, or trades. */
    private static modelHasOutput(model: IndicatorModel): boolean {
        return (
            model.series.length > 0 ||
            model.fills.length > 0 ||
            model.backgrounds.length > 0 ||
            model.priceLines.length > 0 ||
            (model.lines?.length ?? 0) > 0 ||
            (model.boxes?.length ?? 0) > 0 ||
            (model.labels?.length ?? 0) > 0 ||
            (model.polylines?.length ?? 0) > 0 ||
            (model.linefills?.length ?? 0) > 0 ||
            (model.tables?.length ?? 0) > 0 ||
            (model.barColors?.length ?? 0) > 0 ||
            (model.trades?.length ?? 0) > 0
        );
    }

    private routePane(id: string, model: IndicatorModel, options: AddIndicatorOptions): string {
        if (options.pane === 'new') return `pane-${id}`;
        if (options.pane === 'price') return 'price';
        const overlay = options.overlay ?? model.overlay;
        return overlay ? 'price' : `pane-${id}`;
    }

    /** Each named value series' value on the chart's last bar — the model is the one source
     *  every engine fills, so this works without an execution context. Points past the last
     *  bar (a series shifted forward) are skipped by time. */
    private static plotsAtLastBar(model: IndicatorModel, lastBarTime: number | undefined): Record<string, number | null> {
        const out: Record<string, number | null> = {};
        for (const spec of model.series) {
            if (!isLineLikeSeries(spec)) continue;
            let i = spec.points.length - 1;
            if (lastBarTime !== undefined) while (i >= 0 && spec.points[i]!.time > lastBarTime) i -= 1;
            out[spec.title] = spec.points[i]?.value ?? null;
        }
        return out;
    }

    private placeModel(model: IndicatorModel, id: string, paneId: string): void {
        model.id = id;
        model.paneId = paneId;
        // A `force_overlay` item (overlay: true) renders on the price pane regardless of
        // where its indicator routed — stamp it 'price' so the model tells the truth.
        const paneOf = (item: { overlay?: boolean }): string => (item.overlay === true ? 'price' : paneId);
        for (const series of model.series) series.paneId = paneOf(series);
        for (const fill of model.fills) fill.paneId = paneOf(fill);
        for (const bg of model.backgrounds) bg.paneId = paneOf(bg);
        for (const line of model.priceLines) line.paneId = paneId;
        if (model.lines) for (const ln of model.lines) ln.paneId = paneOf(ln);
        if (model.boxes) for (const bx of model.boxes) bx.paneId = paneOf(bx);
        if (model.labels) for (const lb of model.labels) lb.paneId = paneOf(lb);
        if (model.polylines) for (const pl of model.polylines) pl.paneId = paneOf(pl);
        if (model.linefills) for (const lf of model.linefills) lf.paneId = paneOf(lf);
        if (model.tables) for (const tb of model.tables) tb.paneId = paneOf(tb);
    }

    /** Throttled (1/s per indicator) 'context:changed' — streamed models re-emit per tick,
     *  consumers only need a coarse re-pull signal. Fires only for context-capable sessions. */
    private readonly contextEmitAt = new Map<string, number>();
    private emitContextChanged(id: string): void {
        if (!this.registry.get(id)?.session?.getContext) return;
        const now = Date.now();
        if (now - (this.contextEmitAt.get(id) ?? 0) < 1000) return;
        this.contextEmitAt.set(id, now);
        this.events.emit('context:changed', { id });
    }

    /**
     * Build and emit `script:run`. Costs NOTHING when nobody listens — the engine-context
     * pull that fills `vars`/`strategy` only happens for an actual subscriber.
     *
     * Throttling is deliberately asymmetric: a stream re-executes the forming bar several
     * times a second and those `'tick'` runs collapse to ~1/s, but every other cause fires
     * unconditionally. Dropping a `'bar'` run would silently break the one thing a
     * recorder keys off — the moment a bar became final.
     */
    private readonly runEmitAt = new Map<string, number>();
    private emitScriptRun(id: string, cause: ScriptRunCause, first: boolean): void {
        const record = this.registry.get(id);
        if (!record || record.native || !this.events.hasListeners('script:run')) return;
        const now = Date.now();
        if (cause === 'tick' && now - (this.runEmitAt.get(id) ?? 0) < RUN_EMIT_THROTTLE_MS) return;
        this.runEmitAt.set(id, now);
        // Deferred one microtask on purpose: a SYNCHRONOUS engine emits its first model
        // during `execute()`, before `record.session` has been assigned — pulling the
        // execution context right now would find no session and silently drop `vars` and
        // `strategy` from the first run.
        // A hide leaves accepted runs eligible to settle runScript. A new execution
        // supersedes them even if the old engine takes longer to return its context.
        const execution = record.execution;
        const current = () => this.registry.get(id) === record && record.execution === execution;
        void Promise.resolve()
            .then(() => current() ? this.buildScriptRun(record, cause, first) : null)
            .then((run) => {
                if (run && current()) this.events.emit('script:run', run);
            });
    }

    /** The neutral run payload: the model supplies what every engine has, the execution
     *  context the rest (absent for an engine that exposes none). */
    private async buildScriptRun(record: IndicatorRecord, cause: ScriptRunCause, first: boolean): Promise<ScriptRun | null> {
        const model = record.model;
        if (!model) return null;
        const snapshot = await this.pullContext(record, ['variables', 'strategy', 'warnings']);
        const lastBar = this.bars[this.bars.length - 1];
        return {
            id: record.id,
            title: model.title,
            kind: snapshot?.strategy || (model.trades?.length ?? 0) > 0 ? 'strategy' : 'indicator',
            cause,
            first,
            // The CHART's frame of reference, the only one an engine and a host share.
            bar: Math.max(0, this.bars.length - 1),
            time: lastBar?.time ?? 0,
            // A live chart's last bar is the open one, so its values are provisional
            // whatever produced this run.
            forming: this.config.live && this.bars.length > 0,
            complete: this.historyState !== 'backfill',
            plots: EngineOrchestrator.plotsAtLastBar(model, lastBar?.time),
            vars: snapshot?.variables ?? {},
            ...(snapshot?.strategy ? { strategy: snapshot.strategy } : {}),
            warnings: snapshot?.warnings ?? [],
            trades: async (): Promise<readonly StrategyTrade[]> => (await this.pullContext(record, ['trades']))?.trades ?? [],
            series: async (key: string) => {
                const points = (await this.pullContext(record, ['plots']))?.plots?.[key] ?? [];
                return points.map((p) => ({ time: p.time, value: typeof p.value === 'number' ? p.value : null }));
            },
        };
    }

    /** One guarded execution-context pull; null for an engine without the capability. */
    private async pullContext(record: IndicatorRecord, select: ContextSelect): Promise<EngineContextSnapshot | null> {
        try {
            return (await record.session?.getContext?.(select)) ?? null;
        } catch {
            return null; // a torn-down session mid-pull is not an error worth surfacing
        }
    }

    private fail(id: string, handle: IndicatorHandleImpl | undefined, err: unknown): void {
        const record = this.registry.get(id);
        if (record?.loading) this.setLoading(record, false); // stop the spinner; the row stays so the user can remove it
        const error = err instanceof Error ? err : new Error(String(err));
        console.error(`[vela] indicator "${id}" failed:`, error.message);
        this.events.emit('indicator:error', { id, error });
        handle?.emit('error', { error });
    }
}

/**
 * Yield long enough for the renderer to paint one frame before the engine's
 * synchronous transpile + execution locks the main thread. Double-rAF guarantees a
 * paint in the browser (the first callback runs pre-paint, the second resumes the
 * frame after); falls back to a macrotask where rAF is unavailable (tests/headless).
 */
function now(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** A tick source's answer, kept to the ticks whose price (and optional fields) are finite. */
function usableTicks(value: unknown): readonly ReplayTick[] {
    if (!Array.isArray(value)) return [];
    const optional = (n: number | undefined): boolean => n === undefined || Number.isFinite(n);
    return (value as ReplayTick[]).filter(
        (t) => t != null && Number.isFinite(t.price) && optional(t.volume) && optional(t.high) && optional(t.low) && optional(t.open),
    );
}

function yieldToPaint(): Promise<void> {
    if (typeof requestAnimationFrame === 'function') {
        return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }
    return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Resolve title aliases to canonical keys. Two controls can share a label, even across types. */
function replacementValues(
    schema: readonly InputSchema[],
    values: Record<string, InputValue>,
    defaults?: Record<string, InputValue>,
): Record<string, InputValue> {
    const supplied = new Map(Object.entries(values));
    return Object.fromEntries(schema.map((input) => {
        const { key, title } = input;
        let value = supplied.get(key);
        if (value === undefined && supplied.has(title) && !schema.some((other) => other !== input && (other.title === title || other.key === title))) {
            value = supplied.get(title);
        }
        return [key, value ?? defaults?.[key] ?? input.defval];
    }));
}

/**
 * Re-seat stored values on a NEW schema: every declared key takes its default, then a
 * previous value is kept where the schema still declares its key (or title — add-time
 * overrides may be title-keyed). Stale keys drop. Stored values carry the merged
 * defaults, so a value still equal to its `oldSchema` default is not an edit: it
 * follows the declaration to the new default (the rule persistence diffs by, too).
 */
function valuesOnSchema(schema: InputSchema[], previous: Record<string, InputValue>, oldSchema: readonly InputSchema[] = []): Record<string, InputValue> {
    const out: Record<string, InputValue> = {};
    const declared = new Set<string>();
    for (const s of schema) {
        out[s.key] = s.defval;
        declared.add(s.key);
        declared.add(s.title);
    }
    const oldDefaults = new Map<string, InputValue>();
    for (const s of oldSchema) {
        oldDefaults.set(s.key, s.defval);
        if (!oldDefaults.has(s.title)) oldDefaults.set(s.title, s.defval);
    }
    for (const [k, v] of Object.entries(previous)) {
        if (!declared.has(k)) continue;
        if (oldDefaults.has(k) && sameInputValue(oldDefaults.get(k)!, v)) continue;
        out[k] = v;
    }
    return out;
}

function sameInputValue(a: InputValue, b: InputValue): boolean {
    if (a === b) return true;
    return typeof a === 'object' && a !== null && typeof b === 'object' && b !== null && JSON.stringify(a) === JSON.stringify(b);
}

/**
 * An earlier run can consume the pending remount before an input edit's result arrives.
 * A value patch only updates existing series by id, so compare the ordered descriptors
 * before patching. Points and bars belong to the patch and need no comparison.
 */
function seriesStructureChanged(previous: IndicatorModel['series'], next: IndicatorModel['series']): boolean {
    if (previous.length !== next.length) return true;
    for (let i = 0; i < next.length; i++) {
        const a = previous[i]!;
        const b = next[i]!;
        if (a === b) continue;
        if (a.id !== b.id || a.kind !== b.kind || a.title !== b.title || a.zOrder !== b.zOrder) return true;
        if (a.paneId !== b.paneId || (a.overlay === true) !== (b.overlay === true)) return true;
        if (a.displayTitle !== b.displayTitle) {
            const x = a.displayTitle;
            const y = b.displayTitle;
            if (typeof x !== 'object' || typeof y !== 'object' || x.id !== y.id || x.defaultMessage !== y.defaultMessage) return true;
            if (x.values !== y.values && JSON.stringify(x.values) !== JSON.stringify(y.values)) return true;
        }
        if (a.visible !== b.visible || a.display !== b.display) {
            if (
                seriesShownOn(a, 'pane') !== seriesShownOn(b, 'pane') ||
                seriesShownOn(a, 'priceScale') !== seriesShownOn(b, 'priceScale') ||
                seriesShownOn(a, 'legend') !== seriesShownOn(b, 'legend') ||
                seriesShownOn(a, 'dataWindow') !== seriesShownOn(b, 'dataWindow')
            ) return true;
        }
        if (a.kind === 'markers' || b.kind === 'markers' || a.style === b.style) continue;
        if (isLineLikeSeries(a) && isLineLikeSeries(b)) {
            const x = a.style;
            const y = b.style;
            if (x.color !== y.color || x.width !== y.width || x.lineStyle !== y.lineStyle || x.base !== y.base) return true;
        } else if (!isLineLikeSeries(a) && !isLineLikeSeries(b)) {
            const x = a.style;
            const y = b.style;
            if (x?.up !== y?.up || x?.down !== y?.down || x?.wickUp !== y?.wickUp || x?.wickDown !== y?.wickDown ||
                x?.borderUp !== y?.borderUp || x?.borderDown !== y?.borderDown) return true;
        }
    }
    return false;
}

/**
 * A copy of a mounted model with every painted output emptied. The structure — series
 * specs (ids, titles, styles), pane routing, inputs — survives, so an idempotent
 * remount keeps the legend and settings while nothing stale paints. The anchor goes:
 * nothing index-aligned is left to place, and the old market's bar time matches none
 * of the incoming bars (the renderer would warn on every switch).
 */
function blankedModel(model: IndicatorModel): IndicatorModel {
    const { anchorTime: _anchor, ...rest } = model;
    return {
        ...rest,
        series: model.series.map((s) => (s.kind === 'candle' || s.kind === 'bar' ? { ...s, bars: [] } : s.kind === 'markers' ? { ...s, markers: [] } : { ...s, points: [] })),
        fills: [],
        backgrounds: [],
        priceLines: [],
        lines: [],
        boxes: [],
        labels: [],
        polylines: [],
        linefills: [],
        tables: [],
        barColors: [],
        trades: [],
    };
}

/** Build a value-only patch from a freshly-run model (used on live ticks / re-runs). */
function modelToValuePatch(model: IndicatorModel): ValuePatch {
    const series: SeriesValueDelta[] = [];
    let from = Number.POSITIVE_INFINITY;
    let to = 0;
    for (const s of model.series) {
        if (s.kind === 'candle' || s.kind === 'bar') {
            // ALWAYS stated, `[]` included: the renderer keeps colors a delta omits, and they are
            // index-aligned to the bars, so a stale set would slide onto whatever bar now holds its index.
            series.push({ seriesId: s.id, kind: 'bars', bars: s.bars, barColors: s.barColors ?? [] });
            // An empty slot is a bar the series has no candle for (index alignment keeps it).
            for (const b of s.bars) {
                if (!b) continue;
                if (b.time < from) from = b.time;
                if (b.time > to) to = b.time;
            }
        } else if (isLineLikeSeries(s)) {
            series.push({ seriesId: s.id, kind: 'points', points: s.points });
            for (const p of s.points) {
                if (!p) continue;
                if (p.time < from) from = p.time;
                if (p.time > to) to = p.time;
            }
        }
    }
    return {
        kind: 'value',
        indicatorId: model.id,
        dirty: { from: Number.isFinite(from) ? from : 0, to },
        // ALWAYS stated, `null` included: an omitted key leaves the renderer on the previous
        // run's offset, so a re-run that widened to the whole chart could not clear it.
        anchorTime: model.anchorTime ?? null,
        series,
        lines: model.lines ?? [],
        boxes: model.boxes ?? [],
        labels: model.labels ?? [],
        polylines: model.polylines ?? [],
        linefills: model.linefills ?? [],
        tables: model.tables ?? [],
        trades: model.trades ?? [],
        // ALWAYS stated, like the drawings: a re-run arrives as a NEW model object, and the
        // renderer keeps what a patch omits, so leaving these out froze a Toolkit's fill and
        // candle colors at its first run once older bars loaded and it ran again.
        fills: model.fills,
        backgrounds: model.backgrounds,
        priceLines: model.priceLines,
        barColors: model.barColors ?? [],
    };
}

/** Display facts in a symbol's info: null while unknown, or `{}` for info with no display facts. */
function symbolFactsOf(info: SymbolInfo | undefined): SymbolFacts | null {
    if (!info) return null;
    const facts: SymbolFacts = {};
    const { mintick } = info;
    if (typeof mintick === 'number' && Number.isFinite(mintick) && mintick > 0) facts.mintick = mintick;
    if (typeof info.ohlc === 'boolean') facts.ohlc = info.ohlc;
    if (typeof info.volume === 'boolean') facts.volume = info.volume;
    const { pipsize } = info;
    if (typeof pipsize === 'number' && Number.isFinite(pipsize) && pipsize > 0) facts.pipsize = pipsize;
    else if (typeof info.type === 'string' && info.type.toLowerCase() === 'forex' && facts.mintick) {
        // a pair quoted to whole units or one decimal has no standard pip: its moves count in ticks
        const d = tickDecimals(facts.mintick);
        if (d >= 2) facts.pipsize = d >= 4 ? 0.0001 : 0.01;
    }
    return facts;
}
