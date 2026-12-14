import type { LineStyle } from '../../../core/model/series';
import { chartTypes, settingsRowValueKeys, type SettingsRowDescriptor } from '../../../chart-types/registry';
import { withAlpha } from '../../../core/color';
import { BEARISH, BULLISH, CHIP_PLATE, CROSSHAIR, SERIES_LINE, SESSION_OVERNIGHT, SESSION_POST, SESSION_PRE } from '../../../core/palette';
import type { PriceStyle } from '../../../core/options';
import type { ScaleMode } from './SceneGraph';

/**
 * Comprehensive, **serializable** native-renderer style/config (item 15).
 *
 * Two shapes live here:
 *  - `ChartStyle` — the renderer's LIVE store of the granular cosmetic knobs that
 *    were previously hard-coded or theme-derived (grid colors, crosshair, candle
 *    border/wick, fonts, separators). A `null` color means "inherit from the theme".
 *  - `ChartConfig` — the FLAT, versioned JSON the user persists / templates with.
 *    It aggregates the theme cosmetics + the scene's display flags + `ChartStyle`
 *    into one self-contained document (`getConfig()` resolves every inherited value
 *    to a concrete one so an exported template stands alone).
 *
 * `mergeConfig` is the single validating reducer: it deep-merges an untrusted
 * partial config onto a known-good base, dropping any malformed field. This keeps
 * `applyConfig(json)` total — it never throws on bad input and never half-applies.
 */
export const CHART_CONFIG_VERSION = 1;

/**
 * Baseline style defaults — the baseline chart type owns its palette and does NOT
 * follow the candle up/down colors. Above-baseline draws in `BASELINE_TOP_LINE`,
 * below-baseline in `BASELINE_BOTTOM_LINE`. Each area is a two-stop gradient of the
 * line color: a stronger `BASELINE_FILL_ALPHA` wash near the line fading to a fainter
 * `BASELINE_FILL_ALPHA_FAR` (still visible, not fully clear) at the baseline.
 * `BASELINE_LEVEL_DEFAULT` places the baseline as a percentage of the visible pane
 * range (0 = pane low, 100 = pane high).
 */
export const BASELINE_TOP_LINE = BULLISH;
export const BASELINE_BOTTOM_LINE = BEARISH;
export const BASELINE_FILL_ALPHA = 0.25;
export const BASELINE_FILL_ALPHA_FAR = 0.05;
export const BASELINE_LEVEL_DEFAULT = 50;

/**
 * Columns style default: each column is a large filled area, so its default colors are the
 * chart's up/down at this opacity. A color set in the columns block is used as given.
 */
export const COLUMNS_FILL_ALPHA = 0.5;

export { withAlpha } from '../../../core/color';

// ── live style store (renderer-owned; null color ⇒ inherit theme) ──
export interface GridLineStyle {
    visible: boolean;
    /** `null` ⇒ inherit `theme.gridColor`. */
    color: string | null;
}

export interface CrosshairStyle {
    /** `null` ⇒ inherit `theme.textColor`. */
    color: string | null;
    width: number;
    style: LineStyle;
    /** Line opacity (0–1); reference charting crosshairs are translucent. */
    opacity: number;
    /** Axis-chip background; `null` ⇒ inherit `theme.textColor`. */
    labelBackground: string | null;
}

export interface CandleStyle {
    /** Whether the filled candle body is drawn (off ⇒ wicks/borders only). */
    bodyVisible: boolean;
    borderVisible: boolean;
    /** `null` ⇒ inherit the body color. */
    borderUpColor: string | null;
    borderDownColor: string | null;
    wickVisible: boolean;
    wickUpColor: string | null;
    wickDownColor: string | null;
}

/**
 * Per-price-style cosmetics — each chart type carries its OWN colors and does NOT
 * inherit from another style. A `null` color is the style's "use the chart's
 * up/down default" sentinel (so an untouched style still matches the candle palette
 * and the prior rendering); set it and that style becomes independent. The candle
 * BODY colors stay the renderer's `upColor`/`downColor` (the `candles` block adds
 * border/wick on top); these four blocks cover the non-candle styles.
 */
export interface BarsStyle {
    /** `null` ⇒ inherit the chart up color. */
    upColor: string | null;
    /** `null` ⇒ inherit the chart down color. */
    downColor: string | null;
}

/** The line style's color + width, shared by the line, line-with-markers and step-line
 *  styles (one line look, three ways of drawing it). */
export interface LineSeriesStyle {
    /** `null` ⇒ inherit the chart up color. */
    color: string | null;
    width: number;
}

export interface AreaSeriesStyle {
    /** `null` ⇒ inherit the chart up color. */
    lineColor: string | null;
    width: number;
    /** Gradient top (near the line); `null` ⇒ the resolved line color. */
    topColor: string | null;
    /** Gradient bottom (at the baseline); `null` ⇒ transparent. */
    bottomColor: string | null;
}

