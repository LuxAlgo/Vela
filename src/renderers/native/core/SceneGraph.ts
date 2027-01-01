import type { OHLCV } from '../../../core/model/ohlcv';
import type { cleanQuote } from '../../../core/model/quote';

import type { VolumeLayerData, VpvrLayerData } from '../../../core/model/volume-layers';
import type { PaneKind } from '../../../core/model/scene';
import type { IndicatorModel, PaneAxisBand } from '../../../core/model/indicator';
import type { PriceStyle } from '../../../core/options';
import type { ResolvedFormatters } from '../../../core/format/types';
import type { PriceScale, PaneBounds } from './CoordinateSystem';
import { type CandlePaintOverride, type ChartStyle, type CrosshairOverride, defaultChartStyle } from './chartConfig';
import { defaultTradeMarkersState, type TradeMarkersState } from '../../shared/trade-markers';
import { defaultMarksState, type MarksDisplayState } from '../../shared/marks-state';
import type { MarkGroup, TimelineMark } from '../../../core/marks/types';

/** A user-defined shaded time band spanning the full plot height (all panes) — the
 *  generic primitive behind session highlighting (weekends, pre/regular/post). Unlike
 *  the engine-emitted `Background` (per-pane, from Pine `bgcolor()`), highlights are
 *  renderer-owned and set via the `highlights` feature. */
export interface HighlightArea {
    /** Inclusive start, epoch ms. */
    from: number;
    /** Exclusive end, epoch ms. */
    to: number;
    color: string;
}

/** Session time bands (the `sessionZones` feature): `[start, end)` epoch-ms pairs a
 *  host derives from its market calendar. Day-split tapes populate `pre`/`post`;
 *  overnight roll tapes populate the single `extended` phase instead; an all-hours
 *  tape adds `overnight`, its hours outside the extended tape. The
 *  renderer shades them with the config's session colors (`ChartStyle.sessions`),
 *  behind grid + data — null means the market has no session structure at all
 *  (continuous venues). */
export interface SessionZones {
    pre: ReadonlyArray<readonly [number, number]>;
    post: ReadonlyArray<readonly [number, number]>;
    extended: ReadonlyArray<readonly [number, number]>;
    overnight?: ReadonlyArray<readonly [number, number]>;
}

/** Price-axis display mode: absolute price, percent change vs a visible baseline, or
 *  values indexed to 100 at that same baseline (`index = price / baseline * 100`). */
export type ScaleMode = 'price' | 'percent' | 'indexed';

/** A percent/indexed axis descriptor for the tick + label formatters: the visible baseline
 *  (a finite, non-zero reference value) plus which flavor. `indexed:false` ⇒ percent change
 *  (`+2.34%`); `indexed:true` ⇒ a plain number indexed to 100 at the baseline. Absent ⇒
 *  absolute (price/volume) axis. */
export interface PctScale {
    baseline: number;
    indexed: boolean;
}

/**
 * One raster layer of drawings interleaved into a pane's series stack — user drawings
 * slotted by their own z, or an indicator's Pine drawings slotted at their model's z: a
 * prepainted plot-sized canvas the backend composites (drawImage / textured quad)
 * immediately BEFORE the series whose z key is `beforeZ` — so its drawings sit under
 * that series and every series above it, but over everything painted earlier (grid,
 * fills, lower series).
 */
export interface DrawingSlice {
    /** The z key of the series this layer paints in front of the grid but behind. */
    beforeZ: number;
    /** Plot-sized, dpr-scaled canvas holding just this layer's drawings. */
    canvas: HTMLCanvasElement;
}

/**
 * A retained pane node. Stacked top-to-bottom by `order`; `heightWeight`
 * sets relative height. `bounds` (pixel extent) is recomputed on resize;
 * `scale` (price window) is recomputed per frame by autoscale. Both are
 * consumed by every layer via the CoordinateSystem.
 */
