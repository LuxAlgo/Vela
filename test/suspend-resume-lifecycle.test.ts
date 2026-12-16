// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Vela } from '../src/Vela';
import { VelaWorkspace } from '../src/workspace/VelaWorkspace';
import type { ChartCell } from '../src/workspace/ChartCell';
import type { IChartRenderer, IndicatorRenderHandle, RendererCapabilities, VisibleRange } from '../src/core/ports/IChartRenderer';
import type { BarRange, MarketDataFeed } from '../src/core/ports/MarketDataFeed';
import type { MarketConfig, VelaTheme } from '../src/core/options';
import type { OHLCV } from '../src/core/model/ohlcv';
import type { Pane } from '../src/core/model/scene';
import type { IndicatorModel } from '../src/core/model/indicator';
import type { ScenePatch } from '../src/core/model/patch';
import type { InputValue } from '../src/core/model/inputs';
import type { Unsubscribe } from '../src/core/util/types';
import { installCanvasStandIn } from './support/canvas-stand-in';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};
if (typeof Range !== 'undefined' && typeof Range.prototype.getBoundingClientRect !== 'function') {
    Range.prototype.getBoundingClientRect = () =>
        ({ x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }) as DOMRect;
}
(globalThis as { Path2D?: unknown }).Path2D ??= class {
    arc() {}
    ellipse() {}
    rect() {}
    roundRect() {}
    moveTo() {}
    lineTo() {}
    closePath() {}
};

const HOUR = 3_600_000;
const BASE_TIME = 1_700_000_000_000;
const WORKSPACE_TIMEOUT = 30_000;

const flush = async (ticks = 6): Promise<void> => {
    for (let i = 0; i < ticks; i += 1) await new Promise((r) => setTimeout(r, 0));
};

function makeBars(count: number): OHLCV[] {
    return Array.from({ length: count }, (_, i) => ({
        time: BASE_TIME + i * HOUR,
        open: 100 + i,
        high: 101 + i,
        low: 99 + i,
        close: 100.5 + i,
        volume: 10,
    }));
}

class TrackingRenderer implements IChartRenderer {
    readonly name = 'tracking';
    readonly features: readonly string[] = [];
    readonly capabilities: RendererCapabilities = {
        panes: true,
        paneManagement: false,
        fills: 'primitive',
        bgcolor: 'primitive',
        hline: 'native',
        markers: true,
        barcolor: 'approximated',
        perPointColor: true,
        drawings: true,
        userDrawings: false,
        tables: true,
        inputsUI: true,
    };
    suspendedCalls: boolean[] = [];
    private suspendedState = false;
    bars: OHLCV[] = [];
    updatedBars: OHLCV[] = [];

    mount(_c: HTMLElement, _t: VelaTheme): void {}
    setTheme(_t: VelaTheme): void {}
    resize(): void {}
    setSuspended(on: boolean): void {
        this.suspendedState = on;
        this.suspendedCalls.push(on);
    }
    isSuspended(): boolean {
        return this.suspendedState;
    }
    applyFeature(): void {}
    readFeature(): unknown {
        return undefined;
    }
    destroy(): void {}
    setBars(bars: OHLCV[]): void {
        this.bars = [...bars];
    }
    updateBar(bar: OHLCV): void {
        this.updatedBars.push(bar);
    }
    ensurePane(_p: Pane): void {}
    removePane(): void {}
    mountIndicator(m: IndicatorModel): IndicatorRenderHandle {
        return { id: m.id };
    }
    updateIndicator(_h: IndicatorRenderHandle, _p: ScenePatch): void {}
    removeIndicator(): void {}
    setIndicatorInputs(_h: IndicatorRenderHandle, _v: Record<string, InputValue>): void {}
    onInputChange(): Unsubscribe {
        return () => {};
    }
    onRemoveIndicator(): Unsubscribe {
        return () => {};
    }
    onCrosshairMove(): Unsubscribe {
        return () => {};
    }
    onClick(): Unsubscribe {
        return () => {};
    }
    getVisibleRange(): VisibleRange | null {
        return null;
    }
    setVisibleRange(): void {}
    onViewportChange(): Unsubscribe {
        return () => {};
    }
}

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

