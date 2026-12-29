// @vitest-environment jsdom
// Enter picks the highlighted symbol and closes the search, which gives focus back to the button that opened it.
// The key press must end there: a browser clicks a focused button on the rest of an Enter press, and that opened
// the search again (jsdom does not synthesize the click, so the press itself is what is looked at).
import { afterEach, describe, expect, it, vi } from 'vitest';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};
Element.prototype.scrollIntoView ??= function scrollIntoView() {};

import { ComparePicker } from '../src/widget/compare-picker';
import { SymbolPicker } from '../src/widget/symbol-picker';

const pool = [{ ticker: 'BTCUSDT', description: 'Bitcoin', type: 'crypto', provider: 'test' }];
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const pressEnter = (input: HTMLInputElement): KeyboardEvent => {
    const press = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input.dispatchEvent(press);
    return press;
};

afterEach(() => document.body.replaceChildren());

describe('Enter in a symbol search', () => {
    it('picks the symbol and keeps the press from whatever has focus next', async () => {
        const onSelect = vi.fn();
        const picker = new SymbolPicker({ host: document.body, onSelect });
        picker.setSource(() => pool);
        picker.open('');
        await settle();
        const press = pressEnter(document.querySelector<HTMLInputElement>('.vela-sp-input')!);
        expect(onSelect).toHaveBeenCalledTimes(1);
        expect(press.defaultPrevented).toBe(true);
    });

    it('does the same in the compare search', async () => {
        const onAdd = vi.fn();
        const picker = new ComparePicker({ host: document.body, onAdd });
        picker.setSource(() => pool);
        picker.open();
        await settle();
        const press = pressEnter(document.querySelector<HTMLInputElement>('.vela-cp-input')!);
        expect(onAdd).toHaveBeenCalledTimes(1);
        expect(press.defaultPrevented).toBe(true);
        picker.destroy();
    });
});
