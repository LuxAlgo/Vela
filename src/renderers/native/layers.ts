// The public RENDERER-LAYER registry — the native renderer's extension seam for custom
// canvas layers (the counterpart of the chart-type registry on the data side). A layer owns
// ONE transparent canvas stacked into the chart's layer pile and is repainted from the shared
// paint cycle with the chart's bars, its own native-data channel, and the pane geometry.
//
// Register at IMPORT TIME (before charts are constructed): a renderer instantiates the
// registered layers when it mounts. The layer's `id` doubles as its data channel — the core
// pushes `setNativeData(id, …)` payloads (e.g. from a chart type's SeriesDataEngine via
// `host.pushData`) and `setNativeData(`${id}-pending`, …)` loading ranges; both arrive in the
// layer's render args every frame.
import type { OHLCV } from '../../core/model/ohlcv';
import type { VelaTheme } from '../../core/options';
import type { Translator } from '../../core/i18n/types';
import type { CoordinateSystem, PriceScale, PaneBounds } from './core/CoordinateSystem';

/** Everything a layer needs to paint one frame. */
export interface RendererLayerArgs {
    /** The chart's CURRENT view bars (post bar-transform). */
    bars: readonly OHLCV[];
    /** The layer's channel payload (last `setNativeData(id, …)` push; undefined before the first). */
    data: unknown;
    /** The type's SDK settings values (`<id>-settings` channel; {} before any edit). */
    settings: Record<string, unknown>;
    /** Time ranges still loading (`<id>-pending` channel) — skeleton/reveal UIs. */
    pending: ReadonlyArray<readonly [number, number]>;
    coords: CoordinateSystem;
    /** The scale + bounds of the pane the layer paints on: the pane of the native
     *  indicator that owns this channel (its type equals the layer id), else the price
     *  pane — so a layer-backed indicator moved to its own pane takes its layer along. */
    scale: PriceScale;
    bounds: PaneBounds;
    theme: VelaTheme;
    /** The active price style — layers tied to a chart type gate their visibility on it. */
    priceStyle: string;
    /** Frame clock (ms) for pulses/fades; monotonic within a session. */
    nowMs: number;
    /** Plot-relative pointer position, or null when the pointer is off the plot. Layers
     *  that hover-test set `repaintOnCursor` on their definition so pointer moves repaint
     *  them (only data-tier frames repaint layers otherwise). */
    cursor: { x: number; y: number } | null;
    /** The pointer over this layer's own side strip ({@link RendererLayerInstance.sideStrip}):
     *  `x` from the strip's left edge, `y` as in `cursor`. Null or absent anywhere else. A
     *  layer with `repaintOnCursor` is repainted, canvas and strip, as the pointer moves. */
    stripCursor?: { x: number; y: number } | null;
    /** The chart's translator: `i18n.t(msg(...))` for text a layer paints, and
     *  `i18n.format` for its numbers and dates, in the chart's locale. */
    i18n: Translator;
}

/** How a layer dims/slims the BASE painting under it (see
 *  {@link RendererLayerInstance.modulateBase}). Omitted fields keep their defaults. */
export interface BasePaintingModulation {
    /** Candle body width multiplier, (0..1] (1 = full width). */
    candleBodyScale?: number;
    /** Candle body-fill opacity, [0..1] (wick + border keep their own opacity). */
    candleBodyAlpha?: number;
    /** Gridline opacity, [0..1] (fade the grid as a reveal-under layer opens). */
    gridAlpha?: number;
}

/** Fold one layer's modulation into the running request. Each field keeps the
 *  stronger (smaller) of the two; omitted stays omitted. `null` is no opinion. */
export function foldBaseModulation(
    acc: BasePaintingModulation | null,
    next: BasePaintingModulation | null,
): BasePaintingModulation | null {
    if (next == null) return acc;
    if (acc == null) return { ...next };
    return {
        candleBodyScale: minOpt(acc.candleBodyScale, next.candleBodyScale),
        candleBodyAlpha: minOpt(acc.candleBodyAlpha, next.candleBodyAlpha),
        gridAlpha: minOpt(acc.gridAlpha, next.gridAlpha),
    };
}

function minOpt(a: number | undefined, b: number | undefined): number | undefined {
    if (a == null) return b;
    if (b == null) return a;
    return Math.min(a, b);
}

/** What a side strip is painted with ({@link LayerSideStrip.render}). */
export interface SideStripArgs extends RendererLayerArgs {
    /** The strip's width, CSS px: the one asked for, or less on a chart too narrow for it. */
    width: number;
    /** The width of each of its columns, left to right, as {@link LayerSideStrip.width} listed
     *  them. One entry for a strip that asked for a single width. */
    columns: readonly number[];
}

/**
 * A strip of its own a layer keeps to the right of the price scale, beside the prices of
 * the pane the layer paints on: a column of figures, a profile, a meter. The data area
 * narrows to make room, so a strip never covers a bar. Strips of several layers sit side by
 * side, and together take at most a third of the plot.
 */
