import { describe, it, expect, afterEach, vi } from 'vitest';
import { NativeRenderer } from '../src/renderers/native/NativeRenderer';
import { WebGL2Backend } from '../src/renderers/native/backend/WebGL2Backend';
import { Scheduler, InvalidateLevel } from '../src/renderers/native/core/Scheduler';
import { normalizeMaxDevicePixelRatio, resolveWebGLAntialias } from '../src/core/options';
import type { OHLCV } from '../src/core/model/ohlcv';
import type { VelaTheme } from '../src/core/options';

type AnyRenderer = Record<string, any>;

const RECT = { left: 0, top: 0, width: 600, height: 400 };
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

function makeCanvas(width = 0, height = 0) {
    let w = width;
    let h = height;
    let widthWrites = 0;
    const listeners = new Map<string, Set<EventListener>>();
    const canvas = {
        get width() {
            return w;
        },
        set width(v: number) {
            widthWrites += 1;
            w = v;
        },
        get height() {
            return h;
        },
        set height(v: number) {
            h = v;
        },
        get widthWrites() {
            return widthWrites;
        },
        resetWrites() {
            widthWrites = 0;
        },
        style: {} as Record<string, string>,
        getContext: () => null,
        addEventListener(type: string, fn: EventListener) {
            let set = listeners.get(type);
            if (!set) listeners.set(type, (set = new Set()));
            set.add(fn);
        },
        removeEventListener(type: string, fn: EventListener) {
            listeners.get(type)?.delete(fn);
        },
        dispatch(type: string) {
            for (const fn of listeners.get(type) ?? []) fn({ type } as Event);
        },
        listenerCount(type: string) {
            return listeners.get(type)?.size ?? 0;
        },
        replaceWith(_next: unknown) {},
        remove() {},
    };
    return canvas;
}

function setupRenderer(overrides: Partial<ConstructorParameters<typeof NativeRenderer>[0]> | undefined, dpr: number) {
    const mediaQueries: Array<{ query: string; trigger: () => void }> = [];
    (globalThis as { window?: unknown }).window = {
        devicePixelRatio: dpr,
        matchMedia: (query: string) => {
            const cbs = new Set<() => void>();
            const entry = {
                query,
                trigger: () => {
                    for (const cb of [...cbs]) {
                        cbs.delete(cb);
                        cb();
                    }
                },
            };
            mediaQueries.push(entry);
            return {
                addEventListener: (_type: string, cb: () => void) => cbs.add(cb),
                removeEventListener: (_type: string, cb: () => void) => cbs.delete(cb),
            };
        },
    };
    const opts = overrides
        ? {
              currentPriceLine: true,
              logScale: false,
              nativeBackend: 'auto' as const,
              animZoom: 0,
              animPan: 0,
              animScroll: 0,
              animAutoscale: 0,
              animLiveBar: 0,
              animIntro: { style: false as const, duration: 0 },
              glow: 0,
              upColor: THEME.upColor,
              downColor: THEME.downColor,
              priceStyle: 'candles' as const,
              ...overrides,
          }
        : undefined;
    const renderer = new NativeRenderer(opts);
    const r = renderer as unknown as AnyRenderer;
    const flushCalls: InvalidateLevel[] = [];
    const invalidateCalls: InvalidateLevel[] = [];
    let releaseBuffersCalls = 0;
    let animatorStops = 0;
    const realScheduler = new Scheduler(
        (level) => flushCalls.push(level),
        () => 1,
        () => {},
    );
    const origInvalidate = realScheduler.invalidate.bind(realScheduler);
    realScheduler.invalidate = (level: InvalidateLevel) => {
        invalidateCalls.push(level);
        origInvalidate(level);
    };

    r.wrapper = { clientWidth: RECT.width, clientHeight: RECT.height };
    r.plot = { style: {}, getBoundingClientRect: () => RECT };
    r.backdropCanvas = makeCanvas();
    r.dataCanvas = makeCanvas();
    r.volumeCanvas = makeCanvas(1, 1);
    r.vpvrCanvas = makeCanvas(0, 0);
    r.chromeCanvas = makeCanvas();
    r.drawingsCanvas = makeCanvas(0, 0);
    r.cursorCanvas = makeCanvas();
    r.extLayers = [
        { def: { id: 'lazy', placement: 'above-data' }, instance: { hasContent: () => false, render() {} }, canvas: makeCanvas(0, 0), channel: 'lazy', owner: null },
        { def: { id: 'plain', placement: 'above-data' }, instance: { render() {} }, canvas: makeCanvas(), channel: 'plain', owner: null },
    ];
    r.backend = {
        kind: 'canvas2d',
        render: () => {},
        releaseBuffers: () => {
            releaseBuffersCalls += 1;
        },
        destroy: () => {},
    };
    r.backdropRenderer = { render: () => {}, destroy: () => {} };
    r.chrome = { render: () => {}, prepare: () => {}, destroy: () => {}, setMarkIconReady: () => {} };
    r.indicatorSlices = { prepare: () => new Map(), release: vi.fn(), destroy: () => {} };
    r.layoutPanes = () => {};
    r.didInitialFit = true;
    r.scheduler = realScheduler;
    r.animator = {
        active: false,
        start: () => {},
        stop: () => {
            animatorStops += 1;
        },
    };
    r.scene.bars = BARS;
    r.bars = BARS;
    r.coords.setBars(BARS.map((b) => b.time));
    return {
        renderer,
        r,
        mediaQueries,
        flushCalls,
        invalidateCalls,
        get releaseBuffersCalls() {
            return releaseBuffersCalls;
        },
        get animatorStops() {
            return animatorStops;
        },
    };
}

