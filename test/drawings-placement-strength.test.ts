// @vitest-environment jsdom
// How strongly a drawing paints while it is being placed, compared with once it is placed.
// The real drawings controller and painter run against a 2D context that composites nothing
// but records, for every stroke, the opacity it would land on the canvas with: the context's
// `globalAlpha` times the alpha carried in the stroke color itself.
import { afterEach, describe, expect, it } from 'vitest';
import { DARK_THEME } from '../src/core/theme';
import { createDrawing, defineDrawing, type DrawingIntent, type Projector, type SerializedDrawing } from '../src/core/drawings';
import { UserDrawingController, type UserDrawingDeps } from '../src/renderers/native/drawings/UserDrawingController';

interface PaintedStroke {
    color: string;
    width: number;
    /** The opacity the stroke lands with: globalAlpha × the color's own alpha. */
    alpha: number;
}

/** The alpha a CSS color carries itself: `#rrggbbaa`, `#rgba`, `rgba(…)`; anything else is opaque. */
function colorAlpha(color: string): number {
    const hex = /^#([0-9a-f]+)$/i.exec(color.trim());
    if (hex) {
        const h = hex[1]!;
        if (h.length === 8) return parseInt(h.slice(6, 8), 16) / 255;
        if (h.length === 4) return parseInt(h[3]! + h[3]!, 16) / 255;
        return 1;
    }
    const rgba = /^rgba?\(([^)]+)\)$/i.exec(color.trim());
    if (rgba) {
        const parts = rgba[1]!.split(/[\s,/]+/).filter(Boolean);
        if (parts.length === 4) return parts[3]!.endsWith('%') ? parseFloat(parts[3]!) / 100 : parseFloat(parts[3]!);
    }
    return 1;
}

/** A 2D context that accepts every call and records each stroke with the opacity it lands with. */
function compositingContext(canvas: HTMLCanvasElement) {
    const strokes: PaintedStroke[] = [];
    const fresh = (): Record<string, unknown> => ({
        canvas,
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        strokeStyle: '#000000',
        fillStyle: '#000000',
        lineWidth: 1,
        lineCap: 'butt',
        lineJoin: 'miter',
        lineDashOffset: 0,
        miterLimit: 10,
        font: '10px sans-serif',
        textAlign: 'start',
        textBaseline: 'alphabetic',
        direction: 'inherit',
        shadowBlur: 0,
        shadowColor: 'rgba(0, 0, 0, 0)',
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        imageSmoothingEnabled: true,
        filter: 'none',
        letterSpacing: '0px',
    });
    let state = fresh();
    const saved: Array<Record<string, unknown>> = [];
    const record = (): void => {
        const color = String(state.strokeStyle);
        strokes.push({ color, width: Number(state.lineWidth), alpha: Number(state.globalAlpha) * colorAlpha(color) });
    };
    const methods: Record<string, unknown> = {
        save: () => saved.push({ ...state }),
        restore: () => {
            state = saved.pop() ?? state;
        },
        stroke: () => record(),
        strokeRect: () => record(),
        measureText: (text: string) => ({ width: String(text).length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2, fontBoundingBoxAscent: 8, fontBoundingBoxDescent: 2 }),
        getLineDash: () => [],
        getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
        createLinearGradient: () => ({ addColorStop: () => {} }),
        createRadialGradient: () => ({ addColorStop: () => {} }),
        createPattern: () => null,
        isPointInPath: () => false,
        isPointInStroke: () => false,
    };
    const ctx = new Proxy({} as Record<string, unknown>, {
        get: (_t, key: string) => (key in methods ? methods[key] : key in state ? state[key] : () => {}),
        set: (_t, key: string, value) => {
            state[key] = value;
            return true;
        },
    });
    return { ctx: ctx as unknown as CanvasRenderingContext2D, strokes };
}

let recorded: PaintedStroke[] = [];
HTMLCanvasElement.prototype.getContext = function getContext(this: HTMLCanvasElement) {
    const { ctx, strokes } = compositingContext(this);
    recorded = strokes;
    return ctx;
} as unknown as HTMLCanvasElement['getContext'];

