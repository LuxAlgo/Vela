// @vitest-environment jsdom
// The indicator settings dialog's Templates menu: save the settings under a name, apply a
// template, make the settings the default new copies start from, and reset.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DARK_THEME } from '../src/core/theme';
import type { InputSchema } from '../src/core/model/inputs';
import { IndicatorInputsDialog, type IndicatorDialogRow, type InputsUIChange } from '../src/renderers/shared/IndicatorInputsDialog';
import { IndicatorPresetStore, type IndicatorPresetsUi } from '../src/core/indicator-presets';
import { isPopoverOpen } from '@luxalgo/vela-ui/popover';

const LENGTH: InputSchema = { key: 'length', title: 'Length', type: 'int', defval: 14 };
const SOURCE: InputSchema = { key: 'source', title: 'Source', type: 'source', defval: 'close' };
const KEY = 'native:rsi';

let dialog: IndicatorInputsDialog | null = null;
let changes: InputsUIChange[] = [];
let store: IndicatorPresetStore;

beforeAll(() => {
    Element.prototype.animate ??= (() => ({ cancel() {}, finish() {}, addEventListener() {} })) as unknown as Element['animate'];
});

beforeEach(() => {
    if (typeof CSS === 'undefined' || typeof CSS.escape !== 'function') {
        (globalThis as { CSS?: unknown }).CSS = { ...(globalThis as { CSS?: object }).CSS, escape: (s: string) => s };
    }
    changes = [];
    store = new IndicatorPresetStore(() => {});
});

afterEach(() => {
    dialog?.close();
    dialog = null;
    document.body.replaceChildren();
    vi.useRealTimers();
});

function api(key: string | null = KEY): IndicatorPresetsUi {
    return {
        keyOf: () => key,
        templates: (k) => store.templates(k),
        defaultOf: (k) => store.defaultOf(k),
        saveTemplate: (k, n, v) => store.saveTemplate(k, n, v),
        removeTemplate: (k, n) => store.removeTemplate(k, n),
        setDefault: (k, v) => store.setDefault(k, v),
    };
}

function openDialog(values: Record<string, number | string>, presets: IndicatorPresetsUi | null = api()): IndicatorDialogRow {
    const host = document.createElement('div');
    document.body.appendChild(host);
    dialog = new IndicatorInputsDialog({
        container: host,
        theme: () => DARK_THEME,
        mobile: () => false,
        dialogHost: () => host,
        symbolPicker: () => null,
        onChange: (c) => changes.push(c),
        onBackdropClose: () => {},
        presets: () => presets,
    });
    const row: IndicatorDialogRow = { id: 'ind', title: 'RSI', inputs: [LENGTH, SOURCE], values: { ...values }, props: [], propValues: {} };
    dialog.open(row);
    return row;
}

const footerButtons = () => [...document.querySelectorAll<HTMLButtonElement>('.vela-ind-dialog button')].map((b) => b.textContent?.trim());
const trigger = () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Templates')!;
const menu = () => document.querySelector<HTMLElement>('.vela-itm');
const item = (label: string) => [...menu()!.querySelectorAll<HTMLElement>('.vela-itm-mi')].find((r) => r.querySelector('.vela-itm-t')?.textContent === label);
const labels = () => [...menu()!.querySelectorAll<HTMLElement>('.vela-itm-mi .vela-itm-t')].map((e) => e.textContent);
const nameField = () => menu()!.querySelector<HTMLInputElement>('input')!;
const type = (text: string) => {
    const input = nameField();
    input.value = text;
    input.dispatchEvent(new Event('input'));
};
const press = (key: string) => nameField().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
const button = (label: string) => [...menu()!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === label);

