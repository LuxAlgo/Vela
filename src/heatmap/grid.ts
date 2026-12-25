// The heatmap's data store: columns of values keyed by time, on a lattice of price rows.
// Headless and synchronous — the painters read it, a data source writes it.
//
// Three things it does beyond holding arrays:
//  - each column keeps only the row span it has values for, so a book that follows the
//    price costs its depth, not the whole price range ever visited;
//  - it serves time-pooled columns (`column(level, bucket)`), computed on demand and kept,
//    so a zoomed-out frame reads about one column per pixel whatever the history length;
//  - it journals what changed, so a painter re-reads one column after a live tick instead
//    of its whole window.
import type { HeatmapAggregate, HeatmapBucket, HeatmapCell, HeatmapColumn, HeatmapGridOptions, HeatmapRows } from './types';

/** The stored marker of an empty cell. A sentinel, not NaN: it has to survive a float
 *  texture and be testable in a shader, where NaN tests are not dependable. */
export const HEAT_EMPTY = Math.fround(-3e38);
/** A stored value below this is an empty cell. */
export const HEAT_EMPTY_BELOW = -1e38;

/** The most rows one column may span. A sparse column wider than this keeps the rows
 *  around its median price. */
const MAX_COLUMN_ROWS = 1 << 16;
const JOURNAL_SIZE = 64;
const SAMPLE_SIZE = 1 << 16;

/** One stored column: `values[i]` belongs to row `row0 + i`. */
export interface HeatmapColumnData {
    readonly row0: number;
    readonly values: Float32Array;
}

interface StoredColumn extends HeatmapColumnData {
    time: number;
    /** NaN when the column ends where the next one starts. */
    end: number;
}

/** A span of column indices that changed, both ends included. */
export type HeatmapChange = readonly [lo: number, hi: number];

/** The distribution of a grid's values, for a threshold control. */
export interface HeatmapHistogram {
    min: number;
    max: number;
    /** How many sampled values fall in each of the equal-width bins between `min` and `max`. */
    counts: number[];
}

function isEmpty(v: number): boolean {
    return v < HEAT_EMPTY_BELOW;
}

/** The bits of the empty marker. */
const EMPTY_CELL = new Int32Array(new Float32Array([HEAT_EMPTY]).buffer)[0]!;
/** One more than the bits of the least value that is not an empty cell, negated. */
const EMPTY_BITS = -1 - new Int32Array(new Float32Array([HEAT_EMPTY_BELOW]).buffer)[0]!;

// Pooling keeps, of two values, the one farthest from zero (the first when they are as far),
// and a value over an empty cell. It works on the bits of the values. In a book of orders
// the larger of two neighbours is anyone's guess, a processor guesses a condition on it wrong
// half of the time, and that was most of the cost of drawing a dense heatmap at a new zoom.
// Without its sign, a float's bits order as the float does, so the choice can be a mask:
//   size(v)  = the bits without the sign, plus one; 0 for an empty cell
//   farther  = all ones where size(first) < size(second)
// (Written out in each loop: they run for every cell in view.)

/** Pool `b` into `a`, cell by cell, from the place `at` of `a` on. */
function poolFarthest(a: Int32Array, at: number, b: Int32Array): void {
    const n = b.length;
    for (let i = 0; i < n; i += 1) {
        const x = a[at + i]!;
        const y = b[i]!;
        const sx = ((x & 0x7fffffff) + 1) & ~((x >> 31) & ~((x + EMPTY_BITS) >> 31));
        const sy = ((y & 0x7fffffff) + 1) & ~((y >> 31) & ~((y + EMPTY_BITS) >> 31));
        const farther = (sx - sy) >> 31;
        a[at + i] = (y & farther) | (x & ~farther);
    }
}