function makeFakeGl() {
    const attrsSeen: WebGLContextAttributes[] = [];
    const calls = {
        bufferData: 0,
        bufferSubData: 0,
        deleteFramebuffer: 0,
        deleteTexture: 0,
        loseContext: 0,
    };
    const gl = {
        VERTEX_SHADER: 1,
        FRAGMENT_SHADER: 2,
        COMPILE_STATUS: 3,
        LINK_STATUS: 4,
        ARRAY_BUFFER: 5,
        FLOAT: 6,
        STATIC_DRAW: 7,
        DYNAMIC_DRAW: 8,
        TEXTURE_2D: 9,
        RGBA: 10,
        UNSIGNED_BYTE: 11,
        TEXTURE_MIN_FILTER: 12,
        TEXTURE_MAG_FILTER: 13,
        LINEAR: 14,
        TEXTURE_WRAP_S: 15,
        TEXTURE_WRAP_T: 16,
        CLAMP_TO_EDGE: 17,
        FRAMEBUFFER: 18,
        COLOR_ATTACHMENT0: 19,
        SCISSOR_TEST: 20,
        COLOR_BUFFER_BIT: 21,
        BLEND: 22,
        SRC_ALPHA: 23,
        ONE_MINUS_SRC_ALPHA: 24,
        ONE: 25,
        TRIANGLES: 26,
        TRIANGLE_STRIP: 27,
        TEXTURE0: 28,
        UNPACK_FLIP_Y_WEBGL: 29,
        UNPACK_PREMULTIPLY_ALPHA_WEBGL: 30,
        isContextLost: () => false,
        createShader: () => ({}),
        shaderSource: () => {},
        compileShader: () => {},
        getShaderParameter: () => true,
        deleteShader: () => {},
        createProgram: () => ({}),
        attachShader: () => {},
        linkProgram: () => {},
        getProgramParameter: () => true,
        deleteProgram: () => {},
        getUniformLocation: () => ({}),
        createBuffer: () => ({}),
        deleteBuffer: () => {},
        createVertexArray: () => ({}),
        deleteVertexArray: () => {},
        bindVertexArray: () => {},
        bindBuffer: () => {},
        enableVertexAttribArray: () => {},
        vertexAttribPointer: () => {},
        bufferData: () => {
            calls.bufferData += 1;
        },
        bufferSubData: () => {
            calls.bufferSubData += 1;
        },
        createTexture: () => ({}),
        deleteTexture: () => {
            calls.deleteTexture += 1;
        },
        bindTexture: () => {},
        texImage2D: () => {},
        texParameteri: () => {},
        createFramebuffer: () => ({}),
        deleteFramebuffer: () => {
            calls.deleteFramebuffer += 1;
        },
        bindFramebuffer: () => {},
        framebufferTexture2D: () => {},
        viewport: () => {},
        disable: () => {},
        enable: () => {},
        clearColor: () => {},
        clear: () => {},
        scissor: () => {},
        blendFuncSeparate: () => {},
        blendFunc: () => {},
        useProgram: () => {},
        uniform2f: () => {},
        uniform1i: () => {},
        uniform1f: () => {},
        activeTexture: () => {},
        pixelStorei: () => {},
        drawArrays: () => {},
        getExtension: () => ({
            loseContext: () => {
                calls.loseContext += 1;
            },
        }),
    };
    const canvas = {
        width: 800,
        height: 400,
        addEventListener: () => {},
        removeEventListener: () => {},
        getContext: (_kind: string, attrs?: WebGLContextAttributes) => {
            if (attrs) attrsSeen.push(attrs);
            return gl;
        },
    } as unknown as HTMLCanvasElement;
    return { gl, canvas, attrsSeen, calls };
}

