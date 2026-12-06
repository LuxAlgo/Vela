// Public vocabulary of the heatmap module: how a heatmap's data, color scale and look are
// described. Everything here is plain data; the store, the painters and the registration
// live beside this file.
import type { DataControl } from '../core/DataControl';
import type { MessageLike } from '../core/i18n/types';
import type { InputSchema, InputValue } from '../core/model/inputs';
import type { OHLCV } from '../core/model/ohlcv';
import type { NativeIndicatorOutput } from '../core/native-indicators/NativeIndicator';
import type { IndicatorStatus, VisibleRange } from '../core/ports/IChartRenderer';
import type { BarRange } from '../core/ports/MarketDataFeed';
import type { Unsubscribe } from '../core/util/types';
import type { HeatmapGrid } from './grid';

/**
 * The vertical axis of a heatmap: how prices fall into rows.
 *
 * - `{ step, origin? }` — rows of equal height. Row `r` covers
 *   `[origin + r * step, origin + (r + 1) * step)`. The lattice is unbounded: a column
 *   stores only the rows it has values for.
 * - `{ edges }` — rows of any height, for values that sit at irregular prices (strikes).
 *   `edges` is ascending and holds one more entry than there are rows.
 */
export type HeatmapRows = { step: number; origin?: number } | { edges: ArrayLike<number> };

/**
 * One column of a heatmap: the values at one moment. Give the values in ONE of three forms.
 *
 * - `values` (dense): one value per row, lowest price first. With stepped rows, `from` is
 *   the price of the first value's row (default: the rows' origin). With `edges`, the
 *   values line up with the rows.
 * - `levels` (sparse): alternating `price, value, price, value, …`.
 * - `prices` + `sizes` (sparse): the same pairs as two arrays.
 *
 * Sparse values are put in their rows for you; several values in one row combine as the
 * grid's `bucket` says. `NaN` (or a missing row) means "no value": such a cell paints
 * nothing and reads as empty under the pointer, which is different from a zero.
 */
export interface HeatmapColumn {
    /** When the column starts, in epoch milliseconds. */
    time: number;
    /** When it ends. Default: the next column's `time`. */
    end?: number;
    values?: ArrayLike<number>;
    from?: number;
    levels?: ArrayLike<number>;
    prices?: ArrayLike<number>;
    sizes?: ArrayLike<number>;
}

/** How several sparse values that land in one row combine. */
export type HeatmapBucket = 'sum' | 'max' | 'last';

/**
 * How columns combine when the chart is zoomed out so far that several share one pixel.
 * `'max'` keeps the value farthest from zero, so a thin wall stays visible; `'mean'`
 * averages; `'last'` keeps the newest.
 */
export type HeatmapAggregate = 'max' | 'mean' | 'last';

/** Options of a {@link HeatmapGrid}. */
export interface HeatmapGridOptions {
    rows?: HeatmapRows;
    /** Default `'sum'`. */
    bucket?: HeatmapBucket;
    /** Default `'max'`. */
    aggregate?: HeatmapAggregate;
    /** Keep at most this many columns: the oldest are dropped as newer ones arrive. */
    maxColumns?: number;
    /** How long the newest column lasts when it has no `end`, in milliseconds. Default: the
     *  gap between the two newest columns, else one chart bar. */
    columnMs?: number;
}

/** One cell, as the pointer readout and `HeatmapGrid.cellAt` report it. */
export interface HeatmapCell {
    /** The column's span, in epoch milliseconds. */
    time: number;
    end: number;
    /** The row's price span. */
    low: number;
    high: number;
    /** The cell's value, or `null` for an empty cell. */
    value: number | null;
}

/** The names of the built-in color ramps. The last four are diverging: their middle is the
 *  neutral color, for signed values. */
export type HeatmapPaletteName =
    | 'viridis'
    | 'magma'
    | 'inferno'
    | 'plasma'
    | 'cividis'
    | 'turbo'
    | 'ice'
    | 'fire'
    | 'mono'
    | 'redblue'
    | 'redgreen'
    | 'coolwarm'
    | 'spectral';

/** A color at a position of a ramp (`at` runs from 0, the low end, to 1). */
export interface HeatmapColorStop {
    at: number;
    color: string;
}

/** A color ramp, low values first: a built-in name, evenly spaced colors, or explicit stops.
 *  Colors are hex or `rgb()`/`rgba()` strings; an alpha fades the ramp. */
