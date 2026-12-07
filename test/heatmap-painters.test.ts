// The heatmap's two painters draw the same pixels. No test environment has a GPU, so the
// canvas painter is compared with a JavaScript port of the fragment shader
// (test/support/heatmap-shader.ts), pixel by pixel, over seeded random frames. The real
// GPU is compared with the canvas painter in the browser playground (`heatmap.html`).
// Also here, because it paints: what the layer holds, and lets go of.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { HeatFramer, type HeatFrame } from '../src/heatmap/frame';
import { HEAT_EMPTY, HeatmapGrid } from '../src/heatmap/grid';
import { HeatmapLayer, type HeatmapPayload } from '../src/heatmap/layer';
import { CanvasHeatPainter } from '../src/heatmap/paint2d';
import { rampPosition, resolveContours, resolveScale, type HeatLook, type ResolvedScale } from '../src/heatmap/scale';
import type { HeatmapContours, HeatmapMark, HeatmapScale } from '../src/heatmap/types';
import { CoordinateSystem, type PriceScale } from '../src/renderers/native/core/CoordinateSystem';
import type { RendererLayerArgs } from '../src/renderers/native/layers';
import { canvasDocument, shaderPixel } from './support/heatmap-shader';

const MIN = 60_000;
const T0 = 1_700_000_000_000 - (1_700_000_000_000 % MIN);
const MARKS: HeatmapMark[] = ['tiles', 'smooth', 'surface', 'beads', 'dots', 'ellipses'];

beforeAll(() => void vi.stubGlobal('document', canvasDocument()));
afterAll(() => void vi.unstubAllGlobals());

