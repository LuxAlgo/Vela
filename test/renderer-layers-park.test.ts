// @vitest-environment jsdom
// A renderer layer with nothing to paint holds no pixel memory: a layer that says so through
// `hasContent` keeps a 0×0 canvas and is not asked to render, and gets the plot's size back
// before the frame it paints again. A layer that doesn't say keeps its full-size canvas.
// The real renderer, mounted, painting into the canvas stand-in.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { NativeRenderer } from '../src/renderers/native/NativeRenderer';
import { registerRendererLayer, unregisterRendererLayer } from '../src/renderers/native/layers';
import { DARK_THEME } from '../src/core/theme';
import type { OHLCV } from '../src/core/model/ohlcv';
import { installCanvasStandIn } from './support/canvas-stand-in';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

const bars: OHLCV[] = Array.from({ length: 60 }, (_, i) => ({ time: 1_700_000_000_000 + i * 60_000, open: 10, high: 12, low: 9, close: 11, volume: 1 }));

interface Internals {
    scheduler: { flushNow(level: number): void };
    dataCanvas: HTMLCanvasElement;
    syncSize(): void;
}

let restoreCanvas: () => void;
beforeAll(() => {
    restoreCanvas = installCanvasStandIn();
});
afterAll(() => restoreCanvas());

const renderers: NativeRenderer[] = [];
afterEach(() => {
    for (const r of renderers.splice(0)) r.destroy();
    unregisterRendererLayer('probe.park');
    document.body.replaceChildren();
});

/** A layer whose content the test switches on and off, counting its renders. */
function probeLayer(withHook: boolean) {
    const state = { content: false, renders: 0, canvas: null as HTMLCanvasElement | null };
    registerRendererLayer({
        id: 'probe.park',
        create: () => ({
            mount(canvas) {
                state.canvas = canvas;
            },
            render() {
                state.renders += 1;
            },
            ...(withHook ? { hasContent: () => state.content } : {}),
        }),
    });
    return state;
}

function mount(): Internals {
    const host = document.createElement('div');
    document.body.append(host);
    const renderer = new NativeRenderer();
    renderers.push(renderer);
    renderer.applyFeature('intro', false);
    renderer.mount(host, DARK_THEME);
    renderer.setBars(bars);
    const internals = renderer as unknown as Internals;
    internals.scheduler.flushNow(4);
    return internals;
}

describe('a renderer layer with nothing to paint', () => {
    it('holds no pixels and is not asked to render', () => {
        const layer = probeLayer(true);
        const r = mount();
        expect(r.dataCanvas.width).toBeGreaterThan(0);
        expect(layer.canvas!.width).toBe(0);
        expect(layer.canvas!.height).toBe(0);
        expect(layer.renders).toBe(0);
    });

    it('gets the plot’s size back before the frame it paints, and lets it go again', () => {
        const layer = probeLayer(true);
        const r = mount();
        layer.content = true;
        r.scheduler.flushNow(4);
        expect(layer.renders).toBe(1);
        expect([layer.canvas!.width, layer.canvas!.height]).toEqual([r.dataCanvas.width, r.dataCanvas.height]);

        layer.content = false;
        r.scheduler.flushNow(4);
        expect(layer.renders).toBe(1);
        expect(layer.canvas!.width).toBe(0);
    });

    it('stays empty through a resize, keeping its place on the page', () => {
        const layer = probeLayer(true);
        const r = mount();
        r.syncSize();
        expect(layer.canvas!.width).toBe(0);
        expect(layer.canvas!.style.width).toBe(r.dataCanvas.style.width);
        expect(layer.canvas!.style.height).toBe(r.dataCanvas.style.height);
    });

    it('keeps a full-size canvas and renders every frame when it doesn’t say', () => {
        const layer = probeLayer(false);
        const r = mount();
        expect(layer.renders).toBeGreaterThan(0);
        expect([layer.canvas!.width, layer.canvas!.height]).toEqual([r.dataCanvas.width, r.dataCanvas.height]);
    });
});
