// @vitest-environment jsdom
// Dialogs open over the page, whatever the chart they came from sits in: raised to the
// browser's top layer when the page would clip or cover them, and only then. What opens from
// a dialog mounts in its layer.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

import { Dialog } from '@luxalgo/vela-ui/dialog';
import { DropdownMenu } from '@luxalgo/vela-ui/dropdown-menu';
import { Popover } from '@luxalgo/vela-ui/popover';
import { createPageLayer, layerHost, phoneFill } from '@luxalgo/vela-ui/page-layer';

const PAGE = { width: 1200, height: 800 };
interface Box { left: number; top: number; width: number; height: number }
const rect = (b: Box): DOMRect => ({ ...b, x: b.left, y: b.top, right: b.left + b.width, bottom: b.top + b.height, toJSON() {} }) as DOMRect;
const settled = () => new Promise<void>((r) => setTimeout(r, 50));

/** The boxes the page lays elements out in; the rest measure zero, as in any jsdom test. */
let boxes: Map<string, Box>;
/** What shows at every probed point; null: nothing but the panel probed. */
let onTop: Element | null;
/** Elements in the top layer, bottom to top. */
let raised: Element[];

const restore: Array<() => void> = [];
function stub(target: object, key: string, value: PropertyDescriptor): void {
    const prev = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, ...value });
    restore.push(() => (prev ? Object.defineProperty(target, key, prev) : delete (target as Record<string, unknown>)[key]));
}

beforeAll(() => {
    Element.prototype.animate ??= (() => ({ cancel() {}, finish() {}, addEventListener() {} })) as unknown as Element['animate'];
});

beforeEach(() => {
    boxes = new Map();
    onTop = null;
    raised = [];
    stub(document.documentElement, 'clientWidth', { get: () => PAGE.width });
    stub(document.documentElement, 'clientHeight', { get: () => PAGE.height });
    stub(Element.prototype, 'getBoundingClientRect', {
        value(this: Element) {
            for (const [selector, box] of boxes) if (this.matches(selector)) return rect(box);
            return rect({ left: 0, top: 0, width: 0, height: 0 });
        },
    });
    stub(document, 'elementFromPoint', { value: () => onTop ?? document.querySelector('.vela-dialog') });
    stub(HTMLElement.prototype, 'showPopover', {
        value(this: HTMLElement) {
            expect(this.getAttribute('popover')).toBe('manual');
            raised.push(this);
        },
    });
});

afterEach(() => {
    while (restore.length) restore.pop()!();
    document.body.replaceChildren();
});

const WHOLE_PAGE: Box = { left: 0, top: 0, ...PAGE };
const PANEL: Box = { left: 700, top: 400, width: 300, height: 200 };

async function open(opts: ConstructorParameters<typeof Dialog>[0] = {}): Promise<Dialog> {
    const dialog = new Dialog(opts);
    dialog.show();
    await settled();
    return dialog;
}

describe('a dialog over the page', () => {
    it('stays in the page when it already spans it and nothing covers it', async () => {
        boxes.set('.vela-dialog-positioner', WHOLE_PAGE).set('.vela-dialog', { left: 400, top: 100, width: 400, height: 500 });
        const dialog = await open();
        expect(raised).toEqual([]);
        expect(dialog.positioner.hasAttribute('popover')).toBe(false);
        dialog.destroy();
    });

    it('is raised out of a panel that fixed elements are laid out against, its scrim under it', async () => {
        boxes.set('.vela-dialog-positioner', PANEL).set('.vela-dialog', PANEL);
        const dialog = await open();
        expect(raised).toEqual([dialog.backdrop, dialog.positioner]);
        dialog.destroy();
    });

    it('is raised over the parts of the page that would cover it, even while a modal turns the pointer off', async () => {
        const neighbor = document.createElement('div');
        document.body.append(neighbor);
        onTop = neighbor;
        let pointerDuringProbe = '';
        stub(document, 'elementFromPoint', {
            value: () => {
                pointerDuringProbe = document.body.style.pointerEvents;
                return neighbor;
            },
        });
        document.body.style.pointerEvents = 'none';
        boxes.set('.vela-dialog-positioner', WHOLE_PAGE).set('.vela-dialog', { left: 400, top: 100, width: 400, height: 500 });
        const dialog = await open({ modal: false });
        expect(raised).toEqual([dialog.backdrop, dialog.positioner]);
        expect(pointerDuringProbe).toBe('auto');
        expect(document.body.style.pointerEvents).toBe('none');
        document.body.style.pointerEvents = '';
        dialog.destroy();
    });

    it('comes back down when it closes', async () => {
        boxes.set('.vela-dialog-positioner', PANEL).set('.vela-dialog', PANEL);
        const dialog = await open();
        dialog.hide();
        await settled();
        expect(dialog.backdrop.hasAttribute('popover')).toBe(false);
        expect(dialog.positioner.hasAttribute('popover')).toBe(false);
        dialog.destroy();
    });

    it('leaves a contained dialog in its host', async () => {
        boxes.set('.vela-dialog-positioner', PANEL).set('.vela-dialog', PANEL);
        const dialog = await open({ contained: true });
        expect(raised).toEqual([]);
        dialog.destroy();
    });
});

