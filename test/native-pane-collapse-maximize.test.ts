// A pane is either collapsed (a legend strip) or maximized (filling the plot), never both.
// Every painter skips a collapsed pane, so a collapsed pane that was then maximized filled
// the chart with nothing: the time axis, the grid, and its legend and Restore chip floating
// mid-chart. These tests drive the renderer the way the user and `chart.panes` do, then
// paint the scene and check the maximized pane's indicator actually draws across the plot.
import { describe, it, expect } from 'vitest';
import { NativeRenderer } from '../src/renderers/native/NativeRenderer';
import { Canvas2dBackend } from '../src/renderers/native/backend/Canvas2dBackend';
import { SceneGraph } from '../src/renderers/native/core/SceneGraph';
import { CoordinateSystem } from '../src/renderers/native/core/CoordinateSystem';
import type { PaneAction } from '../src/core/ports/IChartRenderer';
import type { IndicatorModel } from '../src/core/model/indicator';
import type { OHLCV } from '../src/core/model/ohlcv';
import type { VelaTheme } from '../src/core/options';

const T0 = 1_700_000_000_000;
const HOUR = 3_600_000;
const N = 40;
const DATA_W = 800;
const DATA_H = 400;
const COLLAPSED_PANE_H = 26; // NativeRenderer's collapsed strip
const RSI_COLOR = '#7e57c2';
const MACD_COLOR = '#2962ff';
const MERGED_COLOR = '#ff9800';
const PRICE_COLOR = '#26a69a';
const THEME = { background: '#000', textColor: '#ccc', gridColor: '#222', borderColor: '#333', upColor: '#0a0', downColor: '#a00', fontFamily: 'sans-serif' } as VelaTheme;

const bars: OHLCV[] = Array.from({ length: N }, (_, i) => ({ time: T0 + i * HOUR, open: 100, high: 102, low: 98, close: 101, volume: 1 }));

/** A study model with one line oscillating between 20 and 80 (a 0–100 RSI-like pane). */
function studyModel(id: string, paneId: string, color: string, extra: Partial<IndicatorModel> = {}): IndicatorModel {
    return {
        id,
        title: id,
        overlay: false,
        paneHint: 'new',
        paneId,
        series: [{
            id: `${id}:line`, title: id, paneId, kind: 'line',
            points: bars.map((b, i) => ({ time: b.time, value: i % 2 === 0 ? 20 : 80 })),
            style: { color, width: 1, lineStyle: 'solid' },
        }],
        fills: [], backgrounds: [], priceLines: [], inputs: [], inputValues: {},
        ...extra,
    };
}

type Internals = {
    scene: SceneGraph;
    coords: CoordinateSystem;
    scheduler: { invalidate(): void };
    inputsUI: { setCollapsedPanes(m: Map<string, string | null>): void; reposition(): void };
    maximizedPaneId: string | null;
    layoutPanes(): void;
    dataDblClick(x: number, y: number): void;
    togglePaneCollapsedByUser(paneId: string): void;
    togglePaneMaximizedByUser(paneId: string): void;
    paneControlViews(): Array<{ id: string; collapsed: boolean; maximized: boolean; top: number; height: number }>;
};

/**
 * An unmounted renderer with a price pane and two study panes — `rsi` (RSI plus a merged
 * own-scale indicator) and `macd` — laid out on an 800×400 data area. Records the pane
 * actions it reports and the legend's collapsed-pane map.
 */
function makeChart(): { renderer: NativeRenderer; r: Internals; actions: PaneAction[]; legendCollapsed: () => Map<string, string | null> } {
    const renderer = new NativeRenderer();
    const r = renderer as unknown as Internals;
    r.scheduler = { invalidate: () => {} }; // unmounted: no frame to schedule
    let collapsedMap = new Map<string, string | null>();
    r.inputsUI = { setCollapsedPanes: (m) => { collapsedMap = m; }, reposition: () => {} };
    r.coords.setSize(DATA_W, DATA_H, 1);
    r.coords.setBars(bars.map((b) => b.time));
    r.scene.bars = bars;
    r.scene.showGrid = false;
    r.scene.priceStyle = 'line'; // the price pane paints one line in PRICE_COLOR
    r.scene.style.line.color = PRICE_COLOR;
    r.scene.ensurePane('price', 'price', 0, 3);
    r.scene.ensurePane('rsi', 'study', 1, 1);
    r.scene.ensurePane('macd', 'study', 2, 1);
    for (const m of [
        studyModel('rsi-1', 'rsi', RSI_COLOR),
        studyModel('merged-1', 'rsi', MERGED_COLOR, { ownScale: true }),
        studyModel('macd-1', 'macd', MACD_COLOR),
    ]) {
        r.scene.indicators.set(m.id, m);
        r.scene.assignIndicatorZ(m.id);
    }
    r.layoutPanes();
    const actions: PaneAction[] = [];
    renderer.onPaneAction((a) => actions.push(a));
    return { renderer, r, actions, legendCollapsed: () => collapsedMap };
}

type Stroke = { color: string; ys: number[]; clipH: number };

