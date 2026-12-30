// @vitest-environment jsdom
// A selected drawing's toolbar leads with its styles: the looks saved for the tool,
// saving the current look, and going back to the tool's defaults — the same menu the settings
// panel offers, without opening the panel.
import { describe, it, expect, beforeAll, afterEach } from 'vitest';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

import { createDrawing, deserializeDrawing, applyToolDefaults, captureToolTemplate, type Drawing, type DrawingToolDefaults, type DrawingToolTemplate, type DrawingTypeKey } from '../src/core/drawings';
import { matchesTemplate } from '../src/renderers/native/drawings/DrawingStyleMenu';
import { DARK_THEME } from '../src/core/theme';
import { DrawingSettingsPopup, type SettingsActions } from '../src/renderers/native/drawings/DrawingSettingsPopup';

beforeAll(() => {
    Element.prototype.animate ??= (() => ({ cancel() {}, finish() {}, addEventListener() {} })) as unknown as Element['animate'];
});

afterEach(() => {
    document.body.replaceChildren();
});

const ANCHORS = [
    { time: Date.UTC(2026, 0, 5, 10), price: 100 },
    { time: Date.UTC(2026, 0, 5, 14), price: 120 },
];

const make = (type: DrawingTypeKey, id = 'd', extra: Partial<Parameters<typeof createDrawing>[1]> = {}): Drawing =>
    createDrawing(type, { id, paneId: 'price', anchors: ANCHORS, ...extra })!;

/** A chart stand-in that, like the renderer, replaces the drawing with a fresh copy after every
 *  edit, and records what the toolbar asks of it. */
function chart(initial: Drawing) {
    let live = initial;
    const edits: number[] = [];
    const previews: Array<DrawingToolDefaults | null> = [];
    const resets: number[] = [];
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
        setLocked: () => {},
        reorder: () => {},
        duplicate: () => {},
        resetSettings: () => resets.push(1),
        remove: () => {},
        templates: () => templates,
        // Like the chart: a name already saved is replaced where it stands, a new one goes last.
        saveTemplate: (name) => {
            const entry = { name, settings: { style: { ...live.style } } };
            templates = templates.some((t) => t.name === name) ? templates.map((t) => (t.name === name ? entry : t)) : [...templates, entry];
        },
        removeTemplate: (name) => {
            templates = templates.filter((t) => t.name !== name);
        },
        applyToolSettings: (settings) => {
            applyToolDefaults(live, settings);
            sync();
        },
        preview: (settings) => previews.push(settings),
    };
    return { actions, live: () => live, edits, previews, resets, templates: () => templates };
}

it('matches implicit endpoints and restores them when applying a saved style', () => {
    const path = make('path');
    const saved = captureToolTemplate(path);
    expect(matchesTemplate(path, saved)).toBe(true);
    path.applySettings({ 'style.startMarker': 'circle', 'style.endMarker': 'none' });
    expect(matchesTemplate(path, saved)).toBe(false);
    applyToolDefaults(path, saved);
    expect(path.style).toMatchObject({ startMarker: 'none', endMarker: 'arrow' });
    expect(matchesTemplate(path, saved)).toBe(true);
    const arrow = make('arrow');
    const legacy = { style: { arrowRight: true } };
    arrow.applySettings({ 'style.endMarker': 'circle' });
    expect(matchesTemplate(arrow, legacy)).toBe(false);
    applyToolDefaults(arrow, legacy);
    expect(matchesTemplate(arrow, legacy)).toBe(true);
});

