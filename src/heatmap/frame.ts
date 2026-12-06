// One frame's geometry, shared by both painters: WHICH values are on screen (the window)
// and WHERE each lands (the pixel maps).
//
// The window is a dense copy of the cells around the viewport, at the level of detail the
// zoom calls for. It is rebuilt only when the view leaves it or the level changes, and
// patched column by column on live ticks — so a pan or a zoom inside it moves no data.
//
// The maps say, for every device-pixel column and row of the pane, which window column
// and row it shows. They are computed here in double precision from the chart's own
// transforms, which is what makes bar gaps, a logarithmic or inverted scale, irregular
// rows and cell gaps come out the same in the GPU painter and the canvas one — and keeps
// large prices out of the shader's single-precision math.
import type { CoordinateSystem, PaneBounds, PriceScale } from '../renderers/native/core/CoordinateSystem';
import { HEAT_EMPTY, HEAT_EMPTY_BELOW, type HeatmapGrid } from './grid';

/** The most cells a window holds with its margins; past it the window is cut to the view. */
const WINDOW_CELL_BUDGET = 6_000_000;

/** A dense block of cells: `data[c * rows + r]` is window column `c`, window row `r`. */
export interface HeatWindow {
    readonly id: number;
    grid: HeatmapGrid;
    /** Time pooling: window column `c` is the grid's `column(level, b0 + c)`. */
    level: number;
    b0: number;
    cols: number;
    /** Row pooling: window row `r` holds the grid rows `[(r0 + r) * rowFactor, (r0 + r + 1) * rowFactor)`. */
    rowFactor: number;
    r0: number;
    rows: number;
    data: Float32Array;
    version: number;
    structure: number;
    /** Counts every rewrite of `data`. */
    rev: number;
    /** The window columns the latest rewrite touched, or `null` when it rewrote them all. */
    patch: [number, number] | null;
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
     *  the window column; fraction: how far across the column), or -1; then the column's
     *  width in pixels. */
    xmap: Float32Array;
    /** Per pixel row, two values: the row coordinate in the window (integer part: the
     *  window row; fraction: how far up the row), or -1; then the row's height in pixels,
     *  negative when the pixel sits below the scale's split price. */
    ymap: Float32Array;
    /** Runs of `xmap`: `[column, from, to)` triples. */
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

let nextWindowId = 1;

/** Builds frames for one heatmap, keeping its window and its buffers between frames. */
export class HeatFramer {
    private win: HeatWindow | null = null;
    private xmap = new Float32Array(0);
    private ymap = new Float32Array(0);
    private xRuns = new Int32Array(0);
    /** The frame's columns that are followed by a stretch without one (see `compute`). */
    private readonly breaks: number[] = [];

    /** Let go of the window and the buffers (the heatmap they were for is gone). */
    reset(): void {
        this.win = null;
        this.xmap = new Float32Array(0);
        this.ymap = new Float32Array(0);
        this.xRuns = new Int32Array(0);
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
        const slotX = (t: number): number => coords.logicalToX(coords.timeToLogical(t) - 0.5) * dpr;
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
        while (Math.ceil((i1 - i0 + 1) / 2 ** level) + 1 > Math.max(2, Math.min(acrossPx, maxSide))) level += 1;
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
            while (n / rowFactor + 1 > Math.max(2, Math.min(downPx, maxSide))) rowFactor *= 2;
        }
        const pv0 = Math.floor(span[0] / rowFactor);
        const pv1 = Math.floor(span[1] / rowFactor);

        const win = this.window(grid, level, rowFactor, bv0, bv1, pv0, pv1, first, last, extent, maxSide);

        // ── where they land ──
        if (this.xmap.length < wPx * 2) {
            this.xmap = new Float32Array(wPx * 2);
            this.xRuns = new Int32Array(wPx * 3);
        }
        if (this.ymap.length < hPx * 2) this.ymap = new Float32Array(hPx * 2);
        const xmap = this.xmap;
        const ymap = this.ymap;