/**
 * Paint the scene on the canvas2d backend; returns each stroked path's color, its points'
 * y, and the height of the clip it was drawn in (a pane hidden by a maximize keeps its
 * series but clips them to zero height, so they never reach the screen).
 */
function paint(r: Internals): Stroke[] {
    for (const pane of r.scene.panes.values()) pane.scale = pane.kind === 'price' ? { min: 95, max: 105 } : { min: 0, max: 100 };
    const strokes: Stroke[] = [];
    let path: number[] = [];
    let lastRectH = Infinity;
    let clipH = Infinity;
    const clips: number[] = [];
    const state = { fillStyle: '', strokeStyle: '' };
    const noop = (): void => undefined;
    const ctx = {
        set fillStyle(v: string) { state.fillStyle = v; },
        get fillStyle() { return state.fillStyle; },
        set strokeStyle(v: string) { state.strokeStyle = v; },
        get strokeStyle() { return state.strokeStyle; },
        globalAlpha: 1, lineWidth: 1, lineJoin: 'miter', lineCap: 'butt',
        setTransform: noop, clearRect: noop,
        save: () => { clips.push(clipH); },
        restore: () => { clipH = clips.pop() ?? Infinity; },
        rect: (_x: number, _y: number, _w: number, h: number) => { lastRectH = h; },
        clip: () => { clipH = Math.min(clipH, lastRectH); },
        closePath: noop, arcTo: noop, arc: noop, setLineDash: noop, fill: noop, fillRect: noop, strokeRect: noop,
        beginPath: () => { path = []; },
        moveTo: (_x: number, y: number) => { path.push(y); },
        lineTo: (_x: number, y: number) => { path.push(y); },
        stroke: () => strokes.push({ color: state.strokeStyle, ys: path, clipH }),
        drawImage: noop,
        createLinearGradient: () => ({ addColorStop: noop }),
    } as unknown as CanvasRenderingContext2D;
    const backend = new Canvas2dBackend();
    backend.mount({ width: DATA_W, height: DATA_H, getContext: () => ctx } as unknown as HTMLCanvasElement);
    backend.render(r.scene, r.coords, THEME);
    return strokes;
}

/** Vertical extent of every visible stroke in `color` (null when nothing in that color shows). */
function extent(strokes: Stroke[], color: string): { min: number; max: number } | null {
    const ys = strokes.filter((s) => s.color === color && s.clipH > 0).flatMap((s) => s.ys);
    return ys.length ? { min: Math.min(...ys), max: Math.max(...ys) } : null;
}

/** The maximized pane fills the data area, and its RSI line spans the 20–80 band of it. */
function expectRsiFillsThePlot(r: Internals): void {
    const rsi = r.scene.panes.get('rsi')!;
    expect(rsi.collapsed).toBe(false);
    expect(rsi.bounds).toEqual({ top: 0, height: DATA_H });
    const strokes = paint(r);
    const line = extent(strokes, RSI_COLOR);
    expect(line).not.toBeNull();
    // Values 20 and 80 on a 0–100 scale over a 400px pane: y ≈ 320 and ≈ 80.
    expect(Math.abs(line!.min - DATA_H * 0.2)).toBeLessThanOrEqual(1);
    expect(Math.abs(line!.max - DATA_H * 0.8)).toBeLessThanOrEqual(1);
    // The merged own-scale indicator paints too (its scale is the pane's here).
    expect(extent(strokes, MERGED_COLOR)).not.toBeNull();
    // The hidden panes paint nothing.
    expect(extent(strokes, MACD_COLOR)).toBeNull();
    expect(extent(strokes, PRICE_COLOR)).toBeNull();
    // The pane's controls and legend use the full-pane placement, not the strip's.
    const view = r.paneControlViews().find((p) => p.id === 'rsi')!;
    expect(view).toMatchObject({ collapsed: false, maximized: true, top: 0, height: DATA_H });
}