function setup(drawing: Drawing) {
    const host = document.createElement('div');
    // jsdom lays nothing out: give the chart a size so the toolbar isn't clamped to its corner.
    host.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 600, width: 1000, height: 600, toJSON: () => ({}) });
    document.body.append(host);
    const popup = new DrawingSettingsPopup(host, DARK_THEME, { chartBarMs: () => 5 * 60_000, timeZone: () => 'UTC' });
    const c = chart(drawing);
    popup.open([drawing], { x: 100, y: 200, w: 80, h: 40 }, c.actions);
    const $ = <T extends Element = HTMLElement>(sel: string): T | null => host.querySelector<T>(sel);
    const $$ = <T extends Element = HTMLElement>(sel: string): T[] => [...host.querySelectorAll<T>(sel)];
    const stylesButton = (): HTMLButtonElement | null => $<HTMLButtonElement>('.vela-dpop [data-styles]');
    const openMenu = (): void => stylesButton()!.click();
    const row = (name: string): HTMLButtonElement => $$<HTMLButtonElement>('.vela-dsp-menu .vela-dsp-mi').find((m) => m.textContent?.includes(name))!;
    const rowNames = (): string[] => $$('.vela-dsp-menu .vela-dsp-mi .vela-dsp-mi-t').map((n) => n.textContent ?? '');
    const lineSwatch = (): string => $<HTMLElement>('.vela-dpop [data-tip="Line color"] > span:last-child')!.style.background;
    return { host, popup, ...c, $, $$, stylesButton, openMenu, row, rowNames, lineSwatch };
}

