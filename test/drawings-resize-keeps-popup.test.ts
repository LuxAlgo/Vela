// @vitest-environment jsdom
// A resize must not end a drawing edit. On a phone, focusing a field in the drawing settings
// panel opens the on-screen keyboard, the keyboard shrinks the viewport, and the chart resizes:
// if the resize closed the panel, the field lost focus, the keyboard dropped, and the panel could
// never be typed into. A host that calls `chart.resize()` for its own reasons closed it the same way.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

import { DARK_THEME } from '../src/core/theme';
import { createDrawing, type Projector, type ShapeBar } from '../src/core/drawings';
import { UserDrawingController, type UserDrawingDeps } from '../src/renderers/native/drawings/UserDrawingController';

// jsdom has no canvas: the controller then paints nothing, which is all this test needs.
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];

beforeAll(() => {
    Element.prototype.animate ??= (() => ({ cancel() {}, finish() {}, addEventListener() {} })) as unknown as Element['animate'];
});

const cleanup: Array<() => void> = [];
afterEach(() => {
    for (const fn of cleanup.splice(0)) fn();
    document.body.innerHTML = '';
});

/** The dialog machine opens and closes on its own tick; wait for it. */
const settled = () => new Promise<void>((r) => setTimeout(r, 50));

const BARS: ShapeBar[] = Array.from({ length: 20 }, (_, i) => ({ time: i * 10, open: 50, high: 55, low: 45, close: 50, volume: 1 }));

/** Linear projector: x = time, y = 100 − price, one pane 'price'. */
function projector(): Projector {
    return {
        xOf: (t) => t,
        yOf: (price, paneId) => (paneId === 'price' ? 100 - price : null),
        pxToPoint: (x, y) => ({ time: x, price: 100 - y }),
        paneIdAtY: () => 'price',
        paneRect: () => ({ top: 0, height: 100 }),
        barsInRange: (from, to) => BARS.filter((b) => b.time >= from && b.time <= to),
        barsKey: '20|0|190|1|a',
        width: 200,
        height: 100,
    };
}

function mount() {
    const toolbarHost = document.createElement('div');
    const overlayHost = document.createElement('div');
    const canvas = document.createElement('canvas');
    document.body.append(toolbarHost, overlayHost, canvas);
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
    cleanup.push(() => ctrl.destroy());
    return { ctrl, overlayHost };
}

describe('a chart resize during a drawing edit', () => {
    it('keeps the quick toolbar open', () => {
        const { ctrl, overlayHost } = mount();
        const line = createDrawing('hline', { id: 'h', paneId: 'price', anchors: [{ time: 50, price: 50 }] })!;
        ctrl.syncDrawings([line.serialize()]);
        ctrl.openSettings('h');
        expect(overlayHost.querySelector('.vela-dpop')).not.toBeNull();

        ctrl.onResize();

        expect(overlayHost.querySelector('.vela-dpop')).not.toBeNull();
    });

    it('keeps the settings panel open, with focus in the field being typed into', async () => {
        const { ctrl, overlayHost } = mount();
        const line = createDrawing('hline', { id: 'h', paneId: 'price', anchors: [{ time: 50, price: 50 }] })!;
        ctrl.syncDrawings([line.serialize()]);
        expect(ctrl.dblClick(100, 50)).toBe(true); // a double-click on the line opens its panel
        await settled();
        // Open the Points section: the line's price field, the one a member types a level into.
        const points = [...overlayHost.querySelectorAll<HTMLElement>('.vela-dsp button')].find((b) => b.textContent?.startsWith('Points'));
        expect(points).toBeDefined();
        points!.click();
        const field = overlayHost.querySelector<HTMLInputElement>('.vela-dsp input');
        expect(field).not.toBeNull();
        field!.focus();

        ctrl.onResize(); // what the on-screen keyboard does
        await settled();

        expect(overlayHost.querySelector('.vela-dsp')).not.toBeNull();
        expect(document.activeElement).toBe(field);
    });

    it('closes the edit when the new size switches between the desktop and mobile layouts', () => {
        const { ctrl, overlayHost } = mount();
        const line = createDrawing('hline', { id: 'h', paneId: 'price', anchors: [{ time: 50, price: 50 }] })!;
        ctrl.syncDrawings([line.serialize()]);
        ctrl.openSettings('h');
        ctrl.setLayoutMode('desktop'); // the one it is in
        expect(overlayHost.querySelector('.vela-dpop')).not.toBeNull();
        ctrl.setLayoutMode('mobile');
        expect(overlayHost.querySelector('.vela-dpop')).toBeNull();
    });

    it('keeps an inline text edit open, with what was typed', () => {
        const { ctrl, overlayHost } = mount();
        const label = createDrawing('text', { id: 't', paneId: 'price', anchors: [{ time: 50, price: 50 }] })!;
        label.applySettings({ 'text.value': 'note' });
        ctrl.syncDrawings([label.serialize()]);
        expect(ctrl.dblClick(55, 54)).toBe(true); // a double-click on a text label edits it in place
        const editor = overlayHost.querySelector('textarea');
        expect(editor).not.toBeNull();
        editor!.value = 'note, edited';

        ctrl.onResize();

        expect(overlayHost.querySelector('textarea')).toBe(editor);
        expect(editor!.value).toBe('note, edited');
    });
});
