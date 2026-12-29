// The strip a renderer layer keeps beside the price scale (`RendererLayerInstance.sideStrip`):
// how the room is shared out, and what the renderer does with it on its data and cursor
// frames; and the rows a layer lays out by price, which the price scale's ticks follow
// (`priceStep`). Node env, the renderer's canvases and backend stubbed; the painted result is
// proven in the browser.
import { describe, it, expect, afterEach, vi } from 'vitest';
import type { OHLCV } from '../src/core/model/ohlcv';
import { NativeRenderer } from '../src/renderers/native/NativeRenderer';
import type { LayerSideStrip, RendererLayerArgs, RendererLayerInstance, SideStripArgs } from '../src/renderers/native/layers';
import { registerNativeIndicator, unregisterNativeIndicator } from '../src/core/native-indicators/NativeIndicator';
import { PriceAxisTickSource } from '../src/renderers/native/chrome/priceAxisTicks';
import { paneAxisTicks, rowTicks } from '../src/renderers/native/chrome/ticks';
import { allotSideStrips, sideStripEdgeX, sideStripsWidth, widestColumn, SIDE_STRIPS_MAX_SHARE } from '../src/renderers/native/sideStrips';

describe('sharing out the room beside the price scale', () => {
    it('lays the strips side by side in the order asked, in whole pixels', () => {
        const slots = allotSideStrips([{ layer: 'a', width: 60.4 }, { layer: 'b', width: 100 }], 1200);
        expect(slots).toEqual([{ layer: 'a', x: 0, width: 60, columns: [60] }, { layer: 'b', x: 60, width: 100, columns: [100] }]);
        expect(sideStripsWidth(slots)).toBe(160);
    });

    it('takes no width that is not a positive number, and no room for none', () => {
        const slots = allotSideStrips([{ layer: 'a', width: 0 }, { layer: 'b', width: -20 }, { layer: 'c', width: NaN }, { layer: 'd', width: Infinity }, { layer: 'e', width: 40 }], 1200);
        expect(slots).toEqual([{ layer: 'e', x: 0, width: 40, columns: [40] }]);
        expect(sideStripsWidth([])).toBe(0);
    });

    it('shrinks all of them alike rather than let them take more than their share of the plot', () => {
        const slots = allotSideStrips([{ layer: 'a', width: 200 }, { layer: 'b', width: 100 }], 300);
        expect(SIDE_STRIPS_MAX_SHARE * 300).toBe(100);
        expect(slots).toEqual([{ layer: 'a', x: 0, width: 66, columns: [66] }, { layer: 'b', x: 66, width: 33, columns: [33] }]);
        expect(allotSideStrips([{ layer: 'a', width: 200 }], -5)).toEqual([]);
    });

    it('lists the columns of a strip that has several, and finds the left edge of each', () => {
        const slots = allotSideStrips([{ layer: 'a', width: 50 }, { layer: 'b', width: [60, 0, 80.4] }, { layer: 'c', width: [] }, { layer: 'd', width: [0, NaN] }], 1200);
        // A column that asks for nothing keeps its place in the list: the next ones keep their number.
        expect(slots).toEqual([{ layer: 'a', x: 0, width: 50, columns: [50] }, { layer: 'b', x: 50, width: 140, columns: [60, 0, 80] }]);
        expect([0, 1, 2].map((c) => sideStripEdgeX(slots[1]!, c))).toEqual([50, 110, 110]);
        expect(allotSideStrips([{ layer: 'a', width: [200, 100] }], 300)[0]).toMatchObject({ width: 99, columns: [66, 33] });
    });

    it('lets a column grow into what the others leave', () => {
        const slots = allotSideStrips([{ layer: 'a', width: [50, 60] }, { layer: 'b', width: 40 }], 900); // 300 to share
        expect(widestColumn(slots, { layer: 'a', column: 0 }, 900)).toBe(200);
        expect(widestColumn(slots, { layer: 'a', column: 1 }, 900)).toBe(210);
        expect(widestColumn(slots, { layer: 'b', column: 0 }, 900)).toBe(190);
        expect(widestColumn(slots, { layer: 'a', column: 0 }, 90)).toBe(0);
    });
});

type AnyRenderer = Record<string, any>;

const BARS: OHLCV[] = [
    { time: 60_000, open: 100, high: 105, low: 98, close: 104, volume: 120 },
    { time: 120_000, open: 104, high: 108, low: 102, close: 106, volume: 240 },
];

interface Op { op: string; args: number[] }