describe('P-7: maxDevicePixelRatio', () => {
    const originalWindow = (globalThis as { window?: unknown }).window;
    afterEach(() => {
        (globalThis as { window?: unknown }).window = originalWindow;
    });

    it('normalizes positive finite caps and rejects invalid values', () => {
        expect(normalizeMaxDevicePixelRatio(2)).toBe(2);
        expect(normalizeMaxDevicePixelRatio(1.5)).toBe(1.5);
        expect(normalizeMaxDevicePixelRatio(0)).toBeNull();
        expect(normalizeMaxDevicePixelRatio(-1)).toBeNull();
        expect(normalizeMaxDevicePixelRatio(Number.NaN)).toBeNull();
        expect(normalizeMaxDevicePixelRatio(Number.POSITIVE_INFINITY)).toBeNull();
        expect(normalizeMaxDevicePixelRatio(undefined)).toBeNull();
        expect(normalizeMaxDevicePixelRatio(null)).toBeNull();
    });

    it('caps backing-store pixel dimensions while preserving CSS layout size and rejecting native device-pixel box', () => {
        const { r } = setupRenderer({ maxDevicePixelRatio: 2 }, 3);
        // Browser reports native 3× device-pixel box (1800×1200) — must be ignored when capped at 2×.
        r.plotDeviceSize = { width: 1800, height: 1200 };
        r.syncSize();
        expect(r.dataCanvas.width).toBe(1200);
        expect(r.dataCanvas.height).toBe(800);
        expect(r.dataCanvas.style.width).toBe('600px');
        expect(r.dataCanvas.style.height).toBe('400px');
        expect(r.coords.dpr).toBe(2);
    });

    it('does not upscale when display DPR is below maxDevicePixelRatio', () => {
        const { r } = setupRenderer({ maxDevicePixelRatio: 2 }, 1.25);
        r.syncSize();
        expect(r.dataCanvas.width).toBe(750);
        expect(r.dataCanvas.height).toBe(500);
        expect(r.coords.dpr).toBe(1.25);
    });

    it('updates live through the maxDevicePixelRatio runtime feature and uncaps on null', () => {
        const { renderer, r } = setupRenderer(undefined, 3);
        expect(renderer.features).toContain('maxDevicePixelRatio');
        r.syncSize();
        expect(r.dataCanvas.width).toBe(1800);

        renderer.applyFeature('maxDevicePixelRatio', 1.5);
        expect(renderer.readFeature('maxDevicePixelRatio')).toBe(1.5);
        expect(r.dataCanvas.width).toBe(900);
        expect(r.dataCanvas.style.width).toBe('600px');

        renderer.applyFeature('maxDevicePixelRatio', null);
        expect(renderer.readFeature('maxDevicePixelRatio')).toBeNull();
        expect(r.dataCanvas.width).toBe(1800);
    });

    it('watchDpr tracks the real window.devicePixelRatio even while capped, catching transitions across the cap', () => {
        const { r, mediaQueries } = setupRenderer({ maxDevicePixelRatio: 2 }, 3);
        r.watchDpr();
        r.syncSize();
        expect(mediaQueries[0]?.query).toBe('(resolution: 3dppx)');
        expect(r.dataCanvas.width).toBe(1200);

        // Move window from a 3× screen to a 1× screen: the real DPR query fires and shrinks to 1×.
        (globalThis as { window: { devicePixelRatio: number } }).window.devicePixelRatio = 1;
        mediaQueries[0]!.trigger();
        expect(mediaQueries[1]?.query).toBe('(resolution: 1dppx)');
        expect(r.dataCanvas.width).toBe(600);
        expect(r.coords.dpr).toBe(1);
    });

    it('avoids redundant backing-store reallocation when syncSize runs at unchanged dimensions', () => {
        const { r } = setupRenderer({ maxDevicePixelRatio: 2 }, 3);
        r.syncSize();
        expect(r.dataCanvas.width).toBe(1200);
        r.dataCanvas.resetWrites();
        r.syncSize();
        expect(r.dataCanvas.widthWrites).toBe(0);
    });
});

