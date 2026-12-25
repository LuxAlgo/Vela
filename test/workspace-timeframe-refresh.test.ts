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

function provider(
    name: string,
    supportedTimeframes?: readonly string[],
    getSymbolInfo?: DataProvider['getSymbolInfo'],
    listSymbols?: DataProvider['listSymbols'],
): DataProvider {
    return {
        info: () => ({
            name,
            supportedTimeframes,
            capabilities: { enumerate: listSymbols !== undefined, stream: true, symbolInfo: getSymbolInfo !== undefined },
        }),
        getBars: async (_ticker, _timeframe, range) => {
            const end = range.to ?? Date.now();
            return [3, 2, 1].map((i) => ({ time: end - i * 60_000, open: 1, high: 2, low: 0.5, close: 1.5 }));
        },
        subscribe: () => () => {},
        getSymbolInfo,
        listSymbols,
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

    it('ignores unrelated provider registration and settlement without dropping availability checks or re-fetching', async () => {
        let pendingInfo: Promise<SymbolInfo | undefined> | null = null;
        let deliverInfo!: (info: SymbolInfo | undefined) => void;
        const getSymbolInfo = vi.fn(() => pendingInfo ?? Promise.resolve<SymbolInfo | undefined>(undefined));
        const market = provider('market', undefined, getSymbolInfo);
        const ws = mount({ symbol: 'market:PLAIN', providers: { market: () => market } });
        await ws.active.chart.ready();
        await ws.active.chart.data.ready();
        await new Promise((resolve) => setTimeout(resolve, 10));

        const callsAfterBoot = getSymbolInfo.mock.calls.length;
        expect(callsAfterBoot).toBeGreaterThan(0);

        // Registering and settling an unrelated provider must not re-fetch uncached symbolInfo.
        let settleOther!: () => void;
        const otherIndex = new Promise<Array<{ ticker: string }>>((resolve) => {
            settleOther = () => resolve([{ ticker: 'OTHER' }]);
        });
        const otherReg = ws.active.chart.data.registerProvider('other', provider('other', undefined, undefined, () => otherIndex));
        await Promise.resolve();
        settleOther();
        await otherReg;
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(getSymbolInfo).toHaveBeenCalledTimes(callsAfterBoot);

        // An in-flight availability check must survive another unrelated provider registering and settling.
        pendingInfo = new Promise<SymbolInfo | undefined>((resolve) => {
            deliverInfo = resolve;
        });
        const check = ws.active.isTimeframeAvailable('3');
        await vi.waitFor(() => expect(getSymbolInfo).toHaveBeenCalledTimes(callsAfterBoot + 1));

        let settleThird!: () => void;
        const thirdIndex = new Promise<Array<{ ticker: string }>>((resolve) => {
            settleThird = () => resolve([{ ticker: 'THIRD' }]);
        });
        const thirdReg = ws.active.chart.data.registerProvider('third', provider('third', undefined, undefined, () => thirdIndex));
        await Promise.resolve();
        settleThird();
        await thirdReg;
        await Promise.resolve();

        expect(getSymbolInfo).toHaveBeenCalledTimes(callsAfterBoot + 1);
        deliverInfo({ ticker: 'PLAIN', timeframes: { finest: '60', list: ['60', '1D'] } });
        await expect(check).resolves.toBe(false);
    });

    it('handles rejecting and synchronously throwing getSymbolInfo without unhandled rejections', async () => {
        const unhandled: unknown[] = [];
        const onUnhandled = (event: PromiseRejectionEvent) => unhandled.push(event.reason);
        window.addEventListener('unhandledrejection', onUnhandled);
        try {
            const rejecting = provider('rejecting', undefined, () => Promise.reject(new Error('metadata failed')));
            const throwing = provider('throwing', undefined, () => {
                throw new Error('sync metadata failure');
            });
            const ws = mount({
                symbol: 'rejecting:PLAIN',
                providers: { rejecting: () => rejecting, throwing: () => throwing },
            });
            await ws.active.chart.ready();
            const menu = await openMenu(ws);
            expect(disabled(menu, '3')).toBe(false);
            await expect(ws.active.isTimeframeAvailable('3')).resolves.toBe(true);

            ws.active.setSymbol('throwing:PLAIN');
            await ws.active.chart.ready();
            await new Promise((resolve) => setTimeout(resolve, 10));
            expect(disabled(menu, '3')).toBe(false);
            await expect(ws.active.isTimeframeAvailable('3')).resolves.toBe(true);
            expect(unhandled).toEqual([]);
        } finally {
            window.removeEventListener('unhandledrejection', onUnhandled);
        }
    });

    it('refreshes timeframe availability on unregisterProvider without stalling on an unrelated never-resolving provider', async () => {
        const limited = provider('limited', undefined, async (ticker) => ({
            ticker, timeframes: { finest: '60', list: ['60', '1D'] },
        }));
        const stalled = provider('stalled', undefined, undefined, () => new Promise(() => {}));
        const ws = mount({
            symbol: 'limited:PLAIN',
            providers: { limited: () => limited, stalled: () => stalled },
        });
        const menu = await openMenu(ws);
        await vi.waitFor(() => expect(disabled(menu, '3')).toBe(true));

        ws.active.chart.data.unregisterProvider('limited');
        await vi.waitFor(() => expect(disabled(menu, '3')).toBe(false));
    });

    it('refreshes an open mobile timeframe drawer on active cell switch and market change', async () => {
        const limited = provider('limited', undefined, async (ticker) => ({
            ticker, timeframes: { finest: '60', list: ['60', '1D'] },
        }));
        const full = provider('full', undefined, async (ticker) => ({
            ticker, timeframes: { finest: '3', list: ['3', '60', '240', '1D'] },
        }));
        const ws = mount({
            layout: '2h',
            layoutMode: 'mobile',
            providers: { limited: () => limited, full: () => full },
            cells: {
                c1: { symbol: 'limited:PLAIN', timeframe: '60' },
                c2: { symbol: 'full:PLAIN', timeframe: '240' },
            },
        });
        await Promise.all([ws.cell('c1')!.chart.ready(), ws.cell('c2')!.chart.ready()]);

        ws.root.querySelector<HTMLButtonElement>('.vela-mb-tf')!.click();
        const drawer = await vi.waitFor(() => {
            const panel = ws.root.querySelector('.vela-drawer[data-state="open"]:has(.vela-tfd-grid)');
            expect(panel).not.toBeNull();
            return panel!;
        });
        const buttons = () => Array.from(drawer.querySelectorAll<HTMLButtonElement>('.vela-tfd-grid button'));
        const snapshot = () => buttons().map((b) => [b.textContent, b.disabled, b.dataset.active === '1']);

        await vi.waitFor(() =>
            expect(snapshot()).toEqual([
                ['3m', true, false],
                ['1h', false, true],
                ['4h', true, false],
                ['1D', false, false],
            ]),
        );

        ws.setActiveCell('c2');
        await vi.waitFor(() =>
            expect(snapshot()).toEqual([
                ['3m', false, false],
                ['1h', false, false],
                ['4h', false, true],
                ['1D', false, false],
            ]),
        );

        ws.active.setSymbol('limited:PLAIN');
        await vi.waitFor(() =>
            expect(snapshot()).toEqual([
                ['3m', true, false],
                ['1h', false, false],
                ['4h', true, true],
                ['1D', false, false],
            ]),
        );

        ws.active.setTimeframe('D');
        await vi.waitFor(() =>
            expect(snapshot()).toEqual([
                ['3m', true, false],
                ['1h', false, false],
                ['4h', true, false],
                ['1D', false, true],
            ]),
        );
    });
});