export interface BaselineSeriesStyle {
    /** `null` ⇒ the baseline up default (`BASELINE_TOP_LINE`). */
    topLineColor: string | null;
    /** `null` ⇒ the baseline down default (`BASELINE_BOTTOM_LINE`). */
    bottomLineColor: string | null;
    /** Top area fill near the up line; `null` ⇒ a wash of the top line color at `BASELINE_FILL_ALPHA`. */
    topFillColor: string | null;
    /** Top area fill near the baseline (the lower end of the top area); `null` ⇒ a fainter
     *  wash of the top line color at `BASELINE_FILL_ALPHA_FAR`. */
    topFillColor2: string | null;
    /** Bottom area fill near the down line; `null` ⇒ a wash of the bottom line color at `BASELINE_FILL_ALPHA`. */
    bottomFillColor: string | null;
    /** Bottom area fill near the baseline (the upper end of the bottom area); `null` ⇒ a fainter
     *  wash of the bottom line color at `BASELINE_FILL_ALPHA_FAR`. */
    bottomFillColor2: string | null;
    width: number;
    /** Baseline position as a percent of the visible pane price range (0 = low, 100 = high). */
    baselineLevel: number;
}

/** Columns style: a column per bar wears the up color when its close is at or above the
 *  previous bar's close, else the down color. */
export interface ColumnsSeriesStyle {
    /** `null` ⇒ the chart up color at {@link COLUMNS_FILL_ALPHA}. */
    upColor: string | null;
    /** `null` ⇒ the chart down color at {@link COLUMNS_FILL_ALPHA}. */
    downColor: string | null;
}

/** Session-zone shading (the `sessionZones` feature): the washes painted over
 *  pre-market and post-market time bands on day-split tapes, the single
 *  extended-hours band on overnight roll tapes, and the overnight band of an
 *  all-hours tape. Alpha belongs in the color itself. */
export interface SessionShadeStyle {
    premarketColor: string;
    postmarketColor: string;
    extendedColor: string;
    overnightColor: string;
}

/** Default session washes — faint enough to sit behind candles and gridlines. The
 *  extended-hours wash (overnight roll tapes) defaults to the after-hours blue. */
export const PREMARKET_SHADE = withAlpha(SESSION_PRE, 0.08);
export const POSTMARKET_SHADE = withAlpha(SESSION_POST, 0.08);
export const EXTENDED_SHADE = POSTMARKET_SHADE;
export const OVERNIGHT_SHADE = withAlpha(SESSION_OVERNIGHT, 0.08);

/**
 * Empty space kept around the data. `top` / `bottom` are the share of each pane's
 * PIXEL height the autoscaled window reserves above the highest / below the lowest
 * visible value (percent); `right` is the whitespace after the newest bar, in bars,
 * that fit, re-frame and scroll-to-latest land on.
 */
export interface ChartMargins {
    top: number;
    bottom: number;
    right: number;
}

export const DEFAULT_MARGINS: ChartMargins = { top: 10, bottom: 10, right: 10 };

export interface ChartStyle {
    /** Per-chart-type settings (plugin SDK sections), keyed by type id then row key. */
    chartTypes: Record<string, Record<string, unknown>>;
    /** Axis/label font size in CSS px (the family stays on the theme). */
    fontSize: number;
    margins: ChartMargins;
    gridVert: GridLineStyle;
    gridHorz: GridLineStyle;
    /** Axis frame lines (the right price-axis border); `null` ⇒ inherit `theme.borderColor`. */
    borderColor: string | null;
    /** The draggable line between stacked panes; `null` ⇒ inherit `theme.borderColor`. */
    separatorColor: string | null;
    crosshair: CrosshairStyle;
    candle: CandleStyle;
    bars: BarsStyle;
    line: LineSeriesStyle;
    area: AreaSeriesStyle;
    baseline: BaselineSeriesStyle;
    columns: ColumnsSeriesStyle;
    sessions: SessionShadeStyle;
}

/** A fresh live style store with every value at its "inherit / current behavior" default. */
export function defaultChartStyle(): ChartStyle {
    return {
        chartTypes: {},
        fontSize: 11,
        margins: { ...DEFAULT_MARGINS },
        gridVert: { visible: true, color: null },
        gridHorz: { visible: true, color: null },
        borderColor: null,
        separatorColor: null,
        crosshair: { color: CROSSHAIR, width: 1, style: 'dashed', opacity: 0.4, labelBackground: CHIP_PLATE },
        candle: {
            bodyVisible: true,
            borderVisible: false,
            borderUpColor: null,
            borderDownColor: null,
            wickVisible: true,
            wickUpColor: null,
            wickDownColor: null,
        },
        bars: { upColor: null, downColor: null },
        line: { color: SERIES_LINE, width: 2 },
        area: { lineColor: SERIES_LINE, width: 2, topColor: withAlpha(SERIES_LINE, 0.28), bottomColor: withAlpha(SERIES_LINE, 0.02) },
        baseline: {
            topLineColor: null,
            bottomLineColor: null,
            topFillColor: null,
            topFillColor2: null,
            bottomFillColor: null,
            bottomFillColor2: null,
            width: 2,
            baselineLevel: BASELINE_LEVEL_DEFAULT,
        },
        columns: { upColor: null, downColor: null },
        sessions: { premarketColor: PREMARKET_SHADE, postmarketColor: POSTMARKET_SHADE, extendedColor: EXTENDED_SHADE, overnightColor: OVERNIGHT_SHADE },
    };
}

