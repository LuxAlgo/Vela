// The heatmap playground: a single chart on live public data with the three demo heatmaps
// of `heatmap-demos.ts` in its indicator picker.
//
//   heatmap.html                    the estimated liquidation levels, on by default
//   heatmap.html?demo=depth         the live order book (give it a minute to fill)
//   heatmap.html?demo=exposure      the synthetic signed exposure on irregular rows
//   heatmap.html?demo=none          no heatmap: add them from the indicator picker
//   …&backend=canvas2d | webgl2     force one painter (default: the GPU one when available)
//   …&tf=1                          the chart's timeframe (default 15)
//
// `window.heatProbe` holds checks to run from the console:
//   heatProbe.parity()              the two painters, pixel against pixel
//   heatProbe.timing()              milliseconds per frame of each painter on a large grid
//   await heatProbe.contextLoss()   drop the GPU context and bring it back under a live heatmap
import { VelaWorkspace } from '../src/workspace';
import { BinanceProvider } from '../src/data/providers/binance';
import { HeatmapGrid, type HeatmapContours, type HeatmapMark, type HeatmapScale } from '../src/plugin';
import { HeatFramer } from '../src/heatmap/frame';
import { CanvasHeatPainter, type HeatImage, type HeatPainter } from '../src/heatmap/paint2d';
import { GlHeatPainter, gpuHeatmapAvailable, gpuHeatmapContext, gpuHeatmapMaxSide } from '../src/heatmap/paintGl';
import { resolveContours, resolveScale, type HeatLook } from '../src/heatmap/scale';
import { CoordinateSystem } from '../src/renderers/native/core/CoordinateSystem';
import { registerHeatmapDemos } from './heatmap-demos';

registerHeatmapDemos();

const params = new URLSearchParams(location.search);
const demo = params.get('demo') ?? 'liquidations';

const ws = new VelaWorkspace('#chart', {
    layout: false,
    symbol: 'BTCUSDT',
    timeframe: params.get('tf') ?? '15',
    live: true,
    theme: 'dark',
    autofocus: true,
    volume: false, // keep the pane for the cells
    providers: { binance: () => new BinanceProvider() },
});

void ws.chart.ready().then(() => {
    if (demo !== 'none') ws.chart.addNativeIndicator(`demo.${demo}`);
    console.log('[vela-dev] heatmap playground ready');
});

// ── probes ──────────────────────────────────────────────────────────────────────────────

const MINUTE = 60_000;

/** A grid of `cols` one-minute columns with `rows` rows of pseudo-random values, some empty. */
function syntheticGrid(cols: number, rows: number, signed: boolean): { grid: HeatmapGrid; times: number[] } {
    const grid = new HeatmapGrid({ rows: { step: 1, origin: 1000 } });
    const times = Array.from({ length: cols }, (_, i) => 1_700_000_040_000 + i * MINUTE);
    let seed = 12345;
    const rand = (): number => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
    };
    grid.set(
        times.map((time, c) => {
            const values = new Float32Array(rows);
            for (let r = 0; r < rows; r += 1) {
                const wave = Math.sin(c * 0.05 + r * 0.11) + Math.cos(r * 0.031 - c * 0.017);
                const v = (wave + rand() * 0.6) * 50;
                values[r] = rand() < 0.08 ? NaN : signed ? v : Math.abs(v);
            }
            return { time, from: 1000, values };
        }),
    );
    return { grid, times };
}

function viewOf(times: number[], width: number, height: number, dpr: number, barSpacing: number, rightOffset: number): CoordinateSystem {
    const coords = new CoordinateSystem();
    coords.setSize(width, height, dpr);
    coords.setBars(times);
    coords.setViewport({ barSpacing, rightOffset });
    return coords;
}