describe('indicator settings — Templates menu', () => {
    it('replaces the Reset defaults button when the chart keeps saved settings', () => {
        openDialog({ length: 14, source: 'close' });
        expect(footerButtons()).toContain('Templates');
        expect(footerButtons()).not.toContain('Reset defaults');
    });

    it('keeps the Reset defaults button when there is nowhere to save, or the indicator has no key', () => {
        openDialog({ length: 14, source: 'close' }, null);
        expect(footerButtons()).toContain('Reset defaults');
        dialog!.close();
        openDialog({ length: 14, source: 'close' }, api(null));
        expect(footerButtons()).toContain('Reset defaults');
    });

    it('with nothing saved, the menu offers save, default and reset', () => {
        openDialog({ length: 14, source: 'close' });
        trigger().click();
        expect(isPopoverOpen()).toBe(true);
        expect(labels()).toEqual(['Save as template…', 'Set as default', 'Reset settings']);
    });

    it('saves the current settings under a name and lists the template, marked as the one in use', () => {
        openDialog({ length: 21, source: 'hl2' });
        trigger().click();
        item('Save as template…')!.click();
        type('Swing');
        press('Enter');
        expect(store.templates(KEY)).toEqual([{ name: 'Swing', inputs: { length: 21, source: 'hl2' } }]);
        expect(labels()[0]).toBe('Swing');
        expect(item('Swing')!.getAttribute('aria-checked')).toBe('true');
        expect(menu()!.querySelector('.vela-itm-cap')!.textContent).toBe('Your RSI templates');
    });

    it('a name already saved turns Save into Replace, which asks first; Cancel keeps the old template', () => {
        store.saveTemplate(KEY, 'Swing', { inputs: { length: 21, source: 'close' } });
        openDialog({ length: 30, source: 'close' });
        trigger().click();
        item('Save as template…')!.click();
        type('swing');
        expect(button('Replace')).toBeDefined();
        expect(menu()!.querySelector('.vela-itm-note')!.textContent).toBe('Replaces your saved “Swing”');
        press('Enter');
        expect(menu()!.querySelector('.vela-itm-q')!.textContent).toBe('Replace “Swing”?');
        button('Cancel')!.click();
        expect(store.templates(KEY)[0]!.inputs.length).toBe(21);
        expect(nameField().value).toBe('swing');
        press('Enter');
        button('Replace')!.click();
        expect(store.templates(KEY)).toEqual([{ name: 'swing', inputs: { length: 30, source: 'close' } }]);
    });

    it('picking a template puts its values on the indicator, and missing inputs back to their own', () => {
        store.saveTemplate(KEY, 'Fast', { inputs: { length: 7 } });
        const row = openDialog({ length: 21, source: 'hl2' });
        trigger().click();
        item('Fast')!.click();
        expect(changes).toEqual([
            { indicatorId: 'ind', key: 'length', value: 7 },
            { indicatorId: 'ind', key: 'source', value: 'close' },
        ]);
        expect(row.values).toEqual({ length: 7, source: 'close' });
        expect(isPopoverOpen()).toBe(false);
    });

    it('Set as default saves the current settings for new copies, tags the matching template and says so', () => {
        vi.useFakeTimers();
        store.saveTemplate(KEY, 'Swing', { inputs: { length: 21, source: 'close' } });
        openDialog({ length: 21, source: 'close' });
        trigger().click();
        item('Set as default')!.click();
        expect(store.defaultOf(KEY)).toEqual({ inputs: { length: 21, source: 'close' } });
        expect(document.querySelector('.vela-ind-notice')!.textContent).toBe('New RSI indicators will open with these settings');
        vi.advanceTimersByTime(4000);
        expect(document.querySelector('.vela-ind-notice')).toBeNull();
        trigger().click();
        expect(item('Swing')!.querySelector('.vela-itm-tag')!.textContent).toBe('Default');
        expect(labels()).toContain('Remove default');
    });

    it('Reset settings goes back to the default when one is set, else to the indicator’s own values', () => {
        store.setDefault(KEY, { inputs: { length: 21, source: 'close' } });
        const row = openDialog({ length: 5, source: 'hl2' });
        trigger().click();
        item('Reset settings')!.click();
        expect(row.values).toEqual({ length: 21, source: 'close' });
        trigger().click();
        item('Remove default')!.click();
        expect(store.defaultOf(KEY)).toBeNull();
        expect(labels()).not.toContain('Remove default');
        item('Reset settings')!.click();
        expect(row.values).toEqual({ length: 14, source: 'close' });
    });

    it('the × deletes a template and the menu stays open', () => {
        store.saveTemplate(KEY, 'Fast', { inputs: { length: 7 } });
        store.saveTemplate(KEY, 'Slow', { inputs: { length: 50 } });
        openDialog({ length: 14, source: 'close' });
        trigger().click();
        item('Fast')!.querySelector<HTMLElement>('.vela-itm-x')!.click();
        expect(store.templates(KEY).map((t) => t.name)).toEqual(['Slow']);
        expect(isPopoverOpen()).toBe(true);
        expect(labels()[0]).toBe('Slow');
    });

    it('Cancel after applying a template still puts the open-time values back', () => {
        store.saveTemplate(KEY, 'Fast', { inputs: { length: 7, source: 'close' } });
        const row = openDialog({ length: 21, source: 'hl2' });
        trigger().click();
        item('Fast')!.click();
        [...document.querySelectorAll<HTMLButtonElement>('.vela-ind-dialog button')].find((b) => b.textContent?.trim() === 'Cancel')!.click();
        expect(row.values).toEqual({ length: 21, source: 'hl2' });
    });
});
