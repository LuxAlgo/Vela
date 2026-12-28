// The heatmap module's headless half: the grid (rows, columns, pooling, change journal),
// the color scale, the frame geometry both painters share, and what `defineHeatmap`
// registers. Painted pixels are checked in the browser playground (`heatmap.html`).
import { afterEach, describe, expect, it } from 'vitest';
import { getNativeIndicator, unregisterNativeIndicator, type NativeIndicatorContext } from '../src/core/native-indicators/NativeIndicator';
import { defineHeatmap, HeatmapGrid, type HeatmapColumn, type HeatmapSourceContext } from '../src/heatmap';
import { frameCellAt, HeatFramer, slotOf, windowValue, type HeatWindow } from '../src/heatmap/frame';
import { HEAT_EMPTY } from '../src/heatmap/grid';
import { gapOf, type HeatmapPayload } from '../src/heatmap/layer';
import { HEATMAP_OVERLAY_ID } from '../src/heatmap/overlay';
import { buildLut, LUT_SIZE } from '../src/heatmap/palettes';
import { surfaceStride } from '../src/heatmap/paint2d';
import { beadSize, colorIndex, contourBand, dotSize, ELLIPSE_EDGE, ELLIPSE_FEATHER, ellipseHeight, ellipseWidth, quantile, rampPosition, resolveContours, resolveScale, transformValue } from '../src/heatmap/scale';
import { CoordinateSystem } from '../src/renderers/native/core/CoordinateSystem';
import { rendererLayers, unregisterRendererLayer } from '../src/renderers/native/layers';
import { NativeRenderer } from '../src/renderers/native/NativeRenderer';
import type { SceneGraph } from '../src/renderers/native/core/SceneGraph';
import type { IndicatorModel } from '../src/core/model/indicator';

const MIN = 60_000;
const T0 = 1_700_000_000_000 - (1_700_000_000_000 % MIN);

describe('HeatmapGrid rows', () => {
    it('puts a price in a stepped row and gives the row its price span', () => {
        const g = new HeatmapGrid({ rows: { step: 25 } });
        expect(g.rowOf(60_010)).toBe(2400);
        expect(g.rowOf(60_024.99)).toBe(2400);
        expect(g.rowOf(60_025)).toBe(2401);
        expect(g.rowLow(2400)).toBe(60_000);
        expect(g.rowLow(2401)).toBe(60_025);
        expect(g.rowCount).toBeNull();
        expect(new HeatmapGrid({ rows: { step: 0.5, origin: 0.25 } }).rowOf(0.2)).toBe(-1);
    });

    it('puts a price between irregular edges, and nowhere outside them', () => {
        const g = new HeatmapGrid({ rows: { edges: [100, 110, 150, 151] } });
        expect(g.rowCount).toBe(3);
        expect([g.rowOf(100), g.rowOf(109.9), g.rowOf(110), g.rowOf(150.5), g.rowOf(151)]).toEqual([0, 0, 1, 2, 2]);
        expect([g.rowOf(99.9), g.rowOf(151.1), g.rowOf(NaN)]).toEqual([-1, -1, -1]);
        expect(g.rowCoord(130)).toBeCloseTo(1.5);
        expect(() => new HeatmapGrid({ rows: { edges: [3, 2, 1] } })).toThrow(/ascending/);
        expect(() => new HeatmapGrid({ rows: { step: 0 } })).toThrow(/positive/);
    });
});

describe('HeatmapGrid columns', () => {
    it('buckets sparse levels into rows and keeps only the span they cover', () => {
        const g = new HeatmapGrid({ rows: { step: 10 } });
        g.add({ time: T0, levels: [1000, 5, 1004, 2, 1030, 7] });
        expect(g.valueAt(T0, 1001)).toBe(7); // 5 + 2 share the row [1000, 1010)
        expect(g.valueAt(T0, 1035)).toBe(7);
        expect(g.valueAt(T0, 1015)).toBeNull(); // inside the span, no value
        expect(g.valueAt(T0, 5000)).toBeNull(); // outside it
        expect(g.rowExtent()).toEqual([100, 103]);
        expect(g.column(0, g.firstIndex)!.values.length).toBe(4);
    });

    it('combines values that share a row as `bucket` says', () => {
        const levels = [1000, 5, 1004, 2];
        const max = new HeatmapGrid({ rows: { step: 10 }, bucket: 'max' });
        max.add({ time: T0, levels });
        expect(max.valueAt(T0, 1000)).toBe(5);
        const last = new HeatmapGrid({ rows: { step: 10 }, bucket: 'last' });
        last.add({ time: T0, prices: [1000, 1004], sizes: [5, 2] });
        expect(last.valueAt(T0, 1000)).toBe(2);
    });

    it('reads dense values from a starting price, and a missing value as an empty cell, not a zero', () => {
        const g = new HeatmapGrid({ rows: { step: 1 } });
        g.add({ time: T0, from: 50, values: [1, NaN, 0, 4] });
        expect(g.valueAt(T0, 50.5)).toBe(1);
        expect(g.valueAt(T0, 51.5)).toBeNull();
        expect(g.valueAt(T0, 52.5)).toBe(0);
        expect(g.cellAt(T0, 53.2, MIN)).toEqual({ time: T0, end: T0 + MIN, low: 53, high: 54, value: 4 });
    });

    it('holds a column until the next one starts, or until its own end', () => {
        const g = new HeatmapGrid({ rows: { step: 1 } });
        g.add([
            { time: T0, values: [1] },
            { time: T0 + 5 * MIN, end: T0 + 6 * MIN, values: [2] },
        ]);
        expect(g.endAt(g.firstIndex)).toBe(T0 + 5 * MIN);
        expect(g.endAt(g.firstIndex + 1)).toBe(T0 + 6 * MIN);
        expect(g.cellAt(T0 + 4 * MIN, 0.5)?.value).toBe(1);
        expect(g.cellAt(T0 + 7 * MIN, 0.5)).toBeNull();
    });

    it('appends, replaces by time, and takes older history without renumbering the columns it holds', () => {
        const g = new HeatmapGrid({ rows: { step: 1 } });
        g.add([1, 2, 3].map((i) => ({ time: T0 + i * MIN, values: [i] })));
        const first = g.firstIndex;
        expect(g.size).toBe(3);
        g.add({ time: T0 + 3 * MIN, values: [30] }); // the forming column, updated
        expect(g.size).toBe(3);
        expect(g.valueAt(T0 + 3 * MIN, 0)).toBe(30);
        g.add({ time: T0 + 4 * MIN, values: [4] });
        expect(g.timeAt(first + 3)).toBe(T0 + 4 * MIN);
        g.add([{ time: T0 - MIN, values: [-1] }, { time: T0, values: [0] }]);
        expect(g.firstIndex).toBe(first - 2);
        expect(g.timeAt(first)).toBe(T0 + MIN); // the columns held kept their indices
        expect(g.indexAt(T0 + 2.5 * MIN)).toBe(first + 1);
        expect(g.indexAt(T0 - 10 * MIN)).toBe(g.firstIndex - 1);
    });

    it('drops the oldest columns past `maxColumns`, keeping the indices of the rest', () => {
        const g = new HeatmapGrid({ rows: { step: 1 }, maxColumns: 3 });
        for (let i = 0; i < 5; i += 1) g.add({ time: T0 + i * MIN, values: [i] });
        expect(g.size).toBe(3);
        expect(g.firstIndex).toBe(2);
        expect(g.timeAt(2)).toBe(T0 + 2 * MIN);
        g.trimBefore(T0 + 4 * MIN);
        expect(g.size).toBe(1);
    });

    it('journals what changed, so a reader re-reads one column after a tick', () => {
        const g = new HeatmapGrid({ rows: { step: 1 } });
        g.set([0, 1, 2].map((i) => ({ time: T0 + i * MIN, values: [i] })));
        const v = g.version;
        const structure = g.structure;
        expect(g.changedSince(v)).toBeNull();
        g.add({ time: T0 + 2 * MIN, values: [9] });
        g.add({ time: T0 + 3 * MIN, values: [3] });
        expect(g.changedSince(v)).toEqual([[2, 2], [3, 3]]);
        expect(g.structure).toBe(structure); // nothing was renumbered
        g.set([]);
        expect(g.changedSince(v)).toBe('all');
        expect(g.structure).toBe(structure + 1);
    });

    it('keeps telling a slow reader the columns that changed, however many writes it missed', () => {
        const g = new HeatmapGrid({ rows: { step: 1 } });
        g.set(Array.from({ length: 1000 }, (_, i) => ({ time: T0 + i * MIN, values: [i] })));
        // (A reader that took all of it at once, and has not asked what changed yet.)
        const v = g.version;
        // Two hundred columns written one by one, and a live one among them.
        for (let i = 0; i < 200; i += 1) g.add({ time: T0 + (500 - i) * MIN, values: [1] });
        g.add({ time: T0 + 999 * MIN, values: [2] });
        const changed = g.changedSince(v);
        expect(changed).not.toBe('all');
        const held = new Set<number>();
        for (const [a, b] of changed as Array<[number, number]>) for (let i = a; i <= b; i += 1) held.add(i);
        expect(held.size).toBe(201);
        expect(held.has(999) && held.has(301) && held.has(500)).toBe(true);
        // Once read, what follows is told apart from it.
        const now = g.version;
        for (let i = 0; i < 100; i += 1) g.add({ time: T0 + 300 * MIN, values: [i] });
        expect(g.changedSince(now)).toEqual([[300, 300], ...Array.from({ length: (g.changedSince(now) as unknown[]).length - 1 }, () => [300, 300])]);
        // Changes that touch nowhere cannot be joined: past what the journal holds, all of it.
        const last = g.version;
        for (let i = 0; i < 100; i += 1) g.add({ time: T0 + i * 3 * MIN, values: [i] });
        expect(g.changedSince(last)).toBe('all');
    });

    it.each(['max', 'last', 'mean'] as const)('pools two columns by the rule, whatever the signs, ties and empty cells (%s)', (aggregate) => {
        const values = [0, -0, 1, -1, 5, -5, 1e-30, -1e-30, 1e38, -9e37, 3e38, NaN];
        const pairs = values.flatMap((a) => values.map((b) => [a, b] as const));
        const g = new HeatmapGrid({ rows: { step: 1 }, aggregate });
        g.set([{ time: T0, values: pairs.map(([a]) => a) }, { time: T0 + MIN, values: pairs.map(([, b]) => b) }]);
        const pooled = g.column(1, 0)!.values;
        pairs.forEach(([a, b], i) => {
            const x = Math.fround(a);
            const y = Math.fround(b);
            const want = x !== x ? y : y !== y ? x : aggregate === 'last' ? y : aggregate === 'mean' ? (x + y) / 2 : Math.abs(y) > Math.abs(x) ? y : x;
            expect(pooled[i], `${a} and ${b}`).toBe(want !== want ? HEAT_EMPTY : Math.fround(want));
        });
    });

    it('tells its listeners once per write', () => {
        const g = new HeatmapGrid({ rows: { step: 1 } });
        let calls = 0;
        const off = g.onChange(() => (calls += 1));
        g.add([{ time: T0, values: [1] }, { time: T0 + MIN, values: [2] }]);
        expect(calls).toBe(1);
        off();
        g.clear();
        expect(calls).toBe(1);
    });
});