export interface PaneNode {
    id: string;
    kind: PaneKind;
    order: number;
    heightWeight: number;
    bounds: PaneBounds;
    /** Rendered price window (eased toward `scaleTarget` while animating). */
    scale: PriceScale;
    /** Autoscale result; `scale` snaps to it when idle, glides during zoom/fling. */
    scaleTarget: PriceScale;
    /** False until `scale` has been snapped to a real target once — so a pane added
     *  mid-animation seeds its scale instead of easing from the {0,1} placeholder. */
    initialized: boolean;
    /** User-set price window (price-axis drag / vertical pan). When non-null the pane
     *  STOPS autoscaling and renders this window verbatim; cleared (back to autoscale)
     *  by a double-click reset / re-fit. */
    manualScale: PriceScale | null;
    /** Collapsed to a thin strip (legend + expand affordance) — laid out at a fixed small
     *  height, keeping its weight so expanding restores its proportion. */
    collapsed: boolean;
    /** How this pane's axis labels read. `'volume'` (a volume indicator alone in its own
     *  pane) abbreviates the scale with K/M/B suffixes; `'none'` (a pane whose owning
     *  content declares a `paneAxis` override) suppresses price ticks, horizontal
     *  gridlines and the crosshair value chip — the content is not value-mapped.
     *  Undefined ⇒ the default price format. Recomputed per autoscale pass, so it clears
     *  the moment the pane's content changes. */
    axisFormat?: 'volume' | 'none';
    /** Categorical axis labels for a `paneAxis`-overridden pane (band labels at
     *  fractions of the pane's height, drawn instead of price ticks). Recomputed per
     *  autoscale pass alongside {@link axisFormat}. */
    axisBands?: PaneAxisBand[];
    /** The height, in price, of the rows a renderer layer lays out on this pane: its price
     *  ticks sit on whole multiples of it. Asked of the layers on every data frame.
     *  Undefined ⇒ the ticks are round numbers. */
    priceStep?: number;
    /** This STUDY pane's own axis mode — `'price'` (absolute) or `'percent'` (change vs its
     *  own `percentBaseline`). The PRICE pane instead follows the scene-level `scaleMode`
     *  (persisted chart setting), so every pane's scale is independent. Undefined ⇒ `'price'`. */
    scaleMode?: ScaleMode;
    /** This STUDY pane's own logarithmic flag (the PRICE pane follows the scene-level
     *  `logScale`). Undefined ⇒ linear. */
    logScale?: boolean;
    /** This STUDY pane's own inverted-axis flag (high at the bottom); the PRICE pane follows
     *  the scene-level `invertScale`. Undefined ⇒ normal orientation. */
    invert?: boolean;
    /** Reference value for THIS pane's percent mode (its first visible value), recomputed per
     *  frame. On the price pane it's the first visible bar close; on a study pane, its master
     *  series' first visible value. */
    percentBaseline: number;
}

/** A merged (own-scale) indicator's private price window inside a shared pane. */
export interface IndicatorScale {
    scale: PriceScale;
    scaleTarget: PriceScale;
    initialized: boolean;
    manualScale: PriceScale | null;
}

/**
 * The retained scene the backend renders: panes, the shared price bars, the
 * mounted indicator models (rendered by paneId), and transient crosshair state.
 * P1 renders directly from the indicator models each frame (immediate-mode,
 * culled to the visible range); the per-node diff is a later optimization.
 */