export type HeatmapPalette = HeatmapPaletteName | readonly string[] | readonly HeatmapColorStop[];

/** How a value is curved before it meets the ramp. `'sqrt'` and `'log'` give small values
 *  more of the ramp; both keep the sign of a negative value. */
export type HeatmapTransform = 'linear' | 'sqrt' | 'log' | { pow: number };

/**
 * How values become colors.
 *
 * Without `mid` the scale is sequential: `min` maps to the low end of the ramp and `max` to
 * its high end. With `mid` it is diverging, for signed values: `mid` sits at the middle of
 * the ramp, `max` is the distance from `mid` that reaches either end, and `min` the
 * distance under which a value stays at the middle.
 *
 * A bound you leave out is read from the data (see `robust`).
 */
export interface HeatmapScale {
    /** Default `'viridis'`, or `'redblue'` with `mid`. */
    palette?: HeatmapPalette;
    /** Read the ramp from its high end. */
    reverse?: boolean;
    /** Default `'linear'`. */
    transform?: HeatmapTransform;
    min?: number;
    max?: number;
    /** The neutral value of a diverging scale (usually 0). */
    mid?: number;
    /**
     * Where an automatic bound is read in the data, as quantiles from 0 to 1. Default
     * `[0.02, 0.98]`, which keeps a few extreme values from flattening every other color.
     * `false` uses the smallest and the largest value.
     */
    robust?: readonly [number, number] | false;
    /** Cut the ramp into this many flat color classes (2 or more). Default: continuous. */
    steps?: number;
    /** What a value under `min` does: take the lowest color (`'clamp'`, default) or paint
     *  nothing (`'hide'`), which makes `min` a threshold. */
    below?: 'clamp' | 'hide';
    /** What a value over `max` does: take the highest color (`'clamp'`, default) or paint nothing. */
    above?: 'clamp' | 'hide';
    /**
     * Two ramps split at a price: cells above it use `palette`, cells below it use
     * `split.below`. `at: 'last'` follows the chart's latest price.
     */
    split?: { at: number | 'last'; below: HeatmapPalette };
}

/**
 * How a cell is drawn.
 * - `'tiles'` fills it.
 * - `'smooth'` blends each row into the next, for continuous bands; columns stay distinct.
 * - `'surface'` blends in both directions, for a continuous field.
 * - `'beads'` draws a dash whose thickness grows with the value.
 * - `'dots'` draws a disc whose size grows with the value.
 * - `'ellipses'` draws a soft-edged ellipse as wide as the cell and as tall as the value
 *   makes it: flat for a small value, round for a large one, whose edge then reaches into
 *   the cells beside it so that a run of large values reads as one band.
 */
export type HeatmapMark = 'tiles' | 'smooth' | 'surface' | 'beads' | 'dots' | 'ellipses';

/**
 * Lines where the values cross a level, drawn over the cells. Give the `levels`, or a
 * `step` for a line at every multiple of it.
 */
export interface HeatmapContours {
    /** Up to 8 values. */
    levels?: readonly number[];
    step?: number;
    /** Default: the chart's text color. */
    color?: string;
    /** In pixels, 1 to 3. Default 1. */
    width?: number;
}

/** A corner of the heatmap's pane. */
export type HeatmapCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/** The look of a heatmap. Every member is optional. */
export interface HeatmapView {
    /** Default `'tiles'`. */
    mark?: HeatmapMark;
    scale?: HeatmapScale;
    /** 0 to 1. Default 1. */
    opacity?: number;
    /** Space between cells in pixels: one number, or `[between columns, between rows]`.
     *  Applied where cells are large enough to keep most of their area. Default 0. */
    gap?: number | readonly [number, number];
    /** Run the newest column on to the right edge of the chart. */
    extendLast?: boolean;
    /** Lines where the values cross a level (a zero line on signed values, isolines). */
    contours?: HeatmapContours;
    /** How a value reads in cell labels, the pointer readout and the color bar. Default: an
     *  abbreviated number in the chart's locale. */
    format?: (value: number) => string;
    /** Print each cell's value inside it, where the cell has room. */
    labels?: boolean | { color?: string };
    /** Bars of the newest column against the right edge. `width` is the share of the plot's
     *  width the largest value takes (default 0.12). */
    profile?: boolean | { width?: number };
    /** A legend of the color scale in a corner of the pane (default `'top-right'`). */
    colorbar?: boolean | { position?: HeatmapCorner; title?: MessageLike };
    /** What the pointer shows over a cell: a one-line readout (default), a magnified card of
     *  the cells around it, or nothing. */
    hover?: 'readout' | 'magnifier' | 'none';
    /** The painter. `'auto'` (default) uses the GPU when the device has one and the plain
     *  canvas painter otherwise; the other two force one. */
    backend?: 'auto' | 'webgl2' | 'canvas2d';
}

