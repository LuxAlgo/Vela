// The heatmap gallery: one bare chart per variation, on DUMMY data (seeded, no network), so
// every picture is reproducible. Each case is a `defineHeatmap` description written against
// the plugin entry, and shows one thing the API can do.
//
//   heatmap-gallery.html                  the list of cases
//   heatmap-gallery.html?case=<id>        one case, filling the window
//   …&backend=canvas2d | webgl2           force one painter
//
// The page also carries the frame-rate benchmark the capture script drives:
//   await heatGallery.bench({ frames })   pans and zooms the chart every frame and times it
import { Vela } from '../src/index';
import { defineHeatmap, stableSeriesId, type HeatmapColorStop, type HeatmapColumn, type HeatmapGrid, type HeatmapDefinition, type HeatmapView, type OHLCV, type SeriesSpec } from '../src/plugin';
import { HeatmapLayer } from '../src/heatmap/layer';
import { gpuHeatmapContext, gpuHeatmapIsSoftware } from '../src/heatmap/paintGl';
import { liquidationColumns } from './heatmap-demos';

const MIN = 60_000;
/** A Monday, 09:30 in New York. */
const T0 = Date.UTC(2026, 10, 2, 14, 30);

const params = new URLSearchParams(location.search);
const forced = params.get('backend');
const backend: HeatmapView['backend'] = forced === 'canvas2d' || forced === 'webgl2' ? forced : 'auto';

// ── dummy data ──────────────────────────────────────────────────────────────────────────

