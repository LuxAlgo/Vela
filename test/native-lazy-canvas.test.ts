import { describe, it, expect, afterEach, vi } from 'vitest';
import type { OHLCV } from '../src/core/model/ohlcv';
import type { VelaTheme } from '../src/core/options';
import { registerChartType, unregisterChartType } from '../src/chart-types/registry';
import { registerNativeIndicator, unregisterNativeIndicator } from '../src/core/native-indicators/NativeIndicator';
import { registerRendererLayer, unregisterRendererLayer, type RendererLayerArgs, type RendererLayerInstance } from '../src/renderers/native/layers';
import { NativeRenderer } from '../src/renderers/native/NativeRenderer';
import { CoordinateSystem } from '../src/renderers/native/core/CoordinateSystem';
import { SceneGraph } from '../src/renderers/native/core/SceneGraph';
import { VolumeRenderer } from '../src/renderers/native/volume/VolumeRenderer';
import { VpvrRenderer } from '../src/renderers/native/vpvr/VpvrRenderer';
import { CrosshairRenderer } from '../src/renderers/native/chrome/CrosshairRenderer';
import { HeatmapLayer } from '../src/heatmap/layer';
import { HeatmapOverlay } from '../src/heatmap/overlay';

/**
 * Positive proof for lazy canvas backing-store allocation and reclamation across the
 * native renderer and its built-in layers:
 *  - `hasContent(args)` skips idle renders and releases backing stores to 0×0;
 *  - chart-type and native-indicator layers stay 0×0 until active, run one deactivation
 *    frame on turn-off so internal/DOM/WebGL state cleans up, then release to 0×0;
 *  - standalone layers without `hasContent` are never suppressed;
 *  - built-in optional layers (volume 1×1 min, VPVR 0×0, crosshair, heatmap/overlay)
 *    never touch `getContext('2d')` on mount or idle frames.
 */

type AnyRenderer = Record<string, any>;

const THEME: VelaTheme = {
    background: '#131722',
    textColor: '#d1d4dc',
    gridColor: '#2a2e39',
    borderColor: '#363a45',
    upColor: '#26a69a',
    downColor: '#ef5350',
    fontFamily: 'sans-serif',
};

const BARS: OHLCV[] = [
    { time: 60_000, open: 100, high: 105, low: 98, close: 104, volume: 120 },
    { time: 120_000, open: 104, high: 108, low: 102, close: 106, volume: 240 },
];

function stubCanvas(width = 0, height = 0) {
    let contextCalls = 0;
    const noop = () => undefined;
    const ctx = {
        setTransform: noop,
        clearRect: noop,
        save: noop,
        restore: noop,
        beginPath: noop,
        rect: noop,
        clip: noop,
        moveTo: noop,
        lineTo: noop,
        stroke: noop,
        fillRect: noop,
        strokeRect: noop,
        fillText: noop,
        setLineDash: noop,
        measureText: () => ({ width: 40 }),
        fillStyle: '',
        strokeStyle: '',
        globalAlpha: 1,
        lineWidth: 1,
        font: '',
        textBaseline: 'middle',
        textAlign: 'start',
    } as unknown as CanvasRenderingContext2D;
    const canvas = {
        width,
        height,
        style: {} as Record<string, string>,
        getContext: () => {
            contextCalls += 1;
            return ctx;
        },
        remove: noop,
        get contextCalls() {
            return contextCalls;
        },
    };
    return canvas;
}

function makeHarness() {
    const renderer = new NativeRenderer();
    const r = renderer as unknown as AnyRenderer;
    const dataCanvas = stubCanvas(1200, 800);
    const volumeCanvas = stubCanvas(1, 1);
    const vpvrCanvas = stubCanvas(0, 0);
    r.plotBackingWidth = 1200;
    r.plotBackingHeight = 800;
    r.plotCssWidth = 600;
    r.plotCssHeight = 400;
    r.dataCanvas = dataCanvas;
    r.volumeCanvas = volumeCanvas;
    r.vpvrCanvas = vpvrCanvas;
    r.backdropCanvas = stubCanvas(1200, 800);
    r.chromeCanvas = stubCanvas(1200, 800);
    r.drawingsCanvas = stubCanvas(0, 0);
    r.cursorCanvas = stubCanvas(1200, 800);
    r.volumeRenderer.mount(volumeCanvas as unknown as HTMLCanvasElement);
    r.vpvrRenderer.mount(vpvrCanvas as unknown as HTMLCanvasElement);
    r.coords.setSize(540, 378, 2);
    r.coords.setBars(BARS.map((b) => b.time));
    r.coords.setViewport({ barSpacing: 20, rightOffset: 2 });
    const pane = r.scene.ensurePane('price', 'price', 0);
    pane.bounds = { top: 0, height: 378 };
    pane.scale = { min: 95, max: 112 };
    r.scene.bars = BARS;
    r.backend = { render: () => undefined, modelAlpha: 1, candleBodyAlpha: 1, candleStructureAlpha: 1, candleBodyScale: 1 };
    r.backdropRenderer = { render: () => undefined };
    r.chrome = { render: () => undefined };
    r.indicatorSlices = { prepare: () => new Map() };
    r.syncLayerCanvasOrder = () => undefined;
    r.syncLegendOrder = () => undefined;
    r.stampScaleInvert = () => undefined;
    r.trackMarkPopover = () => undefined;
    r.axisSurface = () => ({});
    r.animator = { start: () => undefined, active: false };
    return { r, dataCanvas, volumeCanvas, vpvrCanvas };
}