describe('HeatmapGrid pooled columns', () => {
    const fill = (g: HeatmapGrid, n: number): void => g.set(Array.from({ length: n }, (_, i) => ({ time: T0 + i * MIN, from: i % 2, values: [i + 1] })));

    it('pools pairs of columns over the union of their rows, keeping the value farthest from zero', () => {
        const g = new HeatmapGrid({ rows: { step: 1 } });
        g.set([
            { time: T0, from: 10, values: [1, -8] },
            { time: T0 + MIN, from: 11, values: [3, 2] },
        ]);
        const c = g.column(1, 0)!;
        expect(c.row0).toBe(10);
        expect(Array.from(c.values)).toEqual([1, -8, 2]);
        expect(g.column(1, 0)).toBe(c); // kept, not rebuilt
        expect(g.column(1, 5)).toBeNull();
    });

    it('follows `aggregate`', () => {
        const mean = new HeatmapGrid({ rows: { step: 1 }, aggregate: 'mean' });
        mean.set([{ time: T0, values: [2] }, { time: T0 + MIN, values: [4] }]);
        expect(mean.column(1, 0)!.values[0]).toBe(3);
        const last = new HeatmapGrid({ rows: { step: 1 }, aggregate: 'last' });
        last.set([{ time: T0, values: [2] }, { time: T0 + MIN, values: [4] }]);
        expect(last.column(1, 0)!.values[0]).toBe(4);
    });

    it('rebuilds only the pooled columns a write touched', () => {
        const g = new HeatmapGrid({ rows: { step: 1 } });
        fill(g, 8);
        const left = g.column(2, 0);
        const right = g.column(2, 1);
        g.add({ time: T0 + 7 * MIN, values: [100] });
        expect(g.column(2, 0)).toBe(left);
        expect(g.column(2, 1)).not.toBe(right);
        expect(Math.max(...g.column(2, 1)!.values)).toBe(100);
    });

    it('sees a column appended to a bucket that was read while still empty', () => {
        const g = new HeatmapGrid({ rows: { step: 1 } });
        fill(g, 2);
        expect(g.column(1, 1)).toBeNull();
        g.add({ time: T0 + 2 * MIN, values: [7] });
        expect(g.column(1, 1)!.values[0]).toBe(7);
    });
});

describe('HeatmapGrid distribution', () => {
    it('samples its values and bins them', () => {
        const g = new HeatmapGrid({ rows: { step: 1 } });
        g.set([{ time: T0, values: [0, 1, 2, 3, NaN, 10] }]);
        expect(Array.from(g.sample()).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 10]);
        const h = g.histogram(5);
        expect([h.min, h.max]).toEqual([0, 10]);
        expect(h.counts).toEqual([2, 2, 0, 0, 1]);
    });
});