        xmap.fill(-1, 0, wPx * 2);
        const gx = input.gap[0] * dpr;
        /** Give the pixels under the grid columns `g0` to `g1`, which follow one another without a break, to window column `c`. */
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
            const c = b - win.b0;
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

        const bounded = grid.rowCount !== null;
        const splitPrice = input.splitPrice;
        for (let py = 0; py < hPx; py += 1) {
            const price = coords.yToPrice(bounds.top + (py + 0.5) / dpr, scale, bounds);
            const rc = grid.rowCoord(price);
            const wc = bounded && rc < 0 ? -1 : rc / rowFactor - win.r0;
            ymap[py * 2] = wc >= 0 && wc < win.rows ? wc : -1;
            ymap[py * 2 + 1] = splitPrice !== null && price < splitPrice ? -1 : 1;
        }
        const gy = input.gap[1] * dpr;
        let heldRow = -1;
        let rowPx = 1;
        for (let py = 0; py < hPx; py += 1) {
            const wc = ymap[py * 2]!;
            const side = ymap[py * 2 + 1]!;
            if (wc < 0) continue;
            // A row's height is ONE number for all its pixels, from its two edges: a mark
            // that decides its shape from the cell's size must decide the same on each.
            const r = Math.floor(wc);
            if (r !== heldRow) {
                heldRow = r;
                const g = (win.r0 + r) * rowFactor;
                const h = Math.abs(coords.priceToY(grid.rowLow(g), scale, bounds) - coords.priceToY(grid.rowLow(g + rowFactor), scale, bounds)) * dpr;
                if (h > 0 && Number.isFinite(h)) rowPx = h;
                else {
                    // An edge the scale cannot place (zero or below on a logarithmic one):
                    // one over how much of a row a pixel step covers here.
                    const next = py + 1 < hPx ? ymap[py * 2 + 2]! : -1;
                    const d = next >= 0 ? Math.abs(next - wc) : 0;
                    if (d > 1e-9) rowPx = 1 / d;
                }
            }
            ymap[py * 2 + 1] = side * rowPx;
            if (gy > 0 && rowPx > gy * 3) {
                const f = wc - Math.floor(wc);
                if (Math.min(f, 1 - f) * rowPx < gy / 2) ymap[py * 2] = -1;
            }
        }