/** What a heatmap's data source is given when its heatmap starts on a chart. */
export interface HeatmapSourceContext {
    /** The heatmap's indicator id on the chart. */
    readonly id: string;
    readonly symbol: string;
    readonly timeframe: string;
    /** Whether the chart streams live data (false during a bar replay). */
    readonly live: boolean;
    readonly session?: string;
    /** The heatmap's data: write columns here. */
    readonly grid: HeatmapGrid;
    /** The current values of the definition's `inputs`. */
    readonly inputs: Readonly<Record<string, InputValue>>;
    /** The chart's bars (always current). */
    bars(): readonly OHLCV[];
    /** The chart's market-data access. */
    readonly data: DataControl;
    fetchSeries?(symbol: string, timeframe: string, range: BarRange): Promise<OHLCV[]>;
    subscribeSeries?(symbol: string, timeframe: string, onBar: (bar: OHLCV) => void): Unsubscribe;
    /** Change part of the look from the data side (a scale bound a server sent). It wins
     *  over the definition's `view` until the heatmap stops. A `scale` patch changes the
     *  members it names and keeps the others. */
    setView(patch: HeatmapView): void;
    /**
     * Series, lines and levels to draw with the heatmap, as a native indicator emits them
     * (a line through each column's largest value, a level the cells cross). Series are
     * index-aligned to `bars()`.
     *
     * Call it inside `source()` with every series the heatmap will have, their values
     * `null` while the data is on its way: the first output decides which series exist,
     * and later calls update their values.
     */
    emit(output: NativeIndicatorOutput): void;
    /** The legend row's status: `'loading'`, `'live'` or `'idle'`. */
    setStatus(status: IndicatorStatus): void;
}

/** The hooks a data source may return. All are optional. */
export interface HeatmapSource {
    /** The chart's bars changed: a tick, a new bar, older history. */
    onBars?(): void;
    /** The visible time range changed (debounced): load what scrolled into view. */
    onViewport?(range: VisibleRange): void;
    /** The user changed a setting. */
    onInputs?(inputs: Readonly<Record<string, InputValue>>): void;
    /** The heatmap was hidden: pause timers and streams. */
    suspend?(): void;
    resume?(): void;
    /** The heatmap was removed, or the chart switched market: release everything. */
    stop?(): void;
}

/** A heatmap type, as `defineHeatmap` registers it. */
export interface HeatmapDefinition {
    /** The type key: what `chart.addNativeIndicator(type)` takes. Namespace it (`'acme.depth'`). */
    type: string;
    /** The name in the indicator picker, the legend and the settings dialog. */
    title: MessageLike;
    shortTitle?: MessageLike;
    /** `'price'` (default) paints over the price pane; `'new'` gives the heatmap a pane of its own. */
    pane?: 'price' | 'new';
    /** Where a new heatmap sits against the candles: `'behind'` (default) or `'front'`. The
     *  user can restack it afterwards like any indicator. */
    placement?: 'behind' | 'front';
    /** Allow several instances on one chart. */
    multiInstance?: boolean;
    /** `false` keeps the type out of the indicator picker. */
    catalog?: boolean;
    /** The settings the dialog shows. */
    inputs?: readonly InputSchema[];
    /** The rows, the way sparse values combine, and what is kept. A function reads the settings. */
    grid?: HeatmapGridOptions | ((inputs: Readonly<Record<string, InputValue>>) => HeatmapGridOptions);
    /** The look. A function reads the settings, so a setting can pick a palette or a mark. */
    view?: HeatmapView | ((inputs: Readonly<Record<string, InputValue>>) => HeatmapView);
    /** Whether the heatmap applies to a symbol (it may need data a provider lacks). */
    isSupported?(symbol: string, data: DataControl): boolean | Promise<boolean>;
    /** Called when the heatmap starts on a chart: fill `ctx.grid`, and return the hooks to follow the chart. */
    source(ctx: HeatmapSourceContext): HeatmapSource | void;
}