describe('heatmap color scale', () => {
    it('builds a ramp from its first color to its last', () => {
        const lut = buildLut(['#000000', '#ffffff']);
        expect(Array.from(lut.subarray(0, 4))).toEqual([0, 0, 0, 255]);
        expect(Array.from(lut.subarray((LUT_SIZE - 1) * 4))).toEqual([255, 255, 255, 255]);
        expect(lut[128 * 4]).toBe(128);
        const reversed = buildLut(['#000000', '#ffffff'], true);
        expect(reversed[0]).toBe(255);
        const viridis = buildLut('viridis');
        expect(Array.from(viridis.subarray(0, 3))).toEqual([0x44, 0x01, 0x54]);
        expect(Array.from(viridis.subarray((LUT_SIZE - 1) * 4, LUT_SIZE * 4 - 1))).toEqual([0xfd, 0xe7, 0x25]);
    });

    it('keeps a ramp that fades to transparent from darkening on the way', () => {
        const lut = buildLut(['rgba(255,0,0,0)', 'rgba(255,0,0,1)']);
        expect(lut[100 * 4]).toBe(255);
        expect(lut[100 * 4 + 3]).toBe(100);
    });

    it('maps values between explicit bounds, clamping or hiding outside them', () => {
        const s = resolveScale({ min: 10, max: 20 });
        expect(colorIndex(s, 10)).toBe(0);
        expect(colorIndex(s, 15)).toBe(128);
        expect(colorIndex(s, 20)).toBe(255);
        expect(colorIndex(s, 5)).toBe(0);
        expect(colorIndex(s, 99)).toBe(255);
        const hidden = resolveScale({ min: 10, max: 20, below: 'hide', above: 'hide' });
        expect(colorIndex(hidden, 5)).toBe(-1);
        expect(colorIndex(hidden, 99)).toBe(-1);
        expect(colorIndex(hidden, 10)).toBe(0);
    });

    it('reads automatic bounds from the data, robust to a few extreme values by default', () => {
        const sample = Array.from({ length: 101 }, (_, i) => i);
        sample[100] = 1_000_000;
        const robust = resolveScale({}, sample);
        expect(robust.min).toBeCloseTo(2);
        expect(robust.max).toBeCloseTo(98);
        const full = resolveScale({ robust: false }, sample);
        expect([full.min, full.max]).toEqual([0, 1_000_000]);
        const half = resolveScale({ min: 0 }, sample);
        expect(half.min).toBe(0);
        expect(half.max).toBeCloseTo(98);
        expect(quantile([0, 10], 0.25)).toBe(2.5);
    });

    it('curves values before the ramp and keeps their sign', () => {
        expect(transformValue(-9, 1, 1)).toBe(-3);
        expect(transformValue(Math.E - 1, 2, 1)).toBeCloseTo(1);
        expect(transformValue(3, 3, 2)).toBe(9);
        const s = resolveScale({ min: 0, max: 100, transform: 'sqrt' });
        expect(rampPosition(s, 25)).toBeCloseTo(0.5);
    });

    it('cuts the ramp into flat classes', () => {
        const s = resolveScale({ min: 0, max: 1, steps: 4 });
        expect([0.1, 0.3, 0.6, 0.9, 1].map((v) => colorIndex(s, v))).toEqual([0, 85, 170, 255, 255]);
    });

    it('centers a diverging scale on `mid`, symmetric on both sides', () => {
        const s = resolveScale({ mid: 0, max: 10 });
        expect(rampPosition(s, 0)).toBe(0.5);
        expect(rampPosition(s, 10)).toBe(1);
        expect(rampPosition(s, -10)).toBe(0);
        expect(rampPosition(s, -5)).toBe(0.25);
        expect(rampPosition(s, 500)).toBe(1);
        const auto = resolveScale({ mid: 0, robust: false }, [-40, 3, 10]);
        expect([auto.min, auto.max]).toEqual([0, 40]);
        const threshold = resolveScale({ mid: 0, min: 2, max: 10, below: 'hide' });
        expect(rampPosition(threshold, 1)).toBe(-1);
        expect(rampPosition(threshold, -1)).toBe(-1);
    });

    it('decides contour lines: sorted levels or a step, a width in device pixels, a color', () => {
        expect(resolveContours(undefined, 1, '#ffffff')).toBeNull();
        expect(resolveContours({}, 1, '#ffffff')).toBeNull();
        const levels = resolveContours({ levels: [10, -5, NaN, 0], color: '#102030' }, 2, '#ffffff')!;
        expect([levels.step, levels.count, levels.px]).toEqual([0, 3, 2]);
        expect(Array.from(levels.levels.subarray(0, 3))).toEqual([-5, 0, 10]);
        expect(levels.rgba).toEqual([16, 32, 48, 255]);
        expect([-9, -5, -1, 0.5, 11].map((v) => contourBand(levels, v))).toEqual([0, 0, 1, 2, 3]);
        const step = resolveContours({ step: 25, levels: [1], width: 9 }, 1, 'rgba(255,255,255,0.5)')!;
        expect([step.step, step.count, step.px]).toEqual([25, 0, 3]);
        expect(step.rgba).toEqual([255, 255, 255, 128]);
        expect([-1, 0, 24, 25, 60].map((v) => contourBand(step, v))).toEqual([-1, 0, 0, 1, 2]);
        expect(resolveContours({ levels: Array.from({ length: 20 }, (_, i) => i) }, 1, '#000000')!.count).toBe(8);
    });

    it('sizes dots and beads from a sliver for the weakest value to the whole cell for the strongest', () => {
        expect(dotSize(0)).toBeGreaterThan(0.1);
        expect(dotSize(1)).toBe(1);
        expect(beadSize(1, 20)).toBe(1);
        expect(beadSize(0, 20)).toBeCloseTo(0.18);
        expect(beadSize(0, 2)).toBe(0.5); // never thinner than a pixel
    });

    it('sizes an ellipse flat for the weakest value, and wider than its cell for the strongest', () => {
        // The width starts at the cell's and gains a quarter; the height carries the value,
        // from a sliver to the whole row.
        expect([ellipseWidth(0), ellipseHeight(0)]).toEqual([1, 0.12]);
        expect(ellipseHeight(0.5)).toBeCloseTo(0.62);
        expect(ellipseWidth(1)).toBeCloseTo(1.27);
        expect(ellipseHeight(1)).toBe(1);
        // The part an ellipse inks whole stays inside its cell: only its soft edge reaches
        // into the next one.
        expect(ELLIPSE_EDGE).toBe(1 - ELLIPSE_FEATHER / 2);
        expect((ELLIPSE_EDGE - ELLIPSE_FEATHER / 2) * ellipseWidth(1)).toBeLessThan(1);
    });

    it('coarsens the canvas painter’s surface only past its pixel budget', () => {
        expect(surfaceStride(500 * 400)).toBe(1);
        expect(surfaceStride(900 * 480)).toBe(2);
        expect(surfaceStride(1920 * 1080)).toBe(3);
        expect(surfaceStride(3840 * 2160)).toBe(4);
        expect(surfaceStride(8000 * 8000)).toBe(4);
    });

    it('carries a second ramp for the cells below a split price', () => {
        const s = resolveScale({ min: 0, max: 1, palette: ['#000000', '#ff0000'], split: { at: 'last', below: ['#000000', '#00ff00'] } });
        expect(s.lutRows).toBe(2);
        expect(s.splitAt).toBe('last');
        expect(Array.from(s.lut.subarray((LUT_SIZE - 1) * 4, LUT_SIZE * 4))).toEqual([255, 0, 0, 255]);
        expect(Array.from(s.lut.subarray((2 * LUT_SIZE - 1) * 4))).toEqual([0, 255, 0, 255]);
        expect(resolveScale({}).id).not.toBe(resolveScale({}).id);
    });
});

/** A chart of `n` one-minute bars, `spacing` pixels each, the last bar against the right edge. */
function chart(n: number, spacing: number, width = 600, height = 400, dpr = 1): { coords: CoordinateSystem; times: number[] } {
    const coords = new CoordinateSystem();
    const times = Array.from({ length: n }, (_, i) => T0 + i * MIN);
    coords.setSize(width, height, dpr);
    coords.setBars(times);
    coords.setViewport({ barSpacing: spacing, rightOffset: 0.5 });
    return { coords, times };
}

const PANE = { top: 0, height: 400 };
const PRICES = { min: 100, max: 200 };

function perBar(times: number[], value: (i: number) => number[], from = 100): HeatmapColumn[] {
    return times.map((time, i) => ({ time, from, values: value(i) }));
}

