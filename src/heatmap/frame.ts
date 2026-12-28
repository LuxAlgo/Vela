// One frame's geometry, shared by both painters: WHICH values are on screen (the window)
// and WHERE each lands (the pixel maps).
//
// The window is a dense copy of the cells in view, at the level of detail the zoom calls
// for. Its store wraps around on both axes: a cell's place in it depends on the cell alone,
// never on where the view is. So a pan writes the columns (or the rows) that came into view
// over the ones that left it, the cells still in view stay where they are, and the cost of
// a frame follows how far the view moved, not how much it shows. A live tick writes its one
// column. Everything in view is written again when the level changes, when the grid was
// replaced, and when the view jumps clear of what is held.
//
// The maps say, for every device-pixel column and row of the pane, which window column
// and row it shows. They are computed here in double precision from the chart's own
// transforms, which is what makes bar gaps, a logarithmic or inverted scale, irregular
// rows and cell gaps come out the same in the GPU painter and the canvas one — and keeps
// large prices out of the shader's single-precision math.
import type { CoordinateSystem, PaneBounds, PriceScale } from '../renderers/native/core/CoordinateSystem';
import { bitsOf, HEAT_EMPTY, HEAT_EMPTY_BELOW, poolRows, type HeatmapColumnData, type HeatmapGrid } from './grid';

/** The most cells a store gets before the view needs them. */
const STORE_BUDGET = 9_000_000;
/** A store of this many cells is no weight, whatever the heatmap shows on it. */
const SMALL_STORE = 1_000_000;
/** The sides of a store come in steps, so that a pane being resized does not need a new one at every pixel. */
const STORE_STEP = 128;

/**
 * A dense block of cells that wraps around: the cell of bucket `b` and row `r` is at
 * `data[slotOf(b, cols) * rows + slotOf(r, rows)]`. A bucket is a column of the grid at the
 * window's level, a row a row of the grid at the window's row factor; both keep their
 * numbers as the view moves.
 */
export interface HeatWindow {
    /** Names the store: a new one, when it has to be another size, gets a new `id`. */
    readonly id: number;
    grid: HeatmapGrid;
    /** Time pooling: bucket `b` is the grid's `column(level, b)`. */
    level: number;
    /** Row pooling: row `r` holds the grid rows `[r * rowFactor, (r + 1) * rowFactor)`. */
    rowFactor: number;
    /** The sides of the store. */
    readonly cols: number;
    readonly rows: number;
    readonly data: Float32Array;
    /** The same memory, as bits. */
    readonly bits: Int32Array;
    /** The cells held: buckets `[b0, b1)`, rows `[r0, r1)`. At least what the view shows, and
     *  one more on every side for the marks that blend a cell with the ones around it; the
     *  rest is what earlier views left. */
    b0: number;
    b1: number;
    r0: number;
    r1: number;
    version: number;
    structure: number;
    /** Counts the frames that wrote to `data`. */
    rev: number;
    /** What the latest of them wrote. */
    writes: HeatWrite[];
}

/** A block of a window's store that was written: slots `[c0, c1)` by `[s0, s1)`. */
export interface HeatWrite {
    c0: number;
    c1: number;
    s0: number;
    s1: number;
}

/** Where a bucket or a row sits along a side of the store. */
export function slotOf(index: number, side: number): number {
    const m = index % side;
    return m < 0 ? m + side : m;
}

/** The bucket (or row) held in a slot, given the first one held. */
function heldAt(slot: number, first: number, side: number): number {
    return first + slotOf(slot - first, side);
}

/** Everything a painter needs for one frame. Sizes are device pixels of the pane. */
export interface HeatFrame {
    win: HeatWindow;
    wPx: number;
    hPx: number;
    /** The pane's top in device pixels of the layer canvas. */
    topPx: number;
    dpr: number;
    /** Per pixel column, two values: the column coordinate in the window (integer part:
     *  the column's slot in the store; fraction: how far across the column), or -1; then
     *  the column's width in pixels. */
    xmap: Float32Array;
    /** Per pixel row, two values: the row coordinate in the window (integer part: the
     *  row's slot; fraction: how far up the row), or -1; then the row's height in pixels,
     *  negative when the pixel sits below the scale's split price. */
    ymap: Float32Array;
    /** Runs of `xmap`: `[column slot, from, to)` triples. */
    xRuns: Int32Array;
    xRunCount: number;
}