export interface LayerSideStrip {
    /**
     * The width wanted now, CSS px; 0 for no strip. A strip of several columns lists the width
     * of each, left to right, and each can then be resized on its own. Asked on every data frame the layer
     * takes part in (see {@link RendererLayerInstance.hasContent}). Answer from the layer's
     * data or settings, never from `coords.width`: the answer changes it. Keep the width
     * while data is loading, or the chart moves when the data lands.
     */
    width(args: RendererLayerArgs): number | readonly number[];
    /**
     * Paint the strip, after `render`. The context is cleared, one unit is one CSS pixel,
     * `x` runs from 0 at the strip's left edge to `args.width`, and `y` is the plot's, so
     * `coords.priceToY` lines up with the price scale. Painting is clipped to the pane. The
     * chart background is already behind it.
     */
    render(ctx: CanvasRenderingContext2D, args: SideStripArgs): void;
    /**
     * Lets the user resize the strip by dragging the left edge of a column: it is the column
     * to the right of the edge that changes, `column` counting from 0, and the others keep
     * their width. Called as the drag goes with the width it asks for (whole CSS px, no more
     * than the chart can give), and once more with `done` when it is let go: the time to save
     * it. Answer by returning that width, or the nearest one that suits the content, from
     * `width`. Absent: no edge is a handle.
     */
    resize?(width: number, done: boolean, column: number): void;
    /** The left edge of a column was double-clicked (or double-tapped): go back to a width of
     *  the layer's choosing. Only for a strip with `resize`. */
    resetWidth?(column: number): void;
}

/** One live layer instance (per mounted renderer). */
export interface RendererLayerInstance {
    /** The renderer created (and owns) this transparent canvas — keep the reference, paint into it. */
    mount(canvas: HTMLCanvasElement): void;
    /** Paint one frame. Always clear/redraw your own canvas — the renderer never clears it for you. */
    render(args: RendererLayerArgs): void;
    /**
     * Optional fast-path check called before `render`. Return `false` when this layer has
     * nothing to show on the current frame: the renderer skips `render`, `modulateBase`, and
     * `animating`, and releases the canvas backing store until a later frame returns `true`.
     * Omit this method if the layer performs cleanup or DOM updates on empty frames.
     */
    hasContent?(args: RendererLayerArgs): boolean;
    /** Return true while the layer needs CONTINUOUS frames (a pulse/fade) — keeps the animator alive. */
    animating?(): boolean;
    /**
     * How the base painting (candles, grid) should be dimmed/slimmed under this layer for
     * the CURRENT frame — a gradual counterpart of the chart type's all-or-nothing
     * `basePainting: 'none'`. Called after `render` on every mounted layer that implements
     * it (chart-type and overlay alike); returning null (or omitting the method) is no
     * opinion. When several layers speak, each field keeps the strongest (smallest)
     * request. Values are clamped by the renderer. Asked on data frames only: a pointer
     * move that repaints a `repaintOnCursor` layer repaints no base, and does not ask.
     */
    modulateBase?(args: RendererLayerArgs): BasePaintingModulation | null;
    /**
     * The height, in price, of the rows this layer lays its content on (a ladder of figures,
     * a table by price), or null for none. The price labels and the horizontal gridlines of
     * its pane then sit on whole multiples of it, counted from zero, so every one of them is
     * the edge of a row. Rows too close together for a label each get one every 2, 5, 10….
     * Asked on every data frame, like {@link LayerSideStrip.width}; when several layers of a
     * pane answer, the largest is used. Ignored where the scale does not read in plain prices
     * (percent, indexed, a logarithmic one over a decade or more).
     */
    priceStep?(args: RendererLayerArgs): number | null;
    /** A strip beside the price scale this layer paints too (see {@link LayerSideStrip}). */
    readonly sideStrip?: LayerSideStrip;
    /** The renderer unmounted — release everything (the canvas itself is removed by the renderer). */
    destroy?(): void;
}

/** One registered layer kind. */
export interface RendererLayerDefinition {
    /** The layer id — also its native-data channel (`setNativeData(id, …)` / `id + '-pending'`). */
    id: string;
    /** Stacking: `'below-data'` = behind the candles (reveal-under styles); `'above-data'` =
     *  over the candles, under the chrome/axes; `'top'` = over every other layer, including
     *  the ones their indicator raised above the candles (readouts and legends that must
     *  stay readable). Default `'above-data'`. A layer owned by a
     *  native indicator (its type equals the layer id) follows that indicator's z key in
     *  the pane stacking instead (`seriesOrder` / the object tree): the placement then
     *  only says where a NEW indicator starts — in front of the candles, or behind them
     *  for `'below-data'` — and the user restacks it from there.
     *  Either way the gridlines stay BELOW every layer (they live on the backdrop canvas
     *  at the bottom of the pile) — no stacking puts a layer behind the grid. */
    placement?: 'below-data' | 'above-data' | 'top';
    /** Repaint this layer when the pointer moves (hover hit-testing UIs). Off by default:
     *  pointer moves normally repaint only the crosshair overlay, not the layers. */
    repaintOnCursor?: boolean;
    /** Instance factory — called once per mounted renderer (skipped for pure `multiInstance`
     *  native indicator types, whose instances each receive their own channel), plus once
     *  per mounted instance of a `multiInstance` native indicator whose type equals this id. */
    create(): RendererLayerInstance;
}

const registry = new Map<string, RendererLayerDefinition>();

/** Register (or replace) a renderer layer. Renderers mounted AFTER registration pick it up. */
export function registerRendererLayer(def: RendererLayerDefinition): void {
    registry.set(def.id, def);
}

export function unregisterRendererLayer(id: string): void {
    registry.delete(id);
}

/** Every registered layer definition (registration order). */
export function rendererLayers(): RendererLayerDefinition[] {
    return [...registry.values()];
}
