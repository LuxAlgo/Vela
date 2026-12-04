// @vitest-environment jsdom
// The all-hours session choice end to end at the widget seams: the session vocabulary
// (narrowing, the effective session) and one workspace
// cell over a real MultiProviderFeed — the choice offered only for a symbol that
// declares `session_all`, the tape actually requested, and the stored choice kept.
import { describe, it, expect, vi } from 'vitest';

// This jsdom build ships no `CSS` global; the style injector only needs `escape`.
(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };

import { declaresAllSession, effectiveSession, normalizeSession, type MarketSession, type PriceStyle } from '../src/core/options';
import { Bottombar } from '../src/widget/bottombar';
import { ChartCell, type CellBoot, type CellDeps } from '../src/workspace/ChartCell';
import { MultiProviderFeed } from '../src/data/MultiProviderFeed';
import { BarStore } from '../src/data/BarStore';
import type { DataProvider } from '../src/core/ports/DataProvider';
import type {
    IChartRenderer,
    RendererCapabilities,
    IndicatorRenderHandle,
    VisibleRange,
    InputChangeEvent,
    ClickEvent,
    CrosshairEvent,
} from '../src/core/ports/IChartRenderer';
import type { OHLCV } from '../src/core/model/ohlcv';
import type { InputValue } from '../src/core/model/inputs';
import type { IndicatorModel, Pane, ScenePatch } from '../src/core/model';
import type { Unsubscribe } from '../src/core/util/types';
import type { SessionZonesUpdate } from '../src/widget/session-shading';
import { DARK_THEME } from '../src/core/theme';

describe('the session vocabulary', () => {
    it("narrows 'all' beside the two existing sessions and drops anything else", () => {
        expect(normalizeSession('all')).toBe('all');
        expect(normalizeSession('regular')).toBe('regular');
        expect(normalizeSession('extended')).toBe('extended');
        expect(normalizeSession('overnight')).toBeUndefined();
        expect(normalizeSession('ALL')).toBeUndefined();
        expect(normalizeSession(undefined)).toBeUndefined();
    });

    it('a symbol declares the all-hours tape with a non-empty session_all', () => {
        expect(declaresAllSession({ session_all: '2100-2000' })).toBe(true);
        expect(declaresAllSession({ session_all: '' })).toBe(false);
        expect(declaresAllSession({ session_all: 2100 })).toBe(false);
        expect(declaresAllSession({})).toBe(false);
        expect(declaresAllSession(undefined)).toBe(false);
    });

    it("'all' is effective only on a symbol that declares it; every other session passes through", () => {
        expect(effectiveSession('all', { session_all: '2100-2000' })).toBe('all');
        const extendedOnly = { ticker: 'AAPL', session: '0930-1600', session_extended: '0400-2000' };
        expect(effectiveSession('all', extendedOnly)).toBe('extended');
        expect(effectiveSession('all', undefined)).toBe('extended');
        for (const si of [{ session_all: '2100-2000' }, {}, undefined]) {
            expect(effectiveSession('regular', si)).toBe('regular');
            expect(effectiveSession('extended', si)).toBe('extended');
            expect(effectiveSession(undefined, si)).toBeUndefined();
        }
    });
});

// ── one workspace cell over a real feed ──

const HOUR = 3_600_000;
const makeBars = (n: number): OHLCV[] =>
    Array.from({ length: n }, (_, i) => ({ time: 1_700_000_000_000 + i * HOUR, open: 100, high: 101, low: 99, close: 100.5, volume: 1 }));

/** Minimal renderer that records the settings sections and the `sessionZones` feature. */
class SessionRenderer implements IChartRenderer {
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
    readonly name = 'session-fake';
    readonly features: readonly string[] = ['sessionZones'];
    zones: SessionZonesUpdate | null | undefined;
    settingsSections: ReadonlyArray<{ title: string; rows: readonly unknown[]; id?: string }> = [];
    setSettingsVisibility(): void {}
    setSettingsSections(sections: ReadonlyArray<{ title: string; rows: readonly unknown[]; id?: string }>): void {
        this.settingsSections = sections;
    }
    mount(): void {}
    setTheme(): void {}
    resize(): void {}
    applyFeature(feature: string, value: unknown): void {
        if (feature === 'sessionZones') this.zones = value as SessionZonesUpdate | null;
    }
    readFeature(): unknown {
        return undefined;
    }
    destroy(): void {}
    setBars(): void {}
    updateBar(): void {}
    ensurePane(_p: Pane): void {}
    removePane(): void {}
    mountIndicator(model: IndicatorModel): IndicatorRenderHandle {
        return { id: model.id };
    }
    updateIndicator(_h: IndicatorRenderHandle, _p: ScenePatch): void {}
    removeIndicator(): void {}
    setIndicatorInputs(_h: IndicatorRenderHandle, _v: Record<string, InputValue>): void {}
    setIndicatorVisible(): void {}
    onInputChange(_cb: (e: InputChangeEvent) => void): Unsubscribe {
        return () => {};
    }
    onRemoveIndicator(_cb: (id: string) => void): Unsubscribe {
        return () => {};
    }
    onToggleIndicatorVisible(_cb: (id: string, visible: boolean) => void): Unsubscribe {
        return () => {};
    }
    onCrosshairMove(_cb: (e: CrosshairEvent) => void): Unsubscribe {
        return () => {};
    }
    onClick(_cb: (e: ClickEvent) => void): Unsubscribe {
        return () => {};
    }
    getVisibleRange(): VisibleRange | null {
        return null;
    }
    setVisibleRange(): void {}
    onViewportChange(_cb: (r: VisibleRange) => void): Unsubscribe {
        return () => {};
    }
    onPriceStyleChange(_cb: (style: PriceStyle) => void): Unsubscribe {
        return () => {};
    }
    setNativeData(): void {}
    setIndicatorStatus(): void {}
}