function stubCanvas(width = 0, height = 0) {
    const ops: Op[] = [];
    const rec = (op: string) => (...args: number[]) => void ops.push({ op, args });
    const ctx = Object.fromEntries(['setTransform', 'clearRect', 'save', 'restore', 'beginPath', 'rect', 'clip', 'translate', 'fillRect'].map((op) => [op, rec(op)]));
    return { width, height, style: {} as Record<string, string>, ops, getContext: () => ctx, remove: () => undefined };
}

/** A plot of 1200 px at two device pixels each: 1136 px of data beside a price scale of 64. */
function harness(strips: Record<string, LayerSideStrip | undefined>, over: Partial<RendererLayerInstance> = {}) {
    const r = new NativeRenderer() as unknown as AnyRenderer;
    const log: string[] = [];
    Object.assign(r, { plotBackingWidth: 2400, plotBackingHeight: 1600, plotCssWidth: 1200, plotCssHeight: 800 });
    for (const name of ['dataCanvas', 'volumeCanvas', 'vpvrCanvas', 'backdropCanvas', 'chromeCanvas', 'drawingsCanvas', 'cursorCanvas', 'stripCanvas']) r[name] = stubCanvas();
    r.coords.setSize(1136, 778, 2);
    r.coords.setBars(BARS.map((b) => b.time));
    r.coords.setViewport({ barSpacing: 20, rightOffset: 2 });
    const pane = r.scene.ensurePane('price', 'price', 0);
    pane.bounds = { top: 0, height: 778 };
    pane.scale = { min: 95, max: 112 };
    r.scene.bars = BARS;
    r.backend = { render: () => void log.push(`data ${r.coords.width}`) };
    r.backdropRenderer = { render: () => undefined };
    r.chrome.render = () => undefined; // the rest of it answers for real: the autoscale asks it for the drawings' range
    r.indicatorSlices = { prepare: () => new Map() };
    r.syncLayerCanvasOrder = r.syncLegendOrder = r.stampScaleInvert = r.trackMarkPopover = r.updateScrollToRealtimeButton = () => undefined;
    r.animator = { start: () => undefined, active: false };
    r.scheduler = { invalidate: () => undefined };
    const gutter: string[] = [];
    r.mountContainer = { style: { setProperty: (name: string, value: string) => void (name === '--vela-scale-gutter' && gutter.push(value)) } };
    r.extLayers = Object.entries(strips).map(([id, sideStrip]) => ({
        def: { id, repaintOnCursor: true, create: () => ({}) },
        instance: { mount: () => undefined, render: () => void log.push(`${id} canvas`), sideStrip, ...over } as RendererLayerInstance,
        canvas: stubCanvas(),
        channel: id,
        owner: null,
    }));
    const told: unknown[] = [];
    r.viewportCbs.add((range: unknown) => told.push(range));
    return { r, log, gutter, told, pane, strip: r.stripCanvas as ReturnType<typeof stubCanvas> };
}