describe('P-12: chart.suspend() and chart.resume() lifecycle', () => {
    it('stops live sessions, suspends renderer, prevents new live connections while suspended, and heals gap on resume without visibilitychange', async () => {
        const series = makeBars(10);
        let activeSubs = 0;
        let subOpens = 0;
        const healRanges: BarRange[] = [];
        let extraBars: OHLCV[] = [];

        const feed: MarketDataFeed = {
            async load(): Promise<OHLCV[]> {
                return [...series];
            },
            async loadRange(_cfg: MarketConfig, range: BarRange): Promise<OHLCV[]> {
                healRanges.push({ ...range });
                return [...series, ...extraBars].filter((b) => (range.from == null || b.time >= range.from));
            },
            subscribe(): Unsubscribe {
                activeSubs += 1;
                subOpens += 1;
                let stopped = false;
                return () => {
                    if (!stopped) {
                        stopped = true;
                        activeSubs -= 1;
                    }
                };
            },
        };

        const renderer = new TrackingRenderer();
        const chart = new Vela(
            document.createElement('div'),
            { symbol: 'BTCUSDT', timeframe: '60', live: true, volume: false },
            { renderer, dataFeed: feed },
        );
        disposers.push(() => chart.destroy());
        await chart.ready();

        expect(activeSubs).toBe(1);
        expect(subOpens).toBe(1);
        expect(chart.suspended).toBe(false);

        // Suspend stops live session and suspends renderer (idempotent).
        chart.suspend();
        chart.suspend();
        expect(chart.suspended).toBe(true);
        expect(chart.renderer.suspended).toBe(true);
        expect(activeSubs).toBe(0);
        expect(renderer.suspendedCalls).toEqual([true]);

        // Switching market while suspended must NOT open a live connection.
        await chart.setMarket({ symbol: 'ETHUSDT', timeframe: '60' });
        expect(activeSubs).toBe(0);
        expect(subOpens).toBe(1);

        // Two bars close while suspended (document.visibilityState may be 'hidden' — resume must not depend on it).
        const last = series[series.length - 1]!;
        extraBars = [
            { time: last.time + HOUR, open: 110, high: 112, low: 109, close: 111, volume: 12 },
            { time: last.time + 2 * HOUR, open: 111, high: 115, low: 110, close: 114, volume: 15 },
        ];
        const prevVis = Object.getOwnPropertyDescriptor(document, 'visibilityState');
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        try {
            const received: OHLCV[] = [];
            chart.on('bar', (b) => received.push(b));
            chart.resume();
            chart.resume(); // idempotent
            await flush();

            expect(chart.suspended).toBe(false);
            expect(chart.renderer.suspended).toBe(false);
            expect(activeSubs).toBe(1);
            expect(subOpens).toBe(2);
            expect(renderer.suspendedCalls).toEqual([true, false]);
            expect(healRanges).toHaveLength(1);
            expect(healRanges[0]?.from).toBe(last.time);
            expect(received.map((b) => b.time)).toContain(extraBars[0]!.time);
            expect(received.map((b) => b.time)).toContain(extraBars[1]!.time);
        } finally {
            if (prevVis) Object.defineProperty(document, 'visibilityState', prevVis);
            else delete (document as unknown as Record<string, unknown>).visibilityState;
        }
    });

    it('a chart suspended before init finishes never opens a live connection', async () => {
        let releaseLoad!: () => void;
        let subOpens = 0;
        const feed: MarketDataFeed = {
            load: () => new Promise<OHLCV[]>((r) => (releaseLoad = () => r(makeBars(5)))),
            subscribe: () => {
                subOpens += 1;
                return () => {};
            },
        };
        const renderer = new TrackingRenderer();
        const chart = new Vela(
            document.createElement('div'),
            { symbol: 'BTCUSDT', timeframe: '60', live: true, volume: false },
            { renderer, dataFeed: feed },
        );
        disposers.push(() => chart.destroy());
        chart.suspend();
        releaseLoad();
        await chart.ready();
        expect(subOpens).toBe(0);
    });
});