export interface FrameInput {
    grid: HeatmapGrid;
    coords: CoordinateSystem;
    scale: PriceScale;
    bounds: PaneBounds;
    /** Gap between cells in CSS pixels: across columns, across rows. */
    gap: readonly [number, number];
    extendLast: boolean;
    /** The largest window side a painter accepts (a texture's size limit). */
    maxSide: number;
    /** The price the color ramps split at, or `null`. */
    splitPrice: number | null;
}

/** A bar this many times as long as the others stands before a break. Under it, bars are just uneven: months, a day the clocks change. */
const BREAK_BARS = 1.5;

let nextWindowId = 1;

/** Builds frames for one heatmap, keeping its window and its buffers between frames. */
export class HeatFramer {
    private win: HeatWindow | null = null;
    private xmap = new Float32Array(0);
    private ymap = new Float32Array(0);
    private xRuns = new Int32Array(0);
    /** Per pixel row, its row coordinate in the grid's own numbering, in double precision. */
    private rowAt = new Float64Array(0);
    /** The frame's columns that are followed by a stretch without one (see `compute`). */
    private readonly breaks: number[] = [];

    /** Let go of the window and the buffers (the heatmap they were for is gone). */
    reset(): void {
        this.win = null;
        this.xmap = new Float32Array(0);
        this.ymap = new Float32Array(0);
        this.xRuns = new Int32Array(0);
        this.rowAt = new Float64Array(0);
    }