/** Pool `count` pairs of `src`, from `from` on, into `out`, from `at` on. The two may be the same array when `at <= from`. */
function poolPairs(out: Int32Array, at: number, count: number, src: Int32Array, from: number): void {
    for (let o = 0; o < count; o += 1) {
        const x = src[from + 2 * o]!;
        const y = src[from + 2 * o + 1]!;
        const sx = ((x & 0x7fffffff) + 1) & ~((x >> 31) & ~((x + EMPTY_BITS) >> 31));
        const sy = ((y & 0x7fffffff) + 1) & ~((y >> 31) & ~((y + EMPTY_BITS) >> 31));
        const farther = (sx - sy) >> 31;
        out[at + o] = (y & farther) | (x & ~farther);
    }
}

let scratch = new Int32Array(0);

/**
 * Write `count` rows to `out`, from `at` on, each pooling `each` rows (a power of two) of
 * `src`. The first row pools the rows of `src` from `from` on: `src` may start after it, or
 * end before the last one, and what it does not have counts as empty.
 */
export function poolRows(out: Int32Array, at: number, count: number, src: Int32Array, from: number, each: number): void {
    let rows = src;
    let first = from;
    let n = count * each;
    // Many rows to a pixel and few of them in the column (a fine step seen from far): what
    // the column has is less work than halving mostly nothing.
    if (n > 2 * src.length) {
        for (let o = 0; o < count; o += 1) {
            const to = Math.min(src.length, from + (o + 1) * each);
            let best = EMPTY_CELL;
            let size = 0;
            for (let i = Math.max(0, from + o * each); i < to; i += 1) {
                const v = src[i]!;
                const sv = ((v & 0x7fffffff) + 1) & ~((v >> 31) & ~((v + EMPTY_BITS) >> 31));
                if (sv <= size) continue;
                best = v;
                size = sv;
            }
            out[at + o] = best;
        }
        return;
    }
    if (from < 0 || from + n > src.length) {
        if (scratch.length < n) scratch = new Int32Array(n);
        scratch.fill(EMPTY_CELL, 0, n);
        const lo = Math.max(0, from);
        const hi = Math.min(src.length, from + n);
        if (hi > lo) scratch.set(src.subarray(lo, hi), lo - from);
        rows = scratch;
        first = 0;
    } else if (each > 2 && scratch.length < n / 2) scratch = new Int32Array(n / 2);
    while (n > count * 2) {
        n /= 2;
        poolPairs(scratch, 0, n, rows, first);
        rows = scratch;
        first = 0;
    }
    poolPairs(out, at, count, rows, first);
}

/** The bits of a column's values. */
export function bitsOf(values: Float32Array): Int32Array {
    return new Int32Array(values.buffer, values.byteOffset, values.length);
}

/** Combine the values `b` into `values`, from its place `at` on. */
function poolInto(values: Float32Array, at: number, b: Float32Array, how: HeatmapAggregate): void {
    const n = b.length;
    if (how === 'last') {
        for (let i = 0; i < n; i += 1) {
            const y = b[i]!;
            if (y >= HEAT_EMPTY_BELOW) values[at + i] = y;
        }
    } else if (how === 'mean') {
        for (let i = 0; i < n; i += 1) {
            const y = b[i]!;
            if (y < HEAT_EMPTY_BELOW) continue;
            const x = values[at + i]!;
            values[at + i] = x < HEAT_EMPTY_BELOW ? y : (x + y) / 2;
        }
    } else poolFarthest(bitsOf(values), at, bitsOf(b));
}

export class HeatmapGrid {
    private step = 1;
    private origin = 0;
    private edges: Float64Array | null = null;
    private bucket: HeatmapBucket = 'sum';
    private aggregate: HeatmapAggregate = 'max';
    private maxColumns = Infinity;
    private columnMs: number | undefined;