export class SceneGraph {
    readonly panes = new Map<string, PaneNode>();
    readonly indicators: Map<string, IndicatorModel> = new ObservedIndicatorMap(() => this.orderedIndicatorsCache.clear());
    bars: OHLCV[] = [];
    /** Volume-layer config pushed by the volume native indicator (null ⇒ layer off). Ephemeral. */
    volumeLayer: VolumeLayerData | null = null;
    /** Generic native-data channels for SDK renderer layers (`setNativeData(id, …)`). Ephemeral. */
    readonly nativeData = new Map<string, unknown>();
    /** Loading ranges per channel (`setNativeData(id + '-pending', …)`). Ephemeral. */
    readonly nativePending = new Map<string, ReadonlyArray<readonly [number, number]>>();
    /** VPVR-layer config pushed by the VPVR native indicator (null ⇒ layer off). Ephemeral. */
    vpvrLayer: VpvrLayerData | null = null;
    crosshair: { x: number; y: number } | null = null;
    /** Runtime override of the crosshair's lines and style (the `crosshairOverride` feature). Ephemeral. */
    crosshairOverride: CrosshairOverride | null = null;
    /** How the base price series is drawn on the price pane (candles by default). */
    priceStyle: PriceStyle = 'candles';
    /** Price-series base painting for the ACTIVE style (see ChartTypeDefinition.basePainting). */
    basePainting: 'candles' | 'none' = 'candles';
    /** The ACTIVE style's own candle cosmetics (`chartTypes.<id>.candle*`) when it is a
     *  candle-based plugin type; null ⇒ paint with the shared `style.candle` block. */
    candleOverride: CandlePaintOverride | null = null;
    /** Explicit baseline reference price for `priceStyle:'baseline'`; when null the
     *  baseline follows `style.baseline.baselineLevel` as a percent of the visible pane
     *  range (resolved per frame via `baselinePriceFor`). */
    baselineValue: number | null = null;
    /** Draw the dashed horizontal line at the latest price (price pane). Independent
     *  of the axis label chip (`showPriceLabel`) — either can show without the other. */
    showPriceLine = true;
    /** Draw the last-price label chip on the price axis. Independent of the line. */
    showPriceLabel = true;
    /** Draw the countdown-to-bar-close chip on the price axis. When the price label is
     *  also shown, the two merge into one stacked block (countdown under the label);
     *  when either shows alone it's centered on the latest price level. */
    showCountdown = true;
    /** Draw each indicator plot's latest value as a chip on its pane's price scale. */
    showIndicatorValueLabels = true;
    /** Draw each tagged plot's name in a tinted chip just inside the plot, beside its value chip. */
    showIndicatorNameLabels = false;
    /** Draw the market's best bid and ask (`quote`) as chips on the price scale. */
    showBidAskLabels = false;
    /** Draw the market's best bid and ask (`quote`) as lines across the price pane. */
    showBidAskLines = false;
    /** The market's best bid and ask, as the host's live feed last gave them (the `quote`
     *  feature); null when it has none. Either side may be missing on its own. */
    quote: ReturnType<typeof cleanQuote> = null;
    /** True while the active series has variable bar durations (tick charts, etc.):
     *  suppresses the wall-clock bar countdown, preserves same-millisecond bars, and
     *  formats crosshair stamps with seconds. */
    variableDuration = false;
    /** Logarithmic price scale on the price pane. */
    logScale = false;
    /** Inverted price axis on the price pane (high at the bottom). Study panes carry their own. */
    invertScale = false;
    /** The price pane's autoscale fits the bars alone: indicator plots, their price lines
     *  and Pine drawings paint where they fall instead of widening the window. */
    scalePriceOnly = false;
    /** Exchange tick size for the active symbol (e.g. 0.01), when known. Drives the
     *  price-axis decimals — the instrument's true precision instead of the zoom-derived
     *  formula. Undefined until symbol metadata loads (the formula is the fallback). */
    priceMintick: number | undefined = undefined;
    /** Active symbol's short display name (bare ticker, e.g. `'AAPL'`), shown beside the
     *  main last-price chip when compared instruments are also labeled on the price axis. */
    symbolName: string | undefined = undefined;
    /** Price-axis mode on the price pane: `'price'` (absolute) or `'percent'` (change
     *  vs `percentBaseline`). Gridlines, axis labels and crosshair chip all follow it. */
    scaleMode: ScaleMode = 'price';
    /** Reference price for percent mode (first visible bar's close); recomputed per frame. */
    percentBaseline = 0;
    /** Per-model visible percent baseline for `percentBaseline: 'own'` models (recomputed per frame). */
    readonly modelPercentBaselines = new Map<string, number>();
    /** IANA time zone for the time axis + crosshair/data-window stamps (`'UTC'` default). */
    timezone = 'UTC';
    /** The chart's formatters (`chart.i18n.format`) for axis labels, chips and readouts;
     *  undefined = the built-in English formatting (a renderer driven without a chart). */
    format: ResolvedFormatters | undefined = undefined;
    /** Draw the background gridlines (price + time). Master toggle (`gridlines`
     *  feature); per-axis visibility + colors live in `style.gridVert`/`gridHorz`. */
    showGrid = true;
    /** Comprehensive cosmetic config (item 15): grid colors, crosshair, candle
     *  border/wick, fonts, separators. Serialized via the renderer's `getConfig()`/
     *  `applyConfig()`; every draw layer reads its knobs from here, falling back to
     *  the theme for any value left at its inherit default. */
    style: ChartStyle = defaultChartStyle();
    /** Draw the price/time axis tick labels. */
    showAxisLabels = true;
    /** Strategy trade-marker display (the `tradeMarkers` feature): master toggle, the
     *  two text lines, and the palette. Trade markers always paint on the price pane. */
    tradeMarkers: TradeMarkersState = defaultTradeMarkersState();
    /** Timeline-mark display (the `marks` feature): the lane's master toggle + per-group visibility. */
    marks: MarksDisplayState = defaultMarksState();
    /** The host's timeline marks + group definitions (`setTimelineMarks`), painted on the lane above the time axis. */
    timelineMarks: readonly TimelineMark[] = [];
    markGroups: readonly MarkGroup[] = [];
    /** The mark stack (bar index) fanned out by hover or tap, if any. */
    marksExpandedStack: number | null = null;
    /** The lane glyph (cluster key) under the pointer — it pulses — and when the hover began (frame-clock ms). */
    marksHoverKey: string | null = null;
    marksHoverSince = 0;
    /** The cluster whose popup is open: its glyph paints filled ("active"). */
    marksActiveKey: string | null = null;
    /** A content-less click's brief filled flash — the cluster key and the frame-clock time it ends. */
    marksFlash: { key: string; until: number } | null = null;
    /** Renderer-owned shaded time bands (session highlighting), behind grid + data. */
    highlights: HighlightArea[] = [];
    /** Pre/post-market bands pushed by the host (`sessionZones` feature); null ⇒ no sessions. */
    sessionZones: SessionZones | null = null;
    /** Draw-order key of the price candles, relative to indicator series z (see `seriesZ`).
     *  Indicators with z below this draw BEHIND the candles; at/above draw in front.
     *  Default 0 with indicators mounting at z < 0 ⇒ the price reads on top of every overlay,
     *  and user drawings (z ≥ 1 by default) on top of the price. */
    candleZ = 0;
    /** Hide the base price series (candles/bars/line/area) without removing it — overlay
     *  indicators keep drawing and the pane autoscales to them. Toggled from the object tree. */
    candlesHidden = false;
    /** Per-indicator foreground draw-order key (series layer), keyed by indicator id.
     *  Higher = drawn later (in front). Assigned on mount to the current BOTTOM of the stack,
     *  so each indicator arrives behind the candles (and behind older indicators);
     *  `setIndicatorZ`/`bringToFront`/`sendToBack` change it. */
    private readonly seriesZ = new Map<string, number>();
    /** Per-pane raster layers of drawings interleaved into the series stack (each
     *  indicator's Pine drawings at its model's z, plus in-stack user drawings) — each a
     *  prepainted canvas the backend composites just before the series carrying `beforeZ`.
     *  Rebuilt by the renderer per data frame. */
    drawingSlices: ReadonlyMap<string, ReadonlyArray<DrawingSlice>> = new Map();
    /** Per-model index offset: the chart bar index of the model's `anchorTime` — its
     *  index-aligned payloads (dense series arrays, `bar_index` drawings) count from that
     *  bar. Only nonzero for models computed over a SUFFIX of the bars (whole-chart models,
     *  the norm, aren't stored). Recomputed by the renderer on setBars + mount/patch. */
    private readonly anchorOffsets = new Map<string, number>();
    /** Per-indicator private price windows (merged indicators drawn on their own scale
     *  column). Populated per frame for models flagged `ownScale`; absent ⇒ the model
     *  shares its pane's master scale. */
    readonly indicatorScales = new Map<string, IndicatorScale>();
    /** Cached sort of `panes` by order; invalidated on add/remove/reorder. */
    private orderedCache: PaneNode[] | null = null;
    /** Per-pane cached z-sorted indicator lists (see `orderedIndicatorsForPane`); cleared by
     *  every SceneGraph method that mutates `indicators`, `seriesZ` or a model's pane. */
    private orderedIndicatorsCache = new Map<string, IndicatorModel[]>();

