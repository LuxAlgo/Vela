// The heatmap's two painters draw the same pixels. No test environment has a GPU, so the
// canvas painter is compared with a JavaScript port of the fragment shader
// (test/support/heatmap-shader.ts), pixel by pixel, over seeded random frames. The real
// GPU is compared with the canvas painter in the browser playground (`heatmap.html`).
// Also here, because it paints: what the layer holds, and lets go of.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { HeatFramer, type HeatFrame } from '../src/heatmap/frame';
import { HeatmapGrid } from '../src/heatmap/grid';
import { HeatmapLayer, type HeatmapPayload } from '../src/heatmap/layer';
import { CanvasHeatPainter } from '../src/heatmap/paint2d';
import { rampPosition, resolveContours, resolveScale, type HeatLook, type ResolvedScale } from '../src/heatmap/scale';
import type { HeatmapContours, HeatmapMark, HeatmapScale } from '../src/heatmap/types';
import { CoordinateSystem, type PriceScale } from '../src/renderers/native/core/CoordinateSystem';
import type { RendererLayerArgs } from '../src/renderers/native/layers';
import { canvasDocument, shaderPixel } from './support/heatmap-shader';

const MIN = 60_000;
const T0 = 1_700_000_000_000 - (1_700_000_000_000 % MIN);
const MARKS: HeatmapMark[] = ['tiles', 'smooth', 'surface', 'beads', 'dots'];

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
}

interface Painted {
    frame: HeatFrame;
    scale: ResolvedScale;
    look: HeatLook;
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
    grid.set(
        Array.from({ length: times.length * perBar }, (_, i) => ({
            time: T0 + (i * MIN) / perBar,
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
    return { frame, scale: resolveScale(o.scale, grid.sample()), look: { mark: o.mark, contours: resolveContours(o.contours, dpr, '#ffffff') } };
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
        const p = build({ mark: 'dots', scale: { min: 0, max: 100 }, seed: 5000, step: 2.5, barSpacing: 6 });
        let row = -1;
        for (let py = 0; py < p.frame.hPx; py += 1) {
            const wc = p.frame.ymap[py * 2]!;
            if (wc < 0) continue;
            p.frame.ymap[py * 2 + 1] = Math.floor(wc) !== row ? 3.1 : 2.9;
            row = Math.floor(wc);
        }
        const { count, first } = disagreements(p);
        expect(count, first).toBe(0);
    });

    it('for values exactly on a bound, a class edge or a contour step', () => {
        // Tenths have no exact single-precision form: a cell holding 0.7 holds a little less.
        const tenths = (r: () => number): number => Math.round(r() * 30) / 10;
        let seed = 6000;
        for (const mark of ['tiles', 'beads', 'dots'] as const) {
            expectSame('bounds that hide', { mark, scale: { min: 0.7, max: 2.3, below: 'hide', above: 'hide' }, seed: seed++, value: tenths });
            expectSame('ten classes', { mark, scale: { min: 0, max: 3, steps: 10 }, seed: seed++, value: tenths });
            expectSame('a contour every tenth', { mark, scale: { min: 0, max: 3 }, contours: { step: 0.1 }, seed: seed++, value: tenths });
        }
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