    private cols: StoredColumn[] = [];
    /** The index of `cols[0]`. Indices are stable: older history arriving lowers it, and
     *  dropping the oldest columns raises it, without renumbering the columns kept. */
    private base = 0;
    private pooled: Array<Map<number, HeatmapColumnData | null>> = [];
    /** The latest changes: columns `lo` to `hi` changed in the versions `from` to `version`. */
    private journal: Array<{ from: number; version: number; lo: number; hi: number }> = [];
    /** The version at which someone last asked what changed. */
    private readAt = 0;
    private listeners = new Set<() => void>();
    private ver = 0;
    private struct = 0;
    private rowLo = Infinity;
    private rowHi = -Infinity;
    private sampled: { version: number; data: Float32Array } | null = null;
    private warnedSpan = false;

    constructor(options: HeatmapGridOptions = {}) {
        this.configure(options);
    }

    /** Apply options. Changing `rows` empties the grid: stored columns are bound to their lattice. */
    configure(options: HeatmapGridOptions): void {
        if (options.bucket) this.bucket = options.bucket;
        if (options.aggregate && options.aggregate !== this.aggregate) {
            this.aggregate = options.aggregate;
            this.pooled = [];
            this.touchAll();
        }
        if (options.maxColumns !== undefined) this.maxColumns = options.maxColumns > 0 ? Math.floor(options.maxColumns) : Infinity;
        if ('columnMs' in options) this.columnMs = options.columnMs && options.columnMs > 0 ? options.columnMs : undefined;
        if (options.rows) this.setRows(options.rows);
    }

    setRows(rows: HeatmapRows): void {
        if ('edges' in rows) {
            const e = Float64Array.from(rows.edges as ArrayLike<number>);
            if (e.length < 2) throw new Error('[vela] heatmap rows: `edges` needs at least two prices');
            for (let i = 1; i < e.length; i += 1) {
                if (!(e[i]! > e[i - 1]!)) throw new Error('[vela] heatmap rows: `edges` must be ascending');
            }
            if (this.edges && this.edges.length === e.length && this.edges.every((v, i) => v === e[i])) return;
            this.edges = e;
        } else {
            if (!(rows.step > 0) || !Number.isFinite(rows.step)) throw new Error('[vela] heatmap rows: `step` must be a positive number');
            const origin = rows.origin ?? 0;
            if (!this.edges && this.step === rows.step && this.origin === origin) return;
            this.edges = null;
            this.step = rows.step;
            this.origin = origin;
        }
        this.clear();
    }

    // ── the row lattice ──

    /** The number of rows with `edges`; `null` for stepped rows, which are unbounded. */
    get rowCount(): number | null {
        return this.edges ? this.edges.length - 1 : null;
    }

