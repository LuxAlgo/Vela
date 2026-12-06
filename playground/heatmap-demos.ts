// Three heatmaps written against the plugin entry alone (`defineHeatmap`), one per kind of
// data the API is meant to cover:
//
//  - `demo.liquidations` — a liquidation-level map ESTIMATED from the chart's own bars: one
//    column per bar, rows that persist until price trades through them. No extra data source.
//  - `demo.depth` — a live order book from a public REST endpoint: sparse price/size pairs,
//    columns finer than the chart's bars, two color ramps split at the last price.
//  - `demo.exposure` — SYNTHETIC signed values on irregular rows (strikes), columns coarser
//    than the bars, a diverging ramp and blended rows.
//
// They are demos of the API's shapes, not market tools: the first is a model with made-up
// leverage shares, the third is made-up data.
import { HEATMAP_PALETTES, defineHeatmap, type HeatmapColumn, type HeatmapMark, type HeatmapPaletteName, type HeatmapView, type InputSchema, type InputValue, type OHLCV } from '../src/plugin';

type Inputs = Readonly<Record<string, InputValue>>;

const forcedBackend = new URLSearchParams(location.search).get('backend');
const backend: HeatmapView['backend'] = forcedBackend === 'canvas2d' || forcedBackend === 'webgl2' ? forcedBackend : 'auto';

/** The inputs every demo shares: how the cells look. */
function lookInputs(defaults: { palette: string; mark: HeatmapMark; hover: string }): InputSchema[] {
    return [
        { key: 'mark', title: 'Cells', type: 'string', defval: defaults.mark, options: ['tiles', 'beads', 'ellipses', 'smooth'], group: 'Look' },
        { key: 'palette', title: 'Colors', type: 'string', defval: defaults.palette, options: [...HEATMAP_PALETTES], group: 'Look' },
        { key: 'opacity', title: 'Opacity', type: 'float', defval: 1, min: 0.1, max: 1, step: 0.05, group: 'Look' },
        { key: 'gap', title: 'Cell gap (px)', type: 'int', defval: 0, min: 0, max: 4, step: 1, group: 'Look' },
        { key: 'labels', title: 'Values in cells', type: 'bool', defval: false, group: 'Extras' },
        { key: 'profile', title: 'Profile of the newest column', type: 'bool', defval: false, group: 'Extras' },
        { key: 'colorbar', title: 'Color bar', type: 'bool', defval: true, group: 'Extras' },
        { key: 'hover', title: 'Pointer', type: 'string', defval: defaults.hover, options: ['readout', 'magnifier', 'none'], group: 'Extras' },
    ];
}

function look(inputs: Inputs): HeatmapView {
    return {
        backend,
        mark: inputs.mark as HeatmapMark,
        opacity: inputs.opacity as number,
        gap: inputs.gap as number,
        labels: inputs.labels === true,
        profile: inputs.profile === true,
        colorbar: inputs.colorbar === true,
        hover: inputs.hover as HeatmapView['hover'],
    };
}

/** A round number near `x`: 1, 2, 2.5 or 5 times a power of ten. */
export function niceStep(x: number): number {
    const p = 10 ** Math.floor(Math.log10(x));
    const m = x / p;
    return (m < 1.5 ? 1 : m < 2.25 ? 2 : m < 3.75 ? 2.5 : m < 7.5 ? 5 : 10) * p;
}

// ── 1. estimated liquidation levels ─────────────────────────────────────────────────────

/** Assumed leverage tiers and the share of each bar's volume opened at them. */
const LEVERAGE: ReadonlyArray<readonly [leverage: number, share: number]> = [
    [100, 0.15],
    [50, 0.3],
    [25, 0.35],
    [10, 0.2],
];

/**
 * One column per bar. Each bar opens positions at its typical price; their liquidation
 * prices sit `1 / leverage` away on both sides. A level stays until a later bar trades
 * through it, and fades slowly as positions close on their own.
 */
export function liquidationColumns(bars: readonly OHLCV[], step: number): HeatmapColumn[] {
    const alive = new Map<number, number>();
    const out: HeatmapColumn[] = [];
    for (const bar of bars) {
        const lo = Math.floor(bar.low / step);
        const hi = Math.floor(bar.high / step);
        if (hi - lo < alive.size) for (let r = lo; r <= hi; r += 1) alive.delete(r);
        else for (const r of [...alive.keys()]) if (r >= lo && r <= hi) alive.delete(r);
        const entry = (bar.high + bar.low + bar.close) / 3;
        const volume = (bar.volume ?? 0) * entry;
        for (const [leverage, share] of LEVERAGE) {
            for (const side of [-1, 1]) {
                const row = Math.floor((entry * (1 + side / leverage)) / step);
                alive.set(row, (alive.get(row) ?? 0) + volume * share);
            }
        }
        let min = Infinity;
        let max = -Infinity;
        let peak = 0;
        for (const [row, amount] of alive) {
            if (row < min) min = row;
            if (row > max) max = row;
            if (amount > peak) peak = amount;
        }
        const values = new Float32Array(max - min + 1).fill(NaN);
        for (const [row, amount] of alive) {
            const faded = amount * 0.997;
            if (faded < peak * 1e-4) alive.delete(row);
            else {
                alive.set(row, faded);
                values[row - min] = faded;
            }
        }
        out.push({ time: bar.time, from: (min + 0.5) * step, values });
    }
    return out;
}