describe('a layer\'s strip on the chart', () => {
    afterEach(() => unregisterNativeIndicator('owned'));

    it('narrows the data area before the frame paints, keeps the newest bar off the scale, and tells the new range', () => {
        const seen: SideStripArgs[] = [];
        const { r, log, gutter, told, strip } = harness({ a: { width: () => 120, render: (_ctx, args) => void (seen.push(args), log.push('a strip')) } });
        const before = r.coords.logicalToX(1);
        r.paintData();
        expect(r.coords.width).toBe(1016);
        expect(log).toEqual(['a canvas', 'a strip', 'data 1016']); // laid out first: every part of the frame agrees
        expect(before - r.coords.logicalToX(1)).toBe(120); // the bars move left with the scale, at the same zoom
        expect(gutter).toEqual(['184px']);
        expect(told).toHaveLength(1);
        expect(seen[0]).toMatchObject({ width: 120, bounds: { top: 0, height: 778 }, stripCursor: null });
        expect(seen[0]!.coords.width).toBe(1016);
        // Its canvas covers the strip alone, on the pile's own pixels, right of the price scale.
        expect([strip.width, strip.height]).toEqual([240, 1600]);
        expect(strip.style).toMatchObject({ left: '1080px', width: '120px', height: '800px' });

        r.paintData(); // the same width again changes nothing
        expect(r.coords.width).toBe(1016);
        expect(gutter).toHaveLength(1);
        expect(told).toHaveLength(1);
    });

    it('gives each layer its own slot, clipped to its pane and cleared before it paints', () => {
        const { r, strip } = harness({ a: { width: () => 60, render: () => undefined }, b: { width: () => 100, render: () => undefined } });
        r.paintData();
        expect(strip.ops.filter((o) => o.op === 'translate').map((o) => o.args)).toEqual([[0, 0], [60, 0]]);
        expect(strip.ops.filter((o) => o.op === 'rect').map((o) => o.args)).toEqual([[0, 0, 60, 778], [0, 0, 100, 778]]);
        expect(strip.ops.filter((o) => o.op === 'clearRect').map((o) => o.args)).toEqual([[0, 0, 160, 800], [0, 0, 60, 778], [0, 0, 100, 778]]);
    });

    it('gives the room back when the layer asks for none, has nothing to show, or its pane is collapsed', () => {
        let width = 120;
        let content = true;
        const { r, pane, strip, gutter } = harness({ a: { width: () => width, render: () => undefined } }, { hasContent: () => content });
        const shown = (): number => {
            r.paintData();
            return 1136 - r.coords.width;
        };
        expect(shown()).toBe(120);
        width = 0;
        expect(shown()).toBe(0);
        expect([strip.width, strip.height]).toEqual([0, 0]);
        expect(gutter).toEqual(['184px', '64px']);
        width = 80;
        expect(shown()).toBe(80);
        content = false;
        expect(shown()).toBe(0);
        content = true;
        pane.collapsed = true;
        expect(shown()).toBe(0);
        pane.collapsed = false;
        expect(shown()).toBe(80);
    });

    it('keeps an inverted price scale inverted on the frame that lays it out', () => {
        const { r, pane } = harness({ a: { width: () => 120, render: () => undefined } });
        const order: string[] = [];
        const compute = r.computeScales.bind(r);
        r.computeScales = () => void (order.push('scales'), compute());
        r.stampScaleInvert = () => void order.push('invert');
        r.paintData();
        expect(order).toEqual(['scales', 'invert']); // computing a scale drops the flag the stamp puts on it
        expect(pane.scale.max).toBeGreaterThan(pane.scale.min);
    });

    it('is only asked of an indicator\'s layer while the indicator is on the chart', () => {
        registerNativeIndicator({ type: 'owned', title: 'Owned', paneHint: 'price', overlay: true, inputsSchema: () => [], defaultInputs: () => ({}), create: () => ({}) as never });
        const { r } = harness({ owned: { width: () => 120, render: () => undefined } });
        r.paintData();
        expect(r.coords.width).toBe(1136);
        r.scene.nativeData.set('owned', { rows: 1 });
        r.paintData();
        expect(r.coords.width).toBe(1016);
        r.scene.nativeData.set('owned', null);
        r.paintData();
        expect(r.coords.width).toBe(1136);
    });

    it('tells the layer under the pointer where it is on its strip, and repaints only what follows the pointer', () => {
        const cursors: Record<'a' | 'b', RendererLayerArgs['stripCursor'][]> = { a: [], b: [] };
        const strip = (id: 'a' | 'b'): LayerSideStrip => ({ width: () => 60, render: (_ctx, args) => void cursors[id].push(args.stripCursor) });
        const { r, log } = harness({ a: strip('a'), b: strip('b') });
        r.paintData();
        log.length = 0;
        const at = (x: number | null, y: number | null): unknown[] => {
            r.handlePointerMove(x, y);
            r.repaintCursorLayers();
            return [cursors.a[cursors.a.length - 1], cursors.b[cursors.b.length - 1]];
        };
        // The data area ends at 1016, the price scale at 1080, the first strip at 1140.
        expect(at(1085, 300)).toEqual([{ x: 5, y: 300 }, null]);
        expect(at(1145, 310)).toEqual([null, { x: 5, y: 310 }]);
        expect(at(1050, 310)).toEqual([null, null]); // on the price scale
        expect(at(500, 310)).toEqual([null, null]); // on the bars
        expect(at(1085, 790)).toEqual([null, null]); // under the panes, beside the time axis
        expect(at(1085, 300)[0]).not.toBeNull();
        expect(at(null, null)).toEqual([null, null]);
        expect(log.some((line) => line.startsWith('data'))).toBe(false); // the bars are left alone
    });

    it('costs a chart without one nothing: no layout, no canvas', () => {
        const { r, strip, gutter, told } = harness({ a: undefined });
        r.paintData();
        expect(r.coords.width).toBe(1136);
        expect([strip.width, strip.height, strip.ops.length, gutter.length, told.length]).toEqual([0, 0, 0, 0, 0]);
    });

    it('adds up with the extra scale columns of merged indicators', () => {
        const { r, gutter } = harness({ a: { width: () => 100, render: () => undefined } });
        r.paintData();
        r.syncSize = () => r.coords.setSize(1200 - r.rightAxisW, 778, 2);
        r.maxOwnScaleColumns = () => 1;
        r.refreshAxisWidth();
        expect(r.coords.width).toBe(1200 - 64 - 56 - 100);
        r.paintData();
        expect(r.coords.width).toBe(1200 - 64 - 56 - 100);
        expect(gutter).toEqual(['164px', '220px']);
    });
});

