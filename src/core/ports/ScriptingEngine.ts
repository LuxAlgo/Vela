import type { OHLCV } from '../model/ohlcv';
import type { InputSchema, InputValue } from '../model/inputs';
import type { IndicatorMeta, IndicatorModel } from '../model/indicator';
import type { StrategyState, StrategyTrade } from '../model/strategy';
import type { SymbolInfo, BarRange } from './MarketDataFeed';
import type { PriceStyle } from '../options';

/**
 * A cache-backed data gateway the engine uses to fetch ANY `(symbol, timeframe)`
 * series it needs — the main series stays in-memory, but secondary series
 * (Pine `request.security` HTF/LTF/cross-symbol) are fetched + cached through
 * this so they get real, correctly-resolved data (no aggregation; timeframes
 * kept separate). Provided by the orchestrator, backed by `MarketDataFeed`.
 * Rejects with a `DataUnavailableError` (`isDataUnavailableError`) when the source
 * refuses the series for good: report its message instead of retrying.
 */
export type FetchSeries = (symbol: string, timeframe: string, range: BarRange) => Promise<OHLCV[]>;

/** The chart's visible bar-time window (epoch ms of the left/right edges). */
export interface VisibleBarRange {
    left: number;
    right: number;
}

export interface EngineAlert {
    id: string;
    message: string;
    title?: string;
    time: number;
    barIndex: number;
    freq?: string;
}

export interface EngineWarning {
    message: string;
    method?: string;
    bar: number;
}

/**
 * A source script that has been parsed (inputs + declaration metadata extracted)
 * and is ready to execute. `token` is engine-internal and opaque to core — the
 * engine reads it back in `execute()`.
 */
export interface PreparedScript {
    /** The language that produced this (the engine's `language`). */
    language: string;
    inputs: InputSchema[];
    /**
     * Declaration-property schema (a strategy's `initial_capital`, an indicator's
     * `precision`, …) — the settings dialog renders these on a "Properties" tab.
     * `defval` is the EFFECTIVE default: the value the script declares, else the
     * engine's configured default, else the language's own. Absent ≡ the language
     * has no declaration properties (`capabilities.props` false).
     */
    props?: InputSchema[];
    meta: IndicatorMeta;
    /**
     * Whether the script references a viewport built-in (e.g. Pine
     * `chart.left_visible_bar_time`). Detected statically at prepare; an engine
     * may refine it in place after the first run.
     */
    reactsToViewport: boolean;
    readonly token: unknown;
}

/** What an engine can do — lets the orchestrator route without engine-specific checks. */
export interface EngineCapabilities {
    /** Can maintain a persistent incremental context for live ticks (vs a full re-run). */
    streaming: boolean;
    /** Understands viewport-dependent execution (`chart.*_visible_bar_time`-style). */
    visibleRange: boolean;
    /** Exposes an inputs schema (drives the renderer's settings dialog). */
    inputs: boolean;
    /** Exposes a declaration-props schema (`PreparedScript.props`) and honors prop
     *  overrides on `execute`/`update`. Absent ≡ false. */
    props?: boolean;
}

/** Market context an execution needs. Vela owns the bars; this is the metadata. */
export interface ExecutionMarket {
    symbol: string;
    timeframe: string;
    /** Provider symbol metadata (Pine `syminfo.*`). May be absent or partial: the feed
     *  fetches it asynchronously (the `MarketDataFeed.symbolInfo` port is synchronous), so
     *  the first run can see a synthesized fallback and later runs the real values. */
    symbolInfo?: SymbolInfo;
    /** The chart's active price style. An engine adapter encodes a bar-transforming style
     *  into the chart's ticker identity (the extended ticker `"SYM;heikinashi"` — see
     *  `chartTickerOf`), from which chart-type builtins derive. The BARS an execution
     *  receives are already the style's view — this is metadata, not a request to
     *  transform. Optional; engines may ignore it. */
    chartStyle?: PriceStyle;
    /** The chart's trading session (`'regular'` | `'extended'` | `'all'`); undefined = regular /
     *  no session model. The BARS an execution receives are already that session's —
     *  this is metadata, for session-aware built-ins or data the engine obtains outside
     *  the gateway. A session switch stops every execution and starts new ones, so this
     *  never changes within one execution. It follows the chart's setting, not the
     *  symbol: a market without sessions may still carry one — except `'all'`, which
     *  only arrives for a symbol that declares `session_all` (elsewhere the chart runs,
     *  and reports, `'extended'`). Optional; engines may ignore it. */
    session?: string;
}

/**
 * One execution request. Vela owns the bars and passes them in — the engine
 * never fetches market data. `mode: 'static'` runs on demand (and re-runs when
 * the session is poked); `mode: 'live'` keeps a streaming context that emits per
 * tick (only requested when `capabilities.streaming`).
 */
export interface ExecutionRequest {
    prepared: PreparedScript;
    market: ExecutionMarket;
    /** The initial bar snapshot. */
    bars: OHLCV[];
    /** Live accessor to Vela's canonical array (read on each re-run / tick). */
    getBars?: () => OHLCV[];
    /**
     * Fetch a secondary `(symbol, timeframe)` series (Pine `request.security`
     * HTF/LTF/cross-symbol). Cache-backed by Vela's data feed. Absent ≡ no
     * gateway (secondary fetches degrade to empty).
     */
    fetchSeries?: FetchSeries;
    inputs?: Record<string, InputValue>;
    /** Declaration-prop overrides, keyed like `PreparedScript.props`. Only meaningful
     *  when `capabilities.props`; other engines ignore it. */
    props?: Record<string, InputValue>;
    visibleRange?: VisibleBarRange;
    mode: 'static' | 'live';
    /**
     * Where the chart's history load stands at session start. `'backfill'` = older
     * chunks are still streaming in (the bars snapshot is a PARTIAL history); the
     * engine decides run policy — the bundled engines defer their first run until
     * the `'complete'` notification, a progressive engine may run immediately.
     * Absent ≡ `'complete'` (history fully loaded — today's behavior).
     */
    historyState?: 'backfill' | 'complete';
}