/** Linear projector: x = time, y = 100 − price, one pane 'price'. */
function projector(): Projector {
    return {
        xOf: (t) => t,
        yOf: (price, paneId) => (paneId === 'price' ? 100 - price : null),
        pxToPoint: (x, y) => ({ time: x, price: 100 - y }),
        paneIdAtY: () => 'price',
        paneRect: () => ({ top: 0, height: 100 }),
        width: 200,
        height: 100,
    };
}

const cleanup: Array<() => void> = [];
afterEach(() => {
    for (const fn of cleanup.splice(0)) fn();
    document.body.innerHTML = '';
});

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
    const strokes = recorded; // the context this controller's canvas handed out
    ctrl.onDrawingIntent((i) => intents.push(i));
    cleanup.push(() => ctrl.destroy());
    /** The strokes painted in color `color` by one fresh frame. */
    const frame = (color: string): PaintedStroke[] => {
        strokes.length = 0;
        ctrl.render();
        return strokes.filter((s) => s.color.toLowerCase() === color.toLowerCase());
    };
    /** Commit what the last `create` intent asked for, as the store would. */
    const commit = (): SerializedDrawing => {
        const create = intents.filter((i) => i.kind === 'create').pop();
        if (create?.kind !== 'create') throw new Error('nothing was created');
        ctrl.syncDrawings([create.doc]);
        ctrl.setSelection([]);
        return create.doc;
    };
    return { ctrl, intents, frame, commit };
}

/** Press at the left, drag right through a few points, and keep the pointer down. */
function dragStroke(ctrl: UserDrawingController): void {
    ctrl.pointerDown(20, 50);
    for (const x of [40, 60, 80, 100, 120]) ctrl.pointerMove(x, 50 + (x % 40 === 0 ? 6 : -6));
}

/** The opacity a stroke of `color` lands with in a frame (every stroke of it must agree). */
function strokeAlpha(strokes: PaintedStroke[]): number {
    expect(strokes.length).toBeGreaterThan(0);
    const alphas = [...new Set(strokes.map((s) => s.alpha.toFixed(4)))];
    expect(alphas).toHaveLength(1);
    return Number(alphas[0]);
}

describe('Freehand strokes paint at their real strength while you draw them', () => {
    it('a highlighter stroke is as strong while the pointer is down as after you let go', () => {
        const { ctrl, frame, commit } = mount();
        const color = '#ff5d0059'; // the highlighter's default: 35% opaque
        ctrl.setActiveTool('highlighter', { lineColor: color, lineWidth: 14, lineStyle: 'solid' });
        dragStroke(ctrl);
        const whileDrawing = strokeAlpha(frame(color));
        ctrl.pointerUp(120, 50);
        commit();
        const afterRelease = strokeAlpha(frame(color));
        expect(afterRelease).toBeCloseTo(0x59 / 255, 4);
        expect(whileDrawing).toBeCloseTo(afterRelease, 4);
    });

    it('a brush stroke is as strong while the pointer is down as after you let go', () => {
        const { ctrl, frame, commit } = mount();
        const color = '#2962ff';
        ctrl.setActiveTool('freehand', { lineColor: color, lineWidth: 2, lineStyle: 'solid' });
        dragStroke(ctrl);
        const whileDrawing = strokeAlpha(frame(color));
        ctrl.pointerUp(120, 50);
        commit();
        expect(whileDrawing).toBeCloseTo(strokeAlpha(frame(color)), 4);
        expect(whileDrawing).toBe(1);
    });

    it('a stroke in a custom see-through color keeps that exact opacity while you draw it', () => {
        const { ctrl, frame, commit } = mount();
        const color = 'rgba(41, 98, 255, 0.2)';
        ctrl.setActiveTool('highlighter', { lineColor: color, lineWidth: 20, lineStyle: 'solid' });
        dragStroke(ctrl);
        const whileDrawing = strokeAlpha(frame(color));
        ctrl.pointerUp(120, 50);
        commit();
        expect(whileDrawing).toBeCloseTo(0.2, 4);
        expect(strokeAlpha(frame(color))).toBeCloseTo(0.2, 4);
    });

    it('a custom tool placed by freehand capture also paints at full strength while you draw it', () => {
        cleanup.push(
            defineDrawing({
                type: 'test.scribble',
                label: 'Scribble',
                anchors: { min: 2, max: 500 },
                placement: 'freehand',
                style: { lineColor: '#00c853', lineWidth: 3, lineStyle: 'solid' },
                shapes: (d) => [{ kind: 'path', points: d.anchors.map((a) => [a.time, a.price] as [number, number]), stroke: { color: d.style.lineColor, width: 3 } }],
            }),
        );
        const { ctrl, frame } = mount();
        ctrl.setActiveTool('test.scribble');
        dragStroke(ctrl);
        expect(strokeAlpha(frame('#00c853'))).toBe(1);
    });

    it('a stroke cancelled with Escape mid-drag leaves nothing behind', () => {
        const { ctrl, frame, intents } = mount();
        const color = '#ff5d0059';
        ctrl.setActiveTool('highlighter', { lineColor: color, lineWidth: 14, lineStyle: 'solid' });
        dragStroke(ctrl);
        expect(frame(color).length).toBeGreaterThan(0);
        expect(ctrl.cancelPlacement()).toBe(true);
        expect(frame(color)).toHaveLength(0);
        expect(intents.some((i) => i.kind === 'create')).toBe(false);
    });
});