/** A painter's image, stretched over the pane as the layer does, as straight RGBA bytes. */
function pixels(image: HeatImage, w: number, h: number): Uint8ClampedArray {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingEnabled = image.smooth;
    ctx.drawImage(image.source, 0, 0, image.width, image.height, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
}

interface ParityCase {
    name: string;
    mark: HeatmapMark;
    scale: HeatmapScale;
    signed?: boolean;
    log?: boolean;
    barSpacing?: number;
    gap?: readonly [number, number];
    split?: number;
    /** The chart's size in CSS pixels (default 900 by 520). */
    size?: readonly [number, number];
    /** Device pixels per CSS pixel (default 1.5). */
    dpr?: number;
    /** The price range on screen (default 1010 to 1210: 200 rows). */
    prices?: readonly [number, number];
    contours?: HeatmapContours;
}

const PARITY_CASES: ParityCase[] = [
    { name: 'tiles, sequential', mark: 'tiles', scale: { palette: 'viridis' } },
    { name: 'tiles, threshold + square root', mark: 'tiles', scale: { palette: 'inferno', transform: 'sqrt', robust: [0.5, 0.99], below: 'hide' } },
    { name: 'tiles, log scale + log transform + gaps', mark: 'tiles', scale: { palette: 'turbo', transform: 'log' }, log: true, gap: [1, 1] },
    { name: 'tiles, 6 classes', mark: 'tiles', scale: { palette: 'plasma', steps: 6 } },
    { name: 'beads, two ramps split at a price', mark: 'beads', scale: { palette: 'fire', split: { at: 1100, below: 'ice' }, below: 'hide', robust: [0.3, 0.99] }, split: 1100, barSpacing: 14 },
    { name: 'smooth, diverging', mark: 'smooth', scale: { palette: 'redgreen', mid: 0 }, signed: true },
    { name: 'tiles, zoomed out (pooled columns)', mark: 'tiles', scale: { palette: 'magma', transform: { pow: 0.7 } }, barSpacing: 0.5 },
    { name: 'dots', mark: 'dots', scale: { palette: 'plasma', transform: 'sqrt' }, barSpacing: 14, prices: [1010, 1050] },
    { name: 'dots, small cells + threshold', mark: 'dots', scale: { palette: 'viridis', robust: [0.4, 0.99], below: 'hide' }, barSpacing: 5 },
    { name: 'ellipses, cells wider than tall', mark: 'ellipses', scale: { palette: 'viridis', transform: 'sqrt' }, barSpacing: 26, prices: [1010, 1080] },
    { name: 'ellipses, cells taller than wide + threshold, two ramps', mark: 'ellipses', scale: { palette: 'fire', split: { at: 1030, below: 'ice' }, below: 'hide', robust: [0.3, 0.99] }, split: 1030, barSpacing: 6, prices: [1010, 1050] },
    { name: 'ellipses, small cells + contour levels', mark: 'ellipses', scale: { palette: 'plasma' }, barSpacing: 5, contours: { levels: [40, 80] } },
    { name: 'ellipses, columns under two pixels wide', mark: 'ellipses', scale: { palette: 'viridis', transform: 'sqrt' }, barSpacing: 1.3, prices: [1010, 1060] },
    { name: 'surface, small pane', mark: 'surface', scale: { palette: 'viridis', transform: 'sqrt' }, barSpacing: 18, prices: [1010, 1060], dpr: 1, size: [560, 440] },
    { name: 'surface on a large pane (the canvas painter coarsens it)', mark: 'surface', scale: { palette: 'viridis', transform: 'sqrt' }, barSpacing: 18, prices: [1010, 1060], dpr: 2 },
    { name: 'surface, diverging + zero contour', mark: 'surface', scale: { palette: 'redblue', mid: 0 }, signed: true, barSpacing: 18, prices: [1010, 1060], contours: { levels: [0], color: '#000000' }, dpr: 1, size: [560, 440] },
    { name: 'surface, stepped contours 2 px', mark: 'surface', scale: { palette: 'turbo' }, barSpacing: 22, prices: [1010, 1045], contours: { step: 20, width: 2 }, dpr: 1, size: [560, 440] },
    { name: 'dots + contour levels', mark: 'dots', scale: { palette: 'plasma' }, barSpacing: 14, prices: [1010, 1050], contours: { levels: [40, 80] } },
    { name: 'beads + threshold, diverging', mark: 'beads', scale: { palette: 'coolwarm', mid: 0, robust: [0.3, 0.99], below: 'hide' }, signed: true, barSpacing: 9, prices: [1010, 1090], contours: { levels: [0] } },
    { name: 'surface, contours 3 px wide on a dense screen', mark: 'surface', scale: { palette: 'turbo' }, barSpacing: 22, prices: [1010, 1045], contours: { step: 20, width: 3 }, dpr: 2, size: [280, 220] },
    { name: 'tiles, bounds that hide + ten classes', mark: 'tiles', scale: { palette: 'viridis', min: 13, max: 87, below: 'hide', above: 'hide', steps: 10 } },
    { name: 'tiles + contour levels', mark: 'tiles', scale: { palette: 'cividis' }, barSpacing: 9, prices: [1010, 1090], contours: { levels: [30, 60, 90] } },
];

/** Paint each case with both painters and count the pixels that differ. */
function parity(): Array<Record<string, unknown>> {
    if (!gpuHeatmapAvailable()) return [{ error: 'no GPU painter on this device: nothing to compare' }];
    const out: Array<Record<string, unknown>> = [];
    for (const k of PARITY_CASES) {
        const { grid, times } = syntheticGrid(3000, 220, k.signed === true);
        const [paneW, paneH] = k.size ?? [900, 520];
        const coords = viewOf(times, paneW, paneH, k.dpr ?? 1.5, k.barSpacing ?? 7, 3);
        const scale = resolveScale(k.scale, grid.sample());
        const frame = new HeatFramer().compute({
            grid,
            coords,
            scale: { min: k.prices?.[0] ?? 1010, max: k.prices?.[1] ?? 1210, ...(k.log ? { log: true } : {}) },
            bounds: { top: 20, height: paneH - 40 },
            gap: k.gap ?? [0, 0],
            extendLast: false,
            maxSide: gpuHeatmapMaxSide(),
            splitPrice: k.split ?? null,
        })!;
        const look: HeatLook = { mark: k.mark, contours: resolveContours(k.contours, frame.dpr, '#ffffff') };
        const a = pixels(new CanvasHeatPainter().paint(frame, scale, look)!, frame.wPx, frame.hPx);
        const b = pixels(new GlHeatPainter().paint(frame, scale, look)!, frame.wPx, frame.hPx);
        let differing = 0;
        let worst = 0;
        let inked = 0;
        for (let i = 0; i < a.length; i += 4) {
            if (a[i + 3]! > 0) inked += 1;
            // Compared as the screen composites them, color times alpha: the color read back
            // from a nearly transparent pixel is rounding noise, and it is not what shows.
            const ka = a[i + 3]! / 255;
            const kb = b[i + 3]! / 255;
            const d = Math.max(Math.abs(a[i]! * ka - b[i]! * kb), Math.abs(a[i + 1]! * ka - b[i + 1]! * kb), Math.abs(a[i + 2]! * ka - b[i + 2]! * kb), Math.abs(a[i + 3]! - b[i + 3]!));
            if (d > worst) worst = d;
            // A step of 6 covers the rounding of an alpha round trip and a one-entry step of the ramp.
            if (d > 6) differing += 1;
        }
        const total = a.length / 4;
        out.push({
            case: k.name,
            pixels: total,
            inkedShare: Number((inked / total).toFixed(3)),
            differing,
            differingShare: Number((differing / total).toFixed(5)),
            worstChannelStep: Number(worst.toFixed(1)),
            window: `${frame.win.cols}x${frame.win.rows} level ${frame.win.level} rows/${frame.win.rowFactor}`,
        });
    }
    return out;
}

/** Milliseconds per frame of each painter while panning a large grid, and per live tick. */
function timing(cols = 20_000, rows = 400): Array<Record<string, unknown>> {
    const { grid, times } = syntheticGrid(cols, rows, false);
    const out: Array<Record<string, unknown>> = [];
    const target = document.createElement('canvas');
    target.width = 2400;
    target.height = 1200;
    const tctx = target.getContext('2d')!;
    const painters: HeatPainter[] = [new CanvasHeatPainter()];
    if (gpuHeatmapAvailable()) painters.push(new GlHeatPainter());
    for (const painter of painters) {
        for (const spacing of [8, 2, 0.5]) {
            const framer = new HeatFramer();
            const scale = resolveScale({ palette: 'viridis', transform: 'sqrt' }, grid.sample());
            const run = (frames: number, step: (i: number) => void): number => {
                const t0 = performance.now();
                for (let i = 0; i < frames; i += 1) {
                    step(i);
                    const coords = viewOf(times, 1600, 800, 1.5, spacing, 2 + i * 0.75);
                    const frame = framer.compute({ grid, coords, scale: { min: 1000, max: 1000 + rows }, bounds: { top: 0, height: 800 }, gap: [0, 0], extendLast: false, maxSide: gpuHeatmapMaxSide() || 8192, splitPrice: null })!;
                    const image = painter.paint(frame, scale, { mark: 'tiles', contours: null })!;
                    tctx.drawImage(image.source, 0, 0, image.width, image.height, 0, 0, frame.wPx, frame.hPx);
                }
                tctx.getImageData(0, 0, 1, 1); // wait for the GPU to finish what was queued
                return (performance.now() - t0) / frames;
            };
            run(5, () => {}); // warm up
            const pan = run(120, () => {});
            const last = times[times.length - 1]!;
            const tick = run(60, (i) => grid.add({ time: last, from: 1000, values: new Float32Array(rows).fill(i) }));
            out.push({ painter: painter.kind, barSpacing: spacing, columnsOnScreen: Math.round(1600 / spacing), msPerPanFrame: Number(pan.toFixed(2)), msPerLiveTickFrame: Number(tick.toFixed(2)) });
        }
        painter.dispose();
    }
    return out;
}

/** The share of sampled pixels with ink on the plot canvases that sit under the candles. */
function heatmapInk(): number {
    const canvases = [...document.querySelectorAll<HTMLCanvasElement>('#chart canvas')];
    const data = canvases.findIndex((c) => !c.getContext('2d'));
    let best = 0;
    for (const c of canvases.slice(1, data < 0 ? canvases.length : data)) {
        const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let k = 3; k < d.length; k += 4 * 97) if (d[k]! > 0) n += 1;
        best = Math.max(best, n / (d.length / 4 / 97));
    }
    return Number(best.toFixed(3));
}