describe('resizing a strip by its edge', () => {
    /** A strip that does as it is told, between 40 and 500 px. */
    const resizable = (width: number) => {
        const calls: Array<[number, boolean]> = [];
        const strip = {
            width: () => width,
            render: () => undefined,
            resize: (w: number, done: boolean) => void (calls.push([w, done]), (width = Math.max(40, Math.min(500, w)))),
            resetWidth: vi.fn((_column: number) => void (width = 100)),
        };
        return { strip, calls };
    };
    const drag = (r: AnyRenderer, x: number, ...moves: number[]): void => {
        r.beginStripResize(x, 300, false);
        for (const dx of moves) {
            r.stripResizeBy(dx);
            r.paintData();
        }
        r.endStripResize();
    };

    it('widens to the left and narrows to the right, live, and says when it is let go', () => {
        const { strip, calls } = resizable(100);
        const { r } = harness({ a: strip });
        r.paintData();
        expect(r.coords.width).toBe(1036); // its edge stands at 1036 + 64
        drag(r, 1101, -30, -50);
        expect(calls).toEqual([[130, false], [150, false], [150, true]]);
        expect(r.coords.width).toBe(986);
        drag(r, 1050, 90);
        expect(calls.slice(3)).toEqual([[60, false], [60, true]]); // from the 150 it had, not the 100 it began with
        expect(r.coords.width).toBe(1076);
    });

    it('stops at what the chart can give, leaving the other strips theirs', () => {
        const { strip, calls } = resizable(100);
        const { r } = harness({ a: strip, b: { width: () => 80, render: () => undefined } });
        r.paintData();
        const edge = r.coords.width + 64;
        drag(r, edge, -900);
        const room = Math.floor((1200 - 64) * SIDE_STRIPS_MAX_SHARE);
        expect(calls[0]).toEqual([room - 80, false]);
        expect(r.coords.width).toBe(1200 - 64 - room);
    });

    it('reports nothing for a press that never moved, and nothing below zero', () => {
        const { strip, calls } = resizable(100);
        const { r } = harness({ a: strip });
        r.paintData();
        drag(r, 1100);
        expect(calls).toEqual([]);
        drag(r, 1100, 400);
        expect(calls).toEqual([[0, false], [0, true]]);
        expect(r.coords.width).toBe(1200 - 64 - 40); // the layer holds its own least width
    });

    it('is offered on the edge of a strip that asks for it, within its pane, and nowhere else', () => {
        const { r, pane } = harness({ fixed: { width: () => 60, render: () => undefined }, a: resizable(100).strip });
        r.paintData();
        const first = r.coords.width + 64;
        const at = (x: number, y = 300, touch = false): string | null => r.stripEdgeAt(x, y, touch)?.layer.def.id ?? null;
        expect(at(first)).toBeNull(); // a strip of a fixed width
        expect([at(first + 56), at(first + 64), at(first + 66)]).toEqual(['a', 'a', null]);
        expect([at(first + 50), at(first + 50, 300, true)]).toEqual([null, 'a']);
        pane.bounds = { top: 0, height: 200 };
        expect(at(first + 60)).toBeNull(); // under its pane
    });

    it('resizes the column to the right of the edge, and no other', () => {
        const widths = [60, 90];
        const calls: Array<[number, boolean, number]> = [];
        const reset = vi.fn();
        const given: Array<readonly number[]> = [];
        const { r } = harness({ a: { width: () => widths, render: (_ctx, args) => void given.push(args.columns), resize: (w, done, column) => void (calls.push([w, done, column]), (widths[column] = w)), resetWidth: reset } });
        r.paintData();
        expect(r.coords.width).toBe(1136 - 150);
        const first = r.coords.width + 64;
        // The line between the columns: the second widens, the first keeps its width and moves over.
        drag(r, first + 60, -30);
        expect(calls).toEqual([[120, false, 1], [120, true, 1]]);
        expect(widths).toEqual([60, 120]);
        expect(r.coords.width).toBe(1136 - 180);
        // The line beside the price scale: the first alone.
        calls.length = 0;
        drag(r, r.coords.width + 64, 15);
        expect(calls).toEqual([[45, false, 0], [45, true, 0]]);
        expect(widths).toEqual([45, 120]);
        expect(given[given.length - 1]).toEqual([45, 120]);
        // Each edge lights up where it stands, and is double-clicked for its own column.
        const edge = r.coords.width + 64;
        r.handlePointerMove(edge + 46, 300);
        expect(r.stripEdgeShown()).toMatchObject({ x: edge + 45 });
        r.resetStripWidth(edge + 45, 300, false);
        r.resetStripWidth(edge, 300, false);
        expect(reset.mock.calls).toEqual([[1], [0]]);
        // Two edges a finger could mean: the nearer one.
        widths[0] = 10;
        r.paintData();
        const close = r.coords.width + 64;
        expect([r.stripEdgeAt(close + 3, 300, true).column, r.stripEdgeAt(close + 8, 300, true).column]).toEqual([0, 1]);
    });

    it('asks for the strip\'s own width on a double-click, and lights the edge under the pointer or in hand', () => {
        const { strip } = resizable(200);
        const { r } = harness({ a: strip });
        r.paintData();
        const edge = r.coords.width + 64;
        r.handlePointerMove(edge + 2, 300);
        expect(r.stripEdgeShown()).toEqual({ x: edge, top: 0, height: 778 });
        r.handlePointerMove(edge + 30, 300);
        expect(r.stripEdgeShown()).toBeNull();
        r.beginStripResize(edge, 300, true);
        r.stripResizeBy(-40);
        r.paintData();
        expect(r.stripEdgeShown()).toMatchObject({ x: edge - 40 }); // it goes with the drag, a finger's too
        r.endStripResize();
        expect(r.stripEdgeShown()).toBeNull();
        r.resetStripWidth(edge - 40, 300, false);
        r.paintData();
        expect(strip.resetWidth).toHaveBeenCalledTimes(1);
        expect(strip.resetWidth).toHaveBeenCalledWith(0);
        expect(r.coords.width).toBe(1036);
        r.handlePointerMove(null, null);
        expect(r.stripEdgeShown()).toBeNull();
    });
});