// ── serialized config document (persistence / templating) ──
export interface ChartConfig {
    version: number;
    layout: {
        background: string;
        textColor: string;
        fontFamily: string;
        fontSize: number;
    };
    grid: {
        vertLines: { visible: boolean; color: string };
        horzLines: { visible: boolean; color: string };
    };
    crosshair: {
        color: string;
        width: number;
        style: LineStyle;
        opacity: number;
        labelBackground: string;
    };
    priceScale: {
        /** Fit continuously, or freeze after fitting the first frame of each series. */
        auto?: boolean;
        mode: ScaleMode;
        log: boolean;
        /** Inverted price axis (high at the bottom). */
        invert: boolean;
        /** Autoscale fits the price bars only; indicators no longer widen the window. */
        priceOnly: boolean;
        /** Dragging an auto-scaled pane unlocks manual scaling to pan time and price together. */
        freePan: boolean;
        borderColor: string;
        labelsVisible: boolean;
        currentPriceLine: boolean;
        priceLabel: boolean;
        countdown: boolean;
        /** Indicator plots' latest values as chips on their pane's price scale. */
        indicatorValueLabels: boolean;
        /** Indicator plot names beside their value chips. */
        indicatorNameLabels: boolean;
        /** The market's best bid and ask as chips on the price scale (needs the host's `quote`). */
        bidAskLabels?: boolean;
        /** The market's best bid and ask as lines across the price pane (needs the host's `quote`). */
        bidAskLines?: boolean;
        /** Glide the forming bar (and the last-price line/label) toward each live tick
         *  instead of snapping. The duration comes from `animations.liveBar` / the
         *  `animLiveBar` feature; this is only the on/off switch the settings dialog shows. */
        animateLastPrice: boolean;
    };
    /** Motion on/off switches (the settings dialog's Animation group). On/off only — each
     *  motion's duration stays what the host configured (`animations` option / renderer
     *  features); switching one back on restores that duration. `pan` covers both the
     *  drag-release inertia and the programmatic scroll glide. The live-bar glide's switch
     *  is `priceScale.animateLastPrice` (it predates this block). */
    animations: {
        zoom: boolean;
        pan: boolean;
        autoscale: boolean;
        /** The first-paint candle reveal — takes effect on the next load. */
        intro: boolean;
    };
    /** Stacked-pane chrome — the draggable line between an indicator's pane and the one above it. */
    panes: {
        separatorColor: string;
    };
    /** Whitespace around the data (the Canvas tab's Margins group): top/bottom in percent
     *  of pane height, right in bars. See {@link ChartMargins}. */
    margins: ChartMargins;
    /** Strategy trade markers (the `tradeMarkers` feature): the order-fill units on the price pane. */
    trades: {
        visible: boolean;
        /** The order-id/comment text line. */
        labels: boolean;
        /** The signed-quantity text line. */
        qty: boolean;
        longColor: string;
        shortColor: string;
        exitColor: string;
    };
    timeScale: {
        timezone: string;
    };
    /** Timeline marks (the `marks` feature): the lane's master toggle + per-group visibility
     *  (the Events tab's checkboxes). `groups` merges additively, like `stacking.series`. */
    marks: {
        visible: boolean;
        groups: Record<string, boolean>;
    };
    /** Per-chart-type settings (plugin SDK sections), keyed by type id then row key. */
    chartTypes: Record<string, Record<string, unknown>>;
    candles: {
        upColor: string;
        downColor: string;
        bodyVisible: boolean;
        borderVisible: boolean;
        borderUpColor: string;
        borderDownColor: string;
        wickVisible: boolean;
        wickUpColor: string;
        wickDownColor: string;
    };
    /** OHLC-bars style — its own up/down (independent of the candle body colors). */
    bars: {
        upColor: string;
        downColor: string;
    };
    /** Line style — its own color + width (also drawn by the line-with-markers and step-line styles). */
    line: {
        color: string;
        width: number;
    };
    /** Area style — its own line + gradient-fill colors + width. */
    area: {
        lineColor: string;
        width: number;
        topColor: string;
        bottomColor: string;
    };
    /** Baseline style — its own above/below line + two-stop fill colors + width + level. */
    baseline: {
        topLineColor: string;
        bottomLineColor: string;
        topFillColor: string;
        topFillColor2: string;
        bottomFillColor: string;
        bottomFillColor2: string;
        width: number;
        baselineLevel: number;
    };
    /** Columns style — its own up/down colors. */
    columns: {
        upColor: string;
        downColor: string;
    };
    series: {
        style: PriceStyle;
        baseline: number | null;
        /** Spacing multiplier for non-connecting styles (candles/bars/columns/HA/plugin types): scales the
         *  center-to-center pitch (and the crosshair step) without changing body width. 1 = default. */
        spacing: number;
    };
    /** Session-zone shading — the washes painted over the session bands a host pushes
     *  through the `sessionZones` feature: pre/post-market on day-split tapes, the
     *  single extended-hours phase on overnight roll tapes, the overnight phase of an
     *  all-hours tape (no bands ⇒ the colors are dormant). */
    sessions: {
        premarketColor: string;
        postmarketColor: string;
        extendedColor: string;
        overnightColor: string;
    };
    /** Draw-order keys — what paints in front of what. The candles' own key plus one per
     *  indicator id; user drawings persist their keys in the drawings document, in the same
     *  space, so a saved chart keeps a drawing under the candles or between two indicators. */
    stacking: {
        candles: number;
        series: Record<string, number>;
    };
}