describe('heatmap frame', () => {
    const base = { gap: [0, 0] as const, extendLast: false, maxSide: 4096, splitPrice: null };

    it('lands each column on its bar and each row on its prices', () => {
        const { coords, times } = chart(20, 10);
        const grid = new HeatmapGrid({ rows: { step: 10 } });
        grid.set(perBar(times, (i) => Array.from({ length: 10 }, (_, r) => i * 100 + r)));
        const f = new HeatFramer().compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!;
        expect(f.win.level).toBe(0);
        expect(f.win.rowFactor).toBe(1);
        // Bar 12's candle is centered on its logical index: the cell under it is column 12.
        const x = coords.logicalToX(12);
        const y = coords.priceToY(155, PRICES, PANE); // row [150, 160) = values index 5
        const cell = frameCellAt(f, x, y)!;
        expect(cell.value).toBe(1205);
        expect(cell.x1 - cell.x0).toBeCloseTo(10);
        expect(cell.y1 - cell.y0).toBeCloseTo(40);
        // The column spans the candle's slot: half a bar on each side of its center.
        expect(frameCellAt(f, x - 4.6, y)!.value).toBe(1205);
        expect(frameCellAt(f, x + 5.4, y)!.value).toBe(1305);
        expect(frameCellAt(f, x, coords.priceToY(145, PRICES, PANE))!.value).toBe(1204);
    });

    it('tells each pixel how far across its column and up its row it sits, and how large the cell is', () => {
        const { coords, times } = chart(20, 10);
        const grid = new HeatmapGrid({ rows: { step: 10 } });
        grid.set(perBar(times, () => Array.from({ length: 10 }, () => 1)));
        const f = new HeatFramer().compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!;
        // Bar 12's column covers ten pixels starting half a bar left of its center.
        const left = Math.round(coords.logicalToX(11.5));
        const c = slotOf(12, f.win.cols);
        expect(f.xmap[left * 2]).toBeCloseTo(c + 0.05);
        expect(f.xmap[(left + 9) * 2]).toBeCloseTo(c + 0.95);
        expect(f.xmap[left * 2 + 1]).toBeCloseTo(10);
        // Rows are 40 pixels tall; the fraction grows upward, toward higher prices.
        const y = Math.round(coords.priceToY(150, PRICES, PANE)); // the bottom edge of row [150, 160)
        const r = slotOf(15, f.win.rows);
        expect(f.ymap[(y - 1) * 2]).toBeCloseTo(r + 0.5 / 40);
        expect(f.ymap[(y - 40) * 2]).toBeCloseTo(r + 39.5 / 40);
        expect(f.ymap[(y - 1) * 2 + 1]).toBeCloseTo(40);
    });

    it('follows a logarithmic and an inverted price scale', () => {
        const { coords, times } = chart(20, 10);
        const grid = new HeatmapGrid({ rows: { step: 10 } });
        grid.set(perBar(times, () => Array.from({ length: 10 }, (_, r) => r)));
        const scale = { min: 100, max: 200, log: true, invert: true };
        const f = new HeatFramer().compute({ ...base, grid, coords, scale, bounds: PANE })!;
        for (const price of [104, 133, 178, 199]) {
            expect(frameCellAt(f, coords.logicalToX(5), coords.priceToY(price, scale, PANE))!.value).toBe(Math.floor((price - 100) / 10));
        }
    });

    it('places irregular rows by their edges', () => {
        const { coords, times } = chart(10, 20);
        const grid = new HeatmapGrid({ rows: { edges: [100, 105, 150, 200] } });
        grid.set(times.map((time) => ({ time, values: [1, 2, 3] })));
        const f = new HeatFramer().compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!;
        const at = (price: number): number | null | undefined => frameCellAt(f, coords.logicalToX(3), coords.priceToY(price, PRICES, PANE))?.value;
        expect([at(102), at(120), at(190)]).toEqual([1, 2, 3]);
    });

    it('pools columns and rows when several share a pixel, so the window stays about screen-sized', () => {
        const { coords, times } = chart(5000, 0.5, 600, 400);
        const grid = new HeatmapGrid({ rows: { step: 0.01 } });
        // 10,000 rows of 0.01 between 100 and 200: 25 rows per pixel.
        const wall = new Float32Array(10_000);
        grid.set(times.map((time, i) => ({ time, from: 100, values: i === 4000 ? wall.map((_, r) => (r === 5003 ? 999 : 0)) : wall })));
        const f = new HeatFramer().compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!;
        expect(f.win.level).toBeGreaterThanOrEqual(1);
        expect(f.win.rowFactor).toBeGreaterThanOrEqual(32);
        expect(f.win.cols).toBeLessThanOrEqual(1200);
        expect(f.win.rows).toBeLessThanOrEqual(800);
        // The one large value survives both poolings: it shows in the pixel of its pooled row.
        const pooledRow = Math.floor(15_003 / f.win.rowFactor);
        const price = (pooledRow + 0.5) * f.win.rowFactor * 0.01;
        const cell = frameCellAt(f, coords.logicalToX(4000), coords.priceToY(price, PRICES, PANE))!;
        expect(cell.value).toBe(999);
    });

    it('pools columns that cover only part of the view by the pixels they cover, so a thin wall there stays visible', () => {
        // A live book that started ten bars ago: 600 one-second columns over 100 of the
        // view's 1,200 pixels. Six columns share each pixel.
        const { coords, times } = chart(120, 10, 1200, 400);
        const grid = new HeatmapGrid({ rows: { step: 10 }, columnMs: 1000 });
        const start = times[110]! - MIN / 2;
        grid.set(Array.from({ length: 600 }, (_, i) => ({ time: start + i * 1000, from: 100, values: [i === 301 ? 999 : 1] })));
        const f = new HeatFramer().compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!;
        expect(f.win.level).toBeGreaterThanOrEqual(3);
        // The wall is one column of the six in its pixel: pooled, it colors that pixel.
        // A column starts half a bar left of where its time's candle would be centered.
        const x = coords.logicalToX(coords.timeToLogical(start + 301 * 1000 + 500) - 0.5);
        expect(frameCellAt(f, x, coords.priceToY(105, PRICES, PANE))!.value).toBe(999);
    });

    describe('the bar before a break in trading', () => {
        const DAY = 24 * 60 * MIN;
        /** Two sessions of ten bars, a day apart, ten pixels a bar; bars of `bar` minutes. */
        function sessions(bar = 1): { coords: CoordinateSystem; times: number[]; frame: (columns: HeatmapColumn[]) => (x: number) => { value: number; width: number } | null } {
            const coords = new CoordinateSystem();
            const times = [0, DAY].flatMap((day) => Array.from({ length: 10 }, (_, i) => T0 + day + i * bar * MIN));
            coords.setSize(600, 400, 1);
            coords.setBars(times);
            coords.setViewport({ barSpacing: 10, rightOffset: 0.5 });
            const frame = (columns: HeatmapColumn[]) => {
                const grid = new HeatmapGrid({ rows: { step: 100 } });
                grid.set(columns);
                const f = new HeatFramer().compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!;
                return (x: number) => {
                    const cell = frameCellAt(f, x, 200);
                    return cell && cell.value !== null ? { value: cell.value, width: Math.round(cell.x1 - cell.x0) } : null;
                };
            };
            return { coords, times, frame };
        }

        it('has its column as wide as any other', () => {
            const { coords, times, frame } = sessions();
            const at = frame(times.map((time, i) => ({ time, end: time + MIN, from: 100, values: [i + 1] })));
            for (let i = 0; i < 20; i += 1) {
                for (const across of [-4, 0, 4]) expect(at(coords.logicalToX(i) + across), `bar ${i}`).toEqual({ value: i + 1, width: 10 });
            }
        });

        it('shows the columns shorter than a bar side by side, and none of those recorded during the break', () => {
            const { coords, times, frame } = sessions(5);
            const last = times[9]!;
            // Minutes on five-minute bars, going on for three after the close.
            const at = frame(Array.from({ length: 8 }, (_, i) => ({ time: last + i * MIN, end: last + (i + 1) * MIN, from: 100, values: [i + 1] })));
            const left = coords.logicalToX(9) - 5;
            expect([1, 3, 5, 7, 9].map((x) => at(left + x)?.value)).toEqual([1, 2, 3, 4, 5]);
            expect(at(coords.logicalToX(10))).toBeNull();
        });

        it('keeps a column that ends within its bar short of the bar', () => {
            const { coords, times, frame } = sessions(5);
            const at = frame([{ time: times[9]!, end: times[9]! + 2.5 * MIN, from: 100, values: [3] }]);
            const left = coords.logicalToX(9) - 5;
            expect([1, 4, 6, 9].map((x) => at(left + x)?.value)).toEqual([3, 3, undefined, undefined]);
        });

        it('leaves bars of uneven length, such as months, to the calendar', () => {
            const coords = new CoordinateSystem();
            const times = Array.from({ length: 13 }, (_, i) => Date.UTC(2026, i, 1));
            coords.setSize(600, 400, 1);
            coords.setBars(times);
            coords.setViewport({ barSpacing: 40, rightOffset: 0.5 });
            const grid = new HeatmapGrid({ rows: { step: 100 } });
            grid.set(times.map((time, i) => ({ time, end: Date.UTC(2026, i + 1, 1), from: 100, values: [i + 1] })));
            const f = new HeatFramer().compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!;
            for (let i = 0; i < 12; i += 1) for (const across of [-19, 19]) expect(frameCellAt(f, coords.logicalToX(i) + across, 200)?.value).toBe(i + 1);
        });
    });

    describe('a stretch that holds no column, seen from far', () => {
        /**
         * 2,000 one-minute bars over 500 pixels. `held` columns on the first bars (7 in
         * the row at 155), nothing for 900 bars, then one column on bar 1900 (9 in the row
         * at 125). Every column says where it ends, so the stretch between is empty.
         */
        function gapped(held: number, rightOffset = 0.5): { f: NonNullable<ReturnType<HeatFramer['compute']>>; at: (bar: number, price: number) => number | null | undefined; grid: HeatmapGrid; times: number[] } {
            const { coords, times } = chart(2000, 0.25, 500, 400);
            coords.setViewport({ barSpacing: 0.25, rightOffset });
            const grid = new HeatmapGrid({ rows: { step: 10 }, aggregate: 'max' });
            const cols: HeatmapColumn[] = [];
            for (let i = 0; i < held; i += 1) cols.push({ time: times[i]!, end: times[i]! + MIN, prices: [155], sizes: [7] });
            cols.push({ time: times[1900]!, end: times[1900]! + MIN, prices: [125], sizes: [9] });
            grid.set(cols);
            const f = new HeatFramer().compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!;
            const at = (bar: number, price: number): number | null | undefined => frameCellAt(f, coords.logicalToX(bar), coords.priceToY(price, PRICES, PANE))?.value;
            return { f, at, grid, times };
        }

        // Pooled four to a bucket, the last held column and the far one share a bucket for
        // three of every four counts, and stand in buckets of their own for the fourth.
        it.each([996, 997, 998, 999, 1000, 1001])('stays empty, wherever the columns fall in their buckets (%i held)', (held) => {
            const { f, at, grid, times } = gapped(held);
            expect(f.win.level).toBeGreaterThanOrEqual(1);
            expect(grid.valueAt(times[1400]!, 155)).toBeNull();
            for (const bar of [1010, 1200, 1400, 1650, 1890]) {
                expect(at(bar, 155), `bar ${bar}, the held columns' row`).toBeUndefined();
                expect(at(bar, 125), `bar ${bar}, the far column's row`).toBeUndefined();
            }
            // The columns on each side are still where they belong.
            expect(at(500, 155)).toBe(7);
            expect(at(held - 8, 155)).toBe(7);
            expect(at(1900, 125)).toBe(9);
        });

        it.each([997, 998, 999, 1000])('stays empty up to the edge of the view when the next column is past it (%i held)', (held) => {
            // Scrolled 400 bars back: the view ends on bar 1599, inside the stretch, and the
            // far column is off screen to the right.
            const { f, at } = gapped(held, -399.5);
            expect(f.win.level).toBeGreaterThanOrEqual(1);
            for (const bar of [1010, 1200, 1400, 1590]) expect(at(bar, 155), `bar ${bar}`).toBeUndefined();
            expect(f.xmap[(f.wPx - 1) * 2]).toBe(-1);
            expect(at(500, 155)).toBe(7);
        });

        it('counts for nothing when columns are pooled: they share the pixels they cover', () => {
            // 1,000 columns over 250 of the 500 pixels, and one more far to the right. Pooled
            // by the pixels from the first column to the last, they would be two to a pixel.
            const { f } = gapped(1000);
            expect(f.win.level).toBe(3);
            const painted = new Set<number>();
            for (let i = 0; i < f.xRunCount; i += 1) for (let px = f.xRuns[i * 3 + 1]!; px < f.xRuns[i * 3 + 2]!; px += 1) painted.add(px);
            expect(painted.size).toBeGreaterThanOrEqual(250);
            expect(painted.size).toBeLessThanOrEqual(252);
        });

        it('is as wide as it is: two columns a pixel apart are not kept apart', () => {
            // Columns every bar, each ending where the next starts but for one that ends
            // a second early: nothing a pixel can show.
            const { coords, times } = chart(2000, 0.25, 500, 400);
            const grid = new HeatmapGrid({ rows: { step: 10 }, aggregate: 'max' });
            grid.set(times.map((time, i) => ({ time, end: time + (i === 1000 ? MIN - 1000 : MIN), prices: [155], sizes: [7] })));
            const f = new HeatFramer().compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!;
            for (let px = 0; px < f.wPx; px += 1) expect(f.xmap[px * 2], `pixel ${px}`).toBeGreaterThanOrEqual(0);
        });
    });

    it('pools rows that cover only part of the pane by the pixels they cover', () => {
        // 4,000 rows of 0.001 between 150 and 154: a 25th of the pane, 16 pixels.
        const { coords, times } = chart(20, 10);
        const grid = new HeatmapGrid({ rows: { step: 0.001 } });
        grid.set(times.map((time) => ({ time, from: 150, values: Float32Array.from({ length: 4000 }, (_, r) => (r === 2222 ? 999 : 1)) })));
        const f = new HeatFramer().compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!;
        expect(f.win.rowFactor).toBeGreaterThanOrEqual(256);
        expect(frameCellAt(f, coords.logicalToX(5), coords.priceToY(152.2225, PRICES, PANE))!.value).toBe(999);
    });

    it('gives a pixel right on the edge of two rows to the upper one, whatever the arithmetic says', () => {
        // A pane 60 pixels tall over 24 rows of 5: at 1.25 device pixels to one, some pixels
        // sit right on an edge, and their prices come out a rounding step under it.
        const { coords, times } = chart(20, 10, 600, 100, 1.25);
        const grid = new HeatmapGrid({ rows: { step: 5, origin: 2.5 } });
        grid.set(times.map((time) => ({ time, from: 5, values: Array.from({ length: 24 }, (_, r) => r) })));
        const pane = { top: 20, height: 60 };
        const scale = { min: 2.5, max: 122.5 };
        const f = new HeatFramer().compute({ ...base, grid, coords, scale, bounds: pane })!;
        let onEdge = 0;
        for (let py = 0; py < f.hPx; py += 1) {
            const at = (coords.yToPrice(pane.top + (py + 0.5) / 1.25, scale, pane) - 2.5) / 5;
            if (Math.abs(at - Math.round(at)) > 1e-9) continue;
            onEdge += 1;
            expect(frameCellAt(f, coords.logicalToX(10), pane.top + (py + 0.5) / 1.25)?.value ?? null, `pixel ${py}`).toBe(at > 23.5 ? null : Math.round(at));
        }
        expect(onEdge).toBeGreaterThanOrEqual(3);
    });

    it('gives every pixel of a row the same height, the one between its two edges', () => {
        const { coords, times } = chart(10, 20, 600, 120);
        const pane = { top: 0, height: 120 };
        const edges = [100, 100.8, 112, 112.9, 130, 131, 160, 160.7, 200];
        const grid = new HeatmapGrid({ rows: { edges } });
        grid.set(times.map((time) => ({ time, values: edges.slice(1).map(() => 1) })));
        const f = new HeatFramer().compute({ ...base, grid, coords, scale: PRICES, bounds: pane })!;
        const heights = new Map<number, Set<number>>();
        for (let py = 0; py < f.hPx; py += 1) {
            const wc = f.ymap[py * 2]!;
            if (wc < 0) continue;
            const row = Math.floor(wc);
            if (!heights.has(row)) heights.set(row, new Set());
            heights.get(row)!.add(f.ymap[py * 2 + 1]!);
        }
        for (const [row, seen] of heights) {
            expect(seen.size, `row ${row}`).toBe(1);
            expect([...seen][0]).toBeCloseTo(((edges[row + 1]! - edges[row]!) / 100) * 120, 4);
        }
        expect(heights.size).toBeGreaterThanOrEqual(5);
    });

    it('rewrites one column when a live grid at its column limit drops its oldest for a new one', () => {
        const { coords, times } = chart(400, 6);
        const grid = new HeatmapGrid({ rows: { step: 10 }, maxColumns: 400 });
        grid.set(perBar(times, (i) => [i]));
        const framer = new HeatFramer();
        const a = framer.compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!.win;
        expect(a.b0).toBeGreaterThan(grid.firstIndex); // the oldest column is left of the window
        grid.add({ time: times[399]! + MIN, from: 100, values: [888] });
        expect(grid.size).toBe(400);
        const b = framer.compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!.win;
        expect(b.id).toBe(a.id);
        // The chart has no bar for the new column yet: it sits past the view, held or not.
        expect(b.writes.every((w) => w.c1 - w.c0 === 1)).toBe(true);
        expect(windowValue(b, 400, 10)).toBe(888);
    });

    /** How many cells the latest frame wrote. */
    const written = (w: HeatWindow): number => w.writes.reduce((n, b) => n + (b.c1 - b.c0) * (b.s1 - b.s0), 0);

    it('writes only what came into view on a pan, however many cells the view holds', () => {
        // About a cell per device pixel on a 2x display: over two million cells in view.
        const { coords, times } = chart(9000, 0.5, 1920, 1080, 2);
        const pane = { top: 0, height: 1080 };
        const grid = new HeatmapGrid({ rows: { step: 100 / 2160 } });
        const values = new Float32Array(4400).fill(1);
        grid.set(times.map((time) => ({ time, from: 50, values })));
        const framer = new HeatFramer();
        const at = (rightOffset: number, scale = PRICES): HeatWindow => {
            coords.setViewport({ barSpacing: 0.5, rightOffset });
            return framer.compute({ ...base, maxSide: 8192, grid, coords, scale, bounds: pane })!.win;
        };
        const first = at(-500);
        const id = first.id;
        const inView = written(first);
        expect(inView).toBeGreaterThan(2_000_000);
        for (let k = 1; k <= 30; k += 1) {
            // Forty bars a step, back through time: twenty columns, two bars to each.
            const w = at(-500 - k * 40);
            expect(w.id).toBe(id);
            expect(w.level).toBe(1);
            expect(written(w)).toBeLessThanOrEqual(21 * w.rows);
        }
        // Forward again over columns still held: nothing to write.
        const { rev } = at(-1700);
        expect(at(-1690).rev).toBe(rev);
        // The price scale moves by a tenth of the pane: the rows that came into view and
        // some more for the next step, on the columns held, and none of the others.
        const w = at(-1690, { min: 110, max: 210 });
        expect(w.id).toBe(id);
        expect(written(w)).toBeLessThan(inView / 2);
    });

    it('makes a store the painter can take when the painter changes', () => {
        // Built for a painter without a limit to speak of, then painted by one with a lower
        // limit than the store is wide, on a pane that has become narrower.
        const times = Array.from({ length: 6000 }, (_, i) => T0 + i * MIN);
        const grid = new HeatmapGrid({ rows: { step: 10 } });
        grid.set(perBar(times, (i) => [i]));
        const framer = new HeatFramer();
        const at = (width: number, maxSide: number): [cols: number, newest: number | null] => {
            const coords = new CoordinateSystem();
            coords.setSize(width, 400, 1);
            coords.setBars(times);
            coords.setViewport({ barSpacing: 1.1, rightOffset: 0.5 });
            const f = framer.compute({ ...base, maxSide, grid, coords, scale: PRICES, bounds: PANE })!;
            return [f.win.cols, frameCellAt(f, coords.logicalToX(5999), coords.priceToY(105, PRICES, PANE))!.value];
        };
        expect(at(4400, 8192)).toEqual([expect.any(Number), 5999]);
        expect(at(4400, 8192)[0]).toBeGreaterThan(4096);
        const [cols, newest] = at(3200, 4096);
        expect(cols).toBeLessThanOrEqual(4096);
        expect(newest).toBe(5999);
    });

    it('keeps a store of the size of what a heatmap shows, on a pane of any size', () => {
        const { coords, times } = chart(20, 150, 3400, 1800);
        const grid = new HeatmapGrid({ rows: { step: 10 } });
        grid.set(perBar(times, () => Array.from({ length: 10 }, () => 1)));
        const w = new HeatFramer().compute({ ...base, maxSide: 8192, grid, coords, scale: PRICES, bounds: { top: 0, height: 1800 } })!.win;
        expect(w.data.length).toBeLessThan(100_000);
    });

    it('goes through every zoom with a few stores, on a pane with more pixels than a store has cells', () => {
        const { coords, times } = chart(12_000, 1, 2560, 1440, 2);
        const grid = new HeatmapGrid({ rows: { step: 0.1 } });
        const values = new Float32Array(1000).fill(1);
        grid.set(times.map((time) => ({ time, from: 100, values })));
        const framer = new HeatFramer();
        const stores = new Set<number>();
        for (let turn = 0; turn < 3; turn += 1) {
            for (let k = 0; k <= 80; k += 1) {
                coords.setViewport({ barSpacing: 40 * 0.9 ** (k <= 40 ? k : 80 - k), rightOffset: 0.5 });
                stores.add(framer.compute({ ...base, maxSide: 8192, grid, coords, scale: PRICES, bounds: { top: 0, height: 1440 } })!.win.id);
            }
        }
        expect(stores.size).toBeLessThanOrEqual(5);
    });

    it('shows books of a step far finer than a pixel, at prices far apart', () => {
        // Levels of a billionth, a thousand apart from bar to bar: a pixel holds a hundred
        // billion rows, and a column has something in 400 of them.
        const { coords, times } = chart(20, 10);
        const grid = new HeatmapGrid({ rows: { step: 1e-9 } });
        const values = new Float32Array(400).fill(1);
        values[222] = 999;
        grid.set(times.map((time, i) => ({ time, from: 60_000 + i * 1000, values })));
        const scale = { min: 50_000, max: 90_000 };
        const f = new HeatFramer().compute({ ...base, grid, coords, scale, bounds: PANE })!;
        const seen: Array<number | null> = [];
        const x = coords.logicalToX(5);
        for (let y = 0; y < 400; y += 1) seen.push(frameCellAt(f, x, y + 0.5)?.value ?? null);
        expect(seen.filter((v) => v !== null).every((v) => v === 999)).toBe(true);
        expect(seen.indexOf(999)).toBeCloseTo(coords.priceToY(65_000, scale, PANE), -1);
    });

    it('writes two changed columns, not the ones between them', () => {
        const { coords, times } = chart(200, 6);
        const grid = new HeatmapGrid({ rows: { step: 10 } });
        grid.set(perBar(times, (i) => [i]));
        const framer = new HeatFramer();
        const compute = (): HeatWindow => framer.compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!.win;
        compute();
        grid.add([{ time: times[120]!, from: 100, values: [1] }, { time: times[199]!, from: 100, values: [2] }]);
        const w = compute();
        expect(w.writes.map((b) => [b.c0, b.c1])).toEqual([[slotOf(120, w.cols), slotOf(120, w.cols) + 1], [slotOf(199, w.cols), slotOf(199, w.cols) + 1]]);
        expect([windowValue(w, 120, 10), windowValue(w, 199, 10)]).toEqual([1, 2]);
    });

    describe('kept through a journey', () => {
        /** Numbers that look random and are the same on every run. */
        function rng(seed: number): () => number {
            let x = Math.floor(seed * 2654435761) >>> 0;
            return () => {
                x = (x + 0x6d2b79f5) >>> 0;
                let t = Math.imul(x ^ (x >>> 15), 1 | x);
                t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
                return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
            };
        }

        // The framer keeps its cells from one frame to the next, and says which it wrote so
        // that the GPU's copy follows. Both must be what a framer that starts here would have,
        // whatever the chart and the data did on the way.
        it.each([1, 2, 3, 4, 5, 6, 7, 8])('shows what a new window shows, and tells the GPU painter every cell it wrote (journey %i)', (seed) => {
            const r = rng(seed);
            const bars = 3000;
            const times = Array.from({ length: bars }, (_, i) => T0 + i * MIN);
            const coords = new CoordinateSystem();
            coords.setSize(300, 200, seed % 2 ? 1 : 1.5);
            coords.setBars(times);
            const edges = seed % 4 === 0 ? Array.from({ length: 160 }, (_, i) => 60 + i + (i % 3) * 0.2) : null;
            const step = [0.25, 1, 0.05][seed % 3]!;
            const grid = new HeatmapGrid({ rows: edges ? { edges } : { step }, aggregate: (['max', 'last', 'mean'] as const)[seed % 3], maxColumns: seed === 5 ? 1500 : 0 });
            const column = (i: number): HeatmapColumn => {
                const n = edges ? 159 : 20 + Math.floor(r() * 300);
                return { time: times[i]!, from: 100 + Math.round((r() - 0.5) * 80), values: Array.from({ length: n }, () => (r() < 0.2 ? NaN : Math.round(r() * 200 - 60))) };
            };
            // The recent half first: the older one arrives on the way.
            let oldest = 1500;
            let newest = 2900;
            grid.set(Array.from({ length: newest - oldest }, (_, i) => column(oldest + i)));
            const framer = new HeatFramer();
            let gpu = new Float32Array(0);
            let gpuId = 0;
            let gpuRev = 0;
            let barSpacing = 1.3;
            let rightOffset = -200;
            let mid = 130;
            let half = 30;
            const seen = { wraps: 0, stores: 0 };
            for (let k = 0; k < 160; k += 1) {
                const what = r();
                if (what < 0.45) rightOffset += (r() - 0.5) * (200 / barSpacing);
                else if (what < 0.55) rightOffset = -r() * 2600;
                else if (what < 0.65) barSpacing = Math.min(40, Math.max(0.08, barSpacing * 2 ** ((r() - 0.5) * 3)));
                else if (what < 0.8) mid += (r() - 0.5) * half;
                else if (what < 0.85) half = 2 + r() * 60;
                else if (what < 0.9 && oldest > 0) {
                    const n = Math.min(oldest, 1 + Math.floor(r() * 300));
                    grid.add(Array.from({ length: n }, (_, i) => column(oldest - n + i)));
                    oldest -= n;
                } else if (what < 0.95 && newest < bars) {
                    grid.add(column(newest));
                    newest += 1;
                } else for (let i = Math.floor(r() * 90); i >= 0; i -= 1) grid.add(column(oldest + Math.floor(r() * (newest - oldest))));
                rightOffset = Math.min(20, Math.max(-2800, rightOffset));
                mid = Math.min(200, Math.max(70, mid));
                coords.setViewport({ barSpacing, rightOffset });
                const input = { ...base, maxSide: 8192, grid, coords, scale: { min: mid - half, max: mid + half }, bounds: { top: 0, height: 200 } };
                const f = framer.compute(input);
                const fresh = new HeatFramer().compute(input);
                expect(f === null, `step ${k}`).toBe(fresh === null);
                if (!f || !fresh) continue;
                const { win } = f;
                // Follow the store the way the GPU painter does.
                if (win.id !== gpuId) {
                    gpu = win.data.slice();
                    seen.stores += 1;
                } else if (win.rev === gpuRev + 1) {
                    for (const b of win.writes) for (let c = b.c0; c < b.c1; c += 1) gpu.set(win.data.subarray(c * win.rows + b.s0, c * win.rows + b.s1), c * win.rows + b.s0);
                } else expect(win.rev, `step ${k}`).toBe(gpuRev);
                gpuId = win.id;
                gpuRev = win.rev;
                if (slotOf(win.b0, win.cols) > slotOf(win.b1 - 1, win.cols)) seen.wraps += 1;

                expect([win.level, win.rowFactor], `step ${k}`).toEqual([fresh.win.level, fresh.win.rowFactor]);
                let wrong = 0;
                for (let b = win.b0; b < win.b1; b += 1) {
                    for (let row = win.r0; row < win.r1; row += 1) {
                        const at = slotOf(b, win.cols) * win.rows + slotOf(row, win.rows);
                        if (gpu[at] !== win.data[at]) wrong += 1;
                    }
                }
                expect(wrong, `step ${k}: cells the GPU painter was not told of`).toBe(0);
                // Every cell in view, and the ones around it that marks blend with.
                for (let b = fresh.win.b0; b < fresh.win.b1; b += 1) {
                    for (let row = fresh.win.r0; row < fresh.win.r1; row += 1) {
                        const at = slotOf(b, win.cols) * win.rows + slotOf(row, win.rows);
                        const want = slotOf(b, fresh.win.cols) * fresh.win.rows + slotOf(row, fresh.win.rows);
                        if (win.data[at] !== fresh.win.data[want]) wrong += 1;
                    }
                }
                expect(wrong, `step ${k}: cells that differ from a new window's`).toBe(0);
                // And the pixels point at them.
                for (let x = 0; x < f.wPx; x += 7) {
                    for (let y = 0; y < f.hPx; y += 11) {
                        const a = frameCellAt(f, (x + 0.5) / f.dpr, (y + 0.5) / f.dpr);
                        const b = frameCellAt(fresh, (x + 0.5) / f.dpr, (y + 0.5) / f.dpr);
                        if (a?.b !== b?.b || a?.r !== b?.r || a?.value !== b?.value) wrong += 1;
                    }
                }
                expect(wrong, `step ${k}: pixels that show another cell`).toBe(0);
            }
            // The journey went through what it is meant to: a store that wrapped, and only one.
            expect(seen.wraps).toBeGreaterThan(20);
            expect(seen.stores).toBe(1);
        });
    });

    it('keeps its window through a pan and rewrites one column on a live tick', () => {
        const { coords, times } = chart(200, 6);
        const grid = new HeatmapGrid({ rows: { step: 10 } });
        grid.set(perBar(times, (i) => [i]));
        const framer = new HeatFramer();
        const a = framer.compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!.win;
        coords.setViewport({ barSpacing: 6, rightOffset: 8 });
        const b = framer.compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!.win;
        expect(b.id).toBe(a.id);
        expect(b.rev).toBe(a.rev);

        const rev = b.rev;
        grid.add({ time: times[199]!, from: 100, values: [777] });
        const c = framer.compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!.win;
        expect(c.id).toBe(a.id);
        expect(c.rev).toBe(rev + 1);
        expect(c.writes.map((b) => [b.c0, b.c1])).toEqual([[slotOf(199, c.cols), slotOf(199, c.cols) + 1]]);
        expect(windowValue(c, 199, 10)).toBe(777);

        // A new column takes the place kept on the right of the view.
        grid.add({ time: times[199]! + MIN, from: 100, values: [888] });
        const d = framer.compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!.win;
        expect(d.id).toBe(a.id);
        expect(d.data[slotOf(200, d.cols) * d.rows + slotOf(10, d.rows)]).toBe(888);
    });

    it('leaves a gap between cells, runs the last column to the edge, and marks the pixels below a split price', () => {
        const { coords, times } = chart(20, 20);
        coords.setViewport({ barSpacing: 20, rightOffset: 5 });
        const grid = new HeatmapGrid({ rows: { step: 10 } });
        grid.set(perBar(times, () => Array.from({ length: 10 }, () => 1)));
        const plain = new HeatFramer().compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })!;
        const gapped = new HeatFramer().compute({ ...base, gap: [2, 2], extendLast: true, splitPrice: 150, grid, coords, scale: PRICES, bounds: PANE })!;
        const edge = Math.round(coords.logicalToX(10.5)); // where bars 10 and 11 meet
        expect(plain.xmap[(edge - 1) * 2]).not.toBe(-1);
        expect(gapped.xmap[(edge - 1) * 2]).toBe(-1);
        expect(gapped.xmap[edge * 2]).toBe(-1);
        expect(plain.xmap[(plain.wPx - 1) * 2]).toBe(-1); // past the last column
        expect(Math.floor(gapped.xmap[(gapped.wPx - 1) * 2]!)).toBe(slotOf(19, gapped.win.cols));
        const rowEdge = Math.round(coords.priceToY(150, PRICES, PANE));
        expect(gapped.ymap[rowEdge * 2]).toBe(-1);
        expect(gapped.ymap[(rowEdge - 20) * 2 + 1]).toBeGreaterThan(0); // above 150
        expect(gapped.ymap[(rowEdge + 20) * 2 + 1]).toBeLessThan(0); // below it
        expect(gapOf({ gap: 2, mark: 'smooth' })).toEqual([2, 0]);
    });

    it('has nothing to paint when no cell is on screen', () => {
        const { coords, times } = chart(20, 10);
        const grid = new HeatmapGrid({ rows: { step: 10 } });
        const framer = new HeatFramer();
        expect(framer.compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })).toBeNull();
        grid.set(perBar(times, () => [1], 5000)); // far above the visible prices
        expect(framer.compute({ ...base, grid, coords, scale: PRICES, bounds: PANE })).toBeNull();
    });
});

