// Dragging the edge of a side strip (`LayerSideStrip.resize`): which gestures reach it, and
// which stay with the price scale it stands beside. The input controller alone, on a fake
// element; what the renderer does with them is in `side-strips.test.ts`.
import { describe, it, expect, vi } from 'vitest';
import { InputController, type InputControllerDeps } from '../src/renderers/native/core/InputController';
import { CoordinateSystem } from '../src/renderers/native/core/CoordinateSystem';

const EDGE_X = 860; // the data area ends at 800, the price scale at 860
const SEPARATOR_Y = 120;

function harness() {
    const cs = new CoordinateSystem();
    cs.setSize(800, 200, 1);
    cs.setBars([1000, 2000, 3000, 4000, 5000]);
    cs.setViewport({ barSpacing: 50, rightOffset: 2 });
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    const style = { cursor: '', setProperty() {} };
    const el = {
        addEventListener: (type: string, fn: (e: unknown) => void) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn),
        removeEventListener: () => undefined,
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
        style,
        setPointerCapture() {},
        releasePointerCapture() {},
        ownerDocument: undefined,
    };
    const deps = {
        getCoords: () => cs,
        apply: vi.fn(), zoomTo: vi.fn(), fling: vi.fn(), onPointerMove: vi.fn(), onClick: vi.fn(),
        beginPriceScale: vi.fn(), priceScaleBy: vi.fn(), beginPricePan: () => false, pricePanBy: vi.fn(), resetPriceScale: vi.fn(),
        dataDblClick: vi.fn(), resetView: vi.fn(), onAxisLongPress: vi.fn(),
        paneSeparatorAt: (y: number) => Math.abs(y - SEPARATOR_Y) <= 3, beginPaneResize: vi.fn(), paneResizeBy: vi.fn(), endPaneResize: vi.fn(), resetPaneSize: vi.fn(),
        stripEdgeAt: (x: number, _y: number, touch: boolean) => Math.abs(x - EDGE_X) <= (touch ? 12 : 4),
        beginStripResize: vi.fn(), stripResizeBy: vi.fn(), endStripResize: vi.fn(), resetStripWidth: vi.fn(),
    } satisfies InputControllerDeps;
    const controller = new InputController(deps);
    controller.attach(el as unknown as HTMLElement);
    const fire = (type: string, x: number, y = 60, over: Record<string, unknown> = {}): void => {
        for (const fn of [...(listeners.get(type) ?? [])]) fn({ button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true, clientX: x, clientY: y, timeStamp: 0, preventDefault() {}, ...over });
    };
    return { deps, controller, fire, style };
}

describe('the edge of a side strip', () => {
    it('is dragged sideways, and let go once, without touching the price scale or the bars', () => {
        const { deps, fire } = harness();
        fire('pointerdown', EDGE_X + 2);
        fire('pointermove', EDGE_X - 38);
        fire('pointermove', EDGE_X - 58);
        fire('pointerup', EDGE_X - 58);
        expect(deps.beginStripResize).toHaveBeenCalledWith(EDGE_X + 2, 60, false);
        expect(deps.stripResizeBy.mock.calls).toEqual([[-40], [-60]]);
        expect(deps.endStripResize).toHaveBeenCalledTimes(1);
        for (const other of [deps.priceScaleBy, deps.beginPriceScale, deps.onClick, deps.paneResizeBy]) expect(other).not.toHaveBeenCalled();
    });

    it('does not move under the presses of a double-click, which asks for its own width back', () => {
        const { deps, fire } = harness();
        for (let i = 0; i < 2; i += 1) {
            fire('pointerdown', EDGE_X);
            fire('pointermove', EDGE_X + 1); // a hand is not that steady
            fire('pointerup', EDGE_X + 1);
        }
        fire('dblclick', EDGE_X);
        expect(deps.stripResizeBy).not.toHaveBeenCalled();
        expect(deps.resetStripWidth).toHaveBeenCalledWith(EDGE_X, 60, false);
        expect(deps.resetPriceScale).not.toHaveBeenCalled();
    });

    it('shows a resize arrow, and gives way to a pane separator where they cross', () => {
        const { controller, fire, style } = harness();
        fire('pointermove', EDGE_X);
        expect(style.cursor).toBe('col-resize');
        fire('pointermove', EDGE_X + 20);
        expect(style.cursor).toBe('ns-resize'); // inside the strip: the price scale's
        expect(controller.regionAt(EDGE_X, SEPARATOR_Y)).toBe('separator');
    });

    it('leaves scrolling over it to the price scale', () => {
        const { deps, fire } = harness();
        fire('wheel', EDGE_X, 60, { deltaX: 0, deltaY: 100 });
        expect(deps.priceScaleBy).toHaveBeenCalledTimes(1);
        expect(deps.zoomTo).not.toHaveBeenCalled();
    });

    it('takes a finger from farther away, by drag and by double-tap, and never opens the axis sheet', () => {
        vi.useFakeTimers();
        try {
            const { deps, fire } = harness();
            const touch = { pointerType: 'touch' };
            fire('pointerdown', EDGE_X - 10, 60, touch);
            vi.advanceTimersByTime(1000); // held still
            fire('pointermove', EDGE_X - 50, 60, touch);
            fire('pointerup', EDGE_X - 50, 60, { ...touch, timeStamp: 1100 });
            expect(deps.stripResizeBy).toHaveBeenLastCalledWith(-40);
            expect(deps.endStripResize).toHaveBeenCalledTimes(1);
            expect(deps.onAxisLongPress).not.toHaveBeenCalled();
            for (const t of [2000, 2150]) {
                fire('pointerdown', EDGE_X - 9, 60, { ...touch, timeStamp: t });
                fire('pointerup', EDGE_X - 9, 60, { ...touch, timeStamp: t + 40 });
            }
            expect(deps.resetStripWidth).toHaveBeenCalledWith(EDGE_X - 9, 60, true);
            // Some browsers send a dblclick of their own after the two taps: it is the same one.
            fire('dblclick', EDGE_X - 9, 60, { timeStamp: 2195 });
            expect(deps.resetStripWidth).toHaveBeenCalledTimes(1);
            fire('dblclick', EDGE_X, 60, { timeStamp: 9000 }); // a mouse, later
            expect(deps.resetStripWidth).toHaveBeenCalledTimes(2);
            fire('pointerdown', EDGE_X - 10); // a mouse there is on the price scale
            expect(deps.beginPriceScale).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('keeps the width a drag had reached when the browser takes the pointer back', () => {
        const { deps, fire } = harness();
        fire('pointerdown', EDGE_X);
        fire('pointermove', EDGE_X - 30);
        fire('pointercancel', EDGE_X - 30);
        expect(deps.endStripResize).toHaveBeenCalledTimes(1);
    });
});