    /** The frame for the current view, or `null` when no cell is on screen. */
    compute(input: FrameInput): HeatFrame | null {
        const { grid, coords, scale, bounds } = input;
        const dpr = coords.dpr;
        const wPx = Math.round(coords.width * dpr);
        const topPx = Math.round(bounds.top * dpr);
        const hPx = Math.round((bounds.top + bounds.height) * dpr) - topPx;
        const extent = grid.rowExtent();
        if (wPx <= 0 || hPx <= 0 || coords.barCount === 0 || grid.size === 0 || !extent) return null;

        // ── which columns ──
        const first = grid.firstIndex;
        const last = first + grid.size - 1;
        const tLeft = coords.logicalToTime(coords.xToLogical(0) + 0.5);
        const tRight = coords.logicalToTime(coords.xToLogical(coords.width) + 0.5);
        const i0 = Math.max(first, grid.indexAt(tLeft));
        const i1 = Math.min(last, grid.indexAt(tRight));
        if (i1 < i0) return null;
        const maxSide = Math.max(256, input.maxSide);
        // The window holds one column and one row more than the view on every side.
        const maxShown = maxSide - 2;
        // By the clock, a time on the last bar before a break in trading is next to nothing on
        // the way to a next bar hours away: that bar is measured by its own length instead, and
        // the break has no width, as it has none on the axis.
        const slotAt = (t: number): number => {
            const at = coords.timeToLogical(t);
            const bar = Math.floor(at);
            if (bar < 0 || bar >= coords.barCount - 1) return at;
            const start = coords.logicalToTime(bar);
            const span = coords.logicalToTime(bar + 1) - start;
            return span > coords.barInterval * BREAK_BARS ? bar + Math.min(1, (t - start) / coords.barInterval) : at;
        };
        const slotX = (t: number): number => coords.logicalToX(slotAt(t) - 0.5) * dpr;
        // The visible columns that end before the next one starts: after each, a stretch
        // holds no column. Buckets pool columns by index, whatever the time between them,
        // so these are what keeps a bucket from being painted over such a stretch.
        const breaks = this.breaks;
        breaks.length = 0;
        let emptyPx = 0;
        // (Up to the last visible column itself: the one after it starts past the right
        // edge, and may share its bucket.)
        for (let i = i0; i <= i1 && i < last; i += 1) {
            const end = grid.endAt(i, coords.barInterval);
            const next = grid.timeAt(i + 1);
            if (!(end < next)) continue;
            breaks.push(i);
            if (i === i1) continue;
            const width = Math.min(wPx, slotX(next)) - Math.max(0, slotX(end));
            if (width > 0) emptyPx += width;
        }
        // Pool columns until the visible ones number at most one per pixel OF THE WIDTH
        // THEY COVER: columns that fill a tenth of the view share a tenth of its pixels,
        // and a stretch without columns counts for none.
        // The extra one is the bucket a view that starts mid-bucket adds.
        const spanX = Math.min(wPx, slotX(grid.endAt(i1, coords.barInterval))) - Math.max(0, slotX(grid.timeAt(i0))) - emptyPx;
        const acrossPx = Number.isFinite(spanX) ? Math.max(1, Math.min(wPx, Math.ceil(spanX))) : wPx;
        let level = 0;
        while (Math.ceil((i1 - i0 + 1) / 2 ** level) + 1 > Math.max(2, Math.min(acrossPx, maxShown))) level += 1;
        const bv0 = i0 >> level;
        const bv1 = i1 >> level;

        // ── which rows ──
        const pA = coords.yToPrice(bounds.top, scale, bounds);
        const pB = coords.yToPrice(bounds.top + bounds.height, scale, bounds);
        const span = visibleRows(grid, Math.min(pA, pB), Math.max(pA, pB), extent);
        if (!span) return null;
        let rowFactor = 1;
        if (grid.rowCount === null) {
            // Pool rows until the visible ones number at most one per pixel of the height
            // they cover. Rows given as `edges` have no common height to pool by.
            const ya = coords.priceToY(grid.rowLow(span[0]), scale, bounds);
            const yb = coords.priceToY(grid.rowLow(span[1] + 1), scale, bounds);
            const bottom = bounds.top + bounds.height;
            const spanY = (Math.min(bottom, Math.max(ya, yb)) - Math.max(bounds.top, Math.min(ya, yb))) * dpr;
            const downPx = Number.isFinite(spanY) ? Math.max(1, Math.min(hPx, Math.ceil(spanY))) : hPx;
            const n = span[1] - span[0] + 1;
            while (n / rowFactor + 1 > Math.max(2, Math.min(downPx, maxShown))) rowFactor *= 2;
        }
        const pv0 = Math.floor(span[0] / rowFactor);
        const pv1 = Math.min(Math.floor(span[1] / rowFactor), pv0 + maxShown - 1);

        const win = this.window(grid, level, rowFactor, bv0, bv1, pv0, pv1, wPx, hPx, maxSide);

        // ── where they land ──
        if (this.xmap.length < wPx * 2) {
            this.xmap = new Float32Array(wPx * 2);
            this.xRuns = new Int32Array(wPx * 3);
        }
        if (this.ymap.length < hPx * 2) {
            this.ymap = new Float32Array(hPx * 2);
            this.rowAt = new Float64Array(hPx);
        }
        const xmap = this.xmap;
        const ymap = this.ymap;

        xmap.fill(-1, 0, wPx * 2);
        const gx = input.gap[0] * dpr;
        /** Give the pixels under the grid columns `g0` to `g1`, which follow one another without a break, to the window column in slot `c`. */
        const place = (c: number, g0: number, g1: number): void => {
            let x0 = slotX(grid.timeAt(g0));
            let x1 = slotX(grid.endAt(g1, coords.barInterval));
            if (gx > 0 && x1 - x0 > gx * 3) {
                x0 += gx / 2;
                x1 -= gx / 2;
            }
            if (input.extendLast && g1 === last && x1 < wPx) x1 = wPx;
            const pa = Math.max(0, Math.round(x0));
            let pb = Math.min(wPx, Math.round(x1));
            // A column narrower than a pixel still gets the pixel it starts in.
            if (pb <= pa && x1 > x0 && pa < wPx && x1 > 0) pb = pa + 1;
            const width = Math.max(1, x1 - x0);
            for (let px = pa; px < pb; px += 1) {
                // The fraction stays under 1 so the integer part is always the column.
                xmap[px * 2] = c + Math.min(0.999, Math.max(0, (px + 0.5 - x0) / width));
                xmap[px * 2 + 1] = width;
            }
        };
        let br = 0;
        for (let b = bv0; b <= bv1; b += 1) {
            const g0 = Math.max(b * 2 ** level, first);
            const g1 = Math.min((b + 1) * 2 ** level - 1, last);
            if (g1 < g0) continue;
            const c = slotOf(b, win.cols);
            // A bucket whose columns stand on both sides of an empty stretch is placed in
            // parts, one per side: the stretch itself keeps no pixel. Each part shows the
            // bucket's pooled values, which is at most a bucket's width of the other side's.
            while (br < breaks.length && breaks[br]! < g0) br += 1;
            let from = g0;
            for (; br < breaks.length && breaks[br]! < g1; br += 1) {
                place(c, from, breaks[br]!);
                from = breaks[br]! + 1;
            }
            place(c, from, g1);
        }
        const xRuns = this.xRuns;
        let xRunCount = 0;
        for (let x = 0; x < wPx; ) {
            const c = Math.floor(xmap[x * 2]!);
            let e = x + 1;
            while (e < wPx && Math.floor(xmap[e * 2]!) === c) e += 1;
            if (c >= 0) {
                xRuns[xRunCount * 3] = c;
                xRuns[xRunCount * 3 + 1] = x;
                xRuns[xRunCount * 3 + 2] = e;
                xRunCount += 1;
            }
            x = e;
        }

        const rowAt = this.rowAt;
        const splitPrice = input.splitPrice;
        for (let py = 0; py < hPx; py += 1) {
            const price = coords.yToPrice(bounds.top + (py + 0.5) / dpr, scale, bounds);
            const wc = grid.rowCoord(price) / rowFactor;
            // (Outside `edges` the coordinate is -1, and no row in view is under 0 there.)
            // A pixel right on the edge of two rows shows the upper one, as `rowOf` has it: the
            // arithmetic may land a hair under the edge.
            const r = Math.floor(wc + 1e-9);
            if (r >= pv0 && r <= pv1) {
                rowAt[py] = Math.max(r, wc);
                const slot = slotOf(r, win.rows);
                // In single precision a place at the very top of a row may round up to the
                // next slot, which past the last one is no slot at all.
                const place = Math.fround(slot + rowAt[py]! - r);
                ymap[py * 2] = place < slot + 1 ? place : slot + 0.9995;
            } else {
                rowAt[py] = NaN;
                ymap[py * 2] = -1;
            }
            ymap[py * 2 + 1] = splitPrice !== null && price < splitPrice ? -1 : 1;
        }
        const gy = input.gap[1] * dpr;
        let heldRow = NaN;
        let rowPx = 1;
        for (let py = 0; py < hPx; py += 1) {
            const wc = rowAt[py]!;
            if (wc !== wc) continue;
            // A row's height is ONE number for all its pixels, from its two edges: a mark
            // that decides its shape from the cell's size must decide the same on each.
            const r = Math.floor(wc);
            if (r !== heldRow) {
                heldRow = r;
                const g = r * rowFactor;
                const h = Math.abs(coords.priceToY(grid.rowLow(g), scale, bounds) - coords.priceToY(grid.rowLow(g + rowFactor), scale, bounds)) * dpr;
                if (h > 0 && Number.isFinite(h)) rowPx = h;
                else {
                    // An edge the scale cannot place (zero or below on a logarithmic one):
                    // one over how much of a row a pixel step covers here.
                    const d = py + 1 < hPx ? Math.abs(rowAt[py + 1]! - wc) : 0;
                    if (d > 1e-9) rowPx = 1 / d;
                }
            }
            ymap[py * 2 + 1]! *= rowPx;
            if (gy > 0 && rowPx > gy * 3) {
                const f = wc - r;
                if (Math.min(f, 1 - f) * rowPx < gy / 2) ymap[py * 2] = -1;
            }
        }

        return { win, wPx, hPx, topPx, dpr, xmap, ymap, xRuns, xRunCount };
    }