// ── validators (loose but safe: a chart consumes arbitrary CSS color strings) ──
const LINE_STYLES: readonly LineStyle[] = ['solid', 'dashed', 'dotted'];
/** The library's own price styles, in picker order — {@link priceStyleIds} appends the
 *  SDK-registered chart types after these, so UIs can group the two families. */
export const BUILTIN_PRICE_STYLES: readonly PriceStyle[] = ['candles', 'bars', 'line', 'linemarkers', 'stepline', 'area', 'baseline', 'columns', 'heikinashi'];

/** Base price-series painting for a style: built-ins paint themselves; a plugin type
 *  may declare `basePainting: 'none'` to suppress candles under its layer. */
export function basePaintingOf(style: PriceStyle): 'candles' | 'none' {
    for (const t of chartTypes()) if (t.id === style) return t.basePainting ?? 'candles';
    return 'candles';
}

/**
 * Candle cosmetics a candle-based PLUGIN style stores in its own per-type bag
 * (`chartTypes.<id>.candle*` — reserved keys, edited by the Symbol tab's Candles
 * group while that style is active). Per-key: `null` inherits the shared `candles`
 * block, so an untouched plugin style paints exactly like before — and edits never
 * leak back into the candles/heikin-ashi styles.
 */
export interface CandlePaintOverride {
    upColor: string | null;
    downColor: string | null;
    bodyVisible: boolean | null;
    borderVisible: boolean | null;
    borderUpColor: string | null;
    borderDownColor: string | null;
    wickVisible: boolean | null;
    wickUpColor: string | null;
    wickDownColor: string | null;
}

/** Whether a style carries its OWN candle cosmetics: a registered plugin type whose
 *  base painting is candles. Built-ins — heikin-ashi included — share the `candles`
 *  block instead. */
export function hasOwnCandlePaint(style: PriceStyle): boolean {
    if ((BUILTIN_PRICE_STYLES as readonly string[]).includes(style)) return false;
    for (const t of chartTypes()) if (t.id === style) return (t.basePainting ?? 'candles') === 'candles';
    return false;
}

/** The reserved per-type keys behind {@link CandlePaintOverride} — the Symbol tab's
 *  Candles group writes them for a candle-based plugin style; `null` = inherit. */
export const CANDLE_OVERRIDE_KEYS = [
    'candleUpColor',
    'candleDownColor',
    'candleBodyVisible',
    'candleBorderVisible',
    'candleBorderUpColor',
    'candleBorderDownColor',
    'candleWickVisible',
    'candleWickUpColor',
    'candleWickDownColor',
] as const;

/** The candle override for a style, read from the per-type bags — null for built-ins
 *  and for `basePainting: 'none'` types (nothing of theirs is candle-painted). */
export function candleOverrideFor(style: PriceStyle, bags: Record<string, Record<string, unknown>>): CandlePaintOverride | null {
    if (!hasOwnCandlePaint(style)) return null;
    const bag = bags[style] ?? {};
    const color = (v: unknown): string | null => (isColor(v) ? v : null);
    const bool = (v: unknown): boolean | null => (isBool(v) ? v : null);
    return {
        upColor: color(bag.candleUpColor),
        downColor: color(bag.candleDownColor),
        bodyVisible: bool(bag.candleBodyVisible),
        borderVisible: bool(bag.candleBorderVisible),
        borderUpColor: color(bag.candleBorderUpColor),
        borderDownColor: color(bag.candleBorderDownColor),
        wickVisible: bool(bag.candleWickVisible),
        wickUpColor: color(bag.candleWickUpColor),
        wickDownColor: color(bag.candleWickDownColor),
    };
}

/** The candle cosmetics to PAINT: the shared block overridden per-key by the active
 *  style's override; body colors default to the theme's up/down (shared by both
 *  backends, so their candle paths stay pixel-identical). */
export function effectiveCandlePaint(
    base: CandleStyle,
    override: CandlePaintOverride | null,
    themeUp: string,
    themeDown: string,
): { up: string; down: string; candle: CandleStyle } {
    if (!override) return { up: themeUp, down: themeDown, candle: base };
    return {
        up: override.upColor ?? themeUp,
        down: override.downColor ?? themeDown,
        candle: {
            bodyVisible: override.bodyVisible ?? base.bodyVisible,
            borderVisible: override.borderVisible ?? base.borderVisible,
            borderUpColor: override.borderUpColor ?? base.borderUpColor,
            borderDownColor: override.borderDownColor ?? base.borderDownColor,
            wickVisible: override.wickVisible ?? base.wickVisible,
            wickUpColor: override.wickUpColor ?? base.wickUpColor,
            wickDownColor: override.wickDownColor ?? base.wickDownColor,
        },
    };
}

/** Every valid price-style id RIGHT NOW: the built-ins plus SDK-registered chart types. */
export function priceStyleIds(): PriceStyle[] {
    const out: PriceStyle[] = [...BUILTIN_PRICE_STYLES];
    for (const t of chartTypes()) if (!out.includes(t.id)) out.push(t.id);
    return out;
}
const STAT_POSITIONS = ['above', 'below'] as const;

