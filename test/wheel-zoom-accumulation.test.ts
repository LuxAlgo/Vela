import { describe, it, expect, vi } from 'vitest';
import { InputController, type InputControllerDeps } from '../src/renderers/native/core/InputController';
import { CoordinateSystem } from '../src/renderers/native/core/CoordinateSystem';

function coords(): CoordinateSystem {
    const cs = new CoordinateSystem();
    cs.setSize(800, 200, 1);
    cs.setBars([1000, 2000, 3000, 4000, 5000]); // 5 bars, interval 1000
    cs.setViewport({ barSpacing: 100, rightOffset: 1 });
    return cs;
}

/** Bare-bones event-target stand-in — enough surface for InputController.attach(). */
function fakeElement() {
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    return {
        addEventListener(type: string, fn: (e: unknown) => void) {
            const set = listeners.get(type) ?? new Set<(e: unknown) => void>();
            listeners.set(type, set);
            set.add(fn);
        },
        removeEventListener(type: string, fn: (e: unknown) => void) {
            listeners.get(type)?.delete(fn);
        },
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
        style: { setProperty() {} } as unknown as CSSStyleDeclaration,
        setPointerCapture() {},
        releasePointerCapture() {},
        fire(type: string, e: Record<string, unknown>) {
            const set = listeners.get(type);
            if (set == null) return;
            for (const fn of [...set]) fn(e);
        },
    };
}

function harness(targetBarSpacing?: number) {
    const cs = coords();
    const deps = {
        getCoords: () => cs,
        getTargetBarSpacing: targetBarSpacing !== undefined ? () => targetBarSpacing : undefined,
        apply: vi.fn(),
        zoomTo: vi.fn(),
        fling: vi.fn(),
        onPointerMove: vi.fn(),
        onClick: vi.fn(),
        beginPriceScale: vi.fn(),
        priceScaleBy: vi.fn(),
        beginPricePan: () => false,
        pricePanBy: vi.fn(),
        resetPriceScale: vi.fn(),
        dataDblClick: vi.fn(),
        paneSeparatorAt: () => false,
        beginPaneResize: vi.fn(),
        paneResizeBy: vi.fn(),
        resetPaneSize: vi.fn(),
        resetView: vi.fn(),
    } satisfies InputControllerDeps;
    const ctl = new InputController(deps);
    const el = fakeElement();
    ctl.attach(el as unknown as HTMLElement);
    const wheel = (clientX: number, clientY: number, deltaY: number, deltaX = 0, deltaMode = 0, shiftKey = false): void => {
        el.fire('wheel', { clientX, clientY, deltaY, deltaX, deltaMode, shiftKey, ctrlKey: false, metaKey: false, preventDefault() {} });
    };
    return { ctl, deps, wheel, cs };
}

describe('wheel zoom accumulates from targetBarSpacing during active glides', () => {
    it('uses getTargetBarSpacing as the zoom base when provided', () => {
        const h = harness(200); // glide target is wider than current barSpacing 100
        h.wheel(400, 100, 100);
        expect(h.deps.zoomTo).toHaveBeenCalledTimes(1);
        const call = h.deps.zoomTo.mock.calls[0];
        expect(call).toBeDefined();
        const target = call![0] as number;
        // base 200 * exp(-100 * 0.004) = 200 * exp(-0.4) ≈ 134.1
        expect(target).toBeGreaterThan(100);
        expect(target).toBeCloseTo(134.1, 0);
    });

    it('falls back to current viewport barSpacing when getTargetBarSpacing is absent', () => {
        const h = harness(); // no getTargetBarSpacing
        h.wheel(400, 100, 100);
        expect(h.deps.zoomTo).toHaveBeenCalledTimes(1);
        const call = h.deps.zoomTo.mock.calls[0];
        expect(call).toBeDefined();
        const target = call![0] as number;
        // base 100 * exp(-100 * 0.004) = 100 * exp(-0.4) ≈ 67.0
        expect(target).toBeCloseTo(67.0, 0);
    });

    it('consecutive notches compound from the same target base, not the live barSpacing', () => {
        const h = harness(200);
        h.wheel(400, 100, 100);
        h.wheel(400, 100, 100);
        expect(h.deps.zoomTo).toHaveBeenCalledTimes(2);
        const firstCall = h.deps.zoomTo.mock.calls[0];
        const secondCall = h.deps.zoomTo.mock.calls[1];
        expect(firstCall).toBeDefined();
        expect(secondCall).toBeDefined();
        const first = firstCall![0] as number;
        const second = secondCall![0] as number;
        expect(first).toBe(second); // both computed from the fixed target base
    });
});

describe('wheel deltaMode normalization', () => {
    it('scales DOM_DELTA_LINE (1) by 16', () => {
        const h = harness(100);
        h.wheel(400, 100, 3, 0, 1); // line mode: 3 lines -> 48 px-equivalent
        expect(h.deps.zoomTo).toHaveBeenCalledTimes(1);
        const call = h.deps.zoomTo.mock.calls[0];
        expect(call).toBeDefined();
        const target = call![0] as number;
        // base 100 * exp(-48 * 0.004) = 100 * exp(-0.192) ≈ 82.5
        expect(target).toBeCloseTo(82.5, 0);
    });

    it('scales DOM_DELTA_PAGE (2) by 400', () => {
        const h = harness(100);
        h.wheel(400, 100, 1, 0, 2); // page mode: 1 page -> 400 px-equivalent
        expect(h.deps.zoomTo).toHaveBeenCalledTimes(1);
        const call = h.deps.zoomTo.mock.calls[0];
        expect(call).toBeDefined();
        const target = call![0] as number;
        // base 100 * exp(-400 * 0.004) = 100 * exp(-1.6) ≈ 20.2
        expect(target).toBeCloseTo(20.2, 0);
    });

    it('leaves DOM_DELTA_PIXEL (0) unchanged', () => {
        const h = harness(100);
        h.wheel(400, 100, 100, 0, 0);
        expect(h.deps.zoomTo).toHaveBeenCalledTimes(1);
        const call = h.deps.zoomTo.mock.calls[0];
        expect(call).toBeDefined();
        const target = call![0] as number;
        expect(target).toBeCloseTo(67.0, 0);
    });

    it('normalizes price-axis wheel rescaling with line and page modes too', () => {
        const h = harness();
        h.wheel(820, 100, 3, 0, 1); // price axis, line mode
        expect(h.deps.priceScaleBy).toHaveBeenCalledWith(12); // 3 * 16 * 0.25
        h.wheel(820, 100, 1, 0, 2); // price axis, page mode
        expect(h.deps.priceScaleBy).toHaveBeenLastCalledWith(100); // 1 * 400 * 0.25
    });
});

describe('default right-edge anchor is preserved', () => {
    it('rightEdgeZoom is true by default and zoomTo receives the right-edge anchor', () => {
        const h = harness(100);
        expect(h.ctl.rightEdgeZoom).toBe(true);
        h.wheel(400, 100, 100);
        expect(h.deps.zoomTo).toHaveBeenCalledTimes(1);
        const call = h.deps.zoomTo.mock.calls[0];
        expect(call).toBeDefined();
        const [, anchorLogical, anchorX] = call!;
        expect(anchorX).toBe(h.cs.width); // right edge pixel
        expect(anchorLogical).toBe(h.cs.rightEdgeLogical); // right edge logical
    });
});