describe('P-7 & P-12: VelaWorkspace maximize auto-suspend, ws.suspend/resume, and maxDevicePixelRatio forwarding', () => {
    function makeWorkspace(opts: Record<string, unknown> = {}): VelaWorkspace {
        const host = document.createElement('div');
        document.body.append(host);
        const ws = new VelaWorkspace(host, { layout: '4', ...opts } as never);
        disposers.push(() => ws.destroy());
        return ws;
    }

    it('auto-suspends occluded siblings on maximizeCell and resumes them on restore', () => {
        const ws = makeWorkspace();
        const [first, ...others] = ws.cells() as [ChartCell, ...ChartCell[]];
        expect(others).toHaveLength(3);

        for (const c of ws.cells()) expect(c.chart.renderer.suspended).toBe(false);

        ws.maximizeCell(first.id);
        expect(first.chart.renderer.suspended).toBe(false);
        for (const c of others) {
            expect(c.chart.renderer.suspended).toBe(true);
            const canvases = [...c.host.querySelectorAll('canvas')];
            expect(canvases.length).toBeGreaterThan(0);
            for (const cv of canvases) {
                expect(cv.width).toBeLessThanOrEqual(1);
                expect(cv.height).toBeLessThanOrEqual(1);
            }
        }

        ws.maximizeCell(null);
        for (const c of ws.cells()) {
            expect(c.chart.renderer.suspended).toBe(false);
            const canvases = [...c.host.querySelectorAll('canvas')];
            expect(canvases.some((cv) => cv.width > 1)).toBe(true);
        }
    }, WORKSPACE_TIMEOUT);

    it('ws.suspend() suspends all cells and ws.resume() keeps hidden maximized siblings renderer-suspended', () => {
        const ws = makeWorkspace();
        const [first, second] = ws.cells() as [ChartCell, ChartCell];
        ws.maximizeCell(first.id);
        expect(second.chart.renderer.suspended).toBe(true);

        ws.suspend();
        expect(ws.suspended).toBe(true);
        for (const c of ws.cells()) {
            expect(c.chart.suspended).toBe(true);
            expect(c.chart.renderer.suspended).toBe(true);
        }

        ws.resume();
        expect(ws.suspended).toBe(false);
        expect(first.chart.suspended).toBe(false);
        expect(first.chart.renderer.suspended).toBe(false);
        // Hidden sibling resumed its chart lifecycle but remains renderer-suspended while maximized.
        expect(second.chart.suspended).toBe(false);
        expect(second.chart.renderer.suspended).toBe(true);

        ws.maximizeCell(null);
        expect(second.chart.renderer.suspended).toBe(false);
    }, WORKSPACE_TIMEOUT);

    it('forwards maxDevicePixelRatio to every cell renderer and caps layout screenshot DPR', () => {
        const prevDpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
        Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => 3 });
        try {
            const ws = makeWorkspace({ layout: '2h', maxDevicePixelRatio: 1.5 });
            for (const c of ws.cells()) {
                expect(c.chart.renderer.get('maxDevicePixelRatio')).toBe(1.5);
                const dataCanvas = c.host.querySelector('canvas');
                expect(dataCanvas).not.toBeNull();
            }
            // Capture the canvas created by compositeLayoutScreenshot to confirm its pixel width is capped at 1.5× (not 3×).
            const origCreate = document.createElement.bind(document);
            const createdCanvases: HTMLCanvasElement[] = [];
            const origCreateFn = document.createElement;
            document.createElement = ((tag: string, options?: ElementCreationOptions) => {
                const el = origCreate(tag, options);
                if (tag.toLowerCase() === 'canvas') createdCanvases.push(el as HTMLCanvasElement);
                return el;
            }) as typeof document.createElement;
            try {
                ws.screenshot();
            } finally {
                document.createElement = origCreateFn;
            }
            // The last canvas created is the composite output canvas (800×400 CSS × 1.5 DPR = 1200×600, NOT 2400×1200).
            const composite = createdCanvases[createdCanvases.length - 1];
            expect(composite?.width).toBe(1200);
            expect(composite?.height).toBe(600);
        } finally {
            if (prevDpr) Object.defineProperty(window, 'devicePixelRatio', prevDpr);
            else delete (window as unknown as Record<string, unknown>).devicePixelRatio;
        }
    }, WORKSPACE_TIMEOUT);
});