    /**
     * The window, holding what the view shows: buckets `bv0` to `bv1` and rows `pv0` to
     * `pv1`. Writes only the cells it does not hold yet, and those that changed.
     */
    private window(
        grid: HeatmapGrid,
        level: number,
        rowFactor: number,
        bv0: number,
        bv1: number,
        pv0: number,
        pv1: number,
        wPx: number,
        hPx: number,
        maxSide: number,
    ): HeatWindow {
        const needC = bv1 - bv0 + 3;
        const needR = pv1 - pv0 + 3;
        let w = this.win;
        // (The limit is the painter's, and another painter may have a lower one.)
        if (w === null || needC > w.cols || needR > w.rows || w.cols > maxSide || w.rows > maxSide || w.data.length > 3 * Math.max(SMALL_STORE, (wPx + 2) * (hPx + 2), needC * needR)) {
            const [cols, rows] = storeSize(needC, needR, wPx, hPx, maxSide);
            const data = new Float32Array(cols * rows);
            w = { id: nextWindowId++, grid, level, rowFactor, cols, rows, data, bits: bitsOf(data), b0: 0, b1: 0, r0: 0, r1: 0, version: grid.version, structure: grid.structure, rev: 0, writes: [] };
            this.win = w;
        } else if (w.grid !== grid || w.level !== level || w.rowFactor !== rowFactor || w.structure !== grid.structure) {
            // The cells held mean something else now: hold none of them.
            w.grid = grid;
            w.level = level;
            w.rowFactor = rowFactor;
            w.structure = grid.structure;
            w.version = grid.version;
            w.b1 = w.b0;
            w.r1 = w.r0;
        }

        const [c0, c1] = heldRange(w.b0, w.b1, bv0 - 1, bv1 + 2, w.cols);
        let [s0, s1] = heldRange(w.r0, w.r1, pv0 - 1, pv1 + 2, w.rows);
        if (w.r1 > w.r0 && (s0 < w.r0 || s1 > w.r1)) {
            // New rows are written across every column held, however few they are. The price
            // scale follows the candles as the chart is panned: take some more at once, so
            // that not every frame of the pan adds a few.
            const more = Math.min((w.rows - needR) >> 1, needR >> 2);
            [s0, s1] = heldRange(w.r0, w.r1, s0 < w.r0 ? pv0 - 1 - more : pv0 - 1, s1 > w.r1 ? pv1 + 2 + more : pv1 + 2, w.rows);
        }

        const writes: HeatWrite[] = [];
        // What stays of the cells held, brought up to the grid's version.
        const b0 = Math.max(w.b0, c0);
        const b1 = Math.min(w.b1, c1);
        const r0 = Math.max(w.r0, s0);
        const r1 = Math.min(w.r1, s1);
        if (b1 > b0 && r1 > r0) {
            if (w.version !== grid.version) for (const [a, b] of changedBuckets(w, b0, b1)) writeCells(w, a, b, [[r0, r1]], writes);
            writeCells(w, b0, b1, [[s0, r0], [r1, s1]], writes);
            writeCells(w, c0, b0, [[s0, s1]], writes);
            writeCells(w, b1, c1, [[s0, s1]], writes);
        } else writeCells(w, c0, c1, [[s0, s1]], writes);
        w.b0 = c0;
        w.b1 = c1;
        w.r0 = s0;
        w.r1 = s1;
        w.version = grid.version;
        if (writes.length > 0) {
            w.rev += 1;
            w.writes = writes;
        }
        return w;
    }
}

