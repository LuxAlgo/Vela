// @vitest-environment jsdom
// The shell's bars mounted elsewhere on the page: `barHosts` at construction, `setBarHost` at
// runtime. The bar moves as it is, keeps the shell's theme, layout mode, language and keys,
// and comes back to its place.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { VelaWorkspace } from '../src/workspace/VelaWorkspace';
import type { WorkspaceBar } from '../src/workspace';
import { registerWidgetAttachment, unregisterWidgetAttachment } from '../src/widget/contributions';
import { installCanvasStandIn } from './support/canvas-stand-in';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

const WORKSPACE_TIMEOUT = 30_000;
const BARS: Array<[WorkspaceBar, string]> = [
    ['topbar', '.vela-widget-topbar'],
    ['drawingToolbar', '.vela-ws-toolbar'],
    ['bottombar', '.vela-widget-bottombar'],
];

let restoreCanvas: () => void;
beforeAll(() => {
    restoreCanvas = installCanvasStandIn();
});
afterAll(() => restoreCanvas());

const disposers: Array<() => void> = [];
afterEach(() => {
    while (disposers.length) disposers.pop()!();
    document.body.replaceChildren();
});

function slot(id: string): HTMLElement {
    const el = document.createElement('div');
    el.id = id;
    document.body.append(el);
    return el;
}

function mount(opts: Record<string, unknown> = {}): { ws: VelaWorkspace; root: HTMLElement } {
    const host = document.createElement('div');
    document.body.append(host);
    const ws = new VelaWorkspace(host, { layout: false, layoutMode: 'desktop', ...opts } as never);
    disposers.push(() => ws.destroy());
    return { ws, root: host.querySelector<HTMLElement>('.vela-workspace')! };
}

describe('bars mounted elsewhere', () => {
    it.each(BARS)(
        '%s goes to its host and comes back to its place',
        (bar, selector) => {
            const row = slot('row');
            const { ws, root } = mount();
            const el = root.querySelector<HTMLElement>(selector)!;
            const { parentElement: home, nextElementSibling: next } = el;

            ws.setBarHost(bar, row);
            expect(row.contains(el)).toBe(true);
            expect(root.querySelector(selector)).toBeNull();

            ws.setBarHost(bar, null);
            expect(el.parentElement).toBe(home);
            expect(el.nextElementSibling).toBe(next);
            expect(row.childNodes).toHaveLength(0);
        },
        WORKSPACE_TIMEOUT,
    );

    it(
        'start in the hosts the options name, there before any plugin looks for them',
        () => {
            slot('top');
            const left = slot('left');
            let found: HTMLElement | null = null;
            registerWidgetAttachment({
                id: 'test.bar',
                mount: (ctx) => {
                    found = ctx.topbar.element().closest('#top');
                    return () => {};
                },
            });
            disposers.push(() => unregisterWidgetAttachment('test.bar'));
            const { root } = mount({ barHosts: { topbar: '#top', drawingToolbar: left } });
            expect(found).not.toBeNull();
            expect(left.querySelector('.vela-ws-toolbar')).not.toBeNull();
            expect(root.querySelector('.vela-widget-bottombar')).not.toBeNull();
        },
        WORKSPACE_TIMEOUT,
    );

    it(
        'move from one host to another, and again into one the page emptied',
        () => {
            const a = slot('a');
            const b = slot('b');
            const { ws } = mount({ barHosts: { topbar: a } });
            ws.setBarHost('topbar', b);
            expect(a.childNodes).toHaveLength(0);
            expect(b.querySelector('.vela-widget-topbar')).not.toBeNull();
            b.replaceChildren();
            ws.setBarHost('topbar', b);
            expect(b.querySelector('.vela-widget-topbar')).not.toBeNull();
        },
        WORKSPACE_TIMEOUT,
    );

    it(
        'follow the theme, the language and the layout mode of the shell',
        () => {
            const row = slot('row');
            const { ws, root } = mount({ barHosts: { topbar: row } });
            const box = row.firstElementChild as HTMLElement;
            const dark = box.dataset.velaTheme;
            expect(box.classList.contains('vela-ui')).toBe(true);
            expect(box.dataset.layout).toBe('desktop');
            expect(box.hasAttribute('lang')).toBe(false);

            ws.setTheme('light');
            ws.setLocale({ locale: 'ar', direction: 'rtl' });
            expect(box.dataset.velaTheme).toBe(root.dataset.velaTheme);
            expect(box.dataset.velaTheme).not.toBe(dark);
            expect([box.lang, box.dir]).toEqual([root.lang, root.dir]);
            expect(box.dir).toBe('rtl');
        },
        WORKSPACE_TIMEOUT,
    );

    it(
        'keep the shell reachable by its keys, full screen included',
        () => {
            const row = slot('row');
            const { ws } = mount({ barHosts: { topbar: row } });
            const button = row.querySelector<HTMLElement>('.vela-widget-symbol')!;
            const press = (init: KeyboardEventInit): boolean => button.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
            press({ key: 'Enter', altKey: true });
            expect(ws.fullscreen).toBe(true);
            press({ key: 'Escape' });
            expect(ws.fullscreen).toBe(false);
        },
        WORKSPACE_TIMEOUT,
    );

    it(
        'returns the drawing toolbar to its own column when the shell took its grid layout meanwhile',
        () => {
            const { ws, root } = mount({ barHosts: { drawingToolbar: slot('left') } });
            ws.context().dockStrip(document.createElement('div'));
            ws.setBarHost('drawingToolbar', null);
            expect(root.querySelector('.vela-ws-toolbar')!.parentElement).toBe(root);
        },
        WORKSPACE_TIMEOUT,
    );

    it(
        'stay put for a host that is not there, and for a bar the shell was built without',
        () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            const { ws, root } = mount({ bottombar: false });
            ws.setBarHost('topbar', '#nowhere');
            expect(root.querySelector('.vela-widget-topbar')).not.toBeNull();
            expect(warn).toHaveBeenCalledWith(expect.stringContaining('#nowhere'));
            const row = slot('row');
            ws.setBarHost('bottombar', row);
            expect(row.childNodes).toHaveLength(0);
            warn.mockRestore();
        },
        WORKSPACE_TIMEOUT,
    );

    it(
        'leave nothing behind when the workspace is destroyed',
        () => {
            const row = slot('row');
            const { ws } = mount({ barHosts: { topbar: row } });
            ws.destroy();
            expect(row.childNodes).toHaveLength(0);
        },
        WORKSPACE_TIMEOUT,
    );
});