let lastRenderer: SessionRenderer | null = null;
class TrackedRenderer extends SessionRenderer {
    constructor() {
        super();
        lastRenderer = this;
    }
}

const EQUITY = { timezone: 'America/New_York', session: '0930-1600', session_extended: '0400-2000' };

/** ALLH declares the all-hours tape, PLAIN is the same market without it, BTCUSDT has no sessions. */
function makeFeed(): { feed: MultiProviderFeed; asked: Array<{ ticker: string; session: unknown }> } {
    const asked: Array<{ ticker: string; session: unknown }> = [];
    const provider = (tickers: string[], info: (ticker: string) => Record<string, unknown>): DataProvider => ({
        getBars: (ticker, _tf, range) => {
            asked.push({ ticker, session: range.session });
            return Promise.resolve(makeBars(range.limit ?? 10));
        },
        listSymbols: () => Promise.resolve(tickers.map((ticker) => ({ ticker }))),
        getSymbolInfo: (ticker: string) => Promise.resolve({ ticker, ...info(ticker) }),
    });
    const feed = new MultiProviderFeed(new BarStore());
    void feed.registerProvider('edgx', provider(['ALLH', 'PLAIN'], (t) => (t === 'ALLH' ? { ...EQUITY, session_all: '2100-2000' } : EQUITY)));
    void feed.registerProvider('binance', provider(['BTCUSDT'], () => ({ timezone: 'Etc/UTC', session: '24x7' })));
    return { feed, asked };
}

function makeDeps(feed: MultiProviderFeed, over: Partial<CellDeps> = {}): CellDeps {
    return {
        feed,
        engines: {},
        chartDefaults: { renderer: TrackedRenderer, drawings: false } as CellDeps['chartDefaults'],
        theme: DARK_THEME,
        live: false,
        volume: false,
        statusline: false,
        watermark: false,
        nativeBackend: 'canvas2d',
        dialogHost: document.body,
        timezone: () => 'Etc/UTC',
        setTimezone: () => {},
        context: () => ({}) as never,
        manifestSettled: () => true,
        activate: () => {},
        multiCell: () => false,
        isMaximized: () => false,
        toggleMaximize: () => {},
        cellDragTarget: () => null,
        previewDropTarget: () => {},
        dropCell: () => {},
        onMarketChanged: () => {},
        onPriceStyleChanged: () => {},
        onIndicatorsChanged: () => {},
        onStatusPrefsChanged: () => {},
        onStateDirty: () => {},
        toast: () => {},
        ...over,
    };
}

function makeCell(boot: Partial<CellBoot>, deps: CellDeps): ChartCell {
    const host = document.createElement('div');
    document.body.appendChild(host);
    return new ChartCell('c1', host, { timeframe: '60', priceStyle: 'candles', ...boot } as CellBoot, deps);
}

const settle = () => new Promise((r) => setTimeout(r, 30));

type SelectRow = { kind: string; id: string; options: readonly (readonly [string, unknown])[]; get: () => string; set: (v: string) => void };
type AnyRow = { kind: string; id: string };
const sessionSection = (renderer: SessionRenderer) => renderer.settingsSections.find((s) => s.id === 'trading-session');
const sessionRow = (renderer: SessionRenderer): SelectRow => sessionSection(renderer)!.rows.find((r) => (r as AnyRow).id === 'session') as SelectRow;
const rowIds = (renderer: SessionRenderer): string[] => sessionSection(renderer)!.rows.map((r) => (r as AnyRow).id);
const sessionsAsked = (asked: Array<{ ticker: string; session: unknown }>, ticker: string): unknown[] => [...new Set(asked.filter((a) => a.ticker === ticker).map((a) => a.session))];