        return { win, wPx, hPx, topPx, dpr, xmap, ymap, xRuns, xRunCount };
    }

    private window(
        grid: HeatmapGrid,
        level: number,
        rowFactor: number,
        bv0: number,
        bv1: number,
        pv0: number,
        pv1: number,
        first: number,
        last: number,
        extent: [number, number],
        maxSide: number,
    ): HeatWindow {
        const w = this.win;
        const reuse =
            w !== null &&
            w.grid === grid &&
            w.structure === grid.structure &&
            w.level === level &&
            w.rowFactor === rowFactor &&
            w.b0 <= bv0 &&
            bv1 < w.b0 + w.cols &&
            w.r0 <= pv0 &&
            pv1 < w.r0 + w.rows;
        if (reuse) {
            if (w.version !== grid.version) this.patch(w);
            return w;
        }

        // A margin of half the view on each side, so a pan or a zoom-out step stays inside.
        // On the right the window also leaves room for columns that do not exist yet: a
        // live feed then appends into it instead of forcing a rebuild per column.
        const spanC = bv1 - bv0 + 1;
        const spanR = pv1 - pv0 + 1;
        const e0 = Math.floor(extent[0] / rowFactor);
        const e1 = Math.floor(extent[1] / rowFactor);
        let mC = Math.ceil(spanC / 2);
        let mR = Math.ceil(spanR / 2);
        // Past the budget the margins shrink rather than go: with none, every pan step
        // would rebuild the window.
        while ((spanC + 2 * mC) * (spanR + 2 * mR) > WINDOW_CELL_BUDGET && mC + mR > 0) {
            mC >>= 1;
            mR >>= 1;
        }
        mC = Math.max(0, Math.min(mC, Math.floor((maxSide - spanC) / 2)));
        mR = Math.max(0, Math.min(mR, Math.floor((maxSide - spanR) / 2)));
        const b0 = Math.max(bv0 - mC, Math.min(bv0, Math.floor(first / 2 ** level)));
        const bEnd = Math.max(bv1, Math.min(bv1 + mC, Math.floor(last / 2 ** level) + Math.max(8, mC >> 2)));
        const r0 = Math.max(pv0 - mR, Math.min(pv0, e0));
        const rEnd = Math.max(pv1, Math.min(pv1 + mR, e1));
        const cols = Math.min(maxSide, bEnd - b0 + 1);
        const rows = Math.min(maxSide, rEnd - r0 + 1);
        const size = cols * rows;
        const data = w !== null && w.data.length === size ? w.data : new Float32Array(size);
        const out: HeatWindow = { id: nextWindowId++, grid, level, b0, cols, rowFactor, r0, rows, data, version: grid.version, structure: grid.structure, rev: 1, patch: null };
        for (let c = 0; c < cols; c += 1) fillColumn(out, c);
        this.win = out;
        return out;
    }

    /** Bring a reused window up to the grid's version, rewriting only the columns that changed. */
    private patch(w: HeatWindow): void {
        const changes = w.grid.changedSince(w.version);
        w.version = w.grid.version;
        if (changes === null) return;
        let lo = Infinity;
        let hi = -Infinity;
        if (changes === 'all') {
            lo = 0;
            hi = w.cols - 1;
        } else {
            for (const [a, b] of changes) {
                const ca = Math.floor(a / 2 ** w.level) - w.b0;
                const cb = Math.floor(b / 2 ** w.level) - w.b0;
                // A change outside the window (a column dropped far to the left of it)
                // must not stretch the span over the columns in between.
                if (cb < 0 || ca > w.cols - 1) continue;
                lo = Math.min(lo, Math.max(0, ca));
                hi = Math.max(hi, Math.min(w.cols - 1, cb));
            }
        }
        if (hi < lo) return;
        for (let c = lo; c <= hi; c += 1) fillColumn(w, c);
        w.rev += 1;
        w.patch = lo === 0 && hi === w.cols - 1 ? null : [lo, hi];
    }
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

function fillColumn(w: HeatWindow, c: number): void {
    const { data, rows, rowFactor } = w;
    const start = c * rows;
    data.fill(HEAT_EMPTY, start, start + rows);
    const col = w.grid.column(w.level, w.b0 + c);
    if (!col || col.values.length === 0) return;
    const src = col.values;
    if (rowFactor === 1) {
        const from = Math.max(0, w.r0 - col.row0);
        const to = Math.min(src.length, w.r0 + rows - col.row0);
        if (to > from) data.set(src.subarray(from, to), start + col.row0 + from - w.r0);
        return;
    }
    // Rows that share a pixel show the one farthest from zero, so a thin wall stays visible.
    for (let i = 0; i < src.length; i += 1) {
        const v = src[i]!;
        if (v < HEAT_EMPTY_BELOW) continue;
        const r = Math.floor((col.row0 + i) / rowFactor) - w.r0;
        if (r < 0 || r >= rows) continue;
        const cur = data[start + r]!;
        if (cur < HEAT_EMPTY_BELOW || Math.abs(v) > Math.abs(cur)) data[start + r] = v;
    }
}

/** A cell of a frame, in CSS pixels of the layer canvas. */
export interface FrameCell {
    /** Window column and row. */
    c: number;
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

/** The value of a window cell, or `null` when it is empty or outside the window. */
export function windowValue(w: HeatWindow, c: number, r: number): number | null {
    if (c < 0 || c >= w.cols || r < 0 || r >= w.rows) return null;
    const v = w.data[c * w.rows + r]!;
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
    return {
        c,
        r,
        x0: xa / f.dpr,
        x1: xb / f.dpr,
        y0: (ya + f.topPx) / f.dpr,
        y1: (yb + f.topPx) / f.dpr,
        value: windowValue(f.win, c, r),
        below: f.ymap[py * 2 + 1]! < 0,
    };
}