/**
 * How large a store to make. A cell for every pixel of the pane where the view uses a good
 * part of them: rows and columns are pooled down to one a pixel, so no pan and no zoom needs
 * a larger one (only rows given as `edges`, which are not pooled, can). A view of a few large
 * cells gets room for twice as many along each side, as does one on a pane with too many
 * pixels to have a cell for each.
 */
function storeSize(needC: number, needR: number, wPx: number, hPx: number, maxSide: number): [number, number] {
    const side = (need: number): number => Math.min(maxSide, Math.ceil(need / STORE_STEP) * STORE_STEP);
    const cols = side(Math.max(needC, wPx + 2));
    const rows = side(Math.max(needR, hPx + 2));
    const cells = cols * rows;
    if (cells <= SMALL_STORE || (cells <= STORE_BUDGET && cells <= needC * needR * 8)) return [cols, rows];
    return [Math.min(cols, side(needC * 2)), Math.min(rows, side(needR * 2))];
}

/**
 * What to hold along one side when `[from, to)` is needed and `[held0, held1)` is held: both,
 * less what the side has no room for, given up on the end the view moves away from. Only
 * what is needed when the two are apart.
 */
function heldRange(held0: number, held1: number, from: number, to: number, side: number): [number, number] {
    if (held1 <= held0 || from > held1 || to < held0) return [from, to];
    if (from >= held0 && to <= held1) return [held0, held1];
    if (from < held0) return [from, Math.max(to, Math.min(held1, from + side))];
    return [Math.max(held0, to - side), to];
}