export function registerLiquidationsDemo(): void {
    defineHeatmap({
        type: 'demo.liquidations',
        title: 'Liquidation levels (estimated)',
        shortTitle: 'Liq. levels',
        inputs: [
            { key: 'rowPct', title: 'Row size (% of price)', type: 'float', defval: 0.05, min: 0.01, max: 1, step: 0.01, group: 'Data' },
            { key: 'threshold', title: 'Hide below (quantile)', type: 'float', defval: 0.6, min: 0, max: 0.98, step: 0.02, group: 'Data' },
            ...lookInputs({ palette: 'viridis', mark: 'tiles', hover: 'magnifier' }),
        ],
        view: (inputs) => ({
            ...look(inputs),
            extendLast: true, // the levels of the newest bar are still waiting: run them to the edge
            scale: {
                palette: inputs.palette as HeatmapPaletteName,
                transform: 'sqrt',
                robust: [inputs.threshold as number, 0.995],
                below: 'hide',
            },
            colorbar: inputs.colorbar === true ? { title: 'Est. liquidations' } : false,
        }),
        source: (ctx) => {
            let count = -1;
            let head = NaN;
            let step = 0;
            const run = (): void => {
                const bars = ctx.bars();
                if (bars.length === 0) return;
                const wanted = niceStep((bars[bars.length - 1]!.close * (ctx.inputs.rowPct as number)) / 100);
                const columns = liquidationColumns(bars, wanted);
                // A tick changes the newest column only: write that one, and the layer
                // re-reads one column. A history change replaces the lot.
                if (wanted === step && bars.length === count && bars[0]!.time === head) {
                    ctx.grid.add(columns[columns.length - 1]!);
                } else if (wanted === step && bars.length === count + 1 && bars[0]!.time === head) {
                    ctx.grid.add(columns.slice(-2));
                } else {
                    step = wanted;
                    ctx.grid.setRows({ step });
                    ctx.grid.set(columns);
                }
                count = bars.length;
                head = bars[0]!.time;
            };
            run();
            return {
                onBars: run,
                onInputs: () => {
                    count = -1;
                    run();
                },
            };
        },
    });
}

// ── 2. live order book ──────────────────────────────────────────────────────────────────

const DEPTH_POLL_MS = 5000;

interface DepthSnapshot {
    bids: Array<[string, string]>;
    asks: Array<[string, string]>;
}