describe('what a dialog fills in a shell on its phone layout', () => {
    const shellOf = (box: Box): HTMLElement => {
        const shell = document.createElement('div');
        shell.dataset.layout = 'mobile';
        document.body.append(shell);
        boxes.set("[data-layout='mobile']", box);
        return shell;
    };

    it('is the shell, when the shell is most of the screen', () => {
        expect(phoneFill(shellOf({ left: 0, top: 60, width: 1200, height: 700 }))).toBe('shell');
    });

    it('is a card, when the shell is a small panel of a wide page', async () => {
        const shell = shellOf(PANEL);
        expect(phoneFill(shell)).toBe('card');
        boxes.set('.vela-dialog-positioner', WHOLE_PAGE);
        const dialog = await open({ host: shell });
        expect(dialog.positioner.dataset.fill).toBe('card');
        expect(dialog.backdrop.dataset.fill).toBe('card');
        dialog.destroy();
    });

    it('is the screen, when a phone shows the chart among other things', () => {
        stub(document.documentElement, 'clientWidth', { get: () => 390 });
        expect(phoneFill(shellOf({ left: 0, top: 200, width: 390, height: 300 }))).toBe('screen');
    });
});

describe('what opens from a dialog', () => {
    const inDialog = async (): Promise<{ host: HTMLElement; dialog: Dialog; button: HTMLButtonElement }> => {
        const host = document.createElement('div');
        document.body.append(host);
        const button = document.createElement('button');
        const dialog = await open({ host, content: button });
        return { host, dialog, button };
    };

    it('mounts in its layer: a list', async () => {
        const { host, dialog, button } = await inDialog();
        const list = new Popover({ trigger: button, host });
        list.show();
        expect(list.el.parentElement).toBe(dialog.positioner);
        list.destroy();
        dialog.destroy();
    });

    it('mounts in its layer: a menu built before its button was in the dialog', async () => {
        const host = document.createElement('div');
        document.body.append(host);
        const button = document.createElement('button');
        const menu = new DropdownMenu({ trigger: button, triggerId: 'm', host, items: [{ id: 'a', label: 'A' }] });
        const dialog = await open({ host, content: button });
        menu.open();
        await settled();
        expect(dialog.positioner.querySelector('.vela-menu')).not.toBeNull();
        menu.destroy();
        dialog.destroy();
    });

    it('is raised when the page lays it out away from its trigger', () => {
        const host = document.createElement('div');
        const button = document.createElement('button');
        button.className = 'trigger';
        document.body.append(host, button);
        boxes.set('.trigger', { left: 700, top: 420, width: 80, height: 30 });
        // In a panel fixed elements are laid out against, 600 px off.
        boxes.set('.vela-popover', { left: 1300, top: 850, width: 200, height: 100 });
        const list = new Popover({ trigger: button, host });
        list.show();
        expect(raised).toEqual([list.el]);
        list.destroy();
    });

    it('elsewhere, keeps the host it was given', () => {
        const host = document.createElement('div');
        const button = document.createElement('button');
        document.body.append(host, button);
        const list = new Popover({ trigger: button, host });
        list.show();
        expect(list.el.parentElement).toBe(host);
        list.destroy();
    });
});

describe('createPageLayer', () => {
    it('gives what opens from an element a layer of its own, until it is destroyed', () => {
        const row = document.createElement('div');
        const button = document.createElement('button');
        const shell = document.createElement('div');
        row.append(button);
        document.body.append(row, shell);
        expect(layerHost(button, shell)).toBe(shell);
        const layer = createPageLayer(row);
        expect(layerHost(button, shell)).toBe(layer.el);
        layer.destroy();
        expect(layerHost(button, shell)).toBe(shell);
        expect(row.children).toHaveLength(1);
    });

    it('is raised on use, and again after the page took the row out for a moment', () => {
        const row = document.createElement('div');
        document.body.append(row);
        const layer = createPageLayer(row);
        const matches = layer.el.matches.bind(layer.el);
        layer.el.matches = (s: string) => (s === ':popover-open' ? raised.includes(layer.el) : matches(s));
        expect(raised).toEqual([]);
        row.dispatchEvent(new Event('pointerdown'));
        row.dispatchEvent(new Event('pointerdown'));
        expect(raised).toEqual([layer.el]);
        raised = []; // the browser takes a removed element out of the top layer
        row.dispatchEvent(new Event('pointerover'));
        expect(raised).toEqual([layer.el]);
        layer.destroy();
    });
});