describe('ChartCell — the all-hours choice', () => {
    it('is offered, with its Overnight color, on a symbol that declares session_all', async () => {
        const { feed } = makeFeed();
        const cell = makeCell({ symbol: 'edgx:ALLH' }, makeDeps(feed));
        const renderer = lastRenderer!;
        await settle();
        expect(cell.sessionAvailable).toBe(true);
        expect(cell.sessionAllAvailable).toBe(true);
        expect(sessionRow(renderer).options.map((o) => o[0])).toEqual(['regular', 'extended', 'all']);
        expect(rowIds(renderer)).toEqual(['session', 'premarket-color', 'postmarket-color', 'overnight-color']);
        cell.destroy();
    });

    it('is not offered on a symbol with sessions but no session_all — the settings are as before', async () => {
        const { feed } = makeFeed();
        const cell = makeCell({ symbol: 'edgx:PLAIN' }, makeDeps(feed));
        const renderer = lastRenderer!;
        await settle();
        expect(cell.sessionAvailable).toBe(true);
        expect(cell.sessionAllAvailable).toBe(false);
        expect(sessionRow(renderer).options.map((o) => o[0])).toEqual(['regular', 'extended']);
        expect(rowIds(renderer)).toEqual(['session', 'premarket-color', 'postmarket-color']);
        cell.destroy();
    });

    it("requests 'all', shows the overnight phase and keeps the choice in its saved state", async () => {
        const { feed, asked } = makeFeed();
        const onStateDirty = vi.fn();
        const cell = makeCell({ symbol: 'edgx:ALLH' }, makeDeps(feed, { onStateDirty }));
        const renderer = lastRenderer!;
        await settle();
        expect(sessionsAsked(asked, 'ALLH')).toEqual([undefined]);
        expect(renderer.zones).toEqual({ pre: [], post: [], extended: [] }); // the regular tape shades nothing

        sessionRow(renderer).set('all');
        await settle();
        expect(cell.session).toBe('all');
        expect(cell.shownSession).toBe('all');
        expect(cell.chart.market.session).toBe('all');
        expect(asked[asked.length - 1]).toEqual({ ticker: 'ALLH', session: 'all' });
        expect(sessionRow(renderer).get()).toBe('all');
        expect(renderer.zones?.overnight?.length).toBeGreaterThan(0);
        expect(renderer.zones?.pre.length).toBeGreaterThan(0);
        expect(onStateDirty).toHaveBeenCalled();
        expect(cell.dehydrate().session).toBe('all');
        cell.destroy();
    });

    it('a restored all-hours session loads that tape from the first request', async () => {
        const { feed, asked } = makeFeed();
        const cell = makeCell({ symbol: 'edgx:ALLH', session: 'all' }, makeDeps(feed));
        await settle();
        expect(sessionsAsked(asked, 'ALLH')).toEqual(['all']);
        expect(cell.shownSession).toBe('all');
        cell.destroy();
    });

    it("a stored 'all' on a symbol without session_all behaves as its extended session", async () => {
        const { feed: plainFeed, asked: plainAsked } = makeFeed();
        const all = makeCell({ symbol: 'edgx:PLAIN', session: 'all' }, makeDeps(plainFeed));
        const allRenderer = lastRenderer!;
        await settle();
        const { feed: extFeed, asked: extAsked } = makeFeed();
        const extended = makeCell({ symbol: 'edgx:PLAIN', session: 'extended' }, makeDeps(extFeed));
        const extRenderer = lastRenderer!;
        await settle();

        // The provider is asked for exactly what an extended chart asks — never 'all'.
        expect(sessionsAsked(plainAsked, 'PLAIN')).toEqual(['extended']);
        expect(plainAsked).toEqual(extAsked);
        expect(all.shownSession).toBe('extended');
        expect(sessionRow(allRenderer).get()).toBe('extended');
        expect(sessionRow(allRenderer).options.map((o) => o[0])).toEqual(['regular', 'extended']);
        expect(allRenderer.zones).toStrictEqual(extRenderer.zones); // the same shading, no overnight phase
        expect(allRenderer.zones?.pre.length).toBeGreaterThan(0);
        // The choice itself is kept: it is back in force on a symbol that declares the tape.
        expect(all.session).toBe('all');
        expect(all.dehydrate().session).toBe('all');
        all.setSymbol('edgx:ALLH');
        await settle();
        expect(all.shownSession).toBe('all');
        expect(plainAsked[plainAsked.length - 1]).toEqual({ ticker: 'ALLH', session: 'all' });
        all.destroy();
        extended.destroy();
    });

    it("a stored 'all' on a market without sessions asks what a stored 'extended' asks", async () => {
        const { feed, asked } = makeFeed();
        const cell = makeCell({ symbol: 'binance:BTCUSDT', session: 'all' }, makeDeps(feed));
        const renderer = lastRenderer!;
        await settle();
        expect(cell.sessionAvailable).toBe(false);
        expect(cell.sessionAllAvailable).toBe(false);
        expect(sessionSection(renderer)).toBeUndefined();
        expect(sessionsAsked(asked, 'BTCUSDT')).toEqual(['extended']);
        expect(renderer.zones).toBeNull();
        cell.destroy();
    });
});
