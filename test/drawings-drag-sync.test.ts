// @vitest-environment jsdom
// A drag of drawings already on a chart, observable while it lasts (`drawing:dragging`) and
// mirrorable on another chart without editing it (`drawings.setExternalDrag`).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DARK_THEME } from '../src/core/theme';
import { createDrawing, type DrawingIntent, type IDrawingsRendererPort, type Projector, type SerializedDrawing } from '../src/core/drawings';
import { TypedEventBus } from '../src/core/events/EventBus';
import type { VelaEventMap } from '../src/core/events/types';
import { DrawingController } from '../src/core/drawings/DrawingController';
import { DrawingsControl } from '../src/core/DrawingsControl';
import type { IChartRenderer } from '../src/core/ports/IChartRenderer';
import { UserDrawingController, type UserDrawingDeps } from '../src/renderers/native/drawings/UserDrawingController';

// jsdom has no canvas: the controller then paints nothing, which is all these tests need
// (they read what it reports and where its drawings are, not what it draws).
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];

const cleanup: Array<() => void> = [];
beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
});
afterEach(() => {
    for (const fn of cleanup.splice(0)) fn();
    document.body.innerHTML = '';
    vi.useRealTimers();
});

/** Linear projector: x = time, y = 100 − price, one pane 'price'. */
function projector(): Projector {
    return {
        xOf: (t) => t,
        yOf: (price, paneId) => (paneId === 'price' ? 100 - price : null),
        pxToPoint: (x, y) => ({ time: x, price: 100 - y }),
        paneIdAtY: () => 'price',
        paneRect: () => ({ top: 0, height: 100 }),
        barsInRange: () => [],
        barsKey: '0',
        width: 200,
        height: 100,
    };
}

function mount() {
    const toolbarHost = document.createElement('div');
    const overlayHost = document.createElement('div');
    const canvas = document.createElement('canvas');
    document.body.append(toolbarHost, overlayHost, canvas);
    const intents: DrawingIntent[] = [];
    const deps: UserDrawingDeps = {
        projector,
        dpr: () => 1,
        theme: () => DARK_THEME,
        requestScaleUpdate: () => {},
        seriesBoundaries: () => [],
        priceZ: () => null,
        requestDataPaint: () => {},
        seriesLook: () => ({ style: 'candles', upColor: '#0f0', downColor: '#f00', lineColor: '#0f0' }),
        chartBarMs: () => 10,
        snap: (pt) => pt,
        setSnapMode: () => {},
        setToolbarGutter: () => {},
    };
    const ctrl = new UserDrawingController(toolbarHost, overlayHost, canvas, deps);
    ctrl.onDrawingIntent((i) => intents.push(i));
    cleanup.push(() => ctrl.destroy());
    return { ctrl, intents };
}

/** A trend line from (20, 80) to (120, 30): on screen from (20, 20) to (120, 70). */
function line(id: string, dy = 0): SerializedDrawing {
    return createDrawing('trendline', {
        id,
        paneId: 'price',
        anchors: [
            { time: 20, price: 80 + dy },
            { time: 120, price: 30 + dy },
        ],
    })!.serialize();
}

const drags = (intents: DrawingIntent[]) => intents.filter((i): i is Extract<DrawingIntent, { kind: 'drag' }> => i.kind === 'drag');
const escape = () => new KeyboardEvent('keydown', { key: 'Escape' });