describe('defineHeatmap', () => {
    afterEach(() => {
        for (const id of ['test.heat', 'test.front', HEATMAP_OVERLAY_ID]) unregisterRendererLayer(id);
        for (const id of ['test.heat', 'test.front']) unregisterNativeIndicator(id);
    });

    /** A context that records what the indicator pushes to its layer. */
    function fakeContext(): { ctx: NativeIndicatorContext; pushed: unknown[]; emitted: number; outputs: unknown[] } {
        const out = { pushed: [] as unknown[], emitted: 0, outputs: [] as unknown[], ctx: null as unknown as NativeIndicatorContext };
        out.ctx = {
            id: 'native-1',
            symbol: 'BTCUSDT',
            timeframe: '15',
            live: true,
            bars: () => [],
            data: {} as NativeIndicatorContext['data'],
            emit: (o) => {
                out.emitted += 1;
                out.outputs.push(o);
            },
            pushData: (d) => void out.pushed.push(d),
            setStatus: () => {},
        };
        return out;
    }

    it('registers a native indicator and a layer under the type, behind the candles by default', () => {
        const off = defineHeatmap({ type: 'test.heat', title: 'Heat', inputs: [{ key: 'step', title: 'Step', type: 'float', defval: 25 }], source: () => {} });
        defineHeatmap({ type: 'test.front', title: 'Front', placement: 'front', pane: 'new', multiInstance: true, source: () => {} });
        const d = getNativeIndicator('test.heat')!;
        expect([d.title, d.paneHint, d.overlay, d.multiInstance]).toEqual(['Heat', 'price', true, undefined]);
        expect(d.defaultInputs()).toEqual({ step: 25 });
        const front = getNativeIndicator('test.front')!;
        expect([front.paneHint, front.overlay, front.multiInstance]).toEqual(['new', false, true]);
        const layers = rendererLayers();
        expect(layers.find((l) => l.id === 'test.heat')?.placement).toBe('below-data');
        expect(layers.find((l) => l.id === 'test.front')?.placement).toBe('above-data');
        // The readout and the color bars sit over every heatmap, wherever it is stacked.
        expect(layers.find((l) => l.id === HEATMAP_OVERLAY_ID)?.placement).toBe('top');
        off();
        expect(getNativeIndicator('test.heat')).toBeUndefined();
        expect(rendererLayers().some((l) => l.id === 'test.heat')).toBe(false);
    });

    it('hands the layer its grid and view, coalesces a burst of writes, and blanks the layer while hidden', async () => {
        let source: HeatmapSourceContext | null = null;
        const calls: string[] = [];
        defineHeatmap({
            type: 'test.heat',
            title: 'Heat',
            inputs: [{ key: 'step', title: 'Step', type: 'float', defval: 25 }],
            grid: (inputs) => ({ rows: { step: inputs.step as number } }),
            view: (inputs) => ({ mark: 'beads', scale: { min: inputs.step as number } }),
            source: (ctx) => {
                source = ctx;
                return { onInputs: () => calls.push('inputs'), suspend: () => calls.push('suspend'), resume: () => calls.push('resume'), stop: () => calls.push('stop') };
            },
        });
        const out = fakeContext();
        const { ctx, pushed } = out;
        const instance = getNativeIndicator('test.heat')!.create();
        instance.start(ctx, { step: 25 });
        const src = source! as HeatmapSourceContext;
        expect(src.inputs).toEqual({ step: 25 });
        expect(pushed).toHaveLength(1);
        const first = pushed[0] as HeatmapPayload;
        expect(first.grid).toBe(src.grid);
        expect(first.view).toEqual({ mark: 'beads', scale: { min: 25 } });
        expect(src.grid.rowOf(60)).toBe(2);

        for (let i = 0; i < 5; i += 1) src.grid.add({ time: T0 + i * MIN, values: [i] });
        src.setView({ opacity: 0.5 });
        expect(pushed).toHaveLength(1);
        await Promise.resolve();
        expect(pushed).toHaveLength(2);
        expect((pushed[1] as HeatmapPayload).view).toEqual({ mark: 'beads', scale: { min: 25 }, opacity: 0.5 });

        // A scale bound sent from the data side changes that bound and keeps the rest of the scale.
        src.setView({ scale: { max: 90 } });
        src.setView({ scale: { steps: 4 } });
        await Promise.resolve();
        expect((pushed[2] as HeatmapPayload).view).toEqual({ mark: 'beads', scale: { min: 25, max: 90, steps: 4 }, opacity: 0.5 });

        instance.setInputs({ step: 50 });
        expect(src.inputs).toEqual({ step: 50 });
        expect((pushed[3] as HeatmapPayload).view.scale).toEqual({ min: 50, max: 90, steps: 4 });
        expect(src.grid.size).toBe(0); // another row step is another lattice: the columns are gone

        instance.suspend();
        expect(pushed[pushed.length - 1]).toBeUndefined();
        src.grid.add({ time: T0, values: [1] });
        await Promise.resolve();
        expect(pushed[pushed.length - 1]).toBeUndefined(); // still hidden: nothing reaches the layer
        // Lines the heatmap draws with its cells are an indicator's output. One emitted
        // while hidden waits…
        const lines = { priceLines: [] };
        src.emit(lines);
        expect(out.outputs).toEqual([{}]); // only the start's
        instance.resume();
        expect((pushed[pushed.length - 1] as HeatmapPayload).grid.size).toBe(1);
        // …and showing mounts the indicator's model again, with them: the model is what
        // ties the layer to its pane.
        expect(out.outputs).toEqual([{}, lines]);
        const shown = { priceLines: [], title: 'now' };
        src.emit(shown);
        expect(out.outputs[2]).toBe(shown);
        instance.stop();
        expect(pushed[pushed.length - 1]).toBeUndefined();
        expect(calls).toEqual(['inputs', 'suspend', 'resume', 'stop']);
    });
});