    /** Panes sorted top-to-bottom by `order`. Cached — callers must NOT mutate the array. */
    orderedPanes(): PaneNode[] {
        if (!this.orderedCache) this.orderedCache = [...this.panes.values()].sort((a, b) => a.order - b.order);
        return this.orderedCache;
    }

    /** The session zones resolved into colored bands (pre/post-market or extended-hours
     *  washes from the config's session colors) — consumed by the same painting path as
     *  {@link highlights}. */
    sessionHighlightBands(): HighlightArea[] {
        if (!this.sessionZones) return [];
        const out: HighlightArea[] = [];
        for (const [from, to] of this.sessionZones.pre) out.push({ from, to, color: this.style.sessions.premarketColor });
        for (const [from, to] of this.sessionZones.post) out.push({ from, to, color: this.style.sessions.postmarketColor });
        for (const [from, to] of this.sessionZones.extended) out.push({ from, to, color: this.style.sessions.extendedColor });
        for (const [from, to] of this.sessionZones.overnight ?? []) out.push({ from, to, color: this.style.sessions.overnightColor });
        return out;
    }

    indicatorsForPane(paneId: string): IndicatorModel[] {
        const out: IndicatorModel[] = [];
        for (const model of this.indicators.values()) if (model.paneId === paneId) out.push(model);
        return out;
    }