describe('Anchor-placed tools still show a fainter preview until they are placed', () => {
    it("a trend line's preview is drawn at 70% of its placed strength", () => {
        const { ctrl, frame, commit } = mount();
        const color = '#2962ff';
        ctrl.setActiveTool('trendline', { lineColor: color, lineWidth: 2, lineStyle: 'solid' });
        ctrl.pointerDown(20, 80);
        ctrl.pointerUp(20, 80);
        ctrl.pointerMove(120, 30);
        const preview = strokeAlpha(frame(color));
        ctrl.pointerDown(120, 30);
        ctrl.pointerUp(120, 30);
        commit();
        const placed = strokeAlpha(frame(color));
        expect(placed).toBe(1);
        expect(preview).toBeCloseTo(0.7 * placed, 4);
    });

    it("a rectangle's preview is drawn at 70% of its placed strength", () => {
        const { ctrl, frame, commit } = mount();
        const color = '#ab47bc';
        ctrl.setActiveTool('box', { lineColor: color, lineWidth: 2, lineStyle: 'solid' });
        ctrl.pointerDown(20, 80);
        ctrl.pointerUp(20, 80);
        ctrl.pointerMove(120, 30);
        const preview = strokeAlpha(frame(color));
        ctrl.pointerDown(120, 30);
        ctrl.pointerUp(120, 30);
        commit();
        expect(preview).toBeCloseTo(0.7 * strokeAlpha(frame(color)), 4);
    });
});

describe('A placement mirrored from a linked chart still reads as a preview', () => {
    const remote = (type: string, color: string): SerializedDrawing =>
        createDrawing(type, {
            id: 'remote',
            paneId: 'price',
            anchors: [
                { time: 20, price: 50 },
                { time: 60, price: 44 },
                { time: 100, price: 56 },
            ],
            style: { lineColor: color, lineWidth: 14, lineStyle: 'solid' },
        })!.serialize();

    it("another chart's highlighter stroke shows fainter here until it is finished there", () => {
        const { ctrl, frame } = mount();
        const color = '#ff5d0059';
        ctrl.setExternalGhost(remote('highlighter', color));
        expect(strokeAlpha(frame(color))).toBeCloseTo(0.7 * (0x59 / 255), 4);
    });

    it("another chart's trend line shows fainter here until it is placed there", () => {
        const { ctrl, frame } = mount();
        const color = '#2962ff';
        ctrl.setExternalGhost(remote('trendline', color));
        expect(strokeAlpha(frame(color))).toBeCloseTo(0.7, 4);
    });
});