describe('a heatmap with lines of its own', () => {
    afterEach(() => {
        for (const id of ['test.lines', HEATMAP_OVERLAY_ID]) unregisterRendererLayer(id);
        unregisterNativeIndicator('test.lines');
    });

    it('sends what the source emits while it starts as the first output, which decides its series', () => {
        const outputs: unknown[] = [];
        const statuses: string[] = [];
        const lines = { series: [] };
        let late: HeatmapSourceContext | null = null;
        defineHeatmap({
            type: 'test.lines',
            title: 'Lines',
            source: (ctx) => {
                ctx.setStatus('loading');
                ctx.emit(lines);
                late = ctx;
            },
        });
        const instance = getNativeIndicator('test.lines')!.create();
        instance.start(
            {
                id: 'native-2',
                symbol: 'X',
                timeframe: '1',
                live: false,
                bars: () => [],
                data: {} as NativeIndicatorContext['data'],
                emit: (o) => void outputs.push(o),
                pushData: () => {},
                setStatus: (s) => void statuses.push(`${outputs.length}:${s}`),
            },
            {},
        );
        expect(outputs).toEqual([lines]); // one output, the source's: never an empty one before it
        expect(outputs[0]).toBe(lines);
        expect(statuses).toEqual(['1:loading']); // set once the row exists to show it
        const next = { series: [], title: 'later' };
        (late as unknown as HeatmapSourceContext).emit(next);
        (late as unknown as HeatmapSourceContext).setStatus('live');
        expect(outputs[1]).toBe(next);
        expect(statuses[1]).toBe('2:live');
    });
});