export function registerDepthDemo(): void {
    defineHeatmap({
        type: 'demo.depth',
        title: 'Order book depth (live)',
        shortTitle: 'Depth',
        inputs: [
            { key: 'threshold', title: 'Hide below (quantile)', type: 'float', defval: 0.5, min: 0, max: 0.98, step: 0.02, group: 'Data' },
            { key: 'twoTone', title: 'Bids and asks in two colors', type: 'bool', defval: true, group: 'Look' },
            ...lookInputs({ palette: 'fire', mark: 'beads', hover: 'readout' }),
        ],
        grid: { bucket: 'sum', maxColumns: 2000, columnMs: DEPTH_POLL_MS },
        view: (inputs) => ({
            ...look(inputs),
            scale: {
                palette: inputs.palette as HeatmapPaletteName,
                transform: 'sqrt',
                robust: [inputs.threshold as number, 0.995],
                below: 'hide',
                ...(inputs.twoTone === true ? { split: { at: 'last' as const, below: 'ice' as const } } : {}),
            },
        }),
        source: (ctx) => {
            // The demo reads one venue's public book; the chart's own provider is not involved.
            const symbol = (ctx.symbol.split(':').pop() ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase();
            let timer: ReturnType<typeof setInterval> | null = null;
            let stopped = false;
            let rowsSet = false;
            const poll = async (): Promise<void> => {
                try {
                    const res = await fetch(`https://api.binance.com/api/v3/depth?symbol=${symbol}&limit=5000`);
                    if (!res.ok) throw new Error(String(res.status));
                    const book = (await res.json()) as DepthSnapshot;
                    if (stopped || !book.bids?.length || !book.asks?.length) return;
                    if (!rowsSet) {
                        rowsSet = true;
                        ctx.grid.setRows({ step: niceStep(Number(book.bids[0]![0]) * 0.00002) });
                    }
                    const levels = new Float64Array((book.bids.length + book.asks.length) * 2);
                    let i = 0;
                    for (const side of [book.bids, book.asks]) {
                        for (const [price, size] of side) {
                            levels[i++] = Number(price);
                            levels[i++] = Number(size);
                        }
                    }
                    ctx.grid.add({ time: Math.floor(Date.now() / DEPTH_POLL_MS) * DEPTH_POLL_MS, levels });
                    ctx.setStatus('live');
                } catch (err) {
                    console.warn('[heatmap demo] order book request failed', err);
                    ctx.setStatus('idle');
                }
            };
            const start = (): void => {
                if (!ctx.live || timer !== null) return;
                ctx.setStatus('loading');
                void poll();
                timer = setInterval(() => void poll(), DEPTH_POLL_MS);
            };
            const pause = (): void => {
                if (timer !== null) clearInterval(timer);
                timer = null;
            };
            start();
            return {
                suspend: pause,
                resume: start,
                stop: () => {
                    stopped = true;
                    pause();
                },
            };
        },
    });
}

// ── 3. synthetic signed exposure on irregular rows ──────────────────────────────────────

/** Strikes around a price: close together near it, wider apart far from it. */
function strikesAround(price: number): number[] {
    const unit = niceStep(price * 0.005);
    const center = Math.round(price / unit) * unit;
    const offsets: number[] = [];
    for (let k = -12; k <= 12; k += 1) offsets.push(k);
    for (let k = 16; k <= 40; k += 4) offsets.push(k, -k);
    return offsets.sort((a, b) => a - b).map((k) => center + k * unit);
}

export function registerExposureDemo(): void {
    defineHeatmap({
        type: 'demo.exposure',
        title: 'Signed exposure by strike (synthetic)',
        shortTitle: 'Exposure',
        inputs: [
            { key: 'every', title: 'One column per N bars', type: 'int', defval: 6, min: 1, max: 48, step: 1, group: 'Data' },
            { key: 'steps', title: 'Color classes (0 = continuous)', type: 'int', defval: 0, min: 0, max: 12, step: 1, group: 'Look' },
            ...lookInputs({ palette: 'redgreen', mark: 'smooth', hover: 'readout' }),
        ],
        view: (inputs) => ({
            ...look(inputs),
            scale: {
                palette: inputs.palette as HeatmapPaletteName,
                mid: 0,
                robust: [0, 0.99],
                ...((inputs.steps as number) >= 2 ? { steps: inputs.steps as number } : {}),
            },
            colorbar: inputs.colorbar === true ? { title: 'Exposure', position: 'bottom-right' } : false,
        }),
        source: (ctx) => {
            let key = '';
            const run = (): void => {
                const bars = ctx.bars();
                if (bars.length === 0) return;
                const every = Math.max(1, ctx.inputs.every as number);
                const next = `${bars[0]!.time}:${Math.floor(bars.length / every)}:${every}`;
                if (next === key) return;
                key = next;
                const strikes = strikesAround(bars[bars.length - 1]!.close);
                // Each strike's row runs half-way to its neighbours.
                const edges = [strikes[0]! - (strikes[1]! - strikes[0]!) / 2];
                for (let i = 0; i < strikes.length - 1; i += 1) edges.push((strikes[i]! + strikes[i + 1]!) / 2);
                edges.push(strikes[strikes.length - 1]! + (strikes[strikes.length - 1]! - strikes[strikes.length - 2]!) / 2);
                ctx.grid.setRows({ edges });
                const columns: HeatmapColumn[] = [];
                for (let i = 0, j = 0; i < bars.length; i += every, j += 1) {
                    const spot = bars[i]!.close;
                    const width = spot * 0.035;
                    columns.push({
                        time: bars[i]!.time,
                        values: strikes.map((s, k) => {
                            const near = Math.exp(-(((s - spot) / width) ** 2));
                            const wall = k % 7 === 3 ? 0.9 : 0;
                            return 1000 * (near * Math.sin(k * 0.9 + j * 0.11) * (s > spot ? 1 : -0.8) + wall * Math.cos(j * 0.05 + k));
                        }),
                    });
                }
                ctx.grid.set(columns);
            };
            run();
            return { onBars: run, onInputs: () => ((key = ''), run()) };
        },
    });
}

export function registerHeatmapDemos(): void {
    registerLiquidationsDemo();
    registerDepthDemo();
    registerExposureDemo();
}