describe("styles on a drawing's toolbar", () => {
    it('the toolbar of one selected drawing leads with a styles button, right after the move handle', () => {
        const s = setup(make('trendline'));
        const bar = s.$('.vela-dpop > div')!;
        const first = [...bar.children].filter((c) => c.tagName === 'BUTTON');
        expect(first[0]!.className).toBe('vela-dpop-grip');
        expect(first[1]).toBe(s.stylesButton());
        expect(s.stylesButton()!.getAttribute('aria-label')).toBe('Styles');
        expect(s.stylesButton()!.getAttribute('aria-haspopup')).toBe('menu');
        s.popup.destroy();
    });

    it('several selected drawings get no styles button: a style is saved from and applied to one drawing', () => {
        const host = document.createElement('div');
        document.body.append(host);
        const popup = new DrawingSettingsPopup(host, DARK_THEME, {});
        const a = chart(make('trendline', 'a'));
        popup.open([make('trendline', 'a'), make('trendline', 'b')], null, a.actions);
        expect(host.querySelector('.vela-dpop')).not.toBeNull();
        expect(host.querySelector('.vela-dpop [data-styles]')).toBeNull();
        popup.destroy();
    });

    it("the styles button opens the tool's saved styles by name, then saving and resetting", () => {
        const s = setup(make('trendline'));
        s.actions.saveTemplate!('Daily levels');
        s.openMenu();
        expect(s.stylesButton()!.getAttribute('aria-expanded')).toBe('true');
        expect(s.rowNames()).toEqual(['Daily levels', 'Save as style…', 'Reset to default']);
        // The drawing wears the style it was just saved as, and assistive tech is told so.
        expect(s.row('Daily levels').getAttribute('role')).toBe('menuitemradio');
        expect(s.row('Daily levels').getAttribute('aria-checked')).toBe('true');
        // A style is its name alone: no color chip beside it, just the name and its delete button.
        expect(s.row('Daily levels').querySelector('.vela-dsp-mi-dot')).toBeNull();
        expect(s.row('Daily levels').children).toHaveLength(2);
        s.popup.destroy();
    });

    it('with no saved styles the menu offers only saving and resetting: the chart ships no styles of its own', () => {
        for (const type of ['trendline', 'box', 'text'] as DrawingTypeKey[]) {
            const s = setup(make(type));
            s.openMenu();
            expect(s.rowNames()).toEqual(['Save as style…', 'Reset to default']);
            s.popup.destroy();
            document.body.replaceChildren();
        }
    });

    it('a second click on the styles button closes its menu', () => {
        const s = setup(make('trendline'));
        s.openMenu();
        expect(s.$('.vela-dsp-menu')).not.toBeNull();
        s.openMenu();
        expect(s.stylesButton()!.getAttribute('aria-expanded')).toBe('false');
        s.popup.destroy();
    });

    it('hovering a style shows it on the drawing without changing it', () => {
        const s = setup(make('trendline', 'd', { style: { lineColor: '#f23645', lineWidth: 2, lineStyle: 'solid' } }));
        s.actions.saveTemplate!('Resistance');
        s.openMenu();
        s.row('Resistance').dispatchEvent(new Event('pointerenter'));
        expect(s.previews[s.previews.length - 1]?.style?.lineWidth).toBe(2);
        s.row('Resistance').dispatchEvent(new Event('pointerleave'));
        expect(s.previews[s.previews.length - 1]).toBeNull();
        expect(s.edits).toHaveLength(0);
        s.popup.destroy();
    });

    it("picking a style applies it, and the toolbar's controls show the new look where the toolbar stands", () => {
        const s = setup(make('trendline', 'd', { style: { lineColor: '#089981', lineWidth: 2, lineStyle: 'solid' } }));
        s.actions.saveTemplate!('Support');
        s.actions.patch({ 'style.lineColor': '#ff8800', 'style.lineWidth': 1 });
        s.popup.open([s.live()], { x: 100, y: 200, w: 80, h: 40 }, s.actions);
        const bar = s.$<HTMLElement>('.vela-dpop')!;
        bar.style.left = '321px';
        bar.style.top = '45px';
        s.openMenu();
        const edits = s.edits.length;
        s.row('Support').click();
        expect(s.edits).toHaveLength(edits + 1);
        expect(s.live().style.lineWidth).toBe(2);
        // The rebuilt bar's line swatch shows the style's color, not the old orange.
        expect(s.lineSwatch()).not.toBe('rgb(255, 136, 0)');
        expect(s.lineSwatch()).not.toBe('');
        expect(s.$('.vela-dsp-menu')).toBeNull();
        const moved = s.$<HTMLElement>('.vela-dpop')!;
        expect(moved.style.left).toBe('321px');
        expect(moved.style.top).toBe('45px');
        s.popup.destroy();
    });

    it("the drawing's current look saved from the toolbar joins the tool's saved styles", () => {
        const s = setup(make('trendline', 'd', { style: { lineColor: '#ff8800', lineWidth: 3, lineStyle: 'dotted' } }));
        s.openMenu();
        s.row('Save as style…').click();
        const name = s.$<HTMLInputElement>('.vela-dsp-mname input')!;
        name.value = 'Weekly';
        name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(s.templates().map((t) => t.name)).toEqual(['Weekly']);
        expect(s.rowNames()).toContain('Weekly');
        // The keyboard lands on the new style, which the drawing now wears.
        expect(document.activeElement).toBe(s.row('Weekly'));
        expect(s.row('Weekly').getAttribute('aria-checked')).toBe('true');
        // The bar stays open around the menu: saving is not a dismissal.
        expect(s.$('.vela-dpop')).not.toBeNull();
        s.popup.destroy();
    });

    it("Enter in the name field saves the style without also pressing the new style's row", () => {
        const s = setup(make('trendline', 'd', { style: { lineColor: '#ff8800', lineWidth: 3, lineStyle: 'dotted' } }));
        s.openMenu();
        s.row('Save as style…').click();
        const name = s.$<HTMLInputElement>('.vela-dsp-mname input')!;
        name.value = 'Weekly';
        const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
        name.dispatchEvent(enter);
        // The browser turns an Enter it is not told to skip into a press of the newly focused row.
        expect(enter.defaultPrevented).toBe(true);
        expect(s.templates().map((t) => t.name)).toEqual(['Weekly']);
        s.popup.destroy();
    });

    describe('saving over a saved style', () => {
        /** A trend line whose tool has three saved styles, with the menu on its saving view. */
        const saving = () => {
            const s = setup(make('trendline', 'd', { style: { lineColor: '#089981', lineWidth: 2, lineStyle: 'solid' } }));
            for (const name of ['Breakout', 'Breakdown', 'Bear zone']) s.actions.saveTemplate!(name);
            s.actions.patch({ 'style.lineColor': '#ff8800' });
            s.popup.open([s.live()], { x: 100, y: 200, w: 80, h: 40 }, s.actions);
            s.openMenu();
            s.row('Save as style…').click();
            const input = s.$<HTMLInputElement>('.vela-dsp-mname input')!;
            const type = (text: string): void => {
                input.value = text;
                input.dispatchEvent(new Event('input'));
            };
            const key = (k: string): KeyboardEvent => {
                const ev = new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true });
                input.dispatchEvent(ev);
                return ev;
            };
            const options = (): string[] => s.$$('.vela-dsp-menu [role="option"]').map((o) => o.textContent ?? '');
            const button = (): string => s.$('.vela-dsp-mname button')!.textContent ?? '';
            const caption = (): string | null => {
                const c = s.$<HTMLElement>('.vela-dsp-mcap')!;
                return c.hidden ? null : c.textContent;
            };
            const askButton = (label: string): HTMLButtonElement => s.$$<HTMLButtonElement>('.vela-dsp-menu [role="alertdialog"] button').find((b) => b.textContent === label)!;
            return { ...s, input, type, key, options, button, caption, askButton };
        };

        it('Save as lists the saved styles under the name field, ready to save over', () => {
            const s = saving();
            expect(document.activeElement).toBe(s.input);
            expect(s.options()).toEqual(['Breakout', 'Breakdown', 'Bear zone']);
            expect(s.caption()).toBe('Replace a saved style');
            expect(s.button()).toBe('Save');
            expect(s.input.getAttribute('aria-expanded')).toBe('true');
            s.popup.destroy();
        });

        it('typing narrows the list to the saved names that contain the text, in any case, and marks the match', () => {
            const s = saving();
            s.type('br');
            expect(s.options()).toEqual(['Breakout', 'Breakdown']);
            expect(s.$$('.vela-dsp-menu [role="option"] .vela-dsp-hit').map((h) => h.textContent)).toEqual(['Br', 'Br']);
            s.type('weekly');
            expect(s.options()).toEqual([]);
            expect(s.caption()).toBeNull();
            expect(s.input.getAttribute('aria-expanded')).toBe('false');
            expect(s.button()).toBe('Save');
            s.popup.destroy();
        });

        it('picking a saved style fills its name in and the button turns to Replace, naming the style it replaces', () => {
            const s = saving();
            s.type('br');
            s.$$<HTMLElement>('.vela-dsp-menu [role="option"]')[1]!.click();
            expect(s.input.value).toBe('Breakdown');
            expect(s.button()).toBe('Replace');
            expect(s.caption()).toBe('Replaces your saved “Breakdown”');
            // Nothing is saved until the user confirms.
            expect(s.templates().map((t) => t.settings.style?.lineColor)).toEqual(['#089981', '#089981', '#089981']);
            expect(document.activeElement).toBe(s.input);
            s.popup.destroy();
        });

        it('the arrow keys walk the list and Enter picks the highlighted name without saving', () => {
            const s = saving();
            s.type('b');
            s.key('ArrowDown');
            s.key('ArrowDown');
            const active = s.input.getAttribute('aria-activedescendant')!;
            expect(document.getElementById(active)?.textContent).toBe('Breakdown');
            expect(document.getElementById(active)?.getAttribute('aria-selected')).toBe('true');
            s.key('ArrowUp');
            s.key('ArrowUp'); // wraps to the last name
            expect(document.getElementById(s.input.getAttribute('aria-activedescendant')!)?.textContent).toBe('Bear zone');
            expect(s.key('Enter').defaultPrevented).toBe(true);
            expect(s.input.value).toBe('Bear zone');
            expect(s.templates()).toHaveLength(3);
            expect(s.button()).toBe('Replace');
            s.popup.destroy();
        });

        it('saving under a saved name in another case replaces that style once confirmed, keeping its name and its place', () => {
            const s = saving();
            s.type('  BREAKDOWN ');
            expect(s.button()).toBe('Replace');
            s.key('Enter');
            s.askButton('Replace').click();
            expect(s.templates().map((t) => [t.name, t.settings.style?.lineColor])).toEqual([
                ['Breakout', '#089981'],
                ['Breakdown', '#ff8800'],
                ['Bear zone', '#089981'],
            ]);
            // Back on the list, with the keyboard on the replaced style.
            expect(document.activeElement).toBe(s.row('Breakdown'));
            s.popup.destroy();
        });

        it('replacing a saved style first asks "Replace “name”?", with Cancel focused and nothing saved yet', () => {
            const s = saving();
            s.type('breakout');
            s.key('Enter');
            const ask = s.$<HTMLElement>('.vela-dsp-menu [role="alertdialog"]')!;
            expect(ask).not.toBeNull();
            expect(document.getElementById(ask.getAttribute('aria-labelledby')!)?.textContent).toBe('Replace “Breakout”?');
            expect(document.getElementById(ask.getAttribute('aria-describedby')!)?.textContent).toBe("Its saved look is replaced with this drawing's. This can't be undone.");
            // The question stands in for the field, so a second Enter has nothing to save.
            expect(s.$('.vela-dsp-mname')).toBeNull();
            expect(document.activeElement).toBe(s.askButton('Cancel'));
            expect(s.templates().map((t) => t.settings.style?.lineColor)).toEqual(['#089981', '#089981', '#089981']);
            s.popup.destroy();
        });

        it('pressing Replace on a saved name asks the same question as Enter', () => {
            const s = saving();
            s.type('Bear zone');
            s.$<HTMLButtonElement>('.vela-dsp-mname button')!.click();
            expect(s.$('.vela-dsp-menu [role="alertdialog"]')).not.toBeNull();
            expect(s.templates()).toHaveLength(3);
            s.popup.destroy();
        });

        it('Cancel goes back to the name field with the name kept, and nothing is replaced', () => {
            const s = saving();
            s.type('Breakout');
            s.key('Enter');
            s.askButton('Cancel').click();
            const input = s.$<HTMLInputElement>('.vela-dsp-mname input')!;
            expect(input.value).toBe('Breakout');
            expect(document.activeElement).toBe(input);
            expect(s.$('.vela-dsp-menu [role="alertdialog"]')).toBeNull();
            expect(s.$('.vela-dsp-mname button')!.textContent).toBe('Replace');
            expect(s.templates().map((t) => t.settings.style?.lineColor)).toEqual(['#089981', '#089981', '#089981']);
            s.popup.destroy();
        });

        it('Escape on the question goes back to the name field instead of closing the menu; the next Escape closes it', () => {
            const s = saving();
            s.type('Breakout');
            s.key('Enter');
            document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            expect(s.$('.vela-dsp-menu')).not.toBeNull();
            const input = s.$<HTMLInputElement>('.vela-dsp-mname input')!;
            expect(document.activeElement).toBe(input);
            expect(input.value).toBe('Breakout');
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            expect(s.$('.vela-dsp-menu')).toBeNull();
            expect(s.templates()).toHaveLength(3);
            s.popup.destroy();
        });

        it('closing the menu while it asks leaves no Escape handler behind', () => {
            const s = saving();
            s.type('Breakout');
            s.key('Enter');
            s.openMenu(); // the styles button toggles the menu closed
            expect(s.$('.vela-dsp-menu')).toBeNull();
            s.popup.open([s.live()], { x: 100, y: 200, w: 80, h: 40 }, s.actions);
            s.openMenu();
            expect(s.$('.vela-dsp-menu')).not.toBeNull();
            document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            expect(s.$('.vela-dsp-menu')).toBeNull();
            s.popup.destroy();
        });

        it('saving under a new name does not ask', () => {
            const s = saving();
            s.type('Breakout 2');
            s.key('Enter');
            expect(s.$('.vela-dsp-menu [role="alertdialog"]')).toBeNull();
            expect(s.templates().map((t) => t.name)).toEqual(['Breakout', 'Breakdown', 'Bear zone', 'Breakout 2']);
            s.popup.destroy();
        });

        it('with no saved styles, Save as shows the name field alone', () => {
            const s = setup(make('trendline'));
            s.openMenu();
            s.row('Save as style…').click();
            expect(s.$$('.vela-dsp-menu [role="option"]')).toHaveLength(0);
            expect(s.$<HTMLElement>('.vela-dsp-mcap')!.hidden).toBe(true);
            expect(s.$('.vela-dsp-mname input')!.getAttribute('aria-expanded')).toBe('false');
            s.popup.destroy();
        });
    });

    it('reset to default from the toolbar puts the drawing back to its tool defaults, and a dragged toolbar stays put', () => {
        const s = setup(make('trendline'));
        // Like the chart, a reset reopens the toolbar over the drawing.
        let opens = 0;
        const reset = s.actions.resetSettings;
        s.actions.resetSettings = () => {
            reset();
            s.popup.open([s.live()], { x: 100, y: 200, w: 80, h: 40 }, s.actions);
        };
        const bar = s.$<HTMLElement>('.vela-dpop')!;
        bar.style.left = '321px';
        bar.style.top = '45px';
        new MutationObserver((records) => (opens += records.reduce((n, r) => n + [...r.addedNodes].filter((x) => (x as HTMLElement).classList?.contains('vela-dpop')).length, 0))).observe(s.host, { childList: true });
        s.openMenu();
        s.row('Reset to default').click();
        expect(s.resets).toHaveLength(1);
        expect(s.$('.vela-dsp-menu')).toBeNull();
        const after = s.$<HTMLElement>('.vela-dpop')!;
        expect([after.style.left, after.style.top]).toEqual(['321px', '45px']);
        return Promise.resolve().then(() => {
            // The reset's own reopen is the only rebuild.
            expect(opens).toBe(1);
            s.popup.destroy();
        });
    });

    it('closing the menu with Escape puts the keyboard back on the styles button', () => {
        const s = setup(make('trendline'));
        s.stylesButton()!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
        expect(s.$('.vela-dsp-menu')!.contains(document.activeElement)).toBe(true);
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(s.$('.vela-dsp-menu')).toBeNull();
        expect(document.activeElement).toBe(s.stylesButton());
        s.popup.destroy();
    });

    it('picking a style from the keyboard leaves the keyboard on the rebuilt styles button', () => {
        const s = setup(make('trendline', 'd', { style: { lineColor: '#089981', lineWidth: 2, lineStyle: 'solid' } }));
        s.actions.saveTemplate!('Support');
        s.actions.patch({ 'style.lineWidth': 1 });
        s.stylesButton()!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
        const old = s.stylesButton();
        s.row('Support').click();
        expect(s.live().style.lineWidth).toBe(2);
        expect(s.stylesButton()).not.toBe(old);
        expect(document.activeElement).toBe(s.stylesButton());
        s.popup.destroy();
    });

    it('Delete on a focused style removes it and moves to the next row', () => {
        const s = setup(make('trendline'));
        s.actions.saveTemplate!('Daily');
        s.actions.patch({ 'style.lineWidth': 3 });
        s.actions.saveTemplate!('Weekly');
        s.stylesButton()!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
        expect(document.activeElement).toBe(s.row('Daily'));
        expect(s.row('Daily').getAttribute('aria-keyshortcuts')).toBe('Delete');
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
        expect(s.templates().map((t) => t.name)).toEqual(['Weekly']);
        expect(s.rowNames()).toEqual(['Weekly', 'Save as style…', 'Reset to default']);
        expect(document.activeElement).toBe(s.row('Weekly'));
        s.popup.destroy();
    });

    it('opened from the keyboard, the menu takes focus and the arrow keys walk its rows', () => {
        const s = setup(make('trendline'));
        s.actions.saveTemplate!('Support');
        s.actions.patch({ 'style.lineWidth': 3 });
        s.actions.saveTemplate!('Resistance');
        s.stylesButton()!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
        expect(document.activeElement).toBe(s.row('Support'));
        const menu = s.$('.vela-dsp-menu')!;
        menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        expect(document.activeElement).toBe(s.row('Resistance'));
        menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        expect(document.activeElement).toBe(s.row('Reset to default'));
        s.popup.destroy();
    });

    it('resetting to default from the keyboard leaves focus on the rebuilt styles button', () => {
        const s = setup(make('trendline'));
        const reset = s.actions.resetSettings;
        s.actions.resetSettings = () => {
            reset();
            s.popup.open([s.live()], { x: 100, y: 200, w: 80, h: 40 }, s.actions);
        };
        s.stylesButton()!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
        const old = s.stylesButton();
        const resetRow = s.row('Reset to default');
        resetRow.focus();
        resetRow.click();
        expect(s.stylesButton()).not.toBe(old);
        expect(document.activeElement).toBe(s.stylesButton());
        s.popup.destroy();
    });

    it('saving or deleting a style from the toolbar refreshes an open settings panel', () => {
        const s = setup(make('trendline'));
        s.popup.openPanel();
        const panelStyleBtn = s.$<HTMLButtonElement>('.vela-dsp-style')!;
        expect(panelStyleBtn.textContent).toBe('Style');
        s.openMenu();
        s.row('Save as style…').click();
        const input = s.$<HTMLInputElement>('.vela-dsp-mname input')!;
        input.value = 'My look';
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(panelStyleBtn.textContent).toBe('My look');
        s.row('My look').querySelector<HTMLElement>('.vela-dsp-mi-x')!.click();
        expect(panelStyleBtn.textContent).toBe('Style');
        s.popup.destroy();
    });

    it('saving a second style with identical settings focuses the newly saved style', () => {
        const s = setup(make('trendline'));
        s.actions.saveTemplate!('First');
        s.openMenu();
        s.row('Save as style…').click();
        const input = s.$<HTMLInputElement>('.vela-dsp-mname input')!;
        input.value = 'Second';
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(document.activeElement).toBe(s.row('Second'));
        s.popup.destroy();
    });

    it('saving a style repositions the menu when growing past the host edge', () => {
        const s = setup(make('trendline'));
        const btn = s.stylesButton()!;
        btn.getBoundingClientRect = () => ({ x: 100, y: 550, left: 100, top: 550, right: 130, bottom: 580, width: 30, height: 30, toJSON: () => ({}) });
        s.openMenu();
        const menu = s.$<HTMLElement>('.vela-dsp-menu')!;
        let height = 70;
        Object.defineProperty(menu, 'offsetHeight', { get: () => height });
        Object.defineProperty(menu, 'offsetWidth', { get: () => 220 });
        s.row('Save as style…').click();
        height = 110;
        const input = s.$<HTMLInputElement>('.vela-dsp-mname input')!;
        input.value = 'Weekly';
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(menu.dataset.side).toBe('top');
        expect(parseFloat(menu.style.top)).toBeLessThan(550);
        s.popup.destroy();
    });

    it('dismissing the menu by clicking outside does not pull focus back onto the trigger', async () => {
        const s = setup(make('trendline'));
        s.stylesButton()!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
        await new Promise((r) => setTimeout(r, 10));
        expect(s.$('.vela-dsp-menu')!.contains(document.activeElement)).toBe(true);
        const outside = document.createElement('div');
        s.host.appendChild(outside);
        outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        expect(s.$('.vela-dsp-menu')).toBeNull();
        expect(document.activeElement).not.toBe(s.stylesButton());
        s.popup.destroy();
    });
});