describe('native renderer — a collapsed pane that is maximized', () => {
    it('baseline: a collapsed pane is a strip that paints no plots', () => {
        const { r, legendCollapsed } = makeChart();
        r.scene.panes.get('rsi')!.collapsed = true;
        r.layoutPanes();
        expect(r.scene.panes.get('rsi')!.bounds.height).toBe(COLLAPSED_PANE_H);
        expect(extent(paint(r), RSI_COLOR)).toBeNull();
        expect(legendCollapsed().get('rsi')).toBe('rsi-1'); // only the master row shows in the strip
    });

    it('the Maximize button expands it first, reports both changes, and the RSI draws across the plot', () => {
        const { r, actions, legendCollapsed } = makeChart();
        r.togglePaneCollapsedByUser('rsi');
        actions.length = 0;
        r.togglePaneMaximizedByUser('rsi');
        expect(actions).toEqual([
            { type: 'collapse', paneId: 'rsi', collapsed: false },
            { type: 'maximize', paneId: 'rsi', maximized: true },
        ]);
        expectRsiFillsThePlot(r);
        expect(legendCollapsed().has('rsi')).toBe(false); // the merged indicator's legend row comes back
    });

    it('chart.panes.maximize (the renderer setter) expands a collapsed pane and it paints', () => {
        const { renderer, r, actions } = makeChart();
        renderer.setPaneCollapsed('rsi', true);
        renderer.setPaneMaximized('rsi');
        expectRsiFillsThePlot(r);
        expect(actions).toEqual([]); // programmatic: core keeps its own record
    });

    it('double-clicking (or double-tapping) a collapsed strip maximizes it expanded', () => {
        const { r, actions } = makeChart();
        r.togglePaneCollapsedByUser('rsi');
        const strip = r.scene.panes.get('rsi')!.bounds;
        actions.length = 0;
        r.dataDblClick(100, strip.top + strip.height / 2);
        expect(actions.map((a) => a.type)).toEqual(['collapse', 'maximize']);
        expectRsiFillsThePlot(r);
    });

    it('Restore brings the split back with the pane still expanded and painting', () => {
        const { renderer, r, actions } = makeChart();
        r.togglePaneCollapsedByUser('rsi');
        r.togglePaneMaximizedByUser('rsi');
        actions.length = 0;
        r.togglePaneMaximizedByUser('rsi'); // the Restore chip
        expect(actions).toEqual([{ type: 'maximize', paneId: 'rsi', maximized: false }]);
        const rsi = r.scene.panes.get('rsi')!;
        expect(rsi.collapsed).toBe(false);
        expect(rsi.bounds.height).toBeGreaterThan(COLLAPSED_PANE_H);
        expect(extent(paint(r), RSI_COLOR)).not.toBeNull();
        // Same through the setter.
        renderer.setPaneCollapsed('rsi', true);
        renderer.setPaneMaximized('rsi');
        renderer.setPaneMaximized(null);
        expect(r.scene.panes.get('rsi')!.collapsed).toBe(false);
    });

    it('other collapsed panes stay collapsed and hidden while one is maximized, and collapsed after Restore', () => {
        const { renderer, r, legendCollapsed } = makeChart();
        renderer.setPaneCollapsed('macd', true);
        renderer.setPaneCollapsed('rsi', true);
        renderer.setPaneMaximized('rsi');
        const macd = r.scene.panes.get('macd')!;
        expect(macd.collapsed).toBe(true);
        expect(macd.bounds.height).toBe(0);
        expect(r.scene.panes.get('price')!.bounds.height).toBe(0);
        expect(extent(paint(r), MACD_COLOR)).toBeNull();
        renderer.setPaneMaximized(null);
        expect(macd.collapsed).toBe(true);
        expect(macd.bounds.height).toBe(COLLAPSED_PANE_H);
        expect(legendCollapsed().get('macd')).toBe('macd-1');
        expect(legendCollapsed().has('rsi')).toBe(false);
    });

    it('the price pane collapsed from code expands when maximized and its price line paints', () => {
        const { renderer, r } = makeChart();
        renderer.setPaneCollapsed('price', true);
        renderer.setPaneMaximized('price');
        const price = r.scene.panes.get('price')!;
        expect(price.collapsed).toBe(false);
        expect(price.bounds).toEqual({ top: 0, height: DATA_H });
        const line = extent(paint(r), PRICE_COLOR);
        expect(line).not.toBeNull();
        // Every close is 101: on a 95–105 scale over the full 400px plot that is y = 160.
        expect(Math.abs(line!.min - DATA_H * 0.4)).toBeLessThanOrEqual(1);
        expect(Math.abs(line!.max - DATA_H * 0.4)).toBeLessThanOrEqual(1);

    });
});

describe('native renderer — collapsing the maximized pane', () => {
    it('the Collapse button restores the split first, then collapses the pane to its strip', () => {
        const { r, actions } = makeChart();
        r.togglePaneMaximizedByUser('rsi');
        actions.length = 0;
        r.togglePaneCollapsedByUser('rsi');
        expect(actions).toEqual([
            { type: 'maximize', paneId: 'rsi', maximized: false },
            { type: 'collapse', paneId: 'rsi', collapsed: true },
        ]);
        expect(r.maximizedPaneId).toBeNull();
        expect(r.scene.panes.get('rsi')!.bounds.height).toBe(COLLAPSED_PANE_H);
        // The price and MACD panes are back and paint.
        const strokes = paint(r);
        expect(extent(strokes, MACD_COLOR)).not.toBeNull();
        expect(extent(strokes, PRICE_COLOR)).not.toBeNull();
    });

    it('chart.panes.collapse (the renderer setter) on the maximized pane restores the split', () => {
        const { renderer, r } = makeChart();
        renderer.setPaneMaximized('rsi');
        renderer.setPaneCollapsed('rsi', true);
        expect(r.maximizedPaneId).toBeNull();
        expect(r.paneControlViews().every((p) => !(p.collapsed && p.maximized))).toBe(true);
        expect(extent(paint(r), MACD_COLOR)).not.toBeNull();
    });

    it('collapsing a pane hidden behind another maximized pane leaves the maximize alone', () => {
        const { renderer, r } = makeChart();
        renderer.setPaneMaximized('rsi');
        renderer.setPaneCollapsed('macd', true);
        expect(r.maximizedPaneId).toBe('rsi');
        expectRsiFillsThePlot(r);
    });
});