/**
 * A runtime override of the local crosshair (the `crosshairOverride` feature) — for an
 * interaction that asks the user to pick something on the chart and wants the cursor to
 * say so. Each field replaces the configured crosshair style while set; `horizontal` /
 * `vertical: false` drop that line together with its axis chip. Never part of the
 * saved config.
 */
export interface CrosshairOverride {
    vertical?: boolean;
    horizontal?: boolean;
    color?: string;
    width?: number;
    style?: LineStyle;
    opacity?: number;
    /** Veil the plot right of the vertical line's bar (every pane, up to the price scale) —
     *  e.g. to hide what comes after a time being picked. `opacity` defaults to 1. */
    shadeRight?: { color: string; opacity?: number };
}

/** Keep the well-formed fields of a `crosshairOverride` value; anything else (or nothing left) ⇒ null. */
export function sanitizeCrosshairOverride(value: unknown): CrosshairOverride | null {
    if (!value || typeof value !== 'object') return null;
    const v = value as Record<string, unknown>;
    const out: CrosshairOverride = {};
    if (isBool(v.vertical)) out.vertical = v.vertical;
    if (isBool(v.horizontal)) out.horizontal = v.horizontal;
    if (isColor(v.color)) out.color = v.color;
    if (isNum(v.width)) out.width = Math.max(0.5, Math.min(8, v.width));
    if (isLineStyle(v.style)) out.style = v.style;
    if (isNum(v.opacity)) out.opacity = clampOpacity(v.opacity);
    const shade = v.shadeRight as Record<string, unknown> | null | undefined;
    if (shade && typeof shade === 'object' && isColor(shade.color)) {
        out.shadeRight = isNum(shade.opacity) ? { color: shade.color, opacity: clampOpacity(shade.opacity) } : { color: shade.color };
    }
    return Object.keys(out).length > 0 ? out : null;
}

function isColor(v: unknown): v is string {
    return typeof v === 'string' && v.trim().length > 0;
}
function isBool(v: unknown): v is boolean {
    return typeof v === 'boolean';
}
function isNum(v: unknown): v is number {
    return typeof v === 'number' && Number.isFinite(v);
}
function isLineStyle(v: unknown): v is LineStyle {
    return typeof v === 'string' && (LINE_STYLES as readonly string[]).includes(v);
}
function isPriceStyle(v: unknown): v is PriceStyle {
    return typeof v === 'string' && priceStyleIds().includes(v);
}
function isScaleMode(v: unknown): v is ScaleMode {
    return v === 'price' || v === 'percent' || v === 'indexed';
}
function asObject(v: unknown): Record<string, unknown> {
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}
function clampOpacity(v: number): number {
    return v < 0 ? 0 : v > 1 ? 1 : v;
}
function clampWidth(v: number): number {
    return v < 1 ? 1 : v > 10 ? 10 : v;
}
function clampLevel(v: number): number {
    return v < 0 ? 0 : v > 100 ? 100 : v;
}
/** Bar-spacing multiplier: 1 = default, values below 1 tighten and above 1 widen the pitch.
 *  Floored just above 0 (a 0 pitch would collapse every bar onto one pixel). */
function clampSpacing(v: number): number {
    return v < 0.1 ? 0.1 : v > 10 ? 10 : v;
}
function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
    return typeof v === 'string' && (list as readonly string[]).includes(v);
}
/** Ticks-per-row: a positive integer, capped so a manual grid can't blow up the row budget. */
function clampRowTicks(v: number): number {
    return Math.round(v < 1 ? 1 : v > 1000 ? 1000 : v);
}
/** Imbalance ratio percent: at least 100 (1×), capped at 2000 (20×). */
function clampRatio(v: number): number {
    return v < 100 ? 100 : v > 2000 ? 2000 : v;
}
/** Value-area percent: 1–100. */
function clampPercent(v: number): number {
    return v < 1 ? 1 : v > 100 ? 100 : v;
}
/** Value-text font px: 6–40. */
function clampFontPx(v: number): number {
    return v < 6 ? 6 : v > 40 ? 40 : v;
}
/** Vertical margin percent: 0–40 each, so the data always keeps at least a fifth of the pane. */
function clampMarginPct(v: number): number {
    return v < 0 ? 0 : v > 40 ? 40 : v;
}
/** Right margin in bars: a whole number, 0–200. */
function clampMarginBars(v: number): number {
    return Math.round(v < 0 ? 0 : v > 200 ? 200 : v);
}
/** A filter bound: explicit `null` clears it; a finite non-negative number sets it; else keep base. */
function nullableBound(v: unknown, base: number | null): number | null {
    if (v === null) return null;
    return isNum(v) ? (v < 0 ? 0 : v) : base;
}

/** A theme's candle colors: the defaults of every series color that inherits them. */
export interface CandleColors {
    upColor: string;
    downColor: string;
}

/** The colors a theme switch carries over: a color still on `prev`'s up or down color is the
 *  theme's default, so it becomes `next`'s; any other color was chosen and stays. Kept
 *  `null` (inherit) stays `null`. */
export function themeColorFollower(prev: CandleColors, next: CandleColors): <C extends string | null>(color: C) => C {
    return <C extends string | null>(color: C): C => (color === prev.upColor ? next.upColor : color === prev.downColor ? next.downColor : color) as C;
}

