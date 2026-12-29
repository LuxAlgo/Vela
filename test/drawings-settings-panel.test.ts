// @vitest-environment jsdom
// The full settings panel a drawing opens from its toolbar's gear: one layout for every tool,
// options that appear only when they apply, live edits that Cancel takes back, and the tool's
// styles one click away.
import { describe, it, expect, beforeAll, afterEach } from 'vitest';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

import { createDrawing, deserializeDrawing, drawingTypes, applyToolDefaults, type Drawing, type FairValueGap, type FibRetracement, type DrawingToolDefaults, type DrawingToolTemplate, type DrawingTypeKey } from '../src/core/drawings';
import { DARK_THEME } from '../src/core/theme';
import { DrawingSettingsPopup, type SettingsActions } from '../src/renderers/native/drawings/DrawingSettingsPopup';

beforeAll(() => {
    Element.prototype.animate ??= (() => ({ cancel() {}, finish() {}, addEventListener() {} })) as unknown as Element['animate'];
});

afterEach(() => {
    document.body.replaceChildren();
});

/** The dialog machine opens and closes on its own tick; wait for it. */
const settled = () => new Promise<void>((r) => setTimeout(r, 50));

const ANCHORS = [
    { time: Date.UTC(2026, 0, 5, 10), price: 100 },
    { time: Date.UTC(2026, 0, 5, 14), price: 120 },
    { time: Date.UTC(2026, 0, 5, 18), price: 110 },
    { time: Date.UTC(2026, 0, 5, 22), price: 130 },
    { time: Date.UTC(2026, 0, 6, 2), price: 105 },
];

/** A chart stand-in that, like the renderer, replaces the drawing with a fresh copy after every
 *  edit, and records what the panel asks of it. */
function chart(initial: Drawing) {
    let live = initial;
    const edits: number[] = [];
    const previews: Array<DrawingToolDefaults | null> = [];
    const applied: DrawingToolDefaults[] = [];
    let templates: DrawingToolTemplate[] = [];
    const sync = (): void => {
        live = deserializeDrawing(live.serialize())!;
        edits.push(1);
    };
    const actions: SettingsActions = {
        resolve: () => live,
        patch: (p) => {
            live.applySettings(p);
            sync();
        },
        restore: (doc) => {
            live = deserializeDrawing(doc)!;
            edits.push(1);
        },
        setLocked: () => {},
        reorder: () => {},
        duplicate: () => {},
        resetSettings: () => {},
        remove: () => {},
        templates: () => templates,
        saveTemplate: (name) => {
            templates = [...templates, { name, settings: { style: { ...live.style } } }];
        },
        removeTemplate: (name) => {
            templates = templates.filter((t) => t.name !== name);
        },
        applyToolSettings: (settings) => {
            applied.push(settings);
            applyToolDefaults(live, settings);
            sync();
        },
        preview: (settings) => previews.push(settings),
    };
    return { actions, live: () => live, edits, previews, applied };
}

function setup(drawing: Drawing, opts: { barMs?: number } = {}) {
    const host = document.createElement('div');
    document.body.append(host);
    const popup = new DrawingSettingsPopup(host, DARK_THEME, { chartBarMs: () => opts.barMs ?? 5 * 60_000, timeZone: () => 'UTC' });
    const c = chart(drawing);
    popup.open([drawing], null, c.actions);
    const $ = <T extends Element = HTMLElement>(sel: string): T | null => host.querySelector<T>(sel);
    const $$ = <T extends Element = HTMLElement>(sel: string): T[] => [...host.querySelectorAll<T>(sel)];
    const panel = (): HTMLElement | null => $('.vela-dsp');
    const openPanel = async (): Promise<void> => {
        $<HTMLButtonElement>('.vela-dpop [data-tip="Settings"]')!.click();
        await settled();
    };
    const fold = (title: string): HTMLElement => $$('.vela-dsp-fold').find((f) => f.querySelector('.vela-dsp-fold-t')?.textContent === title)!;
    const openFold = (title: string): HTMLElement => {
        const f = fold(title);
        if (!f.hasAttribute('data-open')) f.querySelector<HTMLButtonElement>('.vela-dsp-fold-h')!.click();
        return f;
    };
    const segButton = (group: string, label: string): HTMLButtonElement =>
        $$<HTMLButtonElement>(`.vela-dsp-seg[aria-label="${group}"] button`).find((b) => b.textContent === label || b.getAttribute('aria-label') === label)!;
    const footer = (label: string): HTMLButtonElement => $$<HTMLButtonElement>('.vela-dsp .vela-dialog-footer button').find((b) => b.textContent === label)!;
    return { host, popup, ...c, $, $$, panel, openPanel, fold, openFold, segButton, footer };
}