describe('P-7: webglAntialias and WebGL2Backend buffer management', () => {
    it('resolves webglAntialias modes accurately across DPR values', () => {
        expect(resolveWebGLAntialias(undefined, 1)).toBe(false);
        expect(resolveWebGLAntialias(false, 1)).toBe(false);
        expect(resolveWebGLAntialias(true, 3)).toBe(true);
        expect(resolveWebGLAntialias('auto', 1)).toBe(true);
        expect(resolveWebGLAntialias('auto', 1.5)).toBe(true);
        expect(resolveWebGLAntialias('auto', 2)).toBe(false);
        expect(resolveWebGLAntialias('auto', 3)).toBe(false);
    });

    it('passes the resolved antialias flag to WebGL2 context creation and frees buffers on releaseBuffers()', () => {
        const off = makeFakeGl();
        const bOff = new WebGL2Backend();
        bOff.mount(off.canvas);
        expect(bOff.ok).toBe(true);
        expect(bOff.antialias).toBe(false);
        expect(off.attrsSeen[0]?.antialias).toBe(false);

        const on = makeFakeGl();
        const bOn = new WebGL2Backend({ antialias: true });
        bOn.mount(on.canvas);
        expect(bOn.ok).toBe(true);
        expect(bOn.antialias).toBe(true);
        expect(on.attrsSeen[0]?.antialias).toBe(true);

        // Simulate cached FBO + slice textures and verify releaseBuffers frees them without losing context.
        const anyB = bOn as unknown as Record<string, any>;
        anyB.fboA = {};
        anyB.fboB = {};
        anyB.texA = {};
        anyB.texB = {};
        anyB.sliceTex.set(on.canvas, {});
        bOn.releaseBuffers();
        expect(on.calls.deleteFramebuffer).toBe(2);
        expect(on.calls.deleteTexture).toBe(3);
        expect(on.calls.loseContext).toBe(0);
        expect(anyB.fboA).toBeNull();
        expect(anyB.sliceTex.size).toBe(0);

        bOn.destroy();
        bOff.destroy();
    });

    it('reuses the VBO via bufferSubData when subsequent frames fit in existing capacity', () => {
        const fake = makeFakeGl();
        const backend = new WebGL2Backend();
        backend.mount(fake.canvas);
        const upload = (backend as unknown as { uploadVbo(gl: unknown, view: Float32Array): void }).uploadVbo.bind(backend);
        upload(fake.gl, new Float32Array(64));
        expect(fake.calls.bufferData).toBe(1);
        expect(fake.calls.bufferSubData).toBe(0);

        // Smaller/equal upload reuses existing VBO without reallocating.
        upload(fake.gl, new Float32Array(48));
        expect(fake.calls.bufferData).toBe(1);
        expect(fake.calls.bufferSubData).toBe(1);

        // Larger upload grows the VBO.
        upload(fake.gl, new Float32Array(128));
        expect(fake.calls.bufferData).toBe(2);
        expect(fake.calls.bufferSubData).toBe(1);
        backend.destroy();
    });

    it('reconciles webglAntialias "auto" across the 2× DPR boundary via NativeRenderer', () => {
        const { renderer, r } = setupRenderer({ webglAntialias: 'auto' }, 1);
        expect(renderer.features).toContain('webglAntialias');
        expect(renderer.readFeature('webglAntialias')).toBe('auto');

        const firstGl = makeFakeGl();
        const firstBackend = new WebGL2Backend({ antialias: true });
        firstBackend.mount(firstGl.canvas);
        r.backend = firstBackend;

        let replacedWith: unknown = null;
        r.dataCanvas = {
            ...makeCanvas(600, 400),
            replaceWith(next: unknown) {
                replacedWith = next;
            },
        };
        const createdAttrs: boolean[] = [];
        r.createGeometryBackend = () => {
            const want = resolveWebGLAntialias(r.webglAntialiasMode, r.effectiveDpr());
            createdAttrs.push(want);
            const nextGl = makeFakeGl();
            const nextBackend = new WebGL2Backend({ antialias: want });
            nextBackend.mount(nextGl.canvas);
            r.backend = nextBackend;
            return makeCanvas(1200, 800);
        };

        // Crossing from 1× to 2× disables MSAA under 'auto'.
        (globalThis as { window: { devicePixelRatio: number } }).window.devicePixelRatio = 2;
        r.maybeReconcileWebglAntialias();
        expect(createdAttrs).toEqual([false]);
        expect(replacedWith).not.toBeNull();
        expect((r.backend as WebGL2Backend).antialias).toBe(false);

        // Switching to explicit true rebuilds with MSAA enabled even at 2×.
        renderer.applyFeature('webglAntialias', true);
        expect(createdAttrs).toEqual([false, true]);
        expect((r.backend as WebGL2Backend).antialias).toBe(true);
    });
});

