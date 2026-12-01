// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DataProvider } from '../src/core/ports/DataProvider';
import type { SymbolInfo } from '../src/core/ports/MarketDataFeed';
import { VelaWorkspace, type VelaWorkspaceOptions } from '../src/workspace/VelaWorkspace';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (value: string) => value };
class NoopObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): unknown[] {
        return [];
    }
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= NoopObserver;
(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= NoopObserver;

beforeAll(() => {
    Element.prototype.animate ??= (() => ({ cancel() {}, finish() {}, addEventListener() {} })) as unknown as Element['animate'];
});

const workspaces: VelaWorkspace[] = [];
afterEach(() => {
    for (const ws of workspaces.splice(0)) ws.destroy();
    document.body.replaceChildren();
});

function provider(name: string, supportedTimeframes?: readonly string[], getSymbolInfo?: DataProvider['getSymbolInfo']): DataProvider {
    return {
        info: () => ({
            name,
            supportedTimeframes,
            capabilities: { enumerate: false, stream: true, symbolInfo: getSymbolInfo !== undefined },
        }),
        getBars: async (_ticker, _timeframe, range) => {
            const end = range.to ?? Date.now();
            return [3, 2, 1].map((i) => ({ time: end - i * 60_000, open: 1, high: 2, low: 0.5, close: 1.5 }));
        },
        subscribe: () => () => {},
        getSymbolInfo,
    };
}

function mount(opts: VelaWorkspaceOptions): VelaWorkspace {
    const host = document.createElement('div');
    document.body.append(host);
    const ws = new VelaWorkspace(host, {
        layout: '1',
        layoutMode: 'desktop',
        timeframes: ['3', '60', '240', 'D'],
        timeframe: '60',
        volume: false,
        persist: false,
        ...opts,
    });
    workspaces.push(ws);
    return ws;
}

function caret(ws: VelaWorkspace): HTMLButtonElement {
    return ws.root.querySelector<HTMLButtonElement>('.vela-widget-tf-caret')!;
}

async function openMenu(ws: VelaWorkspace): Promise<HTMLElement> {
    const trigger = caret(ws);
    if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
    return vi.waitFor(() => {
        expect(trigger.getAttribute('aria-expanded')).toBe('true');
        const menu = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
        expect(menu?.getAttribute('role')).toBe('menu');
        return menu!;
    });
}

function row(menu: HTMLElement, timeframe: string): HTMLElement {
    const option = menu.querySelector<HTMLElement>(`[role="menuitem"][data-value="${timeframe}"]`);
    expect(option, `timeframe row ${timeframe}`).not.toBeNull();
    return option!;
}

function disabled(menu: HTMLElement, timeframe: string): boolean {
    return row(menu, timeframe).getAttribute('aria-disabled') === 'true';
}

describe('workspace timeframe capability refresh', () => {
    it('discards pending capabilities from a replaced provider', async () => {
        let deliver!: (info: SymbolInfo) => void;
        const pending = new Promise<SymbolInfo>((resolve) => (deliver = resolve));
        const getSymbolInfo = vi.fn(() => pending);
        const first = provider('market', undefined, getSymbolInfo);
        const replacement = provider('market', undefined, async (ticker) => ({
            ticker, timeframes: { finest: '3', list: ['3', '60'] },
        }));
        const ws = mount({ symbol: 'market:PLAIN', providers: { market: () => first } });
        const menu = await openMenu(ws);
        await vi.waitFor(() => expect(getSymbolInfo).toHaveBeenCalledWith('PLAIN'));

        await ws.active.chart.data.registerProvider('market', replacement);
        await vi.waitFor(() => expect(disabled(menu, '240')).toBe(true));
        deliver({ ticker: 'PLAIN', timeframes: { finest: '60' } });
        await ws.active.chart.ready();
        expect(disabled(menu, '3')).toBe(false);
        expect(disabled(menu, '240')).toBe(true);
        ws.active.chart.data.unregisterProvider('market');
        await vi.waitFor(() => expect(disabled(menu, '240')).toBe(false));
    });

    it('refreshes an open menu when a provider resolves the parked chart', async () => {
        const ws = mount({ symbol: 'later:PLAIN' });
        const menu = await openMenu(ws);
        expect(disabled(menu, '3')).toBe(false);
        ws.active.chart.data.registerProvider('later', provider('later', undefined, async (ticker) => ({
            ticker, timeframes: { finest: '60', list: ['60', '1D'] },
        })));
        await ws.active.chart.ready();
        await vi.waitFor(() => expect(disabled(menu, '3')).toBe(true));
    });

    it('disables unavailable timeframe buttons in the mobile drawer', async () => {
        let deliver!: (info: SymbolInfo) => void;
        const pending = new Promise<SymbolInfo>((resolve) => (deliver = resolve));
        const limited = provider('limited', ['60', '1D'], () => pending);
        const ws = mount({ layoutMode: 'mobile', symbol: 'limited:PLAIN', providers: { limited: () => limited } });
        expect(ws.root.dataset.layout).toBe('mobile');
        ws.root.querySelector<HTMLButtonElement>('.vela-mb-tf')!.click();
        const drawer = await vi.waitFor(() => {
            const panel = ws.root.querySelector('.vela-drawer[data-state="open"]:has(.vela-tfd-grid)');
            expect(panel).not.toBeNull();
            return panel!;
        });
        const buttons = Array.from(drawer.querySelectorAll<HTMLButtonElement>('.vela-tfd-grid button'));
        expect(buttons[0]!.disabled).toBe(false);
        deliver({ ticker: 'PLAIN', timeframes: { finest: '60', list: ['60', '1D'] } });
        await vi.waitFor(() => expect(buttons.map((button) => [button.textContent, button.disabled])).toEqual([
            ['3m', true],
            ['1h', false],
            ['4h', true],
            ['1D', false],
        ]));
        buttons[0]!.click();
        expect(drawer.getAttribute('data-state')).toBe('open');
        expect(ws.cell('c1')?.requestedTimeframe).toBe('60');

        buttons[3]!.click();
        await vi.waitFor(() => {
            expect(drawer.getAttribute('data-state')).toBe('closed');
            expect(ws.cell('c1')?.requestedTimeframe).toBe('D');
        });
    });
});