    /** Merged (own-scale) indicators on a pane, ordered by z — one axis column each. */
    ownScaleIndicatorsForPane(paneId: string): IndicatorModel[] {
        return this.orderedIndicatorsForPane(paneId).filter((m) => m.ownScale === true);
    }

    /** Ensure a merged indicator has a private scale slot (seeded from the pane if given). */
    ensureIndicatorScale(id: string, seed?: PriceScale): IndicatorScale {
        let s = this.indicatorScales.get(id);
        if (!s) {
            const base = seed ?? { min: 0, max: 1 };
            s = { scale: { ...base }, scaleTarget: { ...base }, initialized: false, manualScale: null };
            this.indicatorScales.set(id, s);
        }
        return s;
    }

    dropIndicatorScale(id: string): void {
        this.indicatorScales.delete(id);
    }

    /** The price window a model renders on: its own scale when merged (`ownScale`), an
     *  affine-rebased window when `percentBaseline === 'own'` in percent/indexed mode so its
     *  first visible bar aligns with the pane's 0% / 100 baseline, else the pane's master scale. */
    scaleFor(model: IndicatorModel, pane: PaneNode): PriceScale {
        if (model.ownScale === true) {
            const s = this.indicatorScales.get(model.id);
            if (s) return s.scale;
        }
        if (model.percentBaseline === 'own') {
            const pct = percentScaleFor(this, pane);
            const ownBase = this.modelPercentBaselines.get(model.id);
            if (pct && ownBase != null && Number.isFinite(ownBase) && ownBase !== 0) {
                const ratio = ownBase / pct.baseline;
                if (ratio < 0) {
                    return { ...pane.scale, min: pane.scale.max * ratio, max: pane.scale.min * ratio, invert: !pane.scale.invert };
                }
                return { ...pane.scale, min: pane.scale.min * ratio, max: pane.scale.max * ratio };
            }
        }
        return pane.scale;
    }

    /** Apply a new top-to-bottom pane order (ids not present are ignored). */
    orderPanes(orderedIds: string[]): void {
        orderedIds.forEach((id, i) => {
            const pane = this.panes.get(id);
            if (pane) pane.order = i;
        });
        this.orderedCache = null;
    }

    /** Clears every cached per-pane indicator ordering. The cached sort's only inputs are
     *  which models sit on which pane and their `seriesZ` — so every SceneGraph method that
     *  mutates `indicators`, `seriesZ` or a model's pane calls this to keep the cache sound. */
    invalidateIndicatorsOrder(): void {
        this.orderedIndicatorsCache.clear();
    }

    /** Indicators on a pane sorted by foreground z (ascending). Array#sort is stable,
     *  so equal-z models keep their insertion order (the default). Cached per pane —
     *  callers must NOT mutate the array. */
    orderedIndicatorsForPane(paneId: string): IndicatorModel[] {
        const cached = this.orderedIndicatorsCache.get(paneId);
        if (cached) return cached;
        const sorted = this.indicatorsForPane(paneId).sort((a, b) => this.zOf(a.id) - this.zOf(b.id));
        this.orderedIndicatorsCache.set(paneId, sorted);
        return sorted;
    }

    /** The foreground draw-order key of an indicator (0 when never assigned). */
    zOf(id: string): number {
        return this.seriesZ.get(id) ?? 0;
    }

    /** The model's index offset: chart bar index its index-aligned payloads count from (0 = whole-chart). */
    offsetOf(id: string): number {
        return this.anchorOffsets.get(id) ?? 0;
    }