describe('a drag in progress is reported', () => {
    it("reports the dragged drawing's shape before the release, once per frame", () => {
        const { ctrl, intents } = mount();
        ctrl.syncDrawings([line('a')]);
        ctrl.pointerDown(70, 45);
        ctrl.pointerMove(70, 35);
        ctrl.pointerMove(70, 30);
        ctrl.pointerMove(70, 25);
        expect(drags(intents)).toEqual([]); // nothing until the frame
        vi.advanceTimersToNextFrame();
        expect(drags(intents)).toHaveLength(1);
        expect(drags(intents)[0]!.docs!.map((d) => [d.id, d.anchors])).toEqual([
            ['a', [{ time: 20, price: 100 }, { time: 120, price: 50 }]], // the latest of the three moves
        ]);
        expect(intents.some((i) => i.kind === 'edit')).toBe(false); // nothing is saved mid-drag
    });

    it('reports a frame only when a shape changed', () => {
        const { ctrl, intents } = mount();
        ctrl.syncDrawings([line('a')]);
        ctrl.pointerDown(70, 45);
        ctrl.pointerMove(70, 25);
        vi.advanceTimersToNextFrame();
        ctrl.pointerMove(70, 25); // the same spot again
        vi.advanceTimersToNextFrame();
        expect(drags(intents)).toHaveLength(1);
    });

    it('ends with null on release, after the edit that saves it', () => {
        const { ctrl, intents } = mount();
        ctrl.syncDrawings([line('a')]);
        ctrl.pointerDown(70, 45);
        ctrl.pointerMove(70, 25);
        vi.advanceTimersToNextFrame();
        ctrl.pointerUp(70, 25);
        const tail = intents.filter((i) => i.kind === 'edit' || i.kind === 'drag').slice(-2);
        expect(tail.map((i) => i.kind)).toEqual(['edit', 'drag']);
        expect(tail[1]).toEqual({ kind: 'drag', docs: null });
        vi.advanceTimersToNextFrame();
        expect(drags(intents)).toHaveLength(2); // no late frame after the end
    });

    it('ends with null when Escape cancels the drag, and nothing is saved', () => {
        const { ctrl, intents } = mount();
        ctrl.syncDrawings([line('a')]);
        ctrl.pointerDown(70, 45);
        ctrl.pointerMove(70, 25);
        vi.advanceTimersToNextFrame();
        expect(ctrl.handleKey(escape())).toBe(true);
        expect(drags(intents)[drags(intents).length - 1]).toEqual({ kind: 'drag', docs: null });
        ctrl.pointerUp(70, 25);
        expect(intents.some((i) => i.kind === 'edit' || i.kind === 'edit-many')).toBe(false);
        expect(drags(intents)).toHaveLength(2);
    });

    it('a drag released before its first frame reports only its edit', () => {
        const { ctrl, intents } = mount();
        ctrl.syncDrawings([line('a')]);
        ctrl.pointerDown(70, 45);
        ctrl.pointerMove(70, 25);
        ctrl.pointerUp(70, 25);
        vi.advanceTimersToNextFrame();
        // Its only shape was never reported, so neither is an end.
        expect(drags(intents)).toEqual([]);
        expect(intents.some((i) => i.kind === 'edit')).toBe(true);
    });

    it('reports nothing for a plain click', () => {
        const { ctrl, intents } = mount();
        ctrl.syncDrawings([line('a')]);
        ctrl.pointerDown(70, 45);
        ctrl.pointerMove(71, 45); // inside the drag slop
        ctrl.pointerUp(71, 45);
        vi.advanceTimersToNextFrame();
        expect(drags(intents)).toEqual([]);
        expect(intents.some((i) => i.kind === 'settings')).toBe(true);
    });

    it('reports nothing for a drag that copies (its drawings stay put)', () => {
        const { ctrl, intents } = mount();
        ctrl.syncDrawings([line('a')]);
        ctrl.pointerDown(70, 45, 'off', false, true);
        ctrl.pointerMove(70, 25);
        vi.advanceTimersToNextFrame();
        ctrl.pointerUp(70, 25);
        expect(drags(intents)).toEqual([]);
        expect(intents.some((i) => i.kind === 'clone')).toBe(true);
    });

    it('reports every drawing a multi-selection drag moves', () => {
        const { ctrl, intents } = mount();
        ctrl.syncDrawings([line('a'), line('b', -40)]);
        ctrl.setSelection(['a', 'b']);
        ctrl.pointerDown(70, 45);
        ctrl.pointerMove(70, 35);
        vi.advanceTimersToNextFrame();
        expect(drags(intents)[0]!.docs!.map((d) => [d.id, d.anchors[0]!.price])).toEqual([
            ['a', 90],
            ['b', 50],
        ]);
    });

    it('reports a handle drag that reshapes one drawing', () => {
        const { ctrl, intents } = mount();
        ctrl.syncDrawings([line('a')]);
        ctrl.pointerDown(120, 70); // the second anchor's handle
        ctrl.pointerMove(150, 60);
        vi.advanceTimersToNextFrame();
        expect(drags(intents)[0]!.docs![0]!.anchors).toEqual([
            { time: 20, price: 80 },
            { time: 150, price: 40 },
        ]);
    });
});