describe('price ticks on the edges of rows', () => {
    const labels = (scale: { min: number; max: number; log?: boolean }, height: number, step: number): number[] => rowTicks(scale, height, step)!;

    it('mark every edge where the rows leave room for a label', () => {
        // 400 px over 4: rows of 0.4 are 40 px tall.
        expect(labels({ min: 1531, max: 1535 }, 400, 0.4)).toEqual([1531.2, 1531.6, 1532, 1532.4, 1532.8, 1533.2, 1533.6, 1534, 1534.4, 1534.8]);
    });

    it('mark one in 2, 5, 10 where they do not, and only ever an edge', () => {
        for (const [step, stride] of [[0.2, 0.4], [0.1, 0.5], [0.05, 0.25], [0.01, 0.5]] as const) {
            const ticks = labels({ min: 1531, max: 1535 }, 400, step);
            for (let i = 1; i < ticks.length; i += 1) expect(ticks[i]! - ticks[i - 1]!).toBeCloseTo(stride, 9);
            for (const tick of ticks) expect(Math.abs(tick / step - Math.round(tick / step))).toBeLessThan(1e-6);
            expect((stride / 4) * 400).toBeGreaterThanOrEqual(24);
        }
    });

    it('keep the edges the window ends on, count from zero, and take an upside-down window', () => {
        expect(labels({ min: 0.3, max: 0.9 }, 300, 0.1)).toEqual([0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]);
        expect(labels({ min: -20, max: 20 }, 200, 15)).toEqual([-15, 0, 15]);
        expect(labels({ min: 20, max: -20 }, 200, 15)).toEqual([-15, 0, 15]);
    });

    it('leave room at the crowded end of a logarithmic window', () => {
        const scale = { min: 100, max: 300, log: true };
        const ticks = labels(scale, 400, 5);
        const y = (price: number): number => (400 * Math.log(300 / price)) / Math.log(3);
        for (let i = 1; i < ticks.length; i += 1) expect(y(ticks[i - 1]!) - y(ticks[i]!)).toBeGreaterThanOrEqual(24);
    });

    it('are none for a step of no use, and the scale then keeps its round numbers', () => {
        const scale = { min: 100, max: 200 };
        for (const step of [0, -1, NaN, Infinity, 1000]) {
            expect(rowTicks(scale, 400, step)).toBeNull();
            expect(paneAxisTicks(scale, 400, undefined, 0.01, undefined, undefined, step)).toEqual(paneAxisTicks(scale, 400, undefined, 0.01));
        }
    });

    it('replace the round numbers on plain prices only', () => {
        const scale = { min: 100, max: 200 };
        const at = (...args: Parameters<typeof paneAxisTicks>): number[] => paneAxisTicks(...args).map((t) => t.price);
        expect(at(scale, 400, undefined, 0.01, undefined, undefined, 15)).toEqual([105, 120, 135, 150, 165, 180, 195]);
        expect(paneAxisTicks(scale, 400, undefined, 0.01, undefined, undefined, 15)[0]).toEqual({ price: 105, label: '105.00' });
        const pct = { baseline: 130, indexed: false };
        expect(at(scale, 400, pct, 0.01, undefined, undefined, 15)).toEqual(at(scale, 400, pct, 0.01));
        const decades = { min: 1, max: 1000, log: true };
        expect(at(decades, 400, undefined, 0.01, undefined, undefined, 15)).toEqual(at(decades, 400, undefined, 0.01));
        expect(at(scale, 400, undefined, 0.01, 'volume', undefined, 15)).toEqual(at(scale, 400, undefined, 0.01, 'volume'));
    });
});

