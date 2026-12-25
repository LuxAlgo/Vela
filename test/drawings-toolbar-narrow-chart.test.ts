// @vitest-environment jsdom
// A drawing's quick toolbar must fit its chart. It was one unbroken row, so on a narrow chart
// (a phone in portrait) a long toolbar ran past the chart's edge and the chart clipped its
// last buttons — settings, lock, delete and more — out of reach (#496). The toolbar is now
// capped to the chart's width and wraps, and those trailing actions wrap as one group.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

import { createDrawing } from '../src/core/drawings';
import { DARK_THEME } from '../src/core/theme';
import { DrawingSettingsPopup, type SettingsActions } from '../src/renderers/native/drawings/DrawingSettingsPopup';

beforeAll(() => {
    Element.prototype.animate ??= (() => ({ cancel() {}, finish() {}, addEventListener() {} })) as unknown as Element['animate'];
});

afterEach(() => {
    document.body.replaceChildren();
});

const actions: SettingsActions = {
    resolve: () => null,
    patch: () => {},
    restore: () => {},
    setLocked: () => {},
    reorder: () => {},
    duplicate: () => {},
    resetSettings: () => {},
    remove: () => {},
};

function openOn(type: string) {
    const host = document.createElement('div');
    document.body.append(host);
    const popup = new DrawingSettingsPopup(host, DARK_THEME);
    const d = createDrawing(type, { id: 'd', paneId: 'price', anchors: [{ time: 0, price: 100 }] })!;
    popup.open([d], null, actions);
    const el = host.querySelector<HTMLElement>('.vela-dpop')!;
    const button = (tip: string): HTMLElement => el.querySelector<HTMLElement>(`[data-tip="${tip}"]`)!;
    return { el, button };
}

describe('the quick toolbar on a narrow chart', () => {
    it('is no wider than the chart, and wraps rather than run past its edge', () => {
        const { el, button } = openOn('anchoredvwap');
        expect(el.style.width).toBe('max-content'); // one row while it fits
        expect(el.style.maxWidth).toBe('calc(100% - 8px)'); // the 4 px side margin position() keeps
        const row = button('Settings').closest<HTMLElement>('.vela-dpop > div')!;
        expect(row.style.flexWrap).toBe('wrap');
    });

    it('keeps settings, lock, delete and more together, so they wrap as one', () => {
        const { button } = openOn('anchoredvwap');
        const group = button('Settings').parentElement!;
        for (const tip of ['Lock', 'Delete', 'More']) expect(button(tip).parentElement).toBe(group);
        expect(group.style.flexWrap).toBe('nowrap');
        expect(group.closest('.vela-dpop > div')).not.toBe(group); // a group inside the row
    });
});