/**
 * Make the browser drop the heatmaps' GPU context, then give it back. The chart's heatmap
 * must stay painted throughout (the canvas painter covers the gap) and the GPU painter
 * must work again afterwards.
 */
async function contextLoss(): Promise<Record<string, unknown>> {
    const gl = gpuHeatmapContext();
    const ext = gl?.getExtension('WEBGL_lose_context');
    if (!gl || !ext) return { error: 'no GPU painter, or the context cannot be dropped on demand' };
    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
    if (ws.chart.indicators().length === 0) return { error: 'add a heatmap first' };
    // The screenshot call paints every layer at once, whether or not the tab gets frames.
    const repaint = (): void => void ws.chart.renderer.screenshot();
    const { grid, times } = syntheticGrid(400, 100, false);
    const frameOf = () =>
        new HeatFramer().compute({ grid, coords: viewOf(times, 600, 300, 1, 6, 2), scale: { min: 1000, max: 1100 }, bounds: { top: 0, height: 300 }, gap: [0, 0], extendLast: false, maxSide: 4096, splitPrice: null })!;
    const scale = resolveScale({}, grid.sample());
    const probe = new GlHeatPainter();

    repaint();
    const out: Record<string, unknown> = { inkBefore: heatmapInk(), gpuPaintsBefore: probe.paint(frameOf(), scale, { mark: 'tiles', contours: null }) !== null };
    ext.loseContext();
    await wait(150);
    repaint();
    out.contextLost = gl.isContextLost();
    out.gpuPaintsWhileLost = probe.paint(frameOf(), scale, { mark: 'tiles', contours: null }) !== null;
    out.inkWhileLost = heatmapInk();
    ext.restoreContext();
    await wait(400);
    repaint();
    out.contextLostAfterRestore = gl.isContextLost();
    out.gpuPaintsAfterRestore = probe.paint(frameOf(), scale, { mark: 'tiles', contours: null }) !== null;
    out.inkAfterRestore = heatmapInk();
    out.parityAfterRestore = parity().map((p) => p.differing);
    probe.dispose();
    return out;
}

Object.assign(window, { ws, heatProbe: { parity, timing, contextLoss, heatmapInk } });