/** The columns' default colors for a theme's candle colors (see {@link COLUMNS_FILL_ALPHA}). */
export function columnsDefaultColors(theme: CandleColors): CandleColors {
    return { upColor: withAlpha(theme.upColor, COLUMNS_FILL_ALPHA), downColor: withAlpha(theme.downColor, COLUMNS_FILL_ALPHA) };
}

/** {@link themeColorFollower} for the columns block: its defaults are washes of the theme's
 *  colors, so a wash of `prev`'s becomes the same wash of `next`'s, on top of the plain follow. */
export function columnsColorFollower(prev: CandleColors, next: CandleColors): <C extends string | null>(color: C) => C {
    const follow = themeColorFollower(prev, next);
    const followWash = themeColorFollower(columnsDefaultColors(prev), columnsDefaultColors(next));
    return <C extends string | null>(color: C): C => followWash(follow(color));
}

/** `config` with its series colors moved from `prev`'s candle colors to `next`'s (see
 *  {@link themeColorFollower}). */
export function followThemeColors(config: ChartConfig, prev: CandleColors, next: CandleColors): ChartConfig {
    const follow = themeColorFollower(prev, next);
    const followColumns = columnsColorFollower(prev, next);
    const { candles, bars, line, area, columns } = config;
    return {
        ...config,
        candles: {
            ...candles,
            upColor: follow(candles.upColor),
            downColor: follow(candles.downColor),
            borderUpColor: follow(candles.borderUpColor),
            borderDownColor: follow(candles.borderDownColor),
            wickUpColor: follow(candles.wickUpColor),
            wickDownColor: follow(candles.wickDownColor),
        },
        bars: { upColor: follow(bars.upColor), downColor: follow(bars.downColor) },
        line: { ...line, color: follow(line.color) },
        area: { ...area, lineColor: follow(area.lineColor), topColor: follow(area.topColor) },
        columns: { upColor: followColumns(columns.upColor), downColor: followColumns(columns.downColor) },
    };
}

/**
 * The document "Reset defaults" applies. `mergeConfig` is deliberately ADDITIVE for
 * `chartTypes` (a patch only touches the type ids it names), so the factory snapshot
 * alone cannot undo SDK settings edited after mount — the reset document must name
 * every registered type at its registry-declared row defaults, covering EVERY key the
 * section can store (instances, subsections, range min/max, toggle swatches). The
 * registry is read at call time (types may register after mount), and values the
 * snapshot itself pinned win over the defvals — they ARE the first-run state.
 *
 * The reset restores SETTINGS, not the view: the price style is what the user picked
 * to look at (topbar / style menu), and the snapshot only pins whichever style was
 * active at mount. The caller passes the LIVE style so the document keeps the chart
 * type the user is on while every one of its settings goes back to default; left
 * out, the snapshot's own style applies (template semantics).
 */
export function factoryResetConfig(factory: ChartConfig, priceStyle: PriceStyle = factory.series.style): ChartConfig {
    const bag: Record<string, Record<string, unknown>> = {};
    for (const t of chartTypes()) {
        const section = t.settings;
        if (!section) continue;
        const defaults: Record<string, unknown> = {};
        // Registry-enumerated: every key a row stores (toggle, inline controls, range
        // bounds) — no kind-specific walk that can miss a key the dialog seeds.
        const addRows = (rows: readonly SettingsRowDescriptor[] | undefined): void => {
            for (const r of rows ?? []) {
                for (const k of settingsRowValueKeys(r)) defaults[k.key] = k.defval;
            }
        };
        // An absent enable key means OFF — seed it explicitly so an instance the user
        // turned on cannot survive the additive merge; a row that declares the same key
        // (a subsection's master toggle) overrides it with its own defval via addRows.
        for (const inst of section.instances ?? []) {
            if (inst.enableKey) defaults[inst.enableKey] = false;
            addRows(inst.rows);
        }
        for (const sub of section.subsections ?? []) {
            if (sub.enableKey) defaults[sub.enableKey] = false;
            addRows(sub.rows);
        }
        if (!section.instances) addRows(section.rows);
        bag[t.id] = defaults;
    }
    // The Symbol tab's candle rows of a candle-based plugin style are not registry
    // rows — they live on reserved `candle*` keys of the same bag, `null` meaning
    // "inherit the shared candles block". Name them too, or a hidden/recolored candle
    // set under a plugin style survives the reset.
    for (const t of chartTypes()) {
        if (!hasOwnCandlePaint(t.id)) continue;
        const defaults = bag[t.id] ?? {};
        for (const key of CANDLE_OVERRIDE_KEYS) defaults[key] = null;
        bag[t.id] = defaults;
    }
    for (const [typeId, vals] of Object.entries(factory.chartTypes)) {
        bag[typeId] = { ...(bag[typeId] ?? {}), ...vals };
    }
    return { ...factory, chartTypes: bag, series: { ...factory.series, style: priceStyle } };
}

/**
 * Deep-merge an untrusted partial `patch` onto a known-good `base`, validating every
 * field and silently dropping malformed ones. Pure (returns a fresh config, mutates
 * nothing) — the single reducer behind `applyConfig(json)` and the import path.
 */