/**
 * Progress for one execution within a session. Run IDs increase within that session;
 * late updates for an older run must not be reported as belonging to a newer one.
 * Counts and remaining time are optional and must describe measurable work for the
 * whole script run, not the chart's history download. Start a new ID for every
 * rerun and suppress superseded models and progress after stop or replacement.
 */
export interface EngineProgress {
    runId: number;
    phase: 'running' | 'complete';
    completed?: number;
    total?: number;
    estimatedRemainingMs?: number;
}

/** The event sink. `onModel` fires on the first run and on every re-run / live tick. */
export interface ExecutionHandlers {
    onModel(model: IndicatorModel): void;
    /** Optional run progress. An engine without measurable work may report phases alone. */
    onProgress?(progress: EngineProgress): void;
    onAlert?(alert: EngineAlert): void;
    onWarning?(warning: EngineWarning): void;
    onError?(error: Error): void;
    /** A `static` run finished; not fired for an open live stream. */
    onDone?(): void;
}

/**
 * Why the chart's bars changed, carried on {@link ExecutionSession.notifyBars}.
 * `'backfill'` = older history chunks prepended (the load is still in progress);
 * `'complete'` = the history backfill just finished (fires once). `undefined` =
 * a live tick / new bar at the tail — today's meaning. Run policy is the
 * ENGINE's: the bundled engines skip `'backfill'` and run on `'complete'`/ticks;
 * a progressive engine may re-run on every reason.
 */
export type BarsChangeReason = 'backfill' | 'complete';

/** A running execution — the control surface the orchestrator drives. */
/** A read-only, serializable snapshot of a running script's execution context. */
export interface EngineContextSnapshot {
    language: string;
    /** 'computing' while a static run is in flight, 'streaming' on a live session, 'idle' after done/stop. */
    phase: 'idle' | 'computing' | 'streaming';
    /** Index of the last computed bar. */
    barIndex: number;
    meta: { title: string; overlay: boolean; precision?: number; shorttitle?: string };
    /** Named plot outputs, per key: index-aligned `{time, value}` points. */
    plots: Record<string, ReadonlyArray<{ time: number; value: unknown }>>;
    /**
     * The script's variables at the last computed bar, keyed by the names WRITTEN in the
     * source. An engine that mangles names internally un-mangles them here: a transpiler's
     * scoping scheme is its own business and must not reach host code. Values are the
     * serializable subset (never live references, never per-bar series buffers).
     */
    variables: Record<string, unknown>;
    /**
     * A STRATEGY's broker state at the last computed bar — absent for a plain indicator,
     * and for an engine whose language has no strategy concept. Neutral by contract: the
     * engine translates its own vocabulary into these fields.
     */
    strategy?: StrategyState;
    /** The strategy's round trips, closed then open. Absent when there are none. Select it
     *  explicitly — a deep backtest's ledger is large. */
    trades?: StrategyTrade[];
    warnings: EngineWarning[];
}

/** Keys a caller may restrict a context snapshot to (limits worker structured-clone cost). */
export type ContextSelect = ReadonlyArray<keyof EngineContextSnapshot>;

export interface ExecutionSession {
    /**
     * OPTIONAL capability — resolve a read-only context snapshot (null when the run
     * hasn't produced one yet). Always a COPY: mutating it never touches the engine.
     */
    getContext?(select?: ContextSelect): Promise<EngineContextSnapshot | null>;
    /** Tear down (stops any streaming / incremental re-execution). */
    stop(): void;
    /** Re-run / re-stream with merged input overrides. `props` (when given) merges
     *  declaration-prop overrides the same way — a props-capable engine re-runs with
     *  both applied; others may ignore the second argument. */
    update(inputs: Record<string, InputValue>, props?: Record<string, InputValue>): void;
    /** Update the viewport window (re-runs viewport-dependent scripts; no-op otherwise). */
    setVisibleRange(range: VisibleBarRange): void;
    /** Signal that Vela's bars changed. No reason = live tick; see {@link BarsChangeReason}. */
    notifyBars(reason?: BarsChangeReason): void;
}

/**
 * The scripting-engine abstraction. The orchestrator talks only to this, so every
 * concrete engine is swappable and Vela itself SHIPS none — engines are separate
 * packages (Pine Script: `@luxalgo/vela-pinets`) or host code written against this
 * port (see docs/contributing/adding-an-engine.md). Engines are registered by `language` and selected per
 * `addIndicator({ language })`; market data is owned by Vela's
 * `MarketDataFeed` and passed into `execute`.
 */
export interface ScriptingEngine {
    /** Language id this engine handles, e.g. `'pine'`. The registry key. */
    readonly language: string;
    readonly capabilities: EngineCapabilities;
    /** Parse a script: extract its inputs schema + declaration metadata. No market data. */
    prepare(source: string, instanceId: string): Promise<PreparedScript>;
    /** Execute (static or live). Returns a session control handle. */
    execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession;
}