describe('a layer that lays out rows by price', () => {
    it('has the ticks of its pane follow them, gridlines and labels alike, for as long as it says so', () => {
        let step: number | null = 0.3;
        const seen: RendererLayerArgs[] = [];
        const { r, pane } = harness({ a: undefined }, { priceStep: (args) => (seen.push(args), step) });
        const study = r.scene.ensurePane('study', 'study', 1);
        study.bounds = { top: 778, height: 0 };
        r.paintData();
        expect(pane.priceStep).toBe(0.3);
        expect(study.priceStep).toBeUndefined();
        expect(seen[0]!.scale).toBe(pane.scale);
        pane.scale = { min: 1531, max: 1535 };
        const source: PriceAxisTickSource = r.priceAxisTicks; // the one the backdrop and the chrome both read
        expect(source.ticksFor(r.scene, pane, r.coords).map((t) => t.price)).toContain(1531.5);
        step = null;
        r.paintData();
        expect(pane.priceStep).toBeUndefined();
        expect(source.ticksFor(r.scene, pane, r.coords).map((t) => t.price)).not.toContain(1531.5); // round numbers again
    });

    it('is asked once the scale of the frame is settled, after a strip has narrowed the chart', () => {
        const order: string[] = [];
        const { r } = harness({ a: { width: () => (order.push('width'), 120), render: () => undefined } }, { priceStep: (args) => (order.push(`step ${args.coords.width}`), 1) });
        r.stampScaleInvert = () => void order.push('invert');
        r.paintData();
        expect(order).toEqual(['width', 'invert', 'step 1016']);
    });

    it('gives way to the layer with the largest rows, and says nothing of use while empty or collapsed', () => {
        const steps: Record<string, number> = { a: 0.4, b: 2, c: NaN };
        let content = true;
        const { r, pane } = harness({ a: undefined, b: undefined, c: undefined }, { hasContent: () => content });
        for (const l of r.extLayers) l.instance.priceStep = () => steps[l.def.id];
        r.paintData();
        expect(pane.priceStep).toBe(2);
        content = false;
        r.paintData();
        expect(pane.priceStep).toBeUndefined();
        content = true;
        pane.collapsed = true;
        r.paintData();
        expect(pane.priceStep).toBeUndefined();
    });

    it('reaches a host that draws its own ticks as the defaults it is handed, afresh when the rows change', () => {
        const { r, pane } = harness({ a: undefined });
        const handed: number[][] = [];
        const source = new PriceAxisTickSource();
        source.setHook(({ defaults }) => (handed.push(defaults.map((t) => t.price)), defaults));
        pane.scale = { min: 100, max: 200 };
        pane.priceStep = 15;
        source.ticksFor(r.scene, pane, r.coords);
        source.ticksFor(r.scene, pane, r.coords);
        pane.priceStep = 30;
        source.ticksFor(r.scene, pane, r.coords);
        expect(handed.map((h) => h[0])).toEqual([105, 120]);
    });
});