/** The buckets of `[b0, b1)` whose columns changed since the window was written, as ranges in order. */
function changedBuckets(w: HeatWindow, b0: number, b1: number): Array<[number, number]> {
    const changes = w.grid.changedSince(w.version);
    if (changes === null) return [];
    if (changes === 'all') return [[b0, b1]];
    const spans: Array<[number, number]> = [];
    for (const [lo, hi] of changes) {
        const a = Math.max(b0, Math.floor(lo / 2 ** w.level));
        const b = Math.min(b1, Math.floor(hi / 2 ** w.level) + 1);
        if (b > a) spans.push([a, b]);
    }
    spans.sort((p, q) => p[0] - q[0]);
    const out: Array<[number, number]> = [];
    for (const s of spans) {
        const l = out[out.length - 1];
        if (l && s[0] <= l[1]) l[1] = Math.max(l[1], s[1]);
        else out.push(s);
    }
    return out;
}

/** Write the cells of buckets `[ba, bb)` in each range of rows, and note the blocks of the store they fill. */
function writeCells(w: HeatWindow, ba: number, bb: number, ranges: ReadonlyArray<readonly [number, number]>, writes: HeatWrite[]): void {
    const some = ranges.filter(([ra, rb]) => rb > ra);
    if (bb <= ba || some.length === 0) return;
    for (let b = ba; b < bb; b += 1) for (let i = 0; i < some.length; i += 1) fillColumn(w, b, some[i]![0], some[i]![1]);
    for (const [ra, rb] of some) {
        // Most of each column counts as all of it: whole columns are one stretch of memory,
        // which a painter copies faster than the same rows picked out of each.
        const slots = (rb - ra) * 2 >= w.rows ? [[0, w.rows] as const] : slotRuns(ra, rb, w.rows);
        for (const [c0, c1] of slotRuns(ba, bb, w.cols)) for (const [s0, s1] of slots) writes.push({ c0, c1, s0, s1 });
    }
}

/** The slots a range takes along a side: one run of them, or two when it wraps around. */
function slotRuns(from: number, to: number, side: number): Array<[number, number]> {
    const a = slotOf(from, side);
    const n = to - from;
    return a + n <= side ? [[a, a + n]] : [[a, side], [0, a + n - side]];
}

/** The grid rows a price range shows, cut to the rows that hold data; `null` when none do. */
function visibleRows(grid: HeatmapGrid, low: number, high: number, extent: [number, number]): [number, number] | null {
    const count = grid.rowCount;
    let a = grid.rowOf(low);
    let b = grid.rowOf(high);
    if (count !== null) {
        if (low < grid.rowLow(0)) a = 0;
        else if (a < 0) return null;
        if (high > grid.rowLow(count)) b = count - 1;
        else if (b < 0) return null;
    }
    a = Math.max(a, extent[0]);
    b = Math.min(b, extent[1]);
    return b >= a ? [a, b] : null;
}

/** Write the rows `[ra, rb)` of bucket `b`. */
function fillColumn(w: HeatWindow, b: number, ra: number, rb: number): void {
    const { rows } = w;
    const start = slotOf(b, w.cols) * rows;
    const col = w.grid.column(w.level, b);
    // The row at which the slots start over.
    const wrap = Math.min(rb, ra + rows - slotOf(ra, rows));
    fillRun(w, col, start + slotOf(ra, rows), ra, wrap);
    if (rb > wrap) fillRun(w, col, start, wrap, rb);
}