export function mergeConfig(base: ChartConfig, patch: unknown): ChartConfig {
    const p = asObject(patch);
    const ctPatch = asObject(p.chartTypes);
    const chartTypesBag: Record<string, Record<string, unknown>> = { ...base.chartTypes };
    for (const [typeId, vals] of Object.entries(ctPatch)) {
        chartTypesBag[typeId] = { ...(chartTypesBag[typeId] ?? {}), ...asObject(vals) };
    }
    const layout = asObject(p.layout);
    const grid = asObject(p.grid);
    const gv = asObject(grid.vertLines);
    const gh = asObject(grid.horzLines);
    const cross = asObject(p.crosshair);
    const ps = asObject(p.priceScale);
    const anim = asObject(p.animations);
    const panes = asObject(p.panes);
    const margins = asObject(p.margins);
    const trades = asObject(p.trades);
    const ts = asObject(p.timeScale);
    const marks = asObject(p.marks);
    const markGroups = asObject(marks.groups);
    const candles = asObject(p.candles);
    const bars = asObject(p.bars);
    const line = asObject(p.line);
    const area = asObject(p.area);
    const baseline = asObject(p.baseline);
    const columns = asObject(p.columns);
    const series = asObject(p.series);
    const sessions = asObject(p.sessions);
    const stacking = asObject(p.stacking);
    const stackSeries = asObject(stacking.series);

    return {
        version: CHART_CONFIG_VERSION,
        chartTypes: chartTypesBag,
        layout: {
            background: isColor(layout.background) ? layout.background : base.layout.background,
            textColor: isColor(layout.textColor) ? layout.textColor : base.layout.textColor,
            fontFamily: isColor(layout.fontFamily) ? layout.fontFamily : base.layout.fontFamily,
            fontSize: isNum(layout.fontSize) ? Math.max(6, Math.min(32, layout.fontSize)) : base.layout.fontSize,
        },
        grid: {
            vertLines: {
                visible: isBool(gv.visible) ? gv.visible : base.grid.vertLines.visible,
                color: isColor(gv.color) ? gv.color : base.grid.vertLines.color,
            },
            horzLines: {
                visible: isBool(gh.visible) ? gh.visible : base.grid.horzLines.visible,
                color: isColor(gh.color) ? gh.color : base.grid.horzLines.color,
            },
        },
        crosshair: {
            color: isColor(cross.color) ? cross.color : base.crosshair.color,
            width: isNum(cross.width) ? Math.max(0.5, Math.min(8, cross.width)) : base.crosshair.width,
            style: isLineStyle(cross.style) ? cross.style : base.crosshair.style,
            opacity: isNum(cross.opacity) ? clampOpacity(cross.opacity) : base.crosshair.opacity,
            labelBackground: isColor(cross.labelBackground) ? cross.labelBackground : base.crosshair.labelBackground,
        },
        priceScale: {
            auto: isBool(ps.auto) ? ps.auto : base.priceScale.auto,
            mode: isScaleMode(ps.mode) ? ps.mode : base.priceScale.mode,
            log: isBool(ps.log) ? ps.log : base.priceScale.log,
            invert: isBool(ps.invert) ? ps.invert : base.priceScale.invert,
            priceOnly: isBool(ps.priceOnly) ? ps.priceOnly : base.priceScale.priceOnly,
            freePan: isBool(ps.freePan) ? ps.freePan : base.priceScale.freePan,
            borderColor: isColor(ps.borderColor) ? ps.borderColor : base.priceScale.borderColor,
            labelsVisible: isBool(ps.labelsVisible) ? ps.labelsVisible : base.priceScale.labelsVisible,
            currentPriceLine: isBool(ps.currentPriceLine) ? ps.currentPriceLine : base.priceScale.currentPriceLine,
            priceLabel: isBool(ps.priceLabel) ? ps.priceLabel : base.priceScale.priceLabel,
            countdown: isBool(ps.countdown) ? ps.countdown : base.priceScale.countdown,
            indicatorValueLabels: isBool(ps.indicatorValueLabels) ? ps.indicatorValueLabels : base.priceScale.indicatorValueLabels,
            indicatorNameLabels: isBool(ps.indicatorNameLabels) ? ps.indicatorNameLabels : base.priceScale.indicatorNameLabels,
            bidAskLabels: isBool(ps.bidAskLabels) ? ps.bidAskLabels : base.priceScale.bidAskLabels ?? false,
            bidAskLines: isBool(ps.bidAskLines) ? ps.bidAskLines : base.priceScale.bidAskLines ?? false,
            animateLastPrice: isBool(ps.animateLastPrice) ? ps.animateLastPrice : base.priceScale.animateLastPrice,
        },
        animations: {
            zoom: isBool(anim.zoom) ? anim.zoom : base.animations.zoom,
            pan: isBool(anim.pan) ? anim.pan : base.animations.pan,
            autoscale: isBool(anim.autoscale) ? anim.autoscale : base.animations.autoscale,
            intro: isBool(anim.intro) ? anim.intro : base.animations.intro,
        },
        panes: {
            separatorColor: isColor(panes.separatorColor) ? panes.separatorColor : base.panes.separatorColor,
        },
        margins: {
            top: isNum(margins.top) ? clampMarginPct(margins.top) : base.margins.top,
            bottom: isNum(margins.bottom) ? clampMarginPct(margins.bottom) : base.margins.bottom,
            right: isNum(margins.right) ? clampMarginBars(margins.right) : base.margins.right,
        },
        trades: {
            visible: isBool(trades.visible) ? trades.visible : base.trades.visible,
            labels: isBool(trades.labels) ? trades.labels : base.trades.labels,
            qty: isBool(trades.qty) ? trades.qty : base.trades.qty,
            longColor: isColor(trades.longColor) ? trades.longColor : base.trades.longColor,
            shortColor: isColor(trades.shortColor) ? trades.shortColor : base.trades.shortColor,
            exitColor: isColor(trades.exitColor) ? trades.exitColor : base.trades.exitColor,
        },
        timeScale: {
            timezone: typeof ts.timezone === 'string' && ts.timezone ? ts.timezone : base.timeScale.timezone,
        },
        marks: {
            visible: isBool(marks.visible) ? marks.visible : base.marks.visible,
            // Additive like `stacking.series`: a patch names only the groups it carries, so a
            // choice stored for a group the host has not registered yet survives verbatim.
            groups: {
                ...base.marks.groups,
                ...Object.fromEntries(Object.entries(markGroups).filter(([, v]) => isBool(v)) as Array<[string, boolean]>),
            },
        },
        candles: {
            upColor: isColor(candles.upColor) ? candles.upColor : base.candles.upColor,
            downColor: isColor(candles.downColor) ? candles.downColor : base.candles.downColor,
            bodyVisible: isBool(candles.bodyVisible) ? candles.bodyVisible : base.candles.bodyVisible,
            borderVisible: isBool(candles.borderVisible) ? candles.borderVisible : base.candles.borderVisible,
            borderUpColor: isColor(candles.borderUpColor) ? candles.borderUpColor : base.candles.borderUpColor,
            borderDownColor: isColor(candles.borderDownColor) ? candles.borderDownColor : base.candles.borderDownColor,
            wickVisible: isBool(candles.wickVisible) ? candles.wickVisible : base.candles.wickVisible,
            wickUpColor: isColor(candles.wickUpColor) ? candles.wickUpColor : base.candles.wickUpColor,
            wickDownColor: isColor(candles.wickDownColor) ? candles.wickDownColor : base.candles.wickDownColor,
        },
        bars: {
            upColor: isColor(bars.upColor) ? bars.upColor : base.bars.upColor,
            downColor: isColor(bars.downColor) ? bars.downColor : base.bars.downColor,
        },
        line: {
            color: isColor(line.color) ? line.color : base.line.color,
            width: isNum(line.width) ? clampWidth(line.width) : base.line.width,
        },
        area: {
            lineColor: isColor(area.lineColor) ? area.lineColor : base.area.lineColor,
            width: isNum(area.width) ? clampWidth(area.width) : base.area.width,
            topColor: isColor(area.topColor) ? area.topColor : base.area.topColor,
            bottomColor: isColor(area.bottomColor) ? area.bottomColor : base.area.bottomColor,
        },
        baseline: {
            topLineColor: isColor(baseline.topLineColor) ? baseline.topLineColor : base.baseline.topLineColor,
            bottomLineColor: isColor(baseline.bottomLineColor) ? baseline.bottomLineColor : base.baseline.bottomLineColor,
            topFillColor: isColor(baseline.topFillColor) ? baseline.topFillColor : base.baseline.topFillColor,
            topFillColor2: isColor(baseline.topFillColor2) ? baseline.topFillColor2 : base.baseline.topFillColor2,
            bottomFillColor: isColor(baseline.bottomFillColor) ? baseline.bottomFillColor : base.baseline.bottomFillColor,
            bottomFillColor2: isColor(baseline.bottomFillColor2) ? baseline.bottomFillColor2 : base.baseline.bottomFillColor2,
            width: isNum(baseline.width) ? clampWidth(baseline.width) : base.baseline.width,
            baselineLevel: isNum(baseline.baselineLevel) ? clampLevel(baseline.baselineLevel) : base.baseline.baselineLevel,
        },
        columns: {
            upColor: isColor(columns.upColor) ? columns.upColor : base.columns.upColor,
            downColor: isColor(columns.downColor) ? columns.downColor : base.columns.downColor,
        },
        series: {
            style: isPriceStyle(series.style) ? series.style : base.series.style,
            baseline: series.baseline === null ? null : isNum(series.baseline) ? series.baseline : base.series.baseline,
            spacing: isNum(series.spacing) ? clampSpacing(series.spacing) : base.series.spacing,
        },
        sessions: {
            premarketColor: isColor(sessions.premarketColor) ? sessions.premarketColor : base.sessions.premarketColor,
            postmarketColor: isColor(sessions.postmarketColor) ? sessions.postmarketColor : base.sessions.postmarketColor,
            extendedColor: isColor(sessions.extendedColor) ? sessions.extendedColor : base.sessions.extendedColor,
            overnightColor: isColor(sessions.overnightColor) ? sessions.overnightColor : base.sessions.overnightColor,
        },
        stacking: {
            candles: isNum(stacking.candles) ? stacking.candles : base.stacking.candles,
            // Additive like `chartTypes`: a patch names only the ids it carries; the rest keep
            // their current keys (ids belong to the session's indicators, not the template).
            series: {
                ...base.stacking.series,
                ...Object.fromEntries(Object.entries(stackSeries).filter(([, z]) => isNum(z)) as Array<[string, number]>),
            },
        },
    };
}