afterEach(() => {
    unregisterRendererLayer('lazy-has-content');
    unregisterRendererLayer('lazy-chart-type');
    unregisterRendererLayer('lazy-native-single');
    unregisterRendererLayer('lazy-native-multi');
    unregisterRendererLayer('lazy-standalone');
    unregisterChartType('lazy-chart-type');
    unregisterNativeIndicator('lazy-native-single');
    unregisterNativeIndicator('lazy-native-multi');
});

describe('NativeRenderer lazy SDK layer backing stores', () => {
    it('honors hasContent() on both data and cursor frames, skipping render and shrinking to 0×0 when empty', () => {
        const { r } = makeHarness();
        let active = false;
        const renders: number[] = [];
        const canvas = stubCanvas(0, 0);
        const instance: RendererLayerInstance = {
            mount() {},
            hasContent: () => active,
            render: () => {
                renders.push(canvas.width);
            },
        };
        const def = { id: 'lazy-has-content', repaintOnCursor: true, create: () => instance };
        r.extLayers = [{ def, instance, canvas, channel: def.id, owner: null, wasActive: false }];

        // Idle data + cursor frames: never backed, never rendered.
        r.paintData();
        r.repaintCursorLayers();
        expect(renders).toEqual([]);
        expect(canvas.width).toBe(0);
        expect(canvas.height).toBe(0);

        // Becomes active: backed to full plot size before render runs.
        active = true;
        r.paintData();
        expect(renders).toEqual([1200]);
        expect(canvas.width).toBe(1200);
        expect(canvas.height).toBe(800);
        expect(canvas.style.width).toBe('600px');

        // Cursor frame while active repaints normally.
        r.repaintCursorLayers();
        expect(renders).toEqual([1200, 1200]);

        // Turns empty again: skips render and releases backing store to 0×0.
        active = false;
        r.paintData();
        expect(renders).toEqual([1200, 1200]);
        expect(canvas.width).toBe(0);
        expect(canvas.height).toBe(0);
        expect(canvas.style.width).toBe('600px'); // CSS box preserved
    });

    it('gates chart-type layers by priceStyle and runs exactly one deactivation frame on switch-away', () => {
        registerChartType({
            id: 'lazy-chart-type',
            label: 'Lazy Test',
            basePainting: 'none',
        });
        const { r } = makeHarness();
        const seenStyles: string[] = [];
        const canvas = stubCanvas(0, 0);
        const instance: RendererLayerInstance = {
            mount() {},
            render: (args: RendererLayerArgs) => {
                seenStyles.push(args.priceStyle);
            },
        };
        const def = { id: 'lazy-chart-type', create: () => instance };
        r.extLayers = [{ def, instance, canvas, channel: def.id, owner: null, wasActive: false }];

        // Inactive on initial candles chart: stays 0×0, never rendered.
        r.scene.priceStyle = 'candles';
        r.paintData();
        expect(seenStyles).toEqual([]);
        expect(canvas.width).toBe(0);

        // Switch to the custom chart type: backed and rendered.
        r.scene.priceStyle = 'lazy-chart-type';
        r.paintData();
        expect(seenStyles).toEqual(['lazy-chart-type']);
        expect(canvas.width).toBe(1200);

        // Switch away: ONE deactivation render fires so internal/DOM state resets, then shrinks to 0×0.
        r.scene.priceStyle = 'candles';
        r.paintData();
        expect(seenStyles).toEqual(['lazy-chart-type', 'candles']);
        expect(canvas.width).toBe(0);
        expect(canvas.height).toBe(0);

        // Subsequent idle frames stay silent and 0×0.
        r.paintData();
        expect(seenStyles).toEqual(['lazy-chart-type', 'candles']);
        expect(canvas.width).toBe(0);
    });

    it('gates single-instance native indicator layers by ownership/data and leaves standalone layers ungated', () => {
        const noopNative = () => ({ start() {}, onBars() {}, onViewport() {}, setInputs() {}, suspend() {}, resume() {}, stop() {} });
        registerNativeIndicator({
            type: 'lazy-native-single',
            title: 'Lazy Native',
            paneHint: 'price',
            overlay: true,
            inputsSchema: () => [],
            defaultInputs: () => ({}),
            create: noopNative,
        });
        const { r } = makeHarness();
        let nativeRenders = 0;
        let standaloneRenders = 0;
        const nativeCanvas = stubCanvas(0, 0);
        const standaloneCanvas = stubCanvas(1200, 800);
        r.extLayers = [
            {
                def: { id: 'lazy-native-single', create: () => ({ mount() {}, render() {} }) },
                instance: { mount() {}, render: () => { nativeRenders += 1; } },
                canvas: nativeCanvas,
                channel: 'lazy-native-single',
                owner: null,
                wasActive: false,
            },
            {
                def: { id: 'lazy-standalone', create: () => ({ mount() {}, render() {} }) },
                instance: { mount() {}, render: () => { standaloneRenders += 1; } },
                canvas: standaloneCanvas,
                channel: 'lazy-standalone',
                owner: null,
                wasActive: false,
            },
        ];

        // Unmounted native stays 0×0 and silent; standalone layer still renders every frame.
        r.paintData();
        expect(nativeRenders).toBe(0);
        expect(nativeCanvas.width).toBe(0);
        expect(standaloneRenders).toBe(1);
        expect(standaloneCanvas.width).toBe(1200);

        // Push data to native channel: backs and renders.
        r.scene.nativeData.set('lazy-native-single', { ok: true });
        r.paintData();
        expect(nativeRenders).toBe(1);
        expect(nativeCanvas.width).toBe(1200);

        // Clear channel data: one cleanup frame, then shrinks to 0×0.
        r.scene.nativeData.delete('lazy-native-single');
        r.paintData();
        expect(nativeRenders).toBe(2);
        expect(nativeCanvas.width).toBe(0);
        r.paintData();
        expect(nativeRenders).toBe(2);
        expect(standaloneRenders).toBe(4);
    });

    it('keeps volumeCanvas at 1×1 when inactive and vpvrCanvas at 0×0, backing only when active', () => {
        const { r, volumeCanvas, vpvrCanvas } = makeHarness();

        r.paintData();
        expect(volumeCanvas.width).toBe(1);
        expect(volumeCanvas.height).toBe(1);
        expect(volumeCanvas.contextCalls).toBe(0);
        expect(vpvrCanvas.width).toBe(0);
        expect(vpvrCanvas.height).toBe(0);
        expect(vpvrCanvas.contextCalls).toBe(0);

        // Activate Volume and VPVR: both back to full plot size and paint.
        r.volumeActive = true;
        r.scene.volumeLayer = { upColor: '#0f0', downColor: '#f00', heightFrac: 0.2 };
        r.vpvrActive = true;
        r.scene.vpvrLayer = { rows: 10, widthFrac: 0.3, upColor: '#0f0', downColor: '#f00', showPoc: true, valueAreaFrac: 0.7 };
        r.paintData();
        expect(volumeCanvas.width).toBe(1200);
        expect(volumeCanvas.contextCalls).toBe(1);
        expect(vpvrCanvas.width).toBe(1200);
        expect(vpvrCanvas.contextCalls).toBe(1);

        // Turn both off: volume releases to 1×1 (never 0×0), VPVR releases to 0×0.
        r.volumeActive = false;
        r.vpvrActive = false;
        r.paintData();
        expect(volumeCanvas.width).toBe(1);
        expect(volumeCanvas.height).toBe(1);
        expect(vpvrCanvas.width).toBe(0);
        expect(vpvrCanvas.height).toBe(0);
    });

    it('resolves multiInstance layer defs without an idle base entry in extLayers', () => {
        const created: number[] = [];
        const noopNative = () => ({ start() {}, onBars() {}, onViewport() {}, setInputs() {}, suspend() {}, resume() {}, stop() {} });
        registerNativeIndicator({
            type: 'lazy-native-multi',
            title: 'Multi Layer',
            paneHint: 'price',
            overlay: true,
            inputsSchema: () => [],
            defaultInputs: () => ({}),
            multiInstance: true,
            create: noopNative,
        });
        registerRendererLayer({
            id: 'lazy-native-multi',
            placement: 'above-data',
            create: () => {
                created.push(1);
                return { mount() {}, render() {}, hasContent: () => false };
            },
        });
        const { r } = makeHarness();
        r.layerDefs = new Map([['lazy-native-multi', { id: 'lazy-native-multi', placement: 'above-data', create: () => { created.push(1); return { mount() {}, render() {}, hasContent: () => false }; } }]]);
        r.extLayers = [];

        // Even with no base entry in extLayers, pane anchoring and z-order lookup still recognize the layer type.
        const model = { id: 'inst-1', title: 'Multi', paneId: 'price', series: [], priceLines: [], native: { type: 'lazy-native-multi', channel: 'lazy-native-multi#inst-1' } };
        expect(r.priceLayersAnchoredToBars([model])).toBe(true);
        expect(r.layerDefFor('lazy-native-multi')?.id).toBe('lazy-native-multi');
        expect(created).toHaveLength(0);
    });
});