describe("another chart's drag shown on this chart", () => {
    it('shows the drawing in the given shape, without reporting anything', () => {
        const { ctrl, intents } = mount();
        ctrl.syncDrawings([line('a')]);
        expect(ctrl.drawingAt(70, 45)?.id).toBe('a');
        ctrl.setExternalDrag([line('a', 20)]); // 20 up: on screen from (20, 0) to (120, 50)
        expect(ctrl.drawingAt(70, 45)).toBeNull();
        expect(ctrl.drawingAt(70, 25)?.id).toBe('a');
        expect(intents).toEqual([]);
    });

    it('puts the drawing back when cleared', () => {
        const { ctrl } = mount();
        ctrl.syncDrawings([line('a')]);
        ctrl.setExternalDrag([line('a', 20)]);
        ctrl.setExternalDrag(null);
        expect(ctrl.drawingAt(70, 45)?.id).toBe('a');
        expect(ctrl.drawingAt(70, 25)).toBeNull();
    });

    it('puts back a drawing the next shapes leave out, and keeps the others', () => {
        const { ctrl } = mount();
        ctrl.syncDrawings([line('a'), line('b', -40)]);
        ctrl.setExternalDrag([line('a', 20), line('b', -20)]);
        ctrl.setExternalDrag([line('a', 20)]);
        expect(ctrl.drawingAt(70, 25)?.id).toBe('a');
        expect(ctrl.drawingAt(70, 85)?.id).toBe('b'); // back where the store has it
    });

    it('gives way to the next change of the drawings', () => {
        const { ctrl } = mount();
        ctrl.syncDrawings([line('a')]);
        ctrl.setExternalDrag([line('a', 20)]);
        ctrl.syncDrawings([line('a', -20)]);
        expect(ctrl.drawingAt(70, 65)?.id).toBe('a');
        ctrl.setExternalDrag(null); // nothing left to put back
        expect(ctrl.drawingAt(70, 65)?.id).toBe('a');
    });

    it('ignores a drawing this chart does not hold', () => {
        const { ctrl } = mount();
        ctrl.syncDrawings([line('a')]);
        ctrl.setExternalDrag([line('zz', 20)]);
        expect(ctrl.drawingAt(70, 25)).toBeNull();
        expect(ctrl.drawingAt(70, 45)?.id).toBe('a');
    });
});

class Port implements Partial<IDrawingsRendererPort> {
    synced: SerializedDrawing[] = [];
    externalDrag: Array<readonly SerializedDrawing[] | null> = [];
    cb: ((i: DrawingIntent) => void) | null = null;
    setToolbar(): void {}
    showToolbar(): void {}
    syncDrawings(docs: readonly SerializedDrawing[]): void {
        this.synced = [...docs];
    }
    setActiveTool(): void {}
    setSelection(): void {}
    openSettings(): void {}
    setExternalDrag(docs: readonly SerializedDrawing[] | null): void {
        this.externalDrag.push(docs);
    }
    onDrawingIntent(cb: (i: DrawingIntent) => void): () => void {
        this.cb = cb;
        return () => (this.cb = null);
    }
}

function core(port: Partial<IDrawingsRendererPort>) {
    const events = new TypedEventBus<VelaEventMap>();
    const renderer = { capabilities: { userDrawings: true }, userDrawingsPort: port } as unknown as IChartRenderer;
    const ctrl = new DrawingController(renderer, events, undefined);
    return { events, ctrl, control: new DrawingsControl(ctrl) };
}

describe('the chart around a drag', () => {
    it('announces the drag as drawing:dragging, without saving or recording it', () => {
        const port = new Port();
        const { events, control } = core(port);
        control.add('trendline', { paneId: 'price', anchors: line('x').anchors });
        const doc = { ...port.synced[0]!, anchors: line('x', 20).anchors };
        const seen: Array<SerializedDrawing[] | null> = [];
        const edited = vi.fn();
        events.on('drawing:dragging', (e) => seen.push(e.docs));
        events.on('drawing:edited', edited);
        port.cb!({ kind: 'drag', docs: [doc] });
        port.cb!({ kind: 'drag', docs: null });
        expect(seen).toEqual([[doc], null]);
        expect(edited).not.toHaveBeenCalled();
        expect(control.all()[0]!.anchors).toEqual(line('x').anchors);
        expect(control.canUndo()).toBe(true); // the add only: the drag left no step
        control.undo();
        expect(control.canUndo()).toBe(false);
    });

    it("hands another chart's drag to the renderer, and is inert on one without the seam", () => {
        const port = new Port();
        const { control } = core(port);
        const doc = line('a', 20);
        control.setExternalDrag([doc]).setExternalDrag(null);
        expect(port.externalDrag).toEqual([[doc], null]);
        const { setExternalDrag: _, ...bare } = Object.fromEntries(Object.getOwnPropertyNames(Port.prototype).map((k) => [k, () => {}]));
        const plain = core({ ...bare, onDrawingIntent: () => () => {} } as Partial<IDrawingsRendererPort>);
        expect(() => plain.control.setExternalDrag([line('a', 20)])).not.toThrow();
    });
});