/** Write the rows `[ra, rb)` of a column to `data`, from the place `at` on: slots that follow one another. */
function fillRun(w: HeatWindow, col: HeatmapColumnData | null, at: number, ra: number, rb: number): void {
    const { data, rowFactor } = w;
    const row0 = col ? col.row0 : 0;
    const count = col ? col.values.length : 0;
    // The rows the column has something for.
    const lo = Math.min(rb, Math.max(ra, Math.floor(row0 / rowFactor)));
    const hi = count === 0 ? lo : Math.max(lo, Math.min(rb, Math.floor((row0 + count - 1) / rowFactor) + 1));
    if (lo > ra) data.fill(HEAT_EMPTY, at, at + lo - ra);
    if (rb > hi) data.fill(HEAT_EMPTY, at + hi - ra, at + rb - ra);
    if (!col || hi === lo) return;
    if (rowFactor === 1) data.set(col.values.subarray(lo - row0, hi - row0), at + lo - ra);
    // Rows that share a pixel show the one farthest from zero, so a thin wall stays visible.
    else poolRows(w.bits, at + lo - ra, hi - lo, bitsOf(col.values), lo * rowFactor - row0, rowFactor);
}

/** A cell of a frame, in CSS pixels of the layer canvas. */
export interface FrameCell {
    /** The window's bucket and row. */
    b: number;
    r: number;
    x0: number;
    x1: number;
    y0: number;
    y1: number;
    /** The cell's value, or `null` when it is empty. */
    value: number | null;
    /** Whether the cell sits below the scale's split price. */
    below: boolean;
}

/** The value of a window's bucket and row, or `null` when it is empty. */
export function windowValue(w: HeatWindow, b: number, r: number): number | null {
    let v = HEAT_EMPTY;
    if (b >= w.b0 && b < w.b1 && r >= w.r0 && r < w.r1) v = w.data[slotOf(b, w.cols) * w.rows + slotOf(r, w.rows)]!;
    else {
        // Next to the view, not in it: read from the grid as the window would.
        const col = w.grid.column(w.level, b);
        if (!col) return null;
        const to = Math.min(col.values.length, (r + 1) * w.rowFactor - col.row0);
        for (let i = Math.max(0, r * w.rowFactor - col.row0); i < to; i += 1) {
            const x = col.values[i]!;
            if (x >= HEAT_EMPTY_BELOW && (v < HEAT_EMPTY_BELOW || Math.abs(x) > Math.abs(v))) v = x;
        }
    }
    return v < HEAT_EMPTY_BELOW ? null : v;
}

/** The cell under a point of the layer canvas (CSS pixels), or `null` off the cells. */
export function frameCellAt(f: HeatFrame, x: number, y: number): FrameCell | null {
    const px = Math.floor(x * f.dpr);
    const py = Math.floor(y * f.dpr) - f.topPx;
    if (px < 0 || px >= f.wPx || py < 0 || py >= f.hPx) return null;
    const xc = f.xmap[px * 2]!;
    const wc = f.ymap[py * 2]!;
    if (xc < 0 || wc < 0) return null;
    const c = Math.floor(xc);
    const r = Math.floor(wc);
    let xa = px;
    while (xa > 0 && Math.floor(f.xmap[(xa - 1) * 2]!) === c) xa -= 1;
    let xb = px + 1;
    while (xb < f.wPx && Math.floor(f.xmap[xb * 2]!) === c) xb += 1;
    let ya = py;
    while (ya > 0 && Math.floor(f.ymap[(ya - 1) * 2]!) === r) ya -= 1;
    let yb = py + 1;
    while (yb < f.hPx && Math.floor(f.ymap[yb * 2]!) === r) yb += 1;
    const { win } = f;
    const bucket = heldAt(c, win.b0, win.cols);
    const row = heldAt(r, win.r0, win.rows);
    return {
        b: bucket,
        r: row,
        x0: xa / f.dpr,
        x1: xb / f.dpr,
        y0: (ya + f.topPx) / f.dpr,
        y1: (yb + f.topPx) / f.dpr,
        value: windowValue(win, bucket, row),
        below: f.ymap[py * 2 + 1]! < 0,
    };
}