    /** Offsets are SIGNED. Positive: the model starts after the chart's first bar (it ran
     *  over a suffix) — readers skip its leading chart bars. Negative: the model starts
     *  BEFORE it (the chart's head moved forward under a mounted model) — readers skip the
     *  model's own leading points, `points[i - off]` reaching further in. Storing only the
     *  positive case silently pinned such a model at index 0, i.e. drew it shifted. */
    setAnchorOffset(id: string, offset: number): void {
        if (offset !== 0 && Number.isFinite(offset)) this.anchorOffsets.set(id, offset);
        else this.anchorOffsets.delete(id);
    }

    forgetAnchorOffset(id: string): void {
        this.anchorOffsets.delete(id);
    }

    /** Resolve the baseline reference price for the given pane window: the explicit
     *  `baselineValue` when set, else `style.baseline.baselineLevel` as the price that sits
     *  at that fraction of the pane height. Interpolated in the same space the pane renders
     *  in (log when `scale.log`, else linear) so `level%` always lands at `level%` of the
     *  height — matching `CoordinateSystem.yToPrice`. */
    baselinePriceFor(scale: PriceScale): number {
        if (this.baselineValue != null) return this.baselineValue;
        const t = this.style.baseline.baselineLevel / 100;
        if (scale.log && scale.min > 0 && scale.max > scale.min) {
            const lo = Math.log(scale.min);
            return Math.exp(lo + t * (Math.log(scale.max) - lo));
        }
        return scale.min + (scale.max - scale.min) * t;
    }

    /** Assign a default z on mount: the current bottom of the stack, so a new indicator
     *  paints behind the candles and behind every indicator already there — the price stays
     *  the top of the pile until the user restacks it. No-op if the indicator already has one. */
    assignIndicatorZ(id: string): void {
        if (!this.seriesZ.has(id)) this.seriesZ.set(id, this.bottomZ() - 1);
        this.invalidateIndicatorsOrder();
    }

    /** Mount-time default for a LAYER-BACKED native (it paints on a canvas stacked above the
     *  data canvas by default): top of the stack, so the recorded order tells the truth from
     *  the first frame. Keeps an existing key, so a restored stack survives the remount. */
    assignIndicatorZTop(id: string): void {
        if (!this.seriesZ.has(id)) this.seriesZ.set(id, this.topZ() + 1);
        this.invalidateIndicatorsOrder();
    }

    forgetIndicatorZ(id: string): void {
        this.seriesZ.delete(id);
        this.invalidateIndicatorsOrder();
    }

    setIndicatorZ(id: string, z: number): void {
        this.seriesZ.set(id, z);
        this.invalidateIndicatorsOrder();
    }

    /** Snapshot of the current ordering for a UI/read API: `{ id, z }` back to front, in the
     *  order the indicators paint — on a shared key, mount order (see `orderedIndicatorsForPane`). */
    indicatorZOrder(): Array<{ id: string; z: number }> {
        const mounted = new Map([...this.indicators.keys()].map((id, i) => [id, i]));
        const at = (id: string): number => mounted.get(id) ?? Number.MAX_SAFE_INTEGER;
        return [...this.seriesZ.entries()].map(([id, z]) => ({ id, z })).sort((a, b) => a.z - b.z || at(a.id) - at(b.id));
    }

    /** The pane's series z keys (each indicator, plus the candles on the price pane), sorted
     *  ascending and de-duplicated — the boundaries a user drawing's z is slotted against. */
    seriesBoundaries(paneId: string): number[] {
        const keys = new Set<number>();
        if (paneId === 'price') keys.add(this.candleZ);
        for (const m of this.indicatorsForPane(paneId)) keys.add(this.zOf(m.id));
        return [...keys].sort((a, b) => a - b);
    }

    /** Raise an indicator above every other layer (other indicators AND the candles). */
    bringIndicatorToFront(id: string): void {
        this.seriesZ.set(id, this.topZ() + 1);
        this.invalidateIndicatorsOrder();
    }

    /** Drop an indicator below every other layer (other indicators AND the candles). */
    sendIndicatorToBack(id: string): void {
        this.seriesZ.set(id, this.bottomZ() - 1);
        this.invalidateIndicatorsOrder();
    }

    private topZ(): number {
        let max = this.candleZ;
        for (const z of this.seriesZ.values()) if (z > max) max = z;
        return max;
    }

    private bottomZ(): number {
        let min = this.candleZ;
        for (const z of this.seriesZ.values()) if (z < min) min = z;
        return min;
    }

