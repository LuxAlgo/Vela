// @vitest-environment jsdom
// SplitterLayer drag resizing is throttled to one apply() per animation frame,
// with pointerup flushing the final pointer position.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

import { SplitterLayer, type SplitterDeps } from '../src/workspace/splitters';

beforeAll(() => {
    Element.prototype.animate ??= (() => ({ cancel() {}, finish() {}, addEventListener() {} })) as unknown as Element['animate'];
});

afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
});

function makeContainer(width = 400, height = 300): HTMLElement {
    const el = document.createElement('div');
    el.style.cssText = 'position:relative;width:400px;height:300px;';
    document.body.append(el);
    // jsdom returns 0 from getBoundingClientRect unless mocked.
    el.getBoundingClientRect = () => ({ x: 0, y: 0, width, height, top: 0, left: 0, right: width, bottom: height } as DOMRect);
    return el;
}

function makeDeps(): SplitterDeps & { applyCalls: Array<{ axis: 'cols' | 'rows'; weights: number[] }> } {
    return {
        tracks: () => ({ cols: [1, 1], rows: [1, 1] }),
        grid: () => [
            ['a', 'b'],
            ['c', 'd'],
        ],
        apply(axis, weights) {
            this.applyCalls.push({ axis, weights });
        },
        reset: () => {},
        gapPx: () => 0,
        applyCalls: [],
    };
}

/** Fire a pointer event on an element and return the target. */
function pointer(el: HTMLElement, type: string, init: PointerEventInit = {}): void {
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, ...init }));
}

/** Advance rAF queue by `frames` frames. */
async function tickFrames(frames = 1): Promise<void> {
    for (let i = 0; i < frames; i += 1) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
}

describe('SplitterLayer pointermove rAF throttling', () => {
    it('coalesces many pointermove events into one apply() per animation frame', async () => {
        const container = makeContainer();
        const deps = makeDeps();
        const layer = new SplitterLayer(container, deps);
        layer.layout();

        const strip = container.querySelector<HTMLElement>('.vela-ws-splitter')!;
        pointer(strip, 'pointerdown', { clientX: 200, clientY: 0 });

        // Fire a storm of pointermove events.
        for (let x = 201; x <= 250; x += 1) {
            pointer(strip, 'pointermove', { clientX: x, clientY: 0 });
        }
        expect(deps.applyCalls.length).toBe(0); // nothing flushed yet

        await tickFrames(1);
        expect(deps.applyCalls.length).toBe(1);
        expect(deps.applyCalls[0]!.axis).toBe('cols');
        // Final pending clientX was 250, startPx was 200, sizePx 400.
        expect(deps.applyCalls[0]!.weights[0]).toBeGreaterThan(1);
        expect(deps.applyCalls[0]!.weights[1]).toBeLessThan(1);

        // A second frame with more moves flushes once more.
        for (let x = 251; x <= 260; x += 1) {
            pointer(strip, 'pointermove', { clientX: x, clientY: 0 });
        }
        await tickFrames(1);
        expect(deps.applyCalls.length).toBe(2);

        pointer(strip, 'pointerup');
        layer.destroy();
    });

    it('flushes the exact final pointer position on pointerup', async () => {
        const container = makeContainer();
        const deps = makeDeps();
        const layer = new SplitterLayer(container, deps);
        layer.layout();

        const strip = container.querySelector<HTMLElement>('.vela-ws-splitter')!;
        pointer(strip, 'pointerdown', { clientX: 200, clientY: 0 });

        pointer(strip, 'pointermove', { clientX: 220, clientY: 0 });
        pointer(strip, 'pointermove', { clientX: 280, clientY: 0 });
        pointer(strip, 'pointermove', { clientX: 300, clientY: 0 });

        pointer(strip, 'pointerup');

        expect(deps.applyCalls.length).toBe(1);
        expect(deps.applyCalls[0]!.axis).toBe('cols');
        // delta = 300 - 200 = 100 over sizePx 400 => weights [1.5, 0.5]
        expect(deps.applyCalls[0]!.weights).toEqual([1.5, 0.5]);

        layer.destroy();
    });

    it('cancels any pending rAF and still flushes on pointerup', async () => {
        const container = makeContainer();
        const deps = makeDeps();
        const layer = new SplitterLayer(container, deps);
        layer.layout();

        const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame');

        const strip = container.querySelector<HTMLElement>('.vela-ws-splitter')!;
        pointer(strip, 'pointerdown', { clientX: 200, clientY: 0 });
        pointer(strip, 'pointermove', { clientX: 240, clientY: 0 });

        expect(deps.applyCalls.length).toBe(0);
        pointer(strip, 'pointerup');

        expect(cancelSpy).toHaveBeenCalled();
        expect(deps.applyCalls.length).toBe(1);
        expect(deps.applyCalls[0]!.weights).toEqual([1.2, 0.8]);

        layer.destroy();
    });
});