const make = (type: DrawingTypeKey, extra: Partial<Parameters<typeof createDrawing>[1]> = {}): Drawing =>
    createDrawing(type, { id: 'd', paneId: 'price', anchors: ANCHORS.slice(0, 2), ...extra })!;

function type(field: HTMLTextAreaElement, value: string): void {
    for (let i = 1; i <= value.length; i += 1) {
        field.value = value.slice(0, i);
        field.dispatchEvent(new Event('input'));
    }
    field.dispatchEvent(new Event('blur'));
}

describe('the drawing settings panel', () => {
    it("every tool's toolbar has a settings button that opens the tool's full settings", () => {
        for (const meta of drawingTypes()) {
            const s = setup(createDrawing(meta.type, { id: meta.type, paneId: 'price', anchors: ANCHORS })!);
            s.$<HTMLButtonElement>('.vela-dpop [data-tip="Settings"]')!.click();
            expect(s.panel(), meta.type).not.toBeNull();
            expect(s.$('.vela-dsp .vela-dialog-title')?.textContent).toBe(meta.label);
            expect(s.fold('Show on'), meta.type).toBeDefined();
            s.popup.destroy();
            document.body.replaceChildren();
        }
    });

    it('where a label sits along a line is offered only once the label has words', async () => {
        const s = setup(make('trendline'));
        await s.openPanel();
        s.openFold('Label');
        const place = (): HTMLElement => s.segButton('Position along the line', 'End').closest('.vela-dsp-row')!;
        expect(place().hidden).toBe(true);

        const edits = s.edits.length;
        type(s.$<HTMLTextAreaElement>('.vela-dsp textarea')!, 'Weekly support');
        expect(s.live().text?.value).toBe('Weekly support');
        expect(s.edits.length - edits).toBe(1); // one undo step for the label, not one per key
        expect(place().hidden).toBe(false);

        s.segButton('Position along the line', 'End').click();
        s.segButton('Side of the line', 'Below').click();
        expect(s.live().text).toMatchObject({ place: 'end', side: 'below' });
        s.popup.destroy();
    });

    it("a horizontal line's or ray's label can be put left, in the middle or right, above or below", async () => {
        for (const kind of ['hline', 'hray'] as const) {
            const s = setup(make(kind, { anchors: ANCHORS.slice(0, 1) }));
            await s.openPanel();
            s.openFold('Label');
            type(s.$<HTMLTextAreaElement>('.vela-dsp textarea')!, 'Weekly support');
            const pressed = (): string[] =>
                s.$$<HTMLButtonElement>('.vela-dsp-seg[aria-label="Position along the line"] button')
                    .filter((b) => b.getAttribute('aria-pressed') === 'true')
                    .map((b) => b.textContent ?? '');
            // A ray's label starts at its anchor; a line's stays by its handle until one is picked.
            expect(pressed(), kind).toEqual(kind === 'hray' ? ['Left'] : []);
            s.segButton('Position along the line', 'Right').click();
            s.segButton('Side of the line', 'Below').click();
            expect(s.live().text, kind).toMatchObject({ place: 'end', side: 'below' });
            expect(pressed(), kind).toEqual(['Right']);
            s.popup.destroy();
            document.body.replaceChildren();
        }
    });

    it('the timeframe list appears only for a custom choice, and All shows the drawing everywhere again', async () => {
        const s = setup(make('hline', { anchors: ANCHORS.slice(0, 1) }));
        await s.openPanel();
        const show = s.openFold('Show on');
        const grid = (): HTMLElement => show.querySelector('.vela-dsp-tf')!;
        expect(grid().hidden).toBe(true);
        expect(show.querySelector('.vela-dsp-fold-s')?.textContent).toBe('All timeframes');

        s.segButton('Show on', '1H and up').click();
        expect(s.live().showOn).toEqual(['60', '240', 'D', 'W', 'M']);
        expect(grid().hidden).toBe(true);
        // The chart is on 5 minutes: the drawing is now hidden here, and the panel says so.
        expect(show.querySelector<HTMLElement>('.vela-dsp-note')!.hidden).toBe(false);

        s.segButton('Show on', 'Custom').click();
        expect(grid().hidden).toBe(false);
        const band = (label: string): HTMLButtonElement => [...grid().querySelectorAll('button')].find((b) => b.textContent === label)!;
        expect(band('5m').hasAttribute('data-here')).toBe(true);
        band('W').click();
        expect(s.live().showOn).toEqual(['60', '240', 'D', 'M']);

        s.segButton('Show on', 'All').click();
        expect(s.live().showOn).toBeUndefined();
        expect(grid().hidden).toBe(true);
        s.popup.destroy();
    });

    it('the timeframe choice follows a change made outside the panel, such as an undo', async () => {
        const s = setup(make('hline', { anchors: ANCHORS.slice(0, 1) }));
        await s.openPanel();
        const show = s.openFold('Show on');
        s.segButton('Show on', 'Intraday').click();
        expect(s.segButton('Show on', 'Intraday').getAttribute('aria-pressed')).toBe('true');

        s.actions.patch({ showOn: undefined });
        s.popup.syncPanel();
        expect(s.segButton('Show on', 'All').getAttribute('aria-pressed')).toBe('true');
        expect(show.querySelector('.vela-dsp-fold-s')?.textContent).toBe('All timeframes');

        s.actions.patch({ showOn: ['D', 'W'] });
        s.popup.syncPanel();
        expect(s.segButton('Show on', 'Custom').getAttribute('aria-pressed')).toBe('true');
        expect(show.querySelector('.vela-dsp-fold-s')?.textContent).toBe('D, W');
        s.popup.destroy();
    });

    it("a point's price can be typed, and its time reads like the time axis", async () => {
        const s = setup(make('trendline'));
        await s.openPanel();
        const points = s.openFold('Points');
        expect(points.querySelector('.vela-dsp-pt-t')?.textContent).toBe("Mon 5 Jan '26 10:00");
        const price = points.querySelector<HTMLInputElement>('input')!;
        price.value = '101.5';
        price.dispatchEvent(new Event('blur'));
        expect(s.live().anchors[0]!.price).toBe(101.5);
        expect(points.querySelector('.vela-dsp-fold-s')?.textContent).toBe('101.5 → 120');
        s.popup.destroy();
    });

    it('Cancel puts back the look, the points and the timeframes the drawing had when the panel opened', async () => {
        const s = setup(make('trendline', { style: { lineColor: '#2962ff', lineWidth: 1, lineStyle: 'solid' } }));
        await s.openPanel();
        s.segButton('Line width', '3px').click();
        s.segButton('Extend', 'Extend right').click();
        s.openFold('Show on');
        s.segButton('Show on', 'Intraday').click();
        const price = s.openFold('Points').querySelector<HTMLInputElement>('input')!;
        price.value = '90';
        price.dispatchEvent(new Event('blur'));
        expect(s.live().style).toMatchObject({ lineWidth: 3, extendRight: true });

        s.footer('Cancel').click();
        await settled();
        expect(s.panel()).toBeNull();
        expect(s.live().style.lineWidth).toBe(1);
        expect(s.live().style.extendRight).toBeFalsy();
        expect(s.live().showOn).toBeUndefined();
        expect(s.live().anchors[0]!.price).toBe(100);
        s.popup.destroy();
    });

    it('OK keeps the edits', async () => {
        const s = setup(make('box'));
        await s.openPanel();
        s.segButton('Line style', 'Dashed').click();
        s.footer('OK').click();
        await settled();
        expect(s.panel()).toBeNull();
        expect(s.live().style.lineStyle).toBe('dashed');
        s.popup.destroy();
    });

    it('hovering a style previews it without an edit, and clicking it applies it', async () => {
        const s = setup(make('trendline', { style: { lineColor: '#ff0000', lineWidth: 4, lineStyle: 'solid' } }));
        s.actions.saveTemplate!('Bold red');
        s.actions.patch({ 'style.lineColor': '#2962ff', 'style.lineWidth': 1 });
        await s.openPanel();
        s.$<HTMLButtonElement>('.vela-dsp-style')!.click();
        const item = (name: string): HTMLElement => s.$$('.vela-dsp-mi').find((m) => m.textContent?.includes(name))!;
        const edits = s.edits.length;
        item('Bold red').dispatchEvent(new Event('pointerenter'));
        expect(s.previews[s.previews.length - 1]?.style?.lineWidth).toBe(4);
        item('Bold red').dispatchEvent(new Event('pointerleave'));
        expect(s.previews[s.previews.length - 1]).toBeNull();
        expect(s.edits.length).toBe(edits);

        item('Bold red').click();
        expect(s.applied).toHaveLength(1);
        expect(s.$('.vela-dsp-style')?.textContent).toContain('Bold red');
        s.popup.destroy();
    });

    it('the current look saved as a style is offered in the style menu', async () => {
        const s = setup(make('trendline', { style: { lineColor: '#ff8800', lineWidth: 2, lineStyle: 'solid' } }));
        await s.openPanel();
        s.$<HTMLButtonElement>('.vela-dsp-style')!.click();
        s.$$<HTMLButtonElement>('.vela-dsp-mi').find((m) => m.textContent === 'Save as style…')!.click();
        const name = s.$<HTMLInputElement>('.vela-dsp-mname input')!;
        name.value = 'Weekly';
        name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        const names = s.$$('.vela-dsp-mi .vela-dsp-mi-t').map((n) => n.textContent);
        expect(names).toContain('Weekly');
        expect(s.$('.vela-dsp-style')?.textContent).toContain('Weekly');
        s.popup.destroy();
    });

    it("a fib's settings list every level in two columns, the ones that are off included", async () => {
        const s = setup(make('fibretracement'));
        await s.openPanel();
        const cells = s.$$('.vela-dsp-lv-c');
        expect(cells.length).toBe((s.live() as FibRetracement).levels.length);
        expect(cells.filter((c) => !c.hasAttribute('data-off')).length).toBe(7);
        // jsdom does not apply rules inside `@layer`, so read the rule the panel declares.
        expect(document.getElementById('vela-dsp-styles')?.textContent).toMatch(/\.vela-dsp-lv\s*\{[^}]*grid-template-columns:\s*repeat\(2/);
        s.popup.destroy();
    });

    it('choosing OTE swaps which levels are on, and editing a level clears the choice', async () => {
        const s = setup(make('fibretracement'));
        await s.openPanel();
        const pressed = (): string[] => s.$$('.vela-dsp-seg[aria-label="Level set"] button[aria-pressed="true"]').map((b) => b.textContent ?? '');
        expect(pressed()).toEqual(['Classic']);

        s.segButton('Level set', 'OTE').click();
        expect(pressed()).toEqual(['OTE']);
        const on = (): number[] => (s.live() as FibRetracement).levels.filter((l) => l.enabled).map((l) => l.ratio);
        expect(on()).toContain(0.705);
        expect(s.$$('.vela-dsp-lv-c').filter((c) => !c.hasAttribute('data-off')).length).toBe(on().length);

        // Switch a level off from the grid: the set is no longer the ready-made one.
        s.$<HTMLButtonElement>('.vela-dsp-lv-c:not([data-off]) .vela-switch')!.click();
        expect(pressed()).toEqual([]);
        s.popup.destroy();
    });

    it('a level edited in the grid keeps its controls, so a color picker open on one stays put', async () => {
        const s = setup(make('fibretracement'));
        await s.openPanel();
        const first = s.$('.vela-dsp-lv-c')!;
        first.querySelector<HTMLButtonElement>('.vela-color-field')!.click();
        const pick = document.querySelector<HTMLButtonElement>('.vela-color-field-pop button[data-c]')!;
        pick.focus(); // the picker portals outside the grid
        pick.click();
        expect((s.live() as FibRetracement).levels[0]!.color.toLowerCase()).toBe(pick.dataset.c!.toLowerCase());
        expect(s.$('.vela-dsp-lv-c')).toBe(first);
        expect(first.isConnected).toBe(true);

        s.segButton('Level set', 'OTE').click(); // a change from outside the grid rebuilds it
        expect(s.$('.vela-dsp-lv-c')).not.toBe(first);
        s.popup.destroy();
    });

    it('a retracement level can be set beyond the swing, as a negative ratio', async () => {
        const s = setup(make('fibretracement'));
        await s.openPanel();
        // The level's ratio field (each level's switch holds a checkbox too).
        const input = s.$$<HTMLInputElement>('.vela-dsp-lv-c input:not([type="checkbox"])')[1]!;
        input.value = '-0.5';
        input.dispatchEvent(new Event('blur'));
        expect((s.live() as FibRetracement).levels[1]!.ratio).toBe(-0.5);
        s.popup.destroy();
    });

    it('an option that matters only in one mode appears only in that mode', async () => {
        const s = setup(make('fairvaluegap', { anchors: ANCHORS.slice(0, 1) }));
        await s.openPanel();
        const flip = (): HTMLElement => s.$$('.vela-dsp-row').find((r) => r.querySelector('.vela-dsp-lab')?.textContent === 'Flip on close')!;
        expect(flip().hidden).toBe(false);
        s.actions.patch({ 'gap.extend': 'half' });
        s.popup.syncPanel();
        expect((s.live() as FairValueGap).gap.extend).toBe('half');
        expect(flip().hidden).toBe(true);
        s.actions.patch({ 'gap.extend': 'filled' });
        s.popup.syncPanel();
        expect(flip().hidden).toBe(false);
        s.popup.destroy();
    });

    it('a tool with several drawings selected has no settings panel', () => {
        const host = document.createElement('div');
        document.body.append(host);
        const popup = new DrawingSettingsPopup(host, DARK_THEME);
        const a = make('trendline');
        const b = createDrawing('trendline', { id: 'e', paneId: 'price', anchors: ANCHORS.slice(0, 2) })!;
        popup.open([a, b], null, chart(a).actions);
        expect(host.querySelector('.vela-dpop [data-tip="Settings"]')).toBeNull();
        expect(popup.openPanel()).toBe(false);
        popup.destroy();
    });

    it('mounts in the element the dialogs were given, else in the chart', () => {
        const plot = document.createElement('div');
        const page = document.createElement('div');
        document.body.append(plot, page);
        const openIn = (dialogHost: () => HTMLElement | null): HTMLElement => {
            const popup = new DrawingSettingsPopup(plot, DARK_THEME, { chartBarMs: () => 5 * 60_000, timeZone: () => 'UTC', dialogHost });
            popup.open([make('trendline')], { x: 0, y: 0, w: 10, h: 10 }, chart(make('trendline')).actions);
            popup.openPanel();
            const host = document.querySelector('.vela-dsp')!.closest('.vela-dialog-positioner')!.parentElement!;
            popup.destroy();
            return host;
        };
        expect(openIn(() => page)).toBe(page);
        expect(openIn(() => null)).toBe(plot);
    });

    describe('when the chart is resized', () => {
        const at = async (panelBox: DOMRect, page: DOMRect): Promise<CSSStyleDeclaration> => {
            const plot = document.createElement('div');
            document.body.append(plot);
            const popup = new DrawingSettingsPopup(plot, DARK_THEME, { chartBarMs: () => 5 * 60_000, timeZone: () => 'UTC' });
            popup.open([make('trendline')], { x: 0, y: 0, w: 10, h: 10 }, chart(make('trendline')).actions);
            popup.openPanel();
            await settled();
            const panel = document.querySelector<HTMLElement>('.vela-dsp')!;
            Object.assign(panel.style, { position: 'absolute', left: `${panelBox.left}px`, top: `${panelBox.top}px` });
            Object.defineProperty(panel, 'offsetLeft', { value: panelBox.left });
            Object.defineProperty(panel, 'offsetTop', { value: panelBox.top });
            panel.getBoundingClientRect = () => panelBox;
            panel.closest<HTMLElement>('.vela-dialog-positioner')!.getBoundingClientRect = () => page;
            plot.getBoundingClientRect = () => new DOMRect(0, 0, 300, 150); // smaller than the panel
            popup.keepInView();
            const style = { ...{ left: panel.style.left, top: panel.style.top, maxHeight: panel.style.maxHeight } } as CSSStyleDeclaration;
            popup.destroy();
            return style;
        };

        it('leaves the panel where it is while the page still holds it, however small the chart', async () => {
            const s = await at(new DOMRect(400, 100, 360, 300), new DOMRect(0, 0, 1000, 600));
            expect([s.left, s.top, s.maxHeight]).toEqual(['400px', '100px', '']);
        });

        it('moves it back into a page that got smaller, and caps it there', async () => {
            const s = await at(new DOMRect(400, 100, 360, 300), new DOMRect(0, 0, 600, 250));
            expect([s.left, s.top, s.maxHeight]).toEqual(['236px', '4px', '242px']);
        });
    });

    describe('where the panel opens', () => {
        /** A 1000 × 600 page showing the chart at `plot`, with the toolbar's box at `bar` on the page
         *  and the panel measuring 360 × 360. */
        function laidOut(bar: { x: number; y: number }, plot: { x: number; y: number }) {
            const restore: Array<() => void> = [];
            const stub = (proto: object, key: string, get: (el: HTMLElement) => number): void => {
                const prev = Object.getOwnPropertyDescriptor(proto, key);
                Object.defineProperty(proto, key, { configurable: true, get() { return get(this as HTMLElement); } });
                restore.push(() => (prev ? Object.defineProperty(proto, key, prev) : delete (proto as Record<string, unknown>)[key]));
            };
            stub(HTMLElement.prototype, 'offsetWidth', (el) => (el.classList.contains('vela-dsp') ? 360 : 0));
            stub(HTMLElement.prototype, 'offsetHeight', (el) => (el.classList.contains('vela-dsp') ? 360 : 0));
            const rect = Element.prototype.getBoundingClientRect;
            Element.prototype.getBoundingClientRect = function (this: Element) {
                if (this.classList.contains('vela-dpop')) return { left: bar.x, top: bar.y, width: 330, height: 40, right: bar.x + 330, bottom: bar.y + 40, x: bar.x, y: bar.y } as DOMRect;
                if (this.classList.contains('vela-dialog-positioner')) return new DOMRect(0, 0, 1000, 600);
                if ((this as HTMLElement).dataset.host != null) return new DOMRect(plot.x, plot.y, 300, 200);
                return rect.call(this);
            };
            restore.push(() => (Element.prototype.getBoundingClientRect = rect));
            return () => restore.forEach((fn) => fn());
        }

        async function openAt(bar: { x: number; y: number }, drawing: { x: number; y: number; w: number; h: number }, plot = { x: 0, y: 0 }) {
            const undo = laidOut(bar, plot);
            try {
                const host = document.createElement('div');
                host.dataset.host = '';
                document.body.append(host);
                const popup = new DrawingSettingsPopup(host, DARK_THEME, { chartBarMs: () => 5 * 60_000, timeZone: () => 'UTC' });
                popup.open([make('trendline')], drawing, chart(make('trendline')).actions);
                host.querySelector<HTMLButtonElement>('.vela-dpop [data-tip="Settings"]')!.click();
                await settled();
                const panel = host.querySelector<HTMLElement>('.vela-dsp')!;
                const at = { left: panel.style.left, top: panel.style.top, bottom: panel.style.bottom };
                popup.destroy();
                return at;
            } finally {
                undo();
            }
        }

        it("opens right under the drawing's toolbar when the toolbar sits at the top of the chart", async () => {
            const at = await openAt({ x: 40, y: 20 }, { x: 200, y: 120, w: 400, h: 80 });
            expect(at).toEqual({ left: '40px', top: '68px', bottom: '' });
        });

        it('opens above the toolbar, clear of the drawing, when the toolbar sits above a drawing low on the chart', async () => {
            const at = await openAt({ x: 300, y: 420 }, { x: 300, y: 480, w: 300, h: 80 });
            expect(at).toEqual({ left: '300px', top: '', bottom: '188px' });
        });

        it('reaches past a small chart, beside the toolbar all the same', async () => {
            // The drawing's box is in the chart's own space, the toolbar's on the page.
            const at = await openAt({ x: 420, y: 110 }, { x: 40, y: 90, w: 200, h: 40 }, { x: 400, y: 100 });
            expect(at).toEqual({ left: '420px', top: '158px', bottom: '' });
        });

        it('stays inside the page when the toolbar is near its right edge', async () => {
            const at = await openAt({ x: 900, y: 20 }, { x: 800, y: 120, w: 150, h: 80 });
            expect(at.left).toBe('636px');
        });
    });
});