    /** Create the pane, or update an existing one in place. Without `heightWeight` an existing
     *  pane keeps its weight (a user resize survives other indicators mounting onto it) and a
     *  new one gets the default: 3 for the price pane, 1 for a study pane. */
    ensurePane(id: string, kind: PaneKind, order: number, heightWeight?: number): PaneNode {
        this.orderedCache = null; // order/membership may change
        const existing = this.panes.get(id);
        if (existing) {
            existing.order = order;
            if (heightWeight !== undefined) existing.heightWeight = heightWeight;
            existing.kind = kind;
            return existing;
        }
        const pane: PaneNode = { id, kind, order, heightWeight: heightWeight ?? (kind === 'price' ? 3 : 1), bounds: { top: 0, height: 0 }, scale: { min: 0, max: 1 }, scaleTarget: { min: 0, max: 1 }, initialized: false, manualScale: null, collapsed: false, percentBaseline: 0 };
        this.panes.set(id, pane);
        return pane;
    }

    removePane(id: string): void {
        this.panes.delete(id);
        this.orderedCache = null;
        this.invalidateIndicatorsOrder();
    }
}

/** Internal Map that invalidates the per-pane indicator ordering cache whenever the
 *  indicator collection is mutated directly (`set`, `delete`, `clear`). The public
 *  `SceneGraph.indicators` field is typed as the plain `Map` interface so callers see
 *  no API change. */
class ObservedIndicatorMap extends Map<string, IndicatorModel> {
    constructor(private readonly onMutate: () => void) {
        super();
    }

    override set(key: string, value: IndicatorModel): this {
        super.set(key, value);
        this.onMutate();
        return this;
    }

    override delete(key: string): boolean {
        const result = super.delete(key);
        this.onMutate();
        return result;
    }

    override clear(): void {
        super.clear();
        this.onMutate();
    }
}

/** This pane's axis mode. The PRICE pane follows the scene-level `scaleMode` (the persisted
 *  chart setting); every STUDY pane carries its own, so the panes' scales are independent. */
export function paneScaleMode(scene: SceneGraph, pane: PaneNode): ScaleMode {
    return pane.kind === 'price' ? scene.scaleMode : (pane.scaleMode ?? 'price');
}

/** This pane's logarithmic flag — the price pane from the scene, study panes their own. */
export function paneLogScale(scene: SceneGraph, pane: PaneNode): boolean {
    return pane.kind === 'price' ? scene.logScale : (pane.logScale ?? false);
}

/** This pane's inverted-axis flag — the price pane from the scene, study panes their own. */
export function paneInvert(scene: SceneGraph, pane: PaneNode): boolean {
    return pane.kind === 'price' ? scene.invertScale : (pane.invert ?? false);
}

/** Percent baseline for a pane, or undefined when it renders as an absolute (non-percent) axis.
 *  Both percent and indexed modes share the baseline; `indexed` is `false` here. */
export function percentBaselineFor(scene: SceneGraph, pane: PaneNode): number | undefined {
    return paneScaleMode(scene, pane) === 'percent' ? pane.percentBaseline : undefined;
}

/** The percent/indexed descriptor for a pane's axis (baseline + flavor), or undefined when the
 *  pane shows absolute values or has no usable baseline yet. Percent and indexed are the same
 *  affine map onto `percentBaseline`; only the label formatting differs. */
export function percentScaleFor(scene: SceneGraph, pane: PaneNode): PctScale | undefined {
    const mode = paneScaleMode(scene, pane);
    if (mode !== 'percent' && mode !== 'indexed') return undefined;
    const baseline = pane.percentBaseline;
    if (!Number.isFinite(baseline) || baseline === 0) return undefined;
    return { baseline, indexed: mode === 'indexed' };
}

/** Percent/indexed descriptor for ONE model on `pane`: own-scale models keep absolute values;
 *  `percentBaseline: 'own'` models use their own first visible value; others share the pane's. */
export function percentScaleForModel(scene: SceneGraph, pane: PaneNode, model: IndicatorModel): PctScale | undefined {
    if (model.ownScale === true) return undefined;
    const pct = percentScaleFor(scene, pane);
    if (!pct) return undefined;
    if (model.percentBaseline === 'own') {
        const ownBase = scene.modelPercentBaselines.get(model.id);
        if (ownBase != null && Number.isFinite(ownBase) && ownBase !== 0) {
            return { baseline: ownBase, indexed: pct.indexed };
        }
        return undefined;
    }
    return pct;
}
