// @vitest-environment jsdom
// Long chart sessions must not pile up dead chrome: a rebuilt side-panel toggle group lets go
// of its old buttons, and the loading dots stop animating when they come down (an infinite
// Web Animation outlives its removed element on the document timeline, holding it and ticking).
import { describe, it, expect, beforeAll, afterEach } from 'vitest';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

import { VelaWorkspace } from '../src/workspace/VelaWorkspace';
import { registerSidePanel } from '../src/widget/contributions';
import { registerLocale } from '../src/plugin';
import { NativeRenderer } from '../src/renderers/native/NativeRenderer';
import fr from '../src/locales/fr';
import { InputsUI } from '../src/renderers/shared/InputsUI';
import { DARK_THEME } from '../src/core/theme';

/** A stand-in for the Web Animations a browser keeps per element (jsdom has none). */
const running = new Map<Element, Array<{ cancelled: boolean; cancel(): void }>>();
beforeAll(() => {
    Element.prototype.animate = function (this: Element) {
        const a = {
            cancelled: false,
            cancel() {
                this.cancelled = true;
            },
            finish() {},
            addEventListener() {},
        };
        running.set(this, [...(running.get(this) ?? []), a]);
        return a as unknown as Animation;
    } as Element['animate'];
    Element.prototype.getAnimations = function (this: Element, opts?: { subtree?: boolean }) {
        const els = opts?.subtree ? [this, ...this.querySelectorAll('*')] : [this];
        return els.flatMap((el) => (running.get(el) ?? []).filter((a) => !a.cancelled)) as unknown as Animation[];
    } as Element['getAnimations'];
});

const disposers: Array<() => void> = [];
afterEach(() => {
    for (const off of disposers.splice(0)) off();
    document.body.replaceChildren();
    running.clear();
});

function mountWorkspace(): VelaWorkspace {
    const host = document.createElement('div');
    document.body.append(host);
    const ws = new VelaWorkspace(host, { layout: '1', layoutMode: 'desktop' } as never);
    disposers.push(() => ws.destroy());
    return ws;
}

describe('side-panel toggles across rebuilds', () => {
    it('a language change relabels only the toggles on screen, never the ones a rebuild replaced', () => {
        disposers.push(registerLocale(fr));
        disposers.push(registerSidePanel({ id: 'probe.a', title: 'Watchlist', icon: 'eye', mount: () => {} }));
        const ws = mountWorkspace();
        ws.refreshActions();
        const old = document.querySelector<HTMLButtonElement>('.vela-widget-tool.vela-widget-panel-objects')!;
        expect(old).not.toBeNull();

        // A panel arriving later rebuilds the whole toggle group.
        disposers.push(registerSidePanel({ id: 'probe.b', title: 'Order book', icon: 'eye', mount: () => {} }));
        ws.refreshActions();
        const fresh = document.querySelector<HTMLButtonElement>('.vela-widget-tool.vela-widget-panel-objects')!;
        expect(fresh).not.toBe(old);
        expect(old.isConnected).toBe(false);

        old.setAttribute('aria-label', 'discarded');
        ws.setLocale('fr');
        expect(old.getAttribute('aria-label')).toBe('discarded');
        const onScreen = document.querySelector<HTMLButtonElement>('.vela-widget-tool.vela-widget-panel-objects')!;
        expect(onScreen.getAttribute('aria-label')).toBe('Arborescence des objets');
    });
});

describe('the loading dots', () => {
    function loadingRenderer(): { r: NativeRenderer; wrapper: HTMLElement } {
        const r = new NativeRenderer();
        const wrapper = document.createElement('div');
        document.body.append(wrapper);
        (r as unknown as { wrapper: HTMLElement }).wrapper = wrapper;
        return { r, wrapper };
    }

    it('stop animating when the load ends, including anything a host drew into them', () => {
        const { r, wrapper } = loadingRenderer();
        r.setLoading(true);
        const overlay = wrapper.querySelector<HTMLElement>('.vela-loading')!;
        const hostDot = document.createElement('span');
        overlay.append(hostDot);
        hostDot.animate([], { iterations: Infinity });
        expect(overlay.getAnimations({ subtree: true })).toHaveLength(4);

        r.setLoading(false);
        expect(overlay.isConnected).toBe(false);
        expect(overlay.getAnimations({ subtree: true })).toHaveLength(0);
    });

    it('stop animating when the chart goes away mid-load', () => {
        const host = document.createElement('div');
        document.body.append(host);
        const ws = new VelaWorkspace(host, { layout: '1', layoutMode: 'desktop' } as never);
        const overlay = host.querySelector<HTMLElement>('.vela-loading');
        expect(overlay).not.toBeNull(); // no data source: the first load never lands
        ws.destroy();
        expect(overlay!.getAnimations({ subtree: true })).toHaveLength(0);
    });
});

describe("an indicator's loading dots in the legend", () => {
    function legend(): { ui: InputsUI; dots: () => Animation[]; status: () => HTMLElement } {
        const container = document.createElement('div');
        document.body.append(container);
        const ui = new InputsUI(container, DARK_THEME, () => ({ top: 0, height: 300, rightAxis: 60 }));
        disposers.push(() => ui.destroy());
        ui.upsert('ind-1', 'Swing levels', [], {});
        const status = () =>
            container.querySelector<HTMLElement>('[data-vela-pane="price"]')!.firstElementChild!.querySelector<HTMLElement>('span[style*="flex:none"]')!;
        return { ui, status, dots: () => [...running.values()].flat().filter((a) => !a.cancelled) as unknown as Animation[] };
    }

    it('stop when the indicator goes live, and again when it reloads and is removed', () => {
        const { ui, dots } = legend();
        ui.setStatus('ind-1', 'loading');
        expect(dots()).toHaveLength(3);
        ui.setStatus('ind-1', 'live');
        expect(dots()).toHaveLength(0);
        ui.setStatus('ind-1', 'loading');
        expect(dots()).toHaveLength(3);
        ui.remove('ind-1');
        expect(dots()).toHaveLength(0);
    });

    it('stop when the chart tears the legend down mid-load', () => {
        const { ui, dots } = legend();
        ui.setStatus('ind-1', 'loading');
        ui.destroy();
        expect(dots()).toHaveLength(0);
    });
});