function rng(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

interface Setup {
    mark: HeatmapMark;
    scale: HeatmapScale;
    seed: number;
    /** Row edges, or a row step (default 10) over prices 100 to 200. */
    edges?: number[];
    step?: number;
    barSpacing?: number;
    dpr?: number;
    price?: PriceScale;
    height?: number;
    top?: number;
    gap?: readonly [number, number];
    split?: number;
    contours?: HeatmapContours;
    perBar?: number;
    /** The share of cells left empty (default 0.15). */
    empty?: number;
    /** What a cell holds (default: a number from -60 to 140, in tenths). */
    value?: (r: () => number) => number;
    /** Split every third column at this share of its length: wide and narrow columns side by side. */
    uneven?: number;
    /** Leave out the columns `[from, to)`, and end each column where the next would start:
     *  a stretch that holds no column. */
    hole?: readonly [number, number];
}

interface Painted {
    frame: HeatFrame;
    scale: ResolvedScale;
    look: HeatLook;
    /** Where a time starts, in pixels of the frame. */
    slotX: (time: number) => number;
}

function build(o: Setup): Painted {
    const r = rng(o.seed);
    const coords = new CoordinateSystem();
    const times = Array.from({ length: 30 }, (_, i) => T0 + i * MIN);
    const dpr = o.dpr ?? 1;
    coords.setSize(240, 400, dpr);
    coords.setBars(times);
    coords.setViewport({ barSpacing: o.barSpacing ?? 11, rightOffset: 1.3 });
    const step = o.step ?? 10;
    const grid = new HeatmapGrid({ rows: o.edges ? { edges: o.edges } : { step } });
    const rows = o.edges ? o.edges.length - 1 : Math.round(100 / step);
    const perBar = o.perBar ?? 1;
    const value = o.value ?? ((next: () => number): number => Math.round((next() * 200 - 60) * 10) / 10);
    const columnTimes: number[] = [];
    for (let i = 0; i < times.length * perBar; i += 1) {
        columnTimes.push(T0 + (i * MIN) / perBar);
        if (o.uneven && i % 3 === 1) columnTimes.push(T0 + ((i + o.uneven) * MIN) / perBar);
    }
    const hole = o.hole;
    grid.set(
        columnTimes
            .filter((_, i) => !hole || i < hole[0] || i >= hole[1])
            .map((time) => ({
                time,
                ...(hole ? { end: time + MIN / perBar } : {}),
                from: 100,
                values: Array.from({ length: rows }, () => (r() < (o.empty ?? 0.15) ? NaN : value(r))),
            })),
    );
    const frame = new HeatFramer().compute({
        grid,
        coords,
        scale: o.price ?? { min: 100, max: 200 },
        bounds: { top: o.top ?? 0, height: o.height ?? 120 },
        gap: o.gap ?? [0, 0],
        extendLast: false,
        maxSide: 4096,
        splitPrice: o.split ?? null,
    })!;
    const slotX = (time: number): number => coords.logicalToX(coords.timeToLogical(time) - 0.5) * dpr;
    return { frame, scale: resolveScale(o.scale, grid.sample()), look: { mark: o.mark, contours: resolveContours(o.contours, dpr, '#ffffff') }, slotX };
}

/** How many pixels the canvas painter and the shader disagree on, and the first of them. */
function disagreements({ frame, scale, look }: Painted): { count: number; first: string } {
    const image = new CanvasHeatPainter().paint(frame, scale, look)!;
    // These panes are under the size where the canvas painter coarsens a surface.
    expect([image.width, image.height]).toEqual([frame.wPx, frame.hPx]);
    const data = (image.source as unknown as { image: ImageData }).image.data;
    let count = 0;
    let first = '';
    for (let y = 0; y < frame.hPx; y += 1) {
        for (let x = 0; x < frame.wPx; x += 1) {
            const o = (y * frame.wPx + x) * 4;
            const want = shaderPixel(frame, scale, look, x, y);
            const alpha = Math.round(want[3]);
            const same = Math.abs(data[o + 3]! - alpha) <= 1 && (alpha <= 1 || (data[o] === want[0] && data[o + 1] === want[1] && data[o + 2] === want[2]));
            if (same) continue;
            count += 1;
            first ||= `(${x}, ${y}): canvas ${Array.from(data.subarray(o, o + 4))}, shader ${want.map(Math.round)}`;
        }
    }
    return { count, first };
}

/** The frames a painter must match on, with the most pixels it may miss: blended marks
 *  round a blend twice where the shader rounds it three times, which moves a pixel on a
 *  class or threshold edge to the next color now and then. */
function expectSame(label: string, o: Setup): void {
    const p = build(o);
    const { count, first } = disagreements(p);
    const blended = o.mark === 'smooth' || o.mark === 'surface';
    const allowed = blended ? Math.ceil(p.frame.wPx * p.frame.hPx * 0.0005) : 0;
    expect(count, `${label}, ${o.mark}, seed ${o.seed}: ${first}`).toBeLessThanOrEqual(allowed);
}

describe('the canvas painter draws what the shader draws', () => {
    const SCALES: Array<[string, HeatmapScale]> = [
        ['automatic bounds', {}],
        ['bounds that hide', { min: 10, max: 90, below: 'hide', above: 'hide' }],
        ['square root', { min: 0, max: 120, transform: 'sqrt' }],
        ['logarithm in classes', { min: 0, max: 120, transform: 'log', steps: 5 }],
        ['power', { min: 0, max: 120, transform: { pow: 2 } }],
        ['diverging with a threshold', { mid: 10, min: 5, max: 80, below: 'hide', transform: 'sqrt', steps: 4 }],
    ];

    it('for every mark and scale, at whole and fractional pixel ratios', () => {
        let seed = 1;
        for (const mark of MARKS) {
            for (const [name, scale] of SCALES) {
                for (const [dpr, barSpacing] of [[1, 7.3], [1.5, 23], [2, 2]] as const) expectSame(`${name}, dpr ${dpr}`, { mark, scale, seed: seed++, dpr, barSpacing });
            }
        }
    });

    it('with two ramps split at a price', () => {
        const scale: HeatmapScale = { min: 0, max: 100, palette: ['#000000', '#ff0000'], split: { at: 150, below: ['#000000', '#00ff00'] } };
        let seed = 500;
        for (const mark of MARKS) expectSame('split', { mark, scale, seed: seed++, split: 150, dpr: 1.5 });
        // One ramp see-through, the other not: the edge of a shape fades from its own ramp's alpha.
        const faint: HeatmapScale = { min: 0, max: 100, palette: ['#000000', '#ff0000'], split: { at: 150, below: ['rgba(0,0,0,0.2)', 'rgba(0,255,0,0.45)'] } };
        for (const mark of ['dots', 'ellipses'] as const) {
            for (const barSpacing of [2, 11]) expectSame('split, one ramp see-through', { mark, scale: faint, seed: seed++, split: 150, barSpacing });
        }
    });

    it('with contour lines of every width', () => {
        let seed = 1000;
        for (const mark of MARKS) {
            for (const contours of [{ levels: [0, 50] }, { step: 25, width: 2 }, { levels: [20], width: 3 }]) {
                for (const dpr of [1, 2]) expectSame(`contours ${JSON.stringify(contours)}, dpr ${dpr}`, { mark, scale: { min: 10, max: 100, below: 'hide' }, contours, seed: seed++, dpr });
            }
        }
    });

    it('on logarithmic and inverted price scales, with gaps, in a pane that starts off the pixel grid', () => {
        let seed = 2000;
        for (const mark of MARKS) {
            for (const price of [{ min: 100, max: 200, log: true }, { min: 100, max: 200, invert: true }]) {
                expectSame(`price scale ${JSON.stringify(price)}`, { mark, scale: { min: 0, max: 100 }, seed: seed++, price, dpr: 1.25, barSpacing: 13, gap: [1, 1], top: 37.4, step: 2.5 });
            }
        }
    });

    it('on irregular rows, thin ones next to tall ones', () => {
        // A dot's cell is a tile under 3 pixels and a disc from there: neighbouring rows take
        // different paths through the painter, and one must not leak into the other.
        const edges = [100, 100.8, 112, 112.9, 130, 131, 131.9, 160, 160.7, 200];
        let seed = 3000;
        for (const mark of MARKS) {
            for (const dpr of [1, 2]) expectSame(`irregular rows, dpr ${dpr}`, { mark, scale: { min: 0, max: 100 }, seed: seed++, edges, dpr, barSpacing: 17, empty: 0 });
        }
    });

    it('on rows exactly at, just over and far under the height where a dot becomes a tile', () => {
        let seed = 4000;
        for (const mark of MARKS) {
            expectSame('rows of 3 pixels', { mark, scale: { min: 0, max: 100 }, seed: seed++, step: 2.5, barSpacing: 6 });
            expectSame('rows just over 3 pixels', { mark, scale: { min: 0, max: 100 }, seed: seed++, step: 2.5, barSpacing: 6, height: 120.07 });
            expectSame('rows under a pixel', { mark, scale: { min: 0, max: 100 }, seed: seed++, step: 0.25, barSpacing: 6 });
            expectSame('several columns per bar', { mark, scale: { min: 0, max: 100 }, seed: seed++, perBar: 7, barSpacing: 3 });
        }
    });

    it('when the pixel rows of one cell row take different paths', () => {
        // The frame gives a cell row one height, so its pixel rows normally agree on tile or
        // disc. The painter must not depend on it. Here each cell row opens with a pixel row
        // of discs and goes on as tiles: a tile row must be copied from its own cell row's
        // first tile row, never from the cell row above.
        for (const mark of ['dots', 'ellipses'] as const) {
            const p = build({ mark, scale: { min: 0, max: 100 }, seed: 5000, step: 2.5, barSpacing: 6 });
            let row = -1;
            for (let py = 0; py < p.frame.hPx; py += 1) {
                const wc = p.frame.ymap[py * 2]!;
                if (wc < 0) continue;
                p.frame.ymap[py * 2 + 1] = Math.floor(wc) !== row ? 3.1 : 2.9;
                row = Math.floor(wc);
            }
            const { count, first } = disagreements(p);
            expect(count, `${mark}: ${first}`).toBe(0);
        }
    });

    it('on cells far wider than tall and far taller than wide', () => {
        // An ellipse's two radii differ most here. The canvas painter skips the pixels it
        // knows to be clear or covered whole from the smaller radius alone: a bound that is
        // tight for a disc and must still hold for the flattest ellipse.
        let seed = 7000;
        for (const mark of ['dots', 'ellipses'] as const) {
            for (const dpr of [1, 2]) {
                expectSame(`wide cells, dpr ${dpr}`, { mark, scale: { min: 0, max: 100 }, seed: seed++, step: 2.5, barSpacing: 41, dpr });
                expectSame(`tall cells, dpr ${dpr}`, { mark, scale: { min: 0, max: 100 }, seed: seed++, step: 25, barSpacing: 4, dpr });
            }
        }
    });

    it('on wide and narrow columns side by side', () => {
        // An ellipse 3 pixels wide or more reaches into the cells beside it; a narrower one
        // keeps to its cell, and a dot's narrow cell is filled. Here the three are neighbours.
        let seed = 8000;
        for (const mark of ['dots', 'ellipses'] as const) {
            // (At 3.5 pixels no cell is wider than the least that reaches out.)
            for (const barSpacing of [3.5, 4, 6, 9, 14]) {
                for (const uneven of [0.8, 0.5, 0.25]) {
                    const frame = build({ mark, scale: { min: 0, max: 100 }, seed, barSpacing, uneven }).frame;
                    const widths = Array.from({ length: frame.xRunCount }, (_, i) => frame.xmap[frame.xRuns[i * 3 + 1]! * 2 + 1]!);
                    if (barSpacing * Math.min(uneven, 1 - uneven) < 3 && barSpacing * Math.max(uneven, 1 - uneven) >= 3) {
                        expect([widths.some((w) => w < 3), widths.some((w) => w >= 3)], `${barSpacing} pixels, split at ${uneven}`).toEqual([true, true]);
                    }
                    expectSame(`columns of ${barSpacing} pixels, every third split at ${uneven}`, { mark, scale: { min: 0, max: 100 }, seed: seed++, barSpacing, uneven });
                    expectSame(`the same on a dense screen, half the cells empty`, { mark, scale: { min: 10, max: 90, below: 'hide' }, seed: seed++, barSpacing, uneven, dpr: 1.5, empty: 0.5 });
                }
            }
        }
    });

    it('the same from a painter that has painted other frames as from a new one', () => {
        // The painter keeps what it works out per column and per pixel from one frame to the
        // next: nothing of a larger, wider or differently marked frame may show in a later one.
        const frames: Setup[] = [];
        let seed = 9000;
        for (const [barSpacing, dpr, step] of [[24, 2, 5], [1.5, 1, 10], [6, 1.5, 2.5], [2.5, 1, 25], [11, 1, 10], [3.5, 2, 5]] as const) {
            for (const mark of ['ellipses', 'dots', 'tiles', 'beads'] as const) {
                frames.push({ mark, scale: { min: 0, max: 100 }, seed: seed++, barSpacing, dpr, step, uneven: seed % 2 ? 0.25 : undefined, empty: 0.4 });
            }
        }
        const reused = new CanvasHeatPainter();
        const bytes = (painter: CanvasHeatPainter, p: Painted): Uint8ClampedArray => (painter.paint(p.frame, p.scale, p.look)!.source as unknown as { image: ImageData }).image.data;
        // Twice through, so that every frame also follows every other kind.
        for (const o of [...frames, ...frames.slice().reverse()]) {
            const p = build(o);
            const got = bytes(reused, p).slice();
            const want = bytes(new CanvasHeatPainter(), p);
            let differing = 0;
            for (let i = 0; i < want.length; i += 1) if (got[i] !== want[i]) differing += 1;
            expect(differing, `${o.mark}, columns of ${o.barSpacing} pixels, seed ${o.seed}`).toBe(0);
        }
    });

    it('far into a window kept through a zoom, where a pixel knows its place in a wide cell only roughly', () => {
        // The frame holds a pixel's place as its column plus a fraction, in single precision.
        // Zoomed far in on a window built from far out, the column is in the thousands and a
        // cell thousands of pixels wide: neighbouring pixels then share one stored place, and
        // the canvas painter may not assume the place it would work out itself.
        const times = Array.from({ length: 5000 }, (_, i) => T0 + i * MIN);
        const r = rng(93.5);
        const grid = new HeatmapGrid({ rows: { step: 2.5 } });
        grid.set(times.map((time) => ({ time, from: 100, values: Array.from({ length: 40 }, () => (r() < 0.1 ? NaN : Math.round(r() * 140 - 20))) })));
        const scale = resolveScale({ min: 0, max: 100 }, []);
        // (Cells of 3000 pixels, then of 6000: the wider, the rougher.)
        for (const [rightOffset, near] of [[0.5, 1000], [0.4211, 1000], [0.5941, 1000], [0.5, 2000], [0.8187, 2000], [0.8529, 2000]] as const) {
            const framer = new HeatFramer();
            let frame: HeatFrame | null = null;
            let first = -1;
            for (const barSpacing of [0.5, near]) {
                const coords = new CoordinateSystem();
                coords.setSize(2600, 400, 3);
                coords.setBars(times);
                coords.setViewport({ barSpacing, rightOffset });
                frame = framer.compute({ grid, coords, scale: { min: 100, max: 200 }, bounds: { top: 0, height: 100 }, gap: [0, 0], extendLast: false, maxSide: 8192, splitPrice: null });
                if (first < 0) first = frame!.win.id;
            }
            // The window was kept, and the cells are as wide and as far into it as the case needs.
            expect(frame!.win.id).toBe(first);
            const cellPx = near * 3;
            expect(frame!.xmap[frame!.xRuns[1]! * 2 + 1]).toBe(cellPx);
            expect(frame!.xRuns[0]).toBeGreaterThan(4000);
            for (const mark of ['dots', 'ellipses'] as const) {
                const look: HeatLook = { mark, contours: null };
                const data = (new CanvasHeatPainter().paint(frame!, scale, look)!.source as unknown as { image: ImageData }).image.data;
                // A dot is a few pixels around the center of its cell: those are compared one
                // by one. An ellipse is as wide as the cell: one pixel column in 53 is.
                let off = 0;
                let inked = 0;
                const columns = new Set<number>();
                for (let x = 0; x < frame!.wPx; x += 53) columns.add(x);
                for (let i = 0; i < frame!.xRunCount; i += 1) {
                    const xa = frame!.xRuns[i * 3 + 1]!;
                    const center = Math.round(xa - (frame!.xmap[xa * 2]! - frame!.xRuns[i * 3]! - 0.5) * cellPx);
                    for (let x = Math.max(0, center - 16); x < Math.min(frame!.wPx, center + 16); x += 1) columns.add(x);
                }
                for (const x of columns) {
                    for (let y = 0; y < frame!.hPx; y += 1) {
                        const want = Math.round(shaderPixel(frame!, scale, look, x, y)[3]);
                        const got = data[(y * frame!.wPx + x) * 4 + 3]!;
                        if (got > 0) inked += 1;
                        if (Math.abs(got - want) > 1) off += 1;
                    }
                }
                expect(inked, `${mark}, right offset ${rightOffset}`).toBeGreaterThan(0);
                expect(off, `${mark}, right offset ${rightOffset}`).toBe(0);
            }
        }
    });

    it('for values exactly on a bound, a class edge or a contour step', () => {
        // Tenths have no exact single-precision form: a cell holding 0.7 holds a little less.
        const tenths = (r: () => number): number => Math.round(r() * 30) / 10;
        let seed = 6000;
        for (const mark of ['tiles', 'beads', 'dots', 'ellipses'] as const) {
            expectSame('bounds that hide', { mark, scale: { min: 0.7, max: 2.3, below: 'hide', above: 'hide' }, seed: seed++, value: tenths });
            expectSame('ten classes', { mark, scale: { min: 0, max: 3, steps: 10 }, seed: seed++, value: tenths });
            expectSame('a contour every tenth', { mark, scale: { min: 0, max: 3 }, contours: { step: 0.1 }, seed: seed++, value: tenths });
        }
    });
});

describe('a stretch that holds no column, seen from far', () => {
    it('is left clear by both painters, for every mark, wherever the columns beside it fall in their buckets', () => {
        // Eight columns a bar over two pixels a bar: pooled, eight to a bucket. Columns 80
        // and before stand left of the stretch; the first one after it shares their bucket
        // or starts the next, by where the stretch begins.
        let seed = 700;
        for (const mark of MARKS) {
            for (const from of [81, 83, 86, 88]) {
                const hole = [from, from + 80] as const;
                const o: Setup = { mark, scale: { min: 0, max: 120 }, seed: seed++, barSpacing: 2, perBar: 8, hole, empty: 0, value: (next) => 20 + Math.round(next() * 100) };
                const p = build(o);
                const label = `${mark}, columns ${hole[0]} to ${hole[1]} left out`;
                expect(p.frame.win.level, label).toBeGreaterThanOrEqual(1);
                expectSame(label, o);
                const data = (new CanvasHeatPainter().paint(p.frame, p.scale, p.look)!.source as unknown as { image: ImageData }).image.data;
                const xa = Math.ceil(p.slotX(T0 + (hole[0] * MIN) / 8)) + 1;
                const xb = Math.floor(p.slotX(T0 + (hole[1] * MIN) / 8)) - 1;
                expect(xb - xa, label).toBeGreaterThanOrEqual(12);
                const inked = (x: number): number => {
                    let n = 0;
                    for (let y = 0; y < p.frame.hPx; y += 1) if (data[(y * p.frame.wPx + x) * 4 + 3]! > 0) n += 1;
                    return n;
                };
                for (let x = xa; x < xb; x += 1) {
                    expect(p.frame.xmap[x * 2], `${label}, pixel ${x}`).toBe(-1);
                    expect(inked(x), `${label}, pixel ${x}`).toBe(0);
                }
                // Not a blank frame: the columns on each side are painted.
                expect(inked(xa - 5), label).toBeGreaterThan(0);
                expect(inked(xb + 5), label).toBeGreaterThan(0);
            }
        }
    });
});

describe('an ellipse', () => {
    interface MiddleCell {
        /** The alpha (0 to 255) of a pixel of the pane. */
        alpha(x: number, y: number): number;
        /** The cell's pixels: columns `xa` to `xb`, rows `ya` to `yb`. */
        xa: number;
        xb: number;
        ya: number;
        yb: number;
        /** The pixels inked over half, along the cell's middle pixel row and column. */
        width: number;
        height: number;
    }

    /**
     * The cell in the middle of the pane, painted on cells twice as wide as tall (or
     * `barSpacing` pixels wide). Every cell holds `value`; with `alone`, only the middle
     * column does.
     */
    function middleCell(mark: HeatmapMark, value: number, alone = false, barSpacing = 24): MiddleCell {
        const { frame, scale, look } = build({ mark, scale: { min: 0, max: 100 }, seed: 1, barSpacing, empty: 0, value: () => value });
        const run = frame.xRunCount >> 1;
        const column = frame.xRuns[run * 3]!;
        const { win } = frame;
        if (alone) for (let c = 0; c < win.cols; c += 1) if (c !== column) win.data.fill(HEAT_EMPTY, c * win.rows, (c + 1) * win.rows);
        const image = new CanvasHeatPainter().paint(frame, scale, look)!;
        const data = (image.source as unknown as { image: ImageData }).image.data;
        const xa = frame.xRuns[run * 3 + 1]!;
        const xb = frame.xRuns[run * 3 + 2]!;
        const middle = frame.hPx >> 1;
        const row = Math.floor(frame.ymap[middle * 2]!);
        let ya = middle;
        let yb = middle;
        while (ya > 0 && Math.floor(frame.ymap[(ya - 1) * 2]!) === row) ya -= 1;
        while (yb < frame.hPx && Math.floor(frame.ymap[yb * 2]!) === row) yb += 1;
        const alpha = (x: number, y: number): number => data[(y * frame.wPx + x) * 4 + 3]!;
        let width = 0;
        let height = 0;
        for (let x = xa; x < xb; x += 1) if (alpha(x, (ya + yb) >> 1) > 127) width += 1;
        for (let y = ya; y < yb; y += 1) if (alpha((xa + xb) >> 1, y) > 127) height += 1;
        return { alpha, xa, xb, ya, yb, width, height };
    }

    it('takes the shape of its cell where a dot stays a disc', () => {
        const ellipse = middleCell('ellipses', 100);
        const cellW = ellipse.xb - ellipse.xa;
        const rowPx = ellipse.yb - ellipse.ya;
        expect(cellW).toBeGreaterThanOrEqual(rowPx * 2);
        expect(ellipse.width / cellW).toBeGreaterThan(0.85);
        expect(ellipse.height / rowPx).toBeGreaterThan(0.7);
        expect(middleCell('dots', 100).width).toBeLessThanOrEqual(rowPx);
    });

    it('is flat for the weakest value: a sliver of its cell tall', () => {
        // The row is an even number of pixels tall, so the sliver straddles two pixel rows
        // and each shows a shorter chord of it than its middle would.
        const { width, height, xa, xb, ya, yb } = middleCell('ellipses', 0);
        expect(width / (xb - xa)).toBeGreaterThan(0.35);
        expect(width / (xb - xa)).toBeLessThan(0.85);
        // Never a hairline: the weakest mark is two pixels of ink, whatever the row's height.
        expect(height).toBe(2);
        expect(height / (yb - ya)).toBeLessThan(0.3);
        const tall = build({ mark: 'ellipses', scale: { min: 0, max: 100 }, seed: 1, barSpacing: 24, empty: 0, height: 60, value: () => 0 });
        expect(Math.abs(tall.frame.ymap[1]!)).toBeCloseTo(6); // rows of 6 pixels: 12% of one is under a pixel
        const data = (new CanvasHeatPainter().paint(tall.frame, tall.scale, tall.look)!.source as unknown as { image: ImageData }).image.data;
        const x = (tall.frame.xRuns[(tall.frame.xRunCount >> 1) * 3 + 1]! + tall.frame.xRuns[(tall.frame.xRunCount >> 1) * 3 + 2]!) >> 1;
        let inked = 0;
        for (let y = 0; y < 6; y += 1) if (data[(y * tall.frame.wPx + x) * 4 + 3]! > 127) inked += 1;
        expect(inked).toBe(2);
    });

    it('has a soft edge: whole in the middle, fading out over several pixels', () => {
        const { alpha, xa, xb, ya, yb } = middleCell('ellipses', 100, true);
        const y = (ya + yb) >> 1;
        expect(alpha((xa + xb) >> 1, y)).toBe(255);
        // From the middle to the right, the ink never grows, and it passes through at
        // least three partial steps on its way out (a hard edge has one).
        const steps = new Set<number>();
        for (let x = (xa + xb) >> 1; x < xb + 6; x += 1) {
            expect(alpha(x + 1, y)).toBeLessThanOrEqual(alpha(x, y));
            if (alpha(x, y) > 0 && alpha(x, y) < 255) steps.add(alpha(x, y));
        }
        expect(steps.size).toBeGreaterThanOrEqual(3);
    });

    it('reaches into the cells beside it when it is wider than its own, and a dot does not', () => {
        const ellipse = middleCell('ellipses', 100, true);
        const y = (ellipse.ya + ellipse.yb) >> 1;
        // The neighbours are empty: what shows in them is the middle cell's ellipse.
        expect(ellipse.alpha(ellipse.xb, y)).toBeGreaterThan(20);
        expect(ellipse.alpha(ellipse.xa - 1, y)).toBeGreaterThan(20);
        expect(ellipse.alpha(ellipse.xb, y)).toBeLessThan(ellipse.alpha(ellipse.xb - 1, y));
        // It is a quarter wider than its cell at most: an eighth of the cell on each side.
        expect(ellipse.alpha(ellipse.xb + 3, y)).toBe(0);
        expect(ellipse.alpha(ellipse.xa - 4, y)).toBe(0);
        // The weakest ellipse is as wide as its cell and stays in it.
        const weak = middleCell('ellipses', 0, true);
        expect([weak.alpha(weak.xb, y), weak.alpha(weak.xa - 1, y)]).toEqual([0, 0]);
        const dot = middleCell('dots', 100, true);
        expect([dot.alpha(dot.xb, y), dot.alpha(dot.xa - 1, y)]).toEqual([0, 0]);
    });

    it('is still an ellipse as tall as its value in a column two pixels wide, where a dot fills the cell', () => {
        // Seen from far, a level is a run of narrow columns: each keeps its own mark, and
        // the level's thickness follows its values instead of closing into a solid block.
        const strong = middleCell('ellipses', 100, false, 2);
        const weak = middleCell('ellipses', 0, false, 2);
        const rowPx = strong.yb - strong.ya;
        expect(strong.xb - strong.xa).toBe(2);
        expect(strong.height / rowPx).toBeGreaterThan(0.7);
        expect(weak.height).toBe(2);
        expect(middleCell('dots', 0, false, 2).height).toBe(rowPx);
        // An ellipse this narrow keeps to its own column: it has no edge to speak of past it.
        const alone = middleCell('ellipses', 100, true, 2);
        const y = (alone.ya + alone.yb) >> 1;
        expect(alone.alpha(alone.xa, y)).toBeGreaterThan(127);
        expect(alone.alpha(alone.xb - 1, y)).toBeGreaterThan(127);
        expect([alone.alpha(alone.xa - 1, y), alone.alpha(alone.xb, y)]).toEqual([0, 0]);
        // Its top and bottom are rounded: the ink thins toward them, where a block's would not.
        expect(alone.alpha(alone.xa, alone.ya)).toBeLessThan(alone.alpha(alone.xa, y));
    });

    it('leaves a notch between columns too narrow to fuse, so a level seen from far is not a block', () => {
        // Columns of 2.5 pixels, every one at full strength: where the boundary between two
        // falls on a pixel, that pixel holds less ink than the middles on each side.
        const { alpha, xa, ya, yb } = middleCell('ellipses', 100, false, 2.5);
        const y = (ya + yb) >> 1;
        const row = Array.from({ length: 20 }, (_, i) => alpha(xa + i, y));
        expect(Math.max(...row)).toBe(255);
        expect(Math.min(...row)).toBeLessThan(230);
        expect(Math.min(...row)).toBeGreaterThan(60);
    });

    it('fuses with an equal neighbour: the ink dips between them and stays over half', () => {
        const { alpha, xa, xb, ya, yb } = middleCell('ellipses', 100);
        const y = (ya + yb) >> 1;
        let least = 255;
        for (let x = xa; x < xb + (xb - xa); x += 1) least = Math.min(least, alpha(x, y));
        expect(least).toBeGreaterThan(128);
        expect(least).toBeLessThan(255);
    });
});

describe('the heatmap layer', () => {
    it('lets go of a heatmap when its channel empties, and stops clearing a canvas with nothing on it', () => {
        const calls: string[] = [];
        const context = new Proxy({}, { get: (_t, key) => () => void calls.push(String(key)), set: () => true });
        const canvas = { width: 600, height: 400, getContext: () => context } as unknown as HTMLCanvasElement;
        const coords = new CoordinateSystem();
        const times = Array.from({ length: 50 }, (_, i) => T0 + i * MIN);
        coords.setSize(600, 400, 1);
        coords.setBars(times);
        coords.setViewport({ barSpacing: 10, rightOffset: 0.5 });
        const grid = new HeatmapGrid({ rows: { step: 10 } });
        grid.set(times.map((time) => ({ time, from: 100, values: [1, 2, 3, 4] })));
        const payload: HeatmapPayload = { grid, view: { backend: 'canvas2d' }, poke: () => {} };
        const args = (data: unknown): RendererLayerArgs =>
            ({
                bars: times.map((time) => ({ time, open: 150, high: 150, low: 150, close: 150, volume: 0 })),
                data,
                settings: {},
                pending: [],
                coords,
                scale: { min: 100, max: 200 },
                bounds: { top: 0, height: 400 },
                theme: { textColor: '#ffffff', fontFamily: 'sans-serif' },
                priceStyle: 'candles',
                nowMs: 1,
                cursor: null,
                i18n: { format: { compact: String } },
            }) as unknown as RendererLayerArgs;
        const layer = new HeatmapLayer();
        layer.mount(canvas);
        // What the layer holds for the heatmap it shows. Read through a cast: a renamed
        // field reads `undefined` here and fails the checks below.
        const held = layer as unknown as { scale: unknown; scaleGrid: unknown; cpu: unknown; framer: { win: unknown } };

        layer.render(args(undefined));
        expect(calls).not.toContain('clearRect'); // an idle layer has nothing to clear

        layer.render(args(payload));
        expect(layer.shown?.painter).toBe('canvas2d');
        expect(calls).toContain('drawImage');
        expect([held.scaleGrid, held.framer.win === null, held.cpu === null]).toEqual([grid, false, false]);

        calls.length = 0;
        layer.render(args(undefined)); // the heatmap was removed or hidden
        expect(calls).toContain('clearRect');
        expect(layer.shown).toBeNull();
        expect(held.scale).toBeNull();
        expect(held.scaleGrid).toBeNull();
        expect(held.cpu).toBeNull();
        expect(held.framer.win).toBeNull();

        calls.length = 0;
        layer.render(args(undefined));
        expect(calls).not.toContain('clearRect');

        layer.render(args(payload)); // shown again: painted again
        expect(layer.shown).not.toBeNull();
        expect(calls).toContain('drawImage');
    });
});

describe('ellipses seen from far', () => {
    it('keep one ellipse per column, as tiles keep one tile, however narrow the columns get', () => {
        const context = new Proxy({}, { get: () => () => {}, set: () => true });
        const canvas = { width: 600, height: 400, getContext: () => context } as unknown as HTMLCanvasElement;
        const times = Array.from({ length: 600 }, (_, i) => T0 + i * MIN);
        const grid = new HeatmapGrid({ rows: { step: 10 } });
        grid.set(times.map((time) => ({ time, from: 100, values: [1, 2, 3, 4] })));
        const shownWith = (mark: HeatmapMark, barSpacing: number, dpr = 1): HeatFrame => {
            const coords = new CoordinateSystem();
            coords.setSize(600, 400, dpr);
            coords.setBars(times);
            coords.setViewport({ barSpacing, rightOffset: 0.5 });
            const layer = new HeatmapLayer();
            layer.mount(canvas);
            const payload: HeatmapPayload = { grid, view: { mark, backend: 'canvas2d' }, poke: () => {} };
            layer.render({
                bars: times.map((time) => ({ time, open: 150, high: 150, low: 150, close: 150, volume: 0 })),
                data: payload,
                settings: {},
                pending: [],
                coords,
                scale: { min: 100, max: 200 },
                bounds: { top: 0, height: 400 },
                theme: { textColor: '#ffffff', fontFamily: 'sans-serif' },
                priceStyle: 'candles',
                nowMs: 1,
                cursor: null,
                i18n: { format: { compact: String } },
            } as unknown as RendererLayerArgs);
            return layer.shown!.frame;
        };
        /** How many columns share a cell, and how wide a cell is in device pixels. */
        const cells = (frame: HeatFrame): [number, number] => [2 ** frame.win.level, Math.round(frame.xmap[frame.xRuns[13]! * 2 + 1]! * 100) / 100];
        // Zooming out narrows each column's ellipse. Columns are never merged into larger
        // marks while each still has a pixel of its own: no more than they are for tiles.
        for (const barSpacing of [9, 3, 2.5, 1.5, 1.1]) {
            expect(cells(shownWith('ellipses', barSpacing)), `${barSpacing} pixels a column`).toEqual([1, barSpacing]);
            expect(cells(shownWith('ellipses', barSpacing)), `${barSpacing} pixels a column`).toEqual(cells(shownWith('tiles', barSpacing)));
        }
        // Only columns that share a pixel are combined, as they are for every mark.
        expect(cells(shownWith('ellipses', 0.4))[0]).toBe(cells(shownWith('tiles', 0.4))[0]);
        expect(cells(shownWith('ellipses', 0.4))[0]).toBeGreaterThan(1);
    });
});

describe('a value exactly on a bound that hides', () => {
    it('is shown: the bound is compared in the precision the cell holds its value in', () => {
        for (const [min, max] of [[0.7, 2.3], [0.1, 0.3], [1e-3, 4.1]] as const) {
            const s = resolveScale({ min, max, below: 'hide', above: 'hide' });
            expect(rampPosition(s, Math.fround(min))).toBe(0);
            expect(rampPosition(s, Math.fround(max))).toBeCloseTo(1, 6);
            expect(rampPosition(s, Math.fround(min) * 0.999)).toBe(-1);
            expect(rampPosition(s, Math.fround(max) * 1.001)).toBe(-1);
        }
    });
});