describe('a layer-backed indicator starts where its layer is placed', () => {
    type Probe = { extLayers: unknown[]; scene: SceneGraph; scheduler: unknown; mountIndicator(model: IndicatorModel): unknown };
    const layer = (id: string, placement?: 'below-data' | 'above-data') => ({ def: { id, placement, create: () => ({ mount() {}, render() {} }) }, instance: { mount() {}, render() {} }, canvas: {}, channel: id, owner: null });
    const model = (id: string, type: string): IndicatorModel => ({ id, title: id, paneId: 'price', series: [], inputs: [], inputValues: {}, legend: false, native: { type } }) as unknown as IndicatorModel;

    it('behind the candles for a below-data layer, in front otherwise', () => {
        const r = new NativeRenderer() as unknown as Probe;
        r.scheduler = { invalidate() {} }; // unmounted: no frame to schedule
        r.extLayers = [layer('back', 'below-data'), layer('front', 'above-data'), layer('plain')];
        r.mountIndicator(model('a', 'back'));
        r.mountIndicator(model('b', 'front'));
        r.mountIndicator(model('c', 'plain'));
        expect(r.scene.zOf('a')).toBeLessThan(r.scene.candleZ);
        expect(r.scene.zOf('b')).toBeGreaterThan(r.scene.candleZ);
        expect(r.scene.zOf('c')).toBeGreaterThan(r.scene.candleZ);
    });
});