/** A seeded generator of numbers from 0 to 1, so the same case always draws the same data. */
function rng(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

/** Roughly bell-shaped around 0. */
function bell(r: () => number): number {
    return r() + r() + r() - 1.5;
}

/** A random walk of `n` bars. */
function walk(n: number, start: number, vol: number, seed: number, tf = MIN, drift = 0): OHLCV[] {
    const r = rng(seed);
    const out: OHLCV[] = [];
    let p = start;
    for (let i = 0; i < n; i += 1) {
        const open = p;
        const move = bell(r) * vol * 1.6 + drift;
        const close = Math.max(1, open + move);
        const high = Math.max(open, close) + Math.abs(bell(r)) * vol * 0.7;
        const low = Math.min(open, close) - Math.abs(bell(r)) * vol * 0.7;
        out.push({ time: T0 + i * tf, open, high, low, close, volume: 60 + r() * 240 + (Math.abs(move) / vol) * 110 });
        p = close;
    }
    return out;
}

interface BookOptions {
    step: number;
    /** Rows on each side of the price. */
    depth: number;
    /** How many large resting orders come and go. */
    walls: number;
    seed: number;
    /** Columns per bar (default 1). */
    per?: number;
}

/**
 * An order book over time: liquidity that thins away from the price, plus a few large
 * orders that sit at a price until the market trades through them.
 */
function bookColumns(bars: readonly OHLCV[], o: BookOptions): HeatmapColumn[] {
    const r = rng(o.seed);
    const n = bars.length;
    const tf = bars[1]!.time - bars[0]!.time;
    const per = o.per ?? 1;
    const walls = Array.from({ length: o.walls }, () => {
        const from = Math.floor(r() * n * 0.9);
        const side = r() < 0.5 ? -1 : 1;
        return { row: Math.round((bars[from]!.close * (1 + side * (0.0015 + r() * 0.011))) / o.step), size: 14 + r() * 46, from, to: from + 12 + Math.floor(r() * n * 0.5) };
    });
    const out: HeatmapColumn[] = [];
    for (let i = 0; i < n; i += 1) {
        const b = bars[i]!;
        for (const w of walls) if (i > w.from && i < w.to && w.row * o.step >= b.low && w.row * o.step <= b.high) w.to = i;
        for (let j = 0; j < per; j += 1) {
            const mid = b.open + (b.close - b.open) * ((j + 1) / per);
            const midRow = Math.round(mid / o.step);
            const values = new Float32Array(o.depth * 2 + 1).fill(NaN);
            for (let d = -o.depth; d <= o.depth; d += 1) {
                if (d === 0) continue;
                const near = Math.exp(-Math.abs(d) / (o.depth * 0.45));
                values[d + o.depth] = (0.3 + 2.2 * near) * (0.7 + r() * 0.6) + (r() < 0.012 ? r() * 5 : 0);
            }
            for (const w of walls) {
                const k = w.row - midRow + o.depth;
                if (i >= w.from && i < w.to && k >= 0 && k < values.length && k !== o.depth) values[k] = (values[k]! || 0) + w.size * (0.85 + r() * 0.3);
            }
            out.push({ time: b.time + (j * tf) / per, from: (midRow - o.depth + 0.5) * o.step, values });
        }
    }
    return out;
}

interface LevelOptions {
    step: number;
    /** Orders placed per bar. */
    perBar: number;
    /** How far from the price most orders are placed, in rows. */
    reach: number;
    seed: number;
    /** The share of orders that build while they rest (default none): placed small, then
     *  added to minute after minute until they are among the largest. */
    build?: number;
    /** How much the size at a price moves from one minute to the next, as a share of it (default 0.35). */
    jitter?: number;
}

/**
 * Resting orders as a book shows them over time. Each is placed at a price near the
 * market, more often and larger at round prices, and stays there until the market trades
 * through it or it is pulled: most within minutes, a few after hours. A row's value is the
 * size resting at it, a little different every minute, so a level reads as a run of cells
 * of about one size. An order that builds reads as a run of cells that grow.
 */
function levelColumns(bars: readonly OHLCV[], o: LevelOptions): HeatmapColumn[] {
    const r = rng(o.seed);
    const jitter = o.jitter ?? 0.35;
    // (`last`: the size an order that builds ends at; 0 for one that keeps its size.)
    let orders: Array<{ row: number; size: number; until: number; placed: number; last: number }> = [];
    const out: HeatmapColumn[] = [];
    // The book is already full when the chart starts: place orders for a while before it.
    for (let i = -240; i < bars.length; i += 1) {
        const b = bars[Math.max(0, i)]!;
        const lo = Math.floor(b.low / o.step);
        const hi = Math.floor(b.high / o.step);
        orders = orders.filter((x) => x.until > i && (x.row < lo || x.row > hi));
        const mid = Math.round(b.close / o.step);
        for (let k = 0; k < o.perBar; k += 1) {
            const side = r() < 0.5 ? -1 : 1;
            const pick = r();
            const round = pick < 0.06 ? 10 : pick < 0.3 ? 5 : 1;
            const row = Math.round((mid + side * (1 + Math.floor(-Math.log(1 - r() * 0.98) * o.reach * 0.3))) / round) * round;
            const size = Math.exp(bell(r) * 1.5) * (round === 10 ? 2.5 : round === 5 ? 1.5 : 1);
            let life = (3 + Math.floor(Math.exp(r() * r() * 6.2))) * (round > 1 ? 2 : 1);
            // An order that builds is there for a while: placed small, it ends among the largest.
            let first = size;
            let last = 0;
            if (o.build !== undefined && r() < o.build) {
                life = 30 + Math.floor(r() * 70);
                first = 0.25 + r() * 0.35;
                last = 9 + r() * 22;
            }
            if (row < lo || row > hi) orders.push({ row, size: first, until: i + life, placed: i, last });
        }
        if (i < 0 || orders.length === 0) continue;
        let min = Infinity;
        let max = -Infinity;
        for (const x of orders) {
            if (x.row < min) min = x.row;
            if (x.row > max) max = x.row;
        }
        const values = new Float32Array(max - min + 1).fill(NaN);
        for (const x of orders) {
            // (Squared: on a square-root scale the mark then grows by as much every minute.)
            const share = x.last > 0 ? ((i - x.placed) / (x.until - x.placed)) ** 2 : 0;
            values[x.row - min] = (values[x.row - min]! || 0) + x.size + (x.last - x.size) * share;
        }
        // What rests at a price is never quite the same from one minute to the next.
        for (let k = 0; k < values.length; k += 1) values[k] = values[k]! * (1 - jitter + 2 * jitter * r());
        out.push({ time: b.time, from: (min + 0.5) * o.step, values });
    }
    return out;
}

/** A value per bar and price row around each bar's range. */
function aroundBars(bars: readonly OHLCV[], step: number, margin: number, value: (i: number, price: number, bar: OHLCV) => number): HeatmapColumn[] {
    return bars.map((b, i) => {
        const lo = Math.floor(b.low / step) - margin;
        const hi = Math.floor(b.high / step) + margin;
        const values = new Float32Array(hi - lo + 1);
        for (let row = lo; row <= hi; row += 1) values[row - lo] = value(i, (row + 0.5) * step, b);
        return { time: b.time, from: (lo + 0.5) * step, values };
    });
}

/** A value per bar over one fixed span of prices. */
function field(bars: readonly OHLCV[], low: number, high: number, step: number, value: (tau: number, price: number, i: number) => number): HeatmapColumn[] {
    const rows = Math.round((high - low) / step);
    return bars.map((b, i) => {
        const values = new Float32Array(rows);
        for (let k = 0; k < rows; k += 1) values[k] = value(i / (bars.length - 1), low + (k + 0.5) * step, i);
        return { time: b.time, from: low + step / 2, values };
    });
}

/** Signed exposure over price and time: negative under a level that drifts, positive above it. */
function gamma(tau: number, p: number): number {
    const zero = 4313 + 6 * Math.sin(2.2 * tau);
    const base = 520 * Math.tanh((p - zero) / 26);
    const trough = -(650 + 900 * tau ** 1.5) * Math.exp(-(((p - (4268 + 3 * tau)) / (20 - 9 * tau)) ** 2));
    const low = -(300 + 500 * tau * tau) * Math.exp(-(((p - 4212) / 22) ** 2));
    const top = 520 * tau * Math.exp(-(((p - 4338) / 14) ** 2));
    return base + trough + low + top;
}

function line(owner: string, title: string, color: string, points: Array<{ time: number; value: number | null }>, extra: Partial<SeriesSpec> = {}): SeriesSpec {
    return {
        id: stableSeriesId({ instanceId: owner, kind: 'line', title, ordinal: 0 }),
        title,
        paneId: '',
        kind: 'line',
        points,
        style: { color, width: 2, lineStyle: 'solid' },
        ...extra,
    } as SeriesSpec;
}

// ── the cases ───────────────────────────────────────────────────────────────────────────

type Heatmap = Omit<HeatmapDefinition, 'type' | 'title'>;

interface GalleryCase {
    title: string;
    theme?: 'dark' | 'light';
    timeframe?: string;
    bars: () => OHLCV[];
    heatmap: Heatmap | null;
    /** Bars on screen, and empty bars of room on the right. */
    show: number;
    pad?: number;
    /** Where the capture puts the pointer, as shares of the window. */
    pointer?: readonly [number, number];
    /** Kept out of the list: a load for the benchmark, not a picture. */
    stress?: boolean;
}

/** The grid and newest column of the heatmap on the page, for the live-update benchmark. */
let live: { grid: HeatmapGrid; newest: HeatmapColumn } | null = null;

/** A heatmap whose columns are computed once from the chart's bars. */
function fixed(rows: NonNullable<HeatmapDefinition['grid']>, columns: (bars: readonly OHLCV[]) => HeatmapColumn[], view: HeatmapView, rest: Partial<Heatmap> = {}): Heatmap {
    return {
        grid: rows,
        view: { backend, ...view },
        source: (ctx) => {
            const fill = (): void => {
                if (ctx.grid.size > 0 || ctx.bars().length < 2) return;
                const built = columns(ctx.bars());
                ctx.grid.set(built);
                live = { grid: ctx.grid, newest: built[built.length - 1]! };
            };
            fill();
            return { onBars: fill };
        },
        ...rest,
    };
}

const BTC = (n = 420, seed = 11): OHLCV[] => walk(n, 60_000, 26, seed);
const book = (per = 1, depth = 60, step = 10, seed = 5) => (bars: readonly OHLCV[]): HeatmapColumn[] => bookColumns(bars, { step, depth, walls: 34, seed, per });

/** Sizes with a wide spread around each bar, larger where the bar traded: one dot per cell. */
function clusters(bars: readonly OHLCV[]): HeatmapColumn[] {
    const r = rng(3);
    return aroundBars(bars, 20, 9, (_i, p, b) => Math.exp(bell(r) * 1.5) * (1 + 5 * Math.exp(-(((p - (b.high + b.low) / 2) / 90) ** 2))) * ((b.volume ?? 100) / 100));
}

/** The viridis ramp, fading in from nothing over its first third: small values stay faint. */
const FADING_VIRIDIS: HeatmapColorStop[] = [
    { at: 0, color: 'rgba(68,1,84,0)' },
    { at: 0.33, color: '#482878' },
    { at: 0.45, color: '#3e4989' },
    { at: 0.57, color: '#31688e' },
    { at: 0.69, color: '#26828e' },
    { at: 0.8, color: '#35b779' },
    { at: 0.9, color: '#b5de2b' },
    { at: 1, color: '#fde725' },
];

const CASES: Record<string, GalleryCase> = {
    'tiles-threshold': {
        title: 'Tiles · resting orders over a threshold',
        bars: () => BTC(),
        show: 210,
        pad: 6,
        heatmap: fixed({ rows: { step: 10 } }, book(), { mark: 'tiles', colorbar: { title: 'Size' }, scale: { palette: 'viridis', transform: 'sqrt', robust: [0.62, 0.995], below: 'hide' } }),
    },
    'tiles-light': {
        title: 'Tiles · every cell colored, light theme',
        theme: 'light',
        bars: () => BTC(),
        show: 150,
        pad: 4,
        heatmap: fixed({ rows: { step: 10 } }, book(1, 60, 10, 9), { mark: 'tiles', colorbar: true, opacity: 0.9, scale: { palette: 'magma', reverse: true, transform: 'sqrt', robust: [0.02, 0.99] } }),
    },
    'beads-two-tone': {
        title: 'Beads · two ramps split at the last price',
        bars: () => BTC(420, 46),
        show: 130,
        pad: 6,
        heatmap: fixed({ rows: { step: 10 } }, book(), {
            mark: 'beads',
            colorbar: true,
            scale: { palette: 'fire', transform: 'sqrt', robust: [0.5, 0.995], below: 'hide', split: { at: 'last', below: 'ice' } },
        }),
    },
    dots: {
        title: 'Dots · size and color follow the value',
        bars: () => BTC(),
        show: 64,
        pad: 3,
        heatmap: fixed({ rows: { step: 20 } }, clusters, { mark: 'dots', colorbar: { title: 'Size' }, scale: { palette: 'plasma', transform: 'sqrt', robust: [0.35, 0.985], below: 'hide' } }),
    },
    'dots-signed': {
        title: 'Dots · signed values on a diverging ramp',
        bars: () => walk(260, 60_000, 30, 23),
        show: 46,
        pad: 2,
        heatmap: fixed(
            { rows: { step: 20 } },
            (bars) => {
                const r = rng(41);
                return aroundBars(bars, 20, 1, (_i, _p, b) => (bell(r) + Math.sign(b.close - b.open) * 0.45) * (b.volume ?? 100));
            },
            { mark: 'dots', colorbar: { title: 'Delta' }, scale: { palette: 'redgreen', mid: 0, robust: [0, 0.98] } },
        ),
    },
    ellipses: {
        title: 'Ellipses · resting orders as soft volumes that fade in from nothing',
        bars: () => BTC(),
        show: 100,
        pad: 4,
        heatmap: fixed({ rows: { step: 20 } }, clusters, { mark: 'ellipses', colorbar: { title: 'Size' }, scale: { palette: FADING_VIRIDIS, transform: 'sqrt', robust: [0.3, 0.985], below: 'hide' } }),
    },
    'ellipses-dense': {
        title: 'Ellipses · zoomed out, cells taller than wide',
        bars: () => BTC(),
        show: 330,
        pad: 6,
        heatmap: fixed({ rows: { step: 20 } }, clusters, { mark: 'ellipses', scale: { palette: FADING_VIRIDIS, transform: 'sqrt', robust: [0.3, 0.985], below: 'hide' } }),
    },
    'ellipses-levels': {
        title: 'Ellipses · orders that rest at a price until the market takes them',
        bars: () => walk(2400, 60_000, 22, 17, MIN, -0.25),
        show: 90,
        pad: 4,
        heatmap: fixed({ rows: { step: 10 } }, (bars) => levelColumns(bars, { step: 10, perBar: 6, reach: 30, seed: 7 }), {
            mark: 'ellipses',
            colorbar: { title: 'Size' },
            scale: { palette: FADING_VIRIDIS, transform: 'sqrt', robust: [0.05, 0.997] },
        }),
    },
    'ellipses-levels-building': {
        title: 'Ellipses · levels, some of them added to as they rest: their ellipses grow taller',
        bars: () => walk(2400, 60_000, 22, 17, MIN, -0.25),
        show: 110,
        pad: 4,
        heatmap: fixed({ rows: { step: 20 } }, (bars) => levelColumns(bars, { step: 20, perBar: 3, reach: 14, seed: 29, build: 0.05, jitter: 0.12 }), {
            mark: 'ellipses',
            colorbar: { title: 'Size' },
            // (A top bound under the largest sizes: an order that builds ends as tall as its row.)
            scale: { palette: FADING_VIRIDIS, transform: 'sqrt', max: 30, robust: [0.05, 1] },
        }),
    },
    'ellipses-levels-far': {
        title: 'Ellipses · the same orders from far: one ellipse per column still, each as tall as its value',
        bars: () => walk(2400, 60_000, 22, 17, MIN, -0.25),
        show: 1300,
        pad: 30,
        heatmap: fixed({ rows: { step: 25 } }, (bars) => levelColumns(bars, { step: 25, perBar: 6, reach: 30, seed: 7 }), {
            mark: 'ellipses',
            scale: { palette: FADING_VIRIDIS, transform: 'sqrt', robust: [0.05, 0.997] },
        }),
    },
    'ellipses-two-tone': {
        title: 'Ellipses · wide cells, two ramps split at the last price',
        bars: () => BTC(420, 46),
        show: 40,
        pad: 3,
        heatmap: fixed({ rows: { step: 10 } }, book(), {
            mark: 'ellipses',
            colorbar: true,
            scale: { palette: 'fire', transform: 'sqrt', robust: [0.3, 0.995], below: 'hide', split: { at: 'last', below: 'ice' } },
        }),
    },
    'classes-labels': {
        title: 'Tiles · 6 color classes, gaps, values in cells',
        bars: () => walk(260, 60_000, 30, 23),
        show: 26,
        pad: 1,
        heatmap: fixed(
            { rows: { step: 25 } },
            (bars) => {
                const r = rng(8);
                return aroundBars(bars, 25, 2, (_i, p, b) => Math.round(Math.max(0, (b.volume ?? 100) * (0.25 + r()) * Math.exp(-(((p - (b.open + b.close) / 2) / 60) ** 2)))));
            },
            { mark: 'tiles', gap: 1, labels: true, colorbar: { title: 'Volume' }, format: (v) => String(Math.round(v)), scale: { palette: 'ice', steps: 6, min: 0, robust: [0, 0.97] } },
        ),
    },
    'surface-gex': {
        title: 'Surface · signed exposure, zero contour, peak and trough lines',
        theme: 'light',
        timeframe: '3',
        bars: () => walk(130, 4236, 2.1, 21, 3 * MIN, 0.62),
        show: 130,
        pad: 3,
        heatmap: {
            grid: { rows: { step: 1 } },
            view: {
                backend,
                mark: 'surface',
                scale: { palette: 'redblue', mid: 0, max: 1500 },
                contours: { levels: [0], color: '#1f2937', width: 1.2 },
                colorbar: { title: 'Gamma', position: 'top-left' },
            },
            source: (ctx) => {
                const fill = (): void => {
                    const bars = ctx.bars();
                    if (ctx.grid.size > 0 || bars.length < 2) return;
                    ctx.grid.set(field(bars, 4195, 4350, 1, gamma));
                    // The price of the deepest and of the highest exposure at each bar.
                    const trough: Array<{ time: number; value: number }> = [];
                    const peak: Array<{ time: number; value: number }> = [];
                    bars.forEach((b, i) => {
                        let lo = Infinity;
                        let hi = -Infinity;
                        let loP = 0;
                        let hiP = 0;
                        for (let p = 4200; p <= 4348; p += 0.1) {
                            const g = gamma(i / (bars.length - 1), p);
                            if (g < lo) [lo, loP] = [g, p];
                            if (g > hi) [hi, hiP] = [g, p];
                        }
                        trough.push({ time: b.time, value: loP });
                        peak.push({ time: b.time, value: hiP });
                    });
                    ctx.emit({ series: [line('gallery.gex', 'Gamma trough', '#eab308', trough), line('gallery.gex', 'Gamma peak', '#22c55e', peak)] });
                };
                fill();
                return { onBars: fill };
            },
        },
    },
    'surface-contours': {
        title: 'Surface · a contour line every 10',
        bars: () => walk(300, 4236, 2.1, 77, MIN, 0.1),
        show: 300,
        pad: 3,
        heatmap: fixed(
            { rows: { step: 1 } },
            (bars) =>
                field(bars, 4150, 4330, 1, (tau, p) => {
                    const a = 34 * Math.exp(-(((p - (4200 + 60 * tau)) / 26) ** 2) - ((tau - 0.3) / 0.28) ** 2);
                    const b = 46 * Math.exp(-(((p - (4290 - 50 * tau)) / 30) ** 2) - ((tau - 0.72) / 0.3) ** 2);
                    return 18 + a + b + 7 * Math.sin(tau * 9 + p / 21);
                }),
            { mark: 'surface', scale: { palette: 'turbo', min: 10, max: 70 }, contours: { step: 10, color: 'rgba(255,255,255,0.75)' }, colorbar: { title: 'Level' } },
        ),
    },
    'bands-strikes': {
        title: 'Bands · irregular rows blended, columns distinct',
        bars: () => walk(300, 4236, 2.1, 77, MIN, 0.1),
        show: 300,
        pad: 3,
        heatmap: {
            grid: { rows: { edges: [4140, 4165, 4185, 4200, 4210, 4220, 4228, 4236, 4244, 4252, 4262, 4275, 4290, 4310, 4335, 4365] } },
            view: { backend, mark: 'smooth', scale: { palette: 'redgreen', mid: 0, robust: [0, 0.99] }, colorbar: { title: 'Exposure', position: 'bottom-right' } },
            source: (ctx) => {
                const bars = ctx.bars();
                const strikes = [4152, 4175, 4192, 4205, 4215, 4224, 4232, 4240, 4248, 4257, 4268, 4282, 4300, 4322, 4350];
                const columns: HeatmapColumn[] = [];
                for (let i = 0, j = 0; i < bars.length; i += 10, j += 1) {
                    const spot = bars[i]!.close;
                    columns.push({ time: bars[i]!.time, values: strikes.map((s, k) => 1000 * Math.exp(-(((s - spot) / 60) ** 2)) * Math.sin(k * 0.9 + j * 0.21) + (k % 5 === 2 ? 500 * Math.cos(j * 0.12 + k) : 0)) });
                }
                ctx.grid.set(columns);
            },
        },
    },
    liquidations: {
        title: 'Tiles · levels that last until price trades through them, with a profile',
        // Wide swings: these levels sit 1% to 10% away from the price that opened them.
        bars: () => walk(520, 60_000, 150, 17),
        show: 300,
        pad: 34,
        heatmap: fixed({ rows: { step: 25 } }, (bars) => liquidationColumns(bars, 25), {
            mark: 'tiles',
            extendLast: true,
            profile: { width: 0.1 },
            colorbar: { title: 'Est. liquidations', position: 'top-left' },
            scale: { palette: 'magma', transform: 'sqrt', robust: [0.55, 0.995], below: 'hide' },
        }),
    },
    'log-tail': {
        title: 'Tiles · heavy-tailed values on a log curve',
        bars: () => BTC(),
        show: 180,
        pad: 4,
        heatmap: fixed(
            { rows: { step: 10 } },
            (bars) => {
                // Values spread over four orders of magnitude: a ridge that follows the price
                // and waves across it. On a linear curve only the ridge's crest would show.
                const r = rng(99);
                return aroundBars(bars, 10, 55, (i, p, b) => Math.exp(4.5 * Math.exp(-(((p - b.close) / 170) ** 2)) + 2.2 * Math.sin(i / 17 + p / 130) + bell(r) * 0.35));
            },
            { mark: 'tiles', colorbar: { title: 'Log curve' }, scale: { palette: 'inferno', transform: 'log', robust: [0.02, 0.998] } },
        ),
    },
    'sub-bar': {
        title: 'Tiles · six columns inside every bar',
        bars: () => BTC(),
        show: 14,
        pad: 1,
        heatmap: fixed({ rows: { step: 5 }, columnMs: 10_000 }, book(6, 14, 5, 12), { mark: 'tiles', gap: [1, 0], scale: { palette: 'plasma', robust: [0.02, 0.97] } }),
    },
    'zoomed-out': {
        title: 'Tiles · 2,000 bars on screen, thin walls kept',
        bars: () => BTC(6000, 31),
        show: 6000,
        pad: 10,
        heatmap: fixed({ rows: { step: 10 } }, (bars) => bookColumns(bars, { step: 10, depth: 150, walls: 260, seed: 4 }), {
            mark: 'tiles',
            scale: { palette: 'viridis', transform: 'sqrt', robust: [0.9, 0.9995], below: 'hide' },
        }),
    },
    unrecorded: {
        title: 'Tiles · zoomed out over a stretch nobody recorded',
        bars: () => BTC(6000, 31),
        show: 6000,
        pad: 10,
        // Two stretches of columns are missing, and every column ends with its bar (one
        // without an `end` would last until the next column, across the stretch). The
        // stretches show nothing at any zoom, also where several columns share a pixel.
        // Each starts after an even-numbered column of those kept, so that pooled in pairs
        // the columns on its two sides share a pair: the case a stretch is painted over in.
        heatmap: fixed(
            { rows: { step: 10 } },
            (bars) => {
                const tf = bars[1]!.time - bars[0]!.time;
                return bookColumns(bars, { step: 10, depth: 150, walls: 260, seed: 4 })
                    .filter((_column, i) => !(i >= 4201 && i < 4700) && !(i >= 5300 && i < 5450))
                    .map((column) => ({ ...column, end: column.time + tf }));
            },
            { mark: 'tiles', scale: { palette: 'viridis', transform: 'sqrt', robust: [0.9, 0.9995], below: 'hide' } },
        ),
    },
    'own-pane': {
        title: 'Own pane · rows that are not prices (distance from the mean, by lookback)',
        bars: () => BTC(),
        show: 240,
        pad: 4,
        heatmap: {
            pane: 'new',
            grid: { rows: { step: 5, origin: 2.5 } },
            view: { backend, mark: 'tiles', scale: { palette: 'coolwarm', mid: 0, max: 2.5 }, colorbar: { title: 'z-score' } },
            source: (ctx) => {
                const bars = ctx.bars();
                const lookbacks = Array.from({ length: 24 }, (_, k) => 5 * (k + 1));
                ctx.grid.set(
                    bars.map((b, i) => ({
                        time: b.time,
                        from: 5,
                        values: lookbacks.map((n) => {
                            if (i < n) return NaN;
                            let sum = 0;
                            let sq = 0;
                            for (let k = i - n + 1; k <= i; k += 1) {
                                sum += bars[k]!.close;
                                sq += bars[k]!.close ** 2;
                            }
                            const mean = sum / n;
                            const sd = Math.sqrt(Math.max(1e-9, sq / n - mean * mean));
                            return (b.close - mean) / sd;
                        }),
                    })),
                );
                // The rows are lookbacks from 5 to 120, not prices: two unpainted lines give the pane that scale.
                const edge = (title: string, value: number): SeriesSpec =>
                    line('gallery.own', title, 'rgba(0,0,0,0)', bars.map((b) => ({ time: b.time, value })), { display: { pane: false, legend: false, dataWindow: false } });
                ctx.emit({ series: [edge('Shortest lookback', 2.5), edge('Longest lookback', 122.5)] });
            },
        },
    },
    'front-translucent': {
        title: 'In front of the candles, translucent, the color bar and the readout over it',
        bars: () => BTC(),
        show: 110,
        pad: 3,
        pointer: [0.4, 0.55],
        heatmap: fixed({ rows: { step: 10 } }, book(1, 60, 10, 14), { mark: 'tiles', opacity: 0.55, colorbar: { title: 'Size' }, scale: { palette: 'turbo', transform: 'sqrt', robust: [0.35, 0.995], below: 'hide' } }, { placement: 'front' }),
    },
    magnifier: {
        title: 'Pointer · a magnified card of the cells around it',
        bars: () => BTC(),
        show: 150,
        pad: 6,
        pointer: [0.55, 0.62],
        heatmap: fixed({ rows: { step: 10 } }, book(), { mark: 'tiles', hover: 'magnifier', scale: { palette: 'viridis', transform: 'sqrt', robust: [0.5, 0.995], below: 'hide' } }),
    },
    readout: {
        title: 'Pointer · a readout of the cell under it',
        bars: () => BTC(),
        show: 70,
        pad: 3,
        pointer: [0.52, 0.4],
        heatmap: fixed({ rows: { step: 20 } }, clusters, { mark: 'dots', hover: 'readout', scale: { palette: 'plasma', transform: 'sqrt', robust: [0.35, 0.985], below: 'hide' } }),
    },

    // Loads for the benchmark: 20,000 columns of 400 rows, every cell holding a value.
    none: { title: 'Candles only (the baseline)', bars: () => BTC(20_000, 31), show: 300, heatmap: null, stress: true },
    ...Object.fromEntries(
        (['tiles', 'beads', 'dots', 'ellipses', 'smooth', 'surface'] as const).map((mark) => [
            `stress-${mark}`,
            {
                title: `Load · ${mark}`,
                bars: () => BTC(20_000, 31),
                show: 300,
                stress: true,
                heatmap: fixed({ rows: { step: 5 } }, (bars) => bookColumns(bars, { step: 5, depth: 200, walls: 600, seed: 4 }), { mark, scale: { palette: 'viridis', transform: 'sqrt', robust: [0.2, 0.995] } }),
            } satisfies GalleryCase,
        ]),
    ),
    'stress-contours': {
        title: 'Load · surface with contour lines',
        bars: () => BTC(20_000, 31),
        show: 300,
        stress: true,
        heatmap: fixed({ rows: { step: 5 } }, (bars) => bookColumns(bars, { step: 5, depth: 200, walls: 600, seed: 4 }), {
            mark: 'surface',
            scale: { palette: 'viridis', transform: 'sqrt', robust: [0.2, 0.995] },
            contours: { step: 2, color: 'rgba(255,255,255,0.6)' },
        }),
    },
};

// ── the page ────────────────────────────────────────────────────────────────────────────

const id = params.get('case');
const host = document.getElementById('chart')!;

function listCases(): void {
    document.body.classList.add('index');
    host.innerHTML = '';
    const list = document.createElement('ul');
    for (const [key, c] of Object.entries(CASES)) {
        if (c.stress) continue;
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = `?case=${key}`;
        link.textContent = c.title;
        item.append(link);
        list.append(item);
    }
    host.append(list);
}

interface BenchResult {
    frames: number;
    fps: number;
    frameMsP50: number;
    frameMsP95: number;
    frameMsMax: number;
    /** Main-thread time inside the heatmap's layer, per frame. */
    layerMsAvg: number;
    layerMsP95: number;
    layerCalls: number;
}

function quantile(sorted: number[], q: number): number {
    return sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
}

async function show(key: string, c: GalleryCase): Promise<void> {
    if (c.theme === 'light') document.body.classList.add('light');
    const type = `gallery.${key}`;
    if (c.heatmap) defineHeatmap({ type, title: c.title, ...c.heatmap });
    const bars = c.bars();
    const tf = bars[1]!.time - bars[0]!.time;
    const chart = new Vela(host, { data: bars, symbol: 'DEMO', timeframe: c.timeframe ?? '1', theme: c.theme ?? 'dark', volume: false, live: false, animations: false, height: '100%', drawings: false });
    await chart.ready();
    if (c.heatmap) chart.addNativeIndicator(type);
    const last = bars[bars.length - 1]!.time;
    const view = (shown: number, back = 0): void => void chart.setVisibleRange({ from: last - (shown + back) * tf, to: last + ((c.pad ?? 0) - back) * tf });
    view(c.show);

    // The time the heatmap's layer takes on the main thread, for the benchmark.
    const layerMs: number[] = [];
    let waitForGpu = false;
    let painter = '';
    const onePixel = new Uint8Array(4);
    const render = HeatmapLayer.prototype.render;
    HeatmapLayer.prototype.render = function (args) {
        const t0 = performance.now();
        render.call(this, args);
        painter = this.shown?.painter ?? painter;
        // Reading a pixel back returns only once the GPU has finished the heatmap's pass.
        if (waitForGpu) gpuHeatmapContext()?.readPixels(0, 0, 1, 1, WebGL2RenderingContext.RGBA, WebGL2RenderingContext.UNSIGNED_BYTE, onePixel);
        layerMs.push(performance.now() - t0);
    };

    /** Pan and zoom the chart on every frame, and time the frames. */
    const bench = (options: { frames?: number; shown?: number; waitForGpu?: boolean; live?: boolean } = {}): Promise<BenchResult> =>
        new Promise((resolve) => {
            waitForGpu = options.waitForGpu === true;
            const frames = options.frames ?? 300;
            const shown = options.shown ?? c.show;
            const stamps: number[] = [];
            layerMs.length = 0;
            let i = 0;
            const tick = (now: number): void => {
                stamps.push(now);
                if (i >= frames) {
                    const gaps = stamps.slice(1).map((t, k) => t - stamps[k]!).sort((a, b) => a - b);
                    const layer = layerMs.slice().sort((a, b) => a - b);
                    const total = stamps[stamps.length - 1]! - stamps[0]!;
                    resolve({
                        frames,
                        fps: Number(((frames * 1000) / total).toFixed(1)),
                        frameMsP50: Number(quantile(gaps, 0.5).toFixed(2)),
                        frameMsP95: Number(quantile(gaps, 0.95).toFixed(2)),
                        frameMsMax: Number((gaps[gaps.length - 1] ?? 0).toFixed(2)),
                        layerMsAvg: Number((layer.reduce((a, b) => a + b, 0) / Math.max(1, layer.length)).toFixed(3)),
                        layerMsP95: Number(quantile(layer, 0.95).toFixed(3)),
                        layerCalls: layer.length,
                    });
                    return;
                }
                if (options.live && live) {
                    // A live feed: the chart stands still and the newest column changes every frame.
                    const values = Float32Array.from(live.newest.values as ArrayLike<number>, (v) => v * (0.8 + 0.4 * Math.random()));
                    live.grid.add({ ...live.newest, values });
                    i += 1;
                    requestAnimationFrame(tick);
                    return;
                }
                // A pan back and forth over several screens, with a slow zoom in and out on top.
                const phase = i / frames;
                const zoom = 1 + 0.5 * Math.sin(phase * Math.PI * 4);
                const back = (0.5 - 0.5 * Math.cos(phase * Math.PI * 2)) * shown * 4;
                view(Math.max(20, shown * zoom), back);
                i += 1;
                requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        });

    Object.assign(window, { heatGallery: { chart, case: key, title: c.title, pointer: c.pointer ?? null, bench, painter: () => painter, softwareGl: gpuHeatmapIsSoftware } });
}

const chosen = id ? CASES[id] : undefined;
if (id && chosen) void show(id, chosen);
else listCases();

Object.assign(window, { heatGalleryCases: Object.entries(CASES).map(([key, c]) => ({ id: key, title: c.title, stress: c.stress === true, pointer: c.pointer ?? null })) });