describe('Lazy 2D context acquisition on built-in layers', () => {
    it('VolumeRenderer and VpvrRenderer never touch getContext until painting', () => {
        const coords = new CoordinateSystem();
        coords.setSize(300, 200, 1);
        coords.setBars(BARS.map((b) => b.time));
        coords.setViewport({ barSpacing: 20, rightOffset: 2 });

        const volCanvas = stubCanvas(300, 200);
        const vol = new VolumeRenderer();
        vol.mount(volCanvas as unknown as HTMLCanvasElement);
        expect(volCanvas.contextCalls).toBe(0);
        vol.render({ bars: BARS, data: null, visible: false, coords, bounds: { top: 0, height: 200 }, fillPane: false });
        expect(volCanvas.contextCalls).toBe(0);

        const vpvrCanvas = stubCanvas(300, 200);
        const vpvr = new VpvrRenderer();
        vpvr.mount(vpvrCanvas as unknown as HTMLCanvasElement);
        expect(vpvrCanvas.contextCalls).toBe(0);
        vpvr.render({ bars: BARS, data: null, visible: false, coords, scale: { min: 95, max: 112 }, bounds: { top: 0, height: 200 }, theme: THEME });
        expect(vpvrCanvas.contextCalls).toBe(0);
    });

    it('CrosshairRenderer defers getContext until a crosshair, external ghost, or separator hover paints', () => {
        const coords = new CoordinateSystem();
        coords.setSize(300, 200, 1);
        coords.setBars(BARS.map((b) => b.time));
        coords.setViewport({ barSpacing: 20, rightOffset: 2 });
        const scene = new SceneGraph();
        scene.style.crosshair.labelBackground = '#363a45';
        scene.ensurePane('price', 'price', 0).bounds = { top: 0, height: 200 };

        const canvas = stubCanvas(300, 200);
        const crosshair = new CrosshairRenderer();
        crosshair.mount(canvas as unknown as HTMLCanvasElement);
        expect(canvas.contextCalls).toBe(0);

        // Idle frames with no pointer: zero context allocation.
        crosshair.render(scene, coords, THEME);
        expect(canvas.contextCalls).toBe(0);

        // Hover enters the plot: acquires context once and paints.
        const prevDoc = (globalThis as { document?: unknown }).document;
        (globalThis as { document?: unknown }).document = {
            createElement: () => ({
                width: 1,
                height: 1,
                getContext: () => ({
                    clearRect: () => undefined,
                    fillRect: () => undefined,
                    getImageData: () => ({ data: [54, 58, 69, 255] }),
                    fillStyle: '',
                }),
            }),
        };
        try {
            scene.crosshair = { x: 100, y: 100 };
            crosshair.render(scene, coords, THEME);
            expect(canvas.contextCalls).toBe(1);

            // Pointer leaves: clears without allocating a second context.
            scene.crosshair = null;
            crosshair.render(scene, coords, THEME);
            expect(canvas.contextCalls).toBe(1);
        } finally {
            (globalThis as { document?: unknown }).document = prevDoc;
        }
    });

    it('HeatmapLayer and HeatmapOverlay defer getContext on mount and idle frames', async () => {
        const coords = new CoordinateSystem();
        coords.setSize(300, 200, 1);
        const layerCanvas = stubCanvas(300, 200);
        const overlayCanvas = stubCanvas(300, 200);
        const layer = new HeatmapLayer();
        const overlay = new HeatmapOverlay();
        const args = {
            bars: BARS,
            data: undefined,
            settings: {},
            pending: [],
            coords,
            scale: { min: 95, max: 112 },
            bounds: { top: 0, height: 200 },
            theme: THEME,
            priceStyle: 'candles',
            nowMs: 1,
            cursor: null,
            i18n: { t: (m: string) => m, format: { compact: (v: number) => String(v) } },
        } as unknown as RendererLayerArgs;

        layer.mount(layerCanvas as unknown as HTMLCanvasElement);
        overlay.mount(overlayCanvas as unknown as HTMLCanvasElement);
        expect(layerCanvas.contextCalls).toBe(0);
        expect(overlayCanvas.contextCalls).toBe(0);

        layer.render(args);
        overlay.render(args);
        await Promise.resolve();
        expect(layerCanvas.contextCalls).toBe(0);
        expect(overlayCanvas.contextCalls).toBe(0);

        const releaseSpy = vi.spyOn(layer, 'destroy');
        layer.destroy();
        overlay.destroy();
        expect(releaseSpy).toHaveBeenCalledTimes(1);
    });
});