    /** The row a price falls in. With `edges`, -1 outside them. */
    rowOf(price: number): number {
        const e = this.edges;
        if (!e) return Math.floor((price - this.origin) / this.step + 1e-9);
        const n = e.length - 1;
        if (!(price >= e[0]!) || price > e[n]!) return -1;
        if (price === e[n]) return n - 1;
        let lo = 0;
        let hi = n;
        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (e[mid]! <= price) lo = mid;
            else hi = mid;
        }
        return lo;
    }

    /** A price as a continuous row coordinate: its integer part is the row, its fraction
     *  how far up the row the price sits. With `edges`, -1 outside them. */
    rowCoord(price: number): number {
        const e = this.edges;
        if (!e) return (price - this.origin) / this.step;
        const r = this.rowOf(price);
        if (r < 0) return -1;
        return r + (price - e[r]!) / (e[r + 1]! - e[r]!);
    }

    /** The low price of a row (the high price of row `r` is `rowLow(r + 1)`). */
    rowLow(row: number): number {
        const e = this.edges;
        if (!e) return this.origin + row * this.step;
        return e[Math.max(0, Math.min(e.length - 1, row))]!;
    }

    /** The rows that hold a value in at least one column, both ends included, or `null` when empty. */
    rowExtent(): [number, number] | null {
        return this.rowLo <= this.rowHi ? [this.rowLo, this.rowHi] : null;
    }

    // ── writing ──

    /** Replace every column. */
    set(columns: readonly HeatmapColumn[]): void {
        const built = columns.map((c) => this.build(c)).filter((c): c is StoredColumn => c !== null);
        built.sort((a, b) => a.time - b.time);
        const out: StoredColumn[] = [];
        for (const c of built) {
            if (out.length > 0 && out[out.length - 1]!.time === c.time) out[out.length - 1] = c;
            else out.push(c);
        }
        this.cols = out;
        this.base = 0;
        this.rowLo = Infinity;
        this.rowHi = -Infinity;
        for (const c of out) this.grow(c);
        this.trim();
        this.touchAll();
    }

    /**
     * Add columns, each at its place by `time`: a later one is appended, an earlier one
     * joins the history, and one whose `time` is already held replaces that column. A live
     * feed calls this for every snapshot — a repeated `time` updates the forming column.
     */
    add(columns: HeatmapColumn | readonly HeatmapColumn[]): void {
        const list = (Array.isArray(columns) ? columns : [columns as HeatmapColumn]) as readonly HeatmapColumn[];
        if (list.length === 0) return;
        const built = list.map((c) => this.build(c)).filter((c): c is StoredColumn => c !== null);
        if (built.length === 0) return;
        built.sort((a, b) => a.time - b.time);
        let changed = false;
        let all = false;
        const front: StoredColumn[] = [];
        for (const c of built) {
            const n = this.cols.length;
            this.grow(c);
            if (n === 0 || c.time > this.cols[n - 1]!.time) {
                this.cols.push(c);
                this.mark(this.base + n, this.base + n);
                changed = true;
            } else if (c.time < this.cols[0]!.time) {
                if (front.length > 0 && front[front.length - 1]!.time === c.time) front[front.length - 1] = c;
                else front.push(c);
            } else {
                const i = this.at(c.time);
                if (this.cols[i]!.time === c.time) {
                    this.cols[i] = c;
                    this.mark(this.base + i, this.base + i);
                    changed = true;
                } else {
                    this.cols.splice(i + 1, 0, c);
                    all = true;
                }
            }
        }
        if (front.length > 0) {
            // Older history: the columns already held keep their indices, the new ones take
            // lower ones. The pooled columns from the new start up to the one straddling the
            // old start are stale (a bucket read while it had no column is held as empty).
            const oldBase = this.base;
            this.cols = front.concat(this.cols);
            this.base -= front.length;
            this.mark(this.base, oldBase);
            changed = true;
        }
        const trimmed = this.trim();
        if (all) this.touchAll();
        else if (changed || trimmed) this.notify();
    }

    /** Drop every column that starts before `time`. */
    trimBefore(time: number): void {
        let n = 0;
        while (n < this.cols.length && this.cols[n]!.time < time) n += 1;
        if (this.drop(n)) this.notify();
    }

    clear(): void {
        this.cols = [];
        this.base = 0;
        this.rowLo = Infinity;
        this.rowHi = -Infinity;
        this.touchAll();
    }

    /** Be told after the grid changed. Returns the unsubscribe. */
    onChange(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    // ── reading ──

    /** The number of columns. */
    get size(): number {
        return this.cols.length;
    }

    /** Changes on every write. */
    get version(): number {
        return this.ver;
    }

    /** Changes when columns were replaced or renumbered wholesale, so that nothing read
     *  before can be patched. */
    get structure(): number {
        return this.struct;
    }

    /** The index of the oldest column (the newest is `firstIndex + size - 1`). */
    get firstIndex(): number {
        return this.base;
    }

    get options(): { bucket: HeatmapBucket; aggregate: HeatmapAggregate } {
        return { bucket: this.bucket, aggregate: this.aggregate };
    }

    /** When the column at an index starts. */
    timeAt(index: number): number {
        return this.cols[index - this.base]?.time ?? NaN;
    }

    /**
     * When the column at an index ends: its own `end`, else the next column's start, else
     * (the newest column) its start plus one column's length. `fallbackMs` is that length
     * when the grid has neither `columnMs` nor two columns to measure.
     */
    endAt(index: number, fallbackMs = 0): number {
        const i = index - this.base;
        const c = this.cols[i];
        if (!c) return NaN;
        if (c.end === c.end) return c.end;
        const next = this.cols[i + 1];
        if (next) return next.time;
        const prev = this.cols[i - 1];
        return c.time + (this.columnMs ?? (prev ? c.time - prev.time : fallbackMs));
    }

    /** The index of the last column that starts at or before `time` (`firstIndex - 1` when none does). */
    indexAt(time: number): number {
        return this.base + this.at(time);
    }

    /**
     * The cell holding a time and a price, or `null` outside the columns or the rows.
     * `fallbackMs` is how long the only column of a grid lasts when nothing says (see
     * `endAt`); by default it has no end.
     */
    cellAt(time: number, price: number, fallbackMs = Infinity): HeatmapCell | null {
        const index = this.indexAt(time);
        const c = this.cols[index - this.base];
        if (!c) return null;
        const end = this.endAt(index, fallbackMs);
        if (!(time < end)) return null;
        const row = this.rowOf(price);
        if (this.edges && row < 0) return null;
        const v = c.values[row - c.row0];
        return { time: c.time, end, low: this.rowLow(row), high: this.rowLow(row + 1), value: v === undefined || isEmpty(v) ? null : v };
    }

    /** The value at a time and a price, or `null` where there is none. */
    valueAt(time: number, price: number): number | null {
        return this.cellAt(time, price)?.value ?? null;
    }

    /**
     * A column pooled over time: at `level` k, bucket `b` combines the columns of indices
     * `[b * 2^k, (b + 1) * 2^k)` as the grid's `aggregate` says. Level 0 is the stored
     * columns. `null` where no column exists.
     */
    column(level: number, bucket: number): HeatmapColumnData | null {
        if (level <= 0) return this.cols[bucket - this.base] ?? null;
        const map = (this.pooled[level] ??= new Map());
        const hit = map.get(bucket);
        if (hit !== undefined) return hit;
        const a = this.column(level - 1, bucket * 2);
        const b = this.column(level - 1, bucket * 2 + 1);
        const out = a && b ? this.pool(a, b) : (a ?? b);
        map.set(bucket, out);
        return out;
    }

    /**
     * What changed after `version`: `null` for nothing, the spans of column indices that
     * changed, or `'all'` when the change cannot be told apart (replaced data, or a version
     * too old for the journal).
     */
    changedSince(version: number): HeatmapChange[] | 'all' | null {
        this.readAt = this.ver;
        if (version === this.ver) return null;
        const j = this.journal;
        if (j.length === 0 || j[0]!.from > version + 1) return 'all';
        const out: HeatmapChange[] = [];
        for (const e of j) {
            if (e.version <= version) continue;
            if (e.lo === -Infinity) return 'all';
            out.push([e.lo, e.hi]);
        }
        return out;
    }

    /** Up to 65,536 of the grid's values, spread evenly over the columns. Empty cells are left out. */
    sample(): Float32Array {
        if (this.sampled?.version === this.ver) return this.sampled.data;
        let total = 0;
        for (const c of this.cols) total += c.values.length;
        const stride = Math.max(1, Math.ceil(total / SAMPLE_SIZE));
        const out = new Float32Array(Math.min(total, Math.ceil(total / stride) + this.cols.length));
        let n = 0;
        let skip = 0;
        for (const c of this.cols) {
            const v = c.values;
            let i = skip;
            for (; i < v.length; i += stride) {
                const x = v[i]!;
                if (!isEmpty(x) && n < out.length) out[n++] = x;
            }
            skip = i - v.length;
        }
        const data = out.subarray(0, n);
        this.sampled = { version: this.ver, data };
        return data;
    }

    /** The distribution of the values, for a control that picks the scale's bounds. */
    histogram(bins = 64): HeatmapHistogram {
        const s = this.sample();
        const counts = new Array<number>(Math.max(1, Math.floor(bins))).fill(0);
        if (s.length === 0) return { min: 0, max: 0, counts };
        let min = Infinity;
        let max = -Infinity;
        for (let i = 0; i < s.length; i += 1) {
            const x = s[i]!;
            if (x < min) min = x;
            if (x > max) max = x;
        }
        const span = max - min;
        for (let i = 0; i < s.length; i += 1) {
            const b = span > 0 ? Math.min(counts.length - 1, Math.floor(((s[i]! - min) / span) * counts.length)) : 0;
            counts[b]! += 1;
        }
        return { min, max, counts };
    }

    // ── internals ──

    /** Position in `cols` of the last column starting at or before `time` (-1 when none). */
    private at(time: number): number {
        const cols = this.cols;
        let lo = -1;
        let hi = cols.length;
        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (cols[mid]!.time <= time) lo = mid;
            else hi = mid;
        }
        return lo;
    }

    private build(c: HeatmapColumn): StoredColumn | null {
        if (!Number.isFinite(c.time)) return null;
        const end = c.end !== undefined && c.end > c.time ? c.end : NaN;
        if (c.values) return this.buildDense(c.time, end, c.values, c.from);
        const pairs = c.levels;
        const prices = c.prices;
        const sizes = c.sizes;
        const n = pairs ? pairs.length >> 1 : prices && sizes ? Math.min(prices.length, sizes.length) : 0;
        const price = (i: number): number => (pairs ? pairs[i * 2]! : prices![i]!);
        const size = (i: number): number => (pairs ? pairs[i * 2 + 1]! : sizes![i]!);
        return this.buildSparse(c.time, end, n, price, size);
    }

    private buildDense(time: number, end: number, src: ArrayLike<number>, from: number | undefined): StoredColumn {
        const count = this.rowCount;
        const len = Math.min(src.length, count ?? MAX_COLUMN_ROWS);
        if (count === null && src.length > MAX_COLUMN_ROWS && !this.warnedSpan) {
            this.warnedSpan = true;
            console.warn(`[vela] heatmap: a column holds more than ${MAX_COLUMN_ROWS} rows; the rows past that are dropped. Use a larger row step.`);
        }
        const values = new Float32Array(len);
        for (let i = 0; i < len; i += 1) {
            const v = src[i];
            values[i] = typeof v === 'number' && v === v && Number.isFinite(v) ? v : HEAT_EMPTY;
        }
        const row0 = count !== null ? 0 : this.rowOf(from ?? this.origin);
        return { time, end, row0, values };
    }

    private buildSparse(time: number, end: number, n: number, price: (i: number) => number, size: (i: number) => number): StoredColumn {
        const rows = new Int32Array(n);
        let lo = Infinity;
        let hi = -Infinity;
        let kept = 0;
        const bounded = this.edges !== null;
        for (let i = 0; i < n; i += 1) {
            const p = price(i);
            const v = size(i);
            if (!Number.isFinite(p) || !Number.isFinite(v)) {
                rows[i] = -2147483648;
                continue;
            }
            const r = this.rowOf(p);
            if (bounded && r < 0) {
                rows[i] = -2147483648;
                continue;
            }
            rows[i] = r;
            if (r < lo) lo = r;
            if (r > hi) hi = r;
            kept += 1;
        }
        if (kept === 0) return { time, end, row0: 0, values: new Float32Array(0) };
        if (hi - lo + 1 > MAX_COLUMN_ROWS) {
            // Rows too far apart to store as one span: keep the ones around the median price.
            const sorted = Array.from(rows).filter((r) => r !== -2147483648).sort((a, b) => a - b);
            const mid = sorted[sorted.length >> 1]!;
            lo = Math.max(lo, mid - MAX_COLUMN_ROWS / 2);
            hi = Math.min(hi, lo + MAX_COLUMN_ROWS - 1);
            if (!this.warnedSpan) {
                this.warnedSpan = true;
                console.warn(`[vela] heatmap: a column spans more than ${MAX_COLUMN_ROWS} rows; the rows farthest from its median price are dropped. Use a larger row step.`);
            }
        }
        const values = new Float32Array(hi - lo + 1).fill(HEAT_EMPTY);
        const how = this.bucket;
        for (let i = 0; i < n; i += 1) {
            const r = rows[i]!;
            if (r < lo || r > hi) continue;
            const v = size(i);
            const at = r - lo;
            const cur = values[at]!;
            if (isEmpty(cur) || how === 'last') values[at] = v;
            else if (how === 'sum') values[at] = cur + v;
            else if (Math.abs(v) > Math.abs(cur)) values[at] = v;
        }
        return { time, end, row0: lo, values };
    }

    private pool(a: HeatmapColumnData, b: HeatmapColumnData): HeatmapColumnData {
        if (a.values.length === 0) return b;
        if (b.values.length === 0) return a;
        const row0 = Math.min(a.row0, b.row0);
        const rowEnd = Math.max(a.row0 + a.values.length, b.row0 + b.values.length);
        const values = new Float32Array(rowEnd - row0).fill(HEAT_EMPTY);
        values.set(a.values, a.row0 - row0);
        poolInto(values, b.row0 - row0, b.values, this.aggregate);
        return { row0, values };
    }

    private grow(c: StoredColumn): void {
        if (c.values.length === 0) return;
        if (c.row0 < this.rowLo) this.rowLo = c.row0;
        const hi = c.row0 + c.values.length - 1;
        if (hi > this.rowHi) this.rowHi = hi;
    }

    private trim(): boolean {
        return this.cols.length > this.maxColumns ? this.drop(this.cols.length - this.maxColumns) : false;
    }

    /** Drop the `n` oldest columns. The columns kept keep their indices. */
    private drop(n: number): boolean {
        if (n <= 0) return false;
        const oldBase = this.base;
        this.cols.splice(0, n);
        this.base += n;
        for (let k = 1; k < this.pooled.length; k += 1) {
            const map = this.pooled[k];
            if (!map) continue;
            const edge = this.base >> k;
            for (const b of map.keys()) if (b <= edge) map.delete(b);
        }
        this.log(oldBase, this.base - 1);
        return true;
    }

    /** Record a change to the columns `[lo, hi]` and drop the pooled columns built from them. */
    private mark(lo: number, hi: number): void {
        for (let k = 1; k < this.pooled.length; k += 1) {
            const map = this.pooled[k];
            if (!map) continue;
            for (let b = lo >> k; b <= hi >> k; b += 1) map.delete(b);
        }
        this.log(lo, hi);
    }

    private log(lo: number, hi: number): void {
        this.ver += 1;
        this.journal.push({ from: this.ver, version: this.ver, lo, hi });
        if (this.journal.length > JOURNAL_SIZE) this.shorten();
    }

    /**
     * Make room in the journal. Changes to neighbouring columns that nobody has asked about
     * yet become one entry: a source that writes a long history column by column between two
     * frames leaves one span, not more entries than the journal holds. (Never across a
     * version someone has read up to: they would be told again of what they have.) Only when
     * nothing can be joined is the oldest entry given up.
     */
    private shorten(): void {
        const out: typeof this.journal = [];
        for (const e of this.journal) {
            const l = out[out.length - 1];
            // (A change of everything, `-Infinity`, stays by itself: whoever read it must not be
            // told of everything again.)
            if (l && l.from > this.readAt && l.lo !== -Infinity && e.lo !== -Infinity && e.lo <= l.hi + 1 && e.hi >= l.lo - 1) {
                l.version = e.version;
                l.lo = Math.min(l.lo, e.lo);
                l.hi = Math.max(l.hi, e.hi);
            } else out.push(e);
        }
        if (out.length > JOURNAL_SIZE) out.shift();
        this.journal = out;
    }

    private touchAll(): void {
        this.pooled = [];
        this.struct += 1;
        this.log(-Infinity, Infinity);
        this.notify();
    }

    private notify(): void {
        for (const l of this.listeners) l();
    }
}