describe('P-7 & P-12: Scheduler pause/resume, NativeRenderer.setSuspended, and 2D contextrestored', () => {
    const originalWindow = (globalThis as { window?: unknown }).window;
    afterEach(() => {
        (globalThis as { window?: unknown }).window = originalWindow;
    });

    it('Scheduler.pause cancels armed rAF, coalesces invalidations while paused, and flushes on resume', () => {
        let scheduled: (() => void) | null = null;
        let cancels = 0;
        const frames: InvalidateLevel[] = [];
        const sched = new Scheduler(
            (lvl) => frames.push(lvl),
            (cb) => {
                scheduled = cb;
                return 42;
            },
            () => {
                cancels += 1;
                scheduled = null;
            },
        );

        sched.invalidate(InvalidateLevel.Cursor);
        expect(scheduled).not.toBeNull();
        sched.pause();
        expect(sched.isPaused).toBe(true);
        expect(cancels).toBe(1);
        expect(scheduled).toBeNull();

        // Invalidations and flushNow while paused do not paint or arm rAF, but accumulate level.
        sched.invalidate(InvalidateLevel.Light);
        sched.flushNow(InvalidateLevel.Chrome);
        expect(scheduled).toBeNull();
        expect(frames).toEqual([]);

        sched.resume(true);
        expect(sched.isPaused).toBe(false);
        expect(frames).toEqual([InvalidateLevel.Light]);
    });

    it('setSuspended(true) shrinks canvases, releases buffers, pauses scheduler, and blocks syncSize/screenshot; setSuspended(false) restores', () => {
        const { renderer, r, flushCalls, releaseBuffersCalls: _unused } = setupRenderer(undefined, 2);
        r.volumeActive = true;
        r.vpvrActive = true;
        r.drawingsCanvas.width = 1200;
        r.drawingsCanvas.height = 800;
        r.syncSize();
        expect(r.dataCanvas.width).toBe(1200);
        expect(r.chromeCanvas.width).toBe(1200);
        expect(r.cursorCanvas.width).toBe(1200);
        expect(r.volumeCanvas.width).toBe(1200);
        expect(r.vpvrCanvas.width).toBe(1200);
        expect(r.drawingsCanvas.width).toBe(1200);
        expect(r.extLayers[1].canvas.width).toBe(1200);

        flushCalls.length = 0;
        renderer.setSuspended(true);
        expect(renderer.isSuspended()).toBe(true);
        expect(r.scheduler.isPaused).toBe(true);
        expect(r.dataCanvas.width).toBe(1);
        expect(r.dataCanvas.height).toBe(1);
        expect(r.backdropCanvas.width).toBe(1);
        expect(r.volumeCanvas.width).toBe(1);
        expect(r.chromeCanvas.width).toBe(1);
        expect(r.cursorCanvas.width).toBe(1);
        expect(r.vpvrCanvas.width).toBe(0);
        expect(r.drawingsCanvas.width).toBe(0);
        expect(r.extLayers[0].canvas.width).toBe(0);
        expect(r.extLayers[1].canvas.width).toBe(0);
        expect(r.indicatorSlices.release).toHaveBeenCalledTimes(1);
        expect(renderer.screenshotCanvas()).toBeNull();

        // Resize while suspended is suppressed (canvases stay 1×1, no repaint).
        r.syncSize();
        expect(r.dataCanvas.width).toBe(1);
        expect(flushCalls).toEqual([]);

        // Resume restores all active backing stores and triggers a synchronous Full repaint.
        renderer.setSuspended(false);
        expect(renderer.isSuspended()).toBe(false);
        expect(r.scheduler.isPaused).toBe(false);
        expect(r.dataCanvas.width).toBe(1200);
        expect(r.backdropCanvas.width).toBe(1200);
        expect(r.volumeCanvas.width).toBe(1200);
        expect(r.vpvrCanvas.width).toBe(1200);
        expect(r.chromeCanvas.width).toBe(1200);
        expect(r.cursorCanvas.width).toBe(1200);
        expect(r.extLayers[1].canvas.width).toBe(1200);
        // Lazy layer stays 0×0 until it reports content.
        expect(r.extLayers[0].canvas.width).toBe(0);
        expect(flushCalls).toContain(InvalidateLevel.Full);
    });

    it('2D contextrestored event invalidates a Full repaint and detaches cleanly on destroy', () => {
        const { r, invalidateCalls } = setupRenderer(undefined, 1);
        r.watch2dContextRestore(r.chromeCanvas);
        r.watch2dContextRestore(r.backdropCanvas);
        expect(r.chromeCanvas.listenerCount('contextrestored')).toBe(1);

        invalidateCalls.length = 0;
        r.chromeCanvas.dispatch('contextrestored');
        expect(invalidateCalls).toEqual([InvalidateLevel.Full]);

        r.backdropCanvas.dispatch('contextrestored');
        expect(invalidateCalls).toEqual([InvalidateLevel.Full, InvalidateLevel.Full]);

        // Unwatch cleans up listeners so post-destroy events do nothing.
        r.unwatch2dContextRestore(r.chromeCanvas);
        expect(r.chromeCanvas.listenerCount('contextrestored')).toBe(0);
        r.chromeCanvas.dispatch('contextrestored');
        expect(invalidateCalls).toEqual([InvalidateLevel.Full, InvalidateLevel.Full]);
    });
});
