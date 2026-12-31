// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';

// This jsdom build ships no `CSS` global; the style injector only needs `escape`.
(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };

import { ChartCell, type CellBoot, type CellDeps } from '../src/workspace/ChartCell';
import type {
    IChartRenderer,
    RendererCapabilities,
    IndicatorRenderHandle,
    VisibleRange,
    InputChangeEvent,
    ClickEvent,
    CrosshairEvent,
} from '../src/core/ports/IChartRenderer';
import type { MarketDataFeed } from '../src/core/ports/MarketDataFeed';
import type { OHLCV } from '../src/core/model/ohlcv';
import type { InputValue } from '../src/core/model/inputs';
import type { IndicatorModel, Pane, ScenePatch } from '../src/core/model';
import type { PriceStyle } from '../src/core/options';
import type { Unsubscribe } from '../src/core/util/types';
import { DARK_THEME } from '../src/core/theme';
import { MultiProviderFeed } from '../src/data/MultiProviderFeed';
import { BarStore } from '../src/data/BarStore';
import type { DataProvider } from '../src/core/ports/DataProvider';
import { decodeState, encodeState, type CellState } from '../src/state/document';

/**
 * The ChartCell persistence round-trip — the layer the unit suite never covered
 * (dehydrate reads LIVE handles, applyIndicatorLedger converges them): the
 * regression net for the native settings/visibility persistence work (#146,
 * #149). The chart runs for real (classic natives compute in-process); only the
 * renderer and the data feed are fakes, per the orchestrator tests' pattern.
 */

const FIVE_MIN = 300_000;
const makeBars = (n: number): OHLCV[] =>
    Array.from({ length: n }, (_, i) => ({
        time: 1_700_000_000_000 + i * FIVE_MIN,
        open: 100 + i,
        high: 101 + i,
        low: 99 + i,
        close: 100.5 + i,
        volume: 10 + i,
    }));

class MockDataFeed implements MarketDataFeed {
    load(): Promise<OHLCV[]> {
        return Promise.resolve(makeBars(60));
    }
    subscribe(): Unsubscribe {
        return () => {};
    }
}

/** Minimal renderer: records mounts/visibility, honors nothing visual. */
class FakeRenderer implements IChartRenderer {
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
    readonly name = 'fake';
    readonly features: readonly string[] = [];
    mount(): void {}
    setTheme(): void {}
    resize(): void {}
    style: string = 'candles';
    applyFeature(key: string, value: unknown): void {
        if (key === 'priceStyle' && typeof value === 'string') this.style = value;
    }
    readFeature(key: string): unknown {
        return key === 'priceStyle' ? this.style : undefined;
    }
    // The cosmetic-config seam: a document lands, the change is announced (the real
    // renderer's `applyConfig` ends the same way).
    private configCbs = new Set<() => void>();
    applyConfig(_config: unknown): void {
        for (const cb of this.configCbs) cb();
    }
    onConfigChanged(cb: () => void): Unsubscribe {
        this.configCbs.add(cb);
        return () => this.configCbs.delete(cb);
    }
    destroy(): void {}
    setBars(): void {}
    updateBar(): void {}
    ensurePane(_p: Pane): void {}
    removePane(): void {}
    mountedIds: string[] = [];
    mountIndicator(model: IndicatorModel): IndicatorRenderHandle {
        this.mountedIds.push(model.id);
        return { id: model.id };
    }
    updateIndicator(_h: IndicatorRenderHandle, _p: ScenePatch): void {}
    removeIndicator(): void {}
    setIndicatorInputs(_h: IndicatorRenderHandle, _v: Record<string, InputValue>): void {}
    rowVisibility = new Map<string, boolean>();
    setIndicatorVisible(h: IndicatorRenderHandle, v: boolean): void {
        this.rowVisibility.set(h.id, v);
    }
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
    nativePushes: Array<[string, unknown]> = [];
    setNativeData(type: string, data: unknown): void {
        this.nativePushes.push([type, data]);
    }
    setIndicatorStatus(): void {}
    /** The host settings tabs the cell pushes (the Status line tab among them). */
    settingsSections: ReadonlyArray<{ id?: string; rows: readonly unknown[] }> = [];
    setSettingsSections(sections: ReadonlyArray<{ id?: string; rows: readonly unknown[] }>): void {
        this.settingsSections = sections;
    }
}

/** The most recently constructed FakeRenderer (Vela instantiates the class). */
let lastRenderer: FakeRenderer | null = null;
class TrackedRenderer extends FakeRenderer {
    constructor() {
        super();
        lastRenderer = this;
    }
}

function makeDeps(over: Partial<CellDeps> = {}): CellDeps {
    return {
        feed: new MockDataFeed(),
        engines: {},
        chartDefaults: { renderer: TrackedRenderer, drawings: false } as CellDeps['chartDefaults'],
        theme: DARK_THEME,
        live: false,
        volume: true,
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

const SEED: CellBoot = {
    symbol: 'BINANCE:BTCUSDT',
    timeframe: '60',
    priceStyle: 'candles',
} as CellBoot;

function makeCell(seed: Partial<CellBoot> = {}, deps: Partial<CellDeps> = {}): ChartCell {
    const host = document.createElement('div');
    document.body.appendChild(host);
    return new ChartCell('c1', host, { ...SEED, ...seed } as CellBoot, makeDeps(deps));
}

const settle = () => new Promise((r) => setTimeout(r, 20));

const aroonOf = (cell: ChartCell) => cell.chart.indicators().find((h) => h.nativeType === 'aroon');
const volumeOf = (cell: ChartCell) => cell.chart.indicators().find((h) => h.nativeType === 'volume');

describe('ChartCell native persistence round-trip (#146/#149)', () => {
    it('a stored-input seed boots WITHOUT computing against unloaded bars (the #149 crash) and applies values + hidden', async () => {
        // Pre-#149 this threw inside the constructor: applyNativeLedgerEntry called
        // setInputs before start(), and ClassicIndicator.recompute read bars off a
        // null context — killing workspace boot.
        const cell = makeCell({
            indicators: { natives: [{ type: 'volume', hidden: true }, { type: 'aroon', inputs: { length: 50 } }], manifest: [] },
        } as Partial<CellBoot>);
        await settle();
        const aroon = aroonOf(cell)!;
        expect(aroon.inputValues().length).toBe(50);
        expect(aroon.visible).toBe(true);
        expect(volumeOf(cell)!.visible).toBe(false);
        cell.destroy();
    });

    it('dehydrate captures the live deltas and hidden flags; defaults collapse to bare types', async () => {
        const cell = makeCell({ indicators: { natives: ['volume', 'aroon'], manifest: [] } } as Partial<CellBoot>);
        await settle();
        aroonOf(cell)!.setInput('length', 50);
        volumeOf(cell)!.setVisible(false);
        const led = cell.dehydrate().indicators!;
        expect(led.natives).toEqual([{ type: 'volume', hidden: true }, { type: 'aroon', inputs: { length: 50 } }]);
        cell.destroy();
    });

    it('rehydrate converges a DRIFTED chart back to the document', async () => {
        const cell = makeCell({ indicators: { natives: ['volume', 'aroon'], manifest: [] } } as Partial<CellBoot>);
        await settle();
        const saved = {
            ...SEED,
            indicators: { natives: [{ type: 'volume', hidden: true }, { type: 'aroon', inputs: { length: 50 } }], manifest: [] },
        };
        // Drift the live chart away from the document…
        aroonOf(cell)!.setInput('length', 21);
        volumeOf(cell)!.setVisible(true);
        // …and the document wins on rehydrate.
        cell.rehydrate(saved as never);
        await settle();
        expect(aroonOf(cell)!.inputValues().length).toBe(50);
        expect(volumeOf(cell)!.visible).toBe(false);
        cell.destroy();
    });

    it('a LEGACY bare-string ledger resets to declaration defaults, visible, without duplicating', async () => {
        const cell = makeCell({
            indicators: { natives: [{ type: 'volume', hidden: true }, { type: 'aroon', inputs: { length: 50 } }], manifest: [] },
        } as Partial<CellBoot>);
        await settle();
        cell.rehydrate({ ...SEED, indicators: { natives: ['volume', 'aroon'], manifest: [] } } as never);
        await settle();
        const natives = cell.chart.indicators().filter((h) => h.nativeType !== undefined);
        expect(natives).toHaveLength(2);
        expect(aroonOf(cell)!.inputValues().length).toBe(14); // declaration default
        expect(volumeOf(cell)!.visible).toBe(true);
        cell.destroy();
    });

    it('a native RESTORED HIDDEN still mounts a dimmed legend row (the unhide affordance must exist)', async () => {
        // Before this, a hidden ledger entry re-added its native and hid it pre-start;
        // startNativeIndicator bails on hidden records, no model ever mounted, so the
        // legend had NO row — the indicator was invisible AND unreachable after reload.
        const cell = makeCell({
            indicators: { natives: [{ type: 'volume', hidden: true }, { type: 'aroon', inputs: { length: 50 }, hidden: true }], manifest: [] },
        } as Partial<CellBoot>);
        await settle();
        const renderer = lastRenderer!;
        const volume = volumeOf(cell)!;
        const aroon = aroonOf(cell)!;
        expect(renderer.mountedIds).toContain(volume.id); // row exists…
        expect(renderer.rowVisibility.get(volume.id)).toBe(false); // …marked hidden
        expect(renderer.mountedIds).toContain(aroon.id); // pane natives too
        expect(renderer.rowVisibility.get(aroon.id)).toBe(false);
        cell.destroy();
    });

    it('un-hiding a RESTORED-HIDDEN native STARTS it (never-started instances must not stay blank)', async () => {
        // The regression behind the volume/vpvr guards: an indicator restored hidden
        // never starts (startNativeIndicator bails on hidden records), so the show
        // path's resume() used to poke a context-less instance — a crash before the
        // guards, a permanently blank row with guards alone. The orchestrator now
        // STARTS a never-started instance on show; the layer push proves it ran.
        const cell = makeCell({
            indicators: { natives: [{ type: 'volume', hidden: true }], manifest: [] },
        } as Partial<CellBoot>);
        await settle();
        const renderer = lastRenderer!;
        renderer.nativePushes.length = 0;
        volumeOf(cell)!.setVisible(true);
        await settle();
        expect(volumeOf(cell)!.visible).toBe(true);
        expect(renderer.nativePushes.some(([type]) => type === 'volume')).toBe(true);
        cell.destroy();
    });

    it('a price style changed THROUGH the config (applyConfig / template import) reaches the workspace chrome', async () => {
        // The topbar style icon follows `onPriceStyleChanged`; before this the cell only
        // raised it from its own `setPriceStyle`, so a style landing via `applyConfig`
        // (a settings-dialog document, an imported template) left the icon stale.
        const onPriceStyleChanged = vi.fn();
        const cell = makeCell({}, { onPriceStyleChanged });
        await settle();
        const renderer = lastRenderer!;
        onPriceStyleChanged.mockClear();
        renderer.style = 'line';
        renderer.applyConfig({ series: { style: 'line' } });
        expect(cell.priceStyle).toBe('line');
        expect(onPriceStyleChanged).toHaveBeenCalledWith('c1');
        expect(cell.dehydrate().priceStyle).toBe('line');
        // An unrelated config edit (same style) raises nothing — no spurious re-projection.
        onPriceStyleChanged.mockClear();
        renderer.applyConfig({ grid: { vertLines: { visible: false } } });
        expect(onPriceStyleChanged).not.toHaveBeenCalled();
        cell.destroy();
    });

    it('the legend eye marks the cell state dirty (the save trigger for visibility)', async () => {
        const onStateDirty = vi.fn();
        const cell = makeCell({ indicators: { natives: ['aroon'], manifest: [] } } as Partial<CellBoot>, { onStateDirty });
        await settle();
        onStateDirty.mockClear();
        aroonOf(cell)!.setVisible(false);
        await settle();
        expect(onStateDirty).toHaveBeenCalled();
        cell.destroy();
    });
});

describe('per-indicator legend values', () => {
    it('saves an individual change and restores each native copy independently of its eye', async () => {
        const onStateDirty = vi.fn();
        const plain = { natives: ['volume', 'aroon', 'aroon'], manifest: [] };
        const cell = makeCell({ indicators: plain }, { onStateDirty });
        await settle();
        onStateDirty.mockClear();
        volumeOf(cell)!.setLegendValuesVisible(false);
        expect(onStateDirty).toHaveBeenCalled();
        const copies = cell.chart.indicators().filter((h) => h.nativeType === 'aroon');
        copies[1]!.setLegendValuesVisible(true);
        copies[1]!.setVisible(false);
        const state = cell.dehydrate();
        expect(state.indicators!.natives).toEqual([
            { type: 'volume', legendValuesVisible: false },
            'aroon',
            { type: 'aroon', hidden: true, legendValuesVisible: true },
        ]);
        cell.destroy();

        const next = makeCell(state);
        await settle();
        const handles = next.chart.indicators();
        expect(handles.map((h) => h.legendValuesVisible)).toEqual([false, null, true]);
        expect(handles.map((h) => h.visible)).toEqual([true, true, false]);
        next.rehydrate({ indicators: plain });
        expect(handles.map((h) => h.legendValuesVisible)).toEqual([null, null, null]);
        expect(next.dehydrate().indicators).toEqual(plain);
        next.destroy();
    });

    it('keeps duplicate scripts distinct while the manifest loads and on in-place restore', () => {
        let settled = false;
        const manifest = [{ name: 'Curve', legendValuesVisible: false }, { name: 'Curve', legendValuesVisible: true }];
        const cell = makeCell({ indicators: { natives: [], manifest } }, { manifestSettled: () => settled });
        expect(cell.dehydrate().indicators!.manifest).toEqual(manifest);
        settled = true;
        cell.setManifest([{ name: 'Curve', script: 'plot(close)', enabled: true }], false);
        expect(cell.chart.indicators().map((h) => h.legendValuesVisible)).toEqual([false, true]);
        expect(cell.dehydrate().indicators!.manifest).toEqual(manifest);
        cell.rehydrate({ indicators: { natives: [], manifest: [...manifest].reverse() } });
        expect(cell.chart.indicators().map((h) => h.legendValuesVisible)).toEqual([true, false]);
        cell.chart.indicators()[0]!.setLegendValuesVisible(null);
        expect(cell.dehydrate().indicators!.manifest).toEqual(['Curve', manifest[0]]);
        cell.destroy();
    });

    it('clears only the pending legend choice when the chart setting changes before the manifest arrives', () => {
        const manifest = [{ name: 'Curve', legendValuesVisible: false }, { name: 'Curve', hidden: true, legendValuesVisible: true }];
        const cell = makeCell({ indicators: { natives: [], manifest } }, { manifestSettled: () => false });
        cell.setIndicatorValuesVisible(false);
        expect(cell.dehydrate().indicators!.manifest).toEqual(['Curve', { name: 'Curve', hidden: true }]);
        cell.destroy();
    });

    it('keeps overrides when undo restores a removed native or script', () => {
        const cell = makeCell({ indicators: { natives: ['volume'], manifest: [] } });
        const volume = volumeOf(cell)!;
        volume.setLegendValuesVisible(false);
        volume.remove();
        cell.history.undo();
        expect(volumeOf(cell)!.legendValuesVisible).toBe(false);
        cell.addManifestInstance({ name: 'Curve', script: 'plot(close)', enabled: true });
        const script = cell.chart.indicators().find((h) => !h.nativeType)!;
        script.setLegendValuesVisible(true);
        script.remove();
        cell.history.undo();
        expect(cell.dehydrate().indicators!.manifest).toEqual([{ name: 'Curve', legendValuesVisible: true }]);
        cell.destroy();
    });
});

describe('ChartCell external indicators keep their id (ctx.addIndicator({ id }) + undo/redo)', () => {
    // No engine is registered in this harness: the script never runs, but the indicator is
    // still claimed, listed, and removable under its id — which is all these tests read.
    const scriptIds = (cell: ChartCell) => cell.chart.indicators().filter((h) => h.nativeType === undefined).map((h) => h.id);

    it('a host id is honored on the chart, and undo/redo re-add the indicator under the SAME id', async () => {
        const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
        const cell = makeCell({ indicators: { natives: [], manifest: [] } } as Partial<CellBoot>);
        await settle();
        cell.addExternalIndicator({ name: 'My RSI', script: 'plot(close)', id: 'plugin:rsi:42' });
        expect(scriptIds(cell)).toEqual(['plugin:rsi:42']);

        cell.history.undo();
        expect(scriptIds(cell)).toEqual([]);
        cell.history.redo();
        expect(scriptIds(cell)).toEqual(['plugin:rsi:42']); // not a freshly minted id
        quiet.mockRestore();
        cell.destroy();
    });

    it('without a host id the minted id is recorded too — a resurrection keeps it', async () => {
        const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
        const cell = makeCell({ indicators: { natives: [], manifest: [] } } as Partial<CellBoot>);
        await settle();
        cell.addExternalIndicator({ name: 'Minted', script: 'plot(close)' });
        const [minted] = scriptIds(cell);
        expect(minted).toBeTruthy();
        cell.history.undo();
        cell.history.redo();
        expect(scriptIds(cell)).toEqual([minted]);
        quiet.mockRestore();
        cell.destroy();
    });

    it('a host id already live on the cell is rejected: no ghost instance, no history entry, the live one untouched', async () => {
        const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const cell = makeCell({ indicators: { natives: [], manifest: [] } } as Partial<CellBoot>);
        await settle();
        cell.addExternalIndicator({ name: 'A', script: 'plot(close)', id: 'same' });
        const [live] = cell.chart.indicators().filter((h) => h.nativeType === undefined);
        cell.addExternalIndicator({ name: 'B', script: 'plot(open)', id: 'same' });

        expect(cell.instances).toHaveLength(1);
        expect(cell.onChartRows().filter((r) => !r.native)).toHaveLength(1); // no ghost picker row
        expect(cell.chart.indicators().filter((h) => h.nativeType === undefined)).toEqual([live]);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('failed to add'), expect.objectContaining({ message: expect.stringContaining('"same" is already live') }));
        // The rejected add recorded nothing: one undo removes the live one and leaves nothing to undo.
        cell.history.undo();
        expect(cell.history.canUndo).toBe(false);
        expect(cell.instances).toHaveLength(0);
        warn.mockRestore();
        quiet.mockRestore();
        cell.destroy();
    });
});

describe('ChartCell symbol metadata — the session verdict does not wait for the bars', () => {
    /** A feed whose bars are held open, so a switch stays mid-load for the whole test. */
    function gatedFeed(): { feed: MultiProviderFeed; releaseBars: () => void; infoCalls: () => number } {
        let release!: () => void;
        const gate = new Promise<void>((r) => (release = r));
        let infoCalls = 0;
        const provider: DataProvider = {
            getBars: async (ticker) => {
                if (ticker === 'ES1!') await gate; // the new market's history never lands
                return makeBars(60);
            },
            listSymbols: () => Promise.resolve([{ ticker: 'BTCUSDT' }, { ticker: 'ES1!' }]),
            getSymbolInfo: (ticker) => {
                infoCalls += 1;
                return Promise.resolve(ticker === 'ES1!' ? { ticker, session: '0930-1600', timezone: 'America/New_York' } : { ticker, session: '24x7' });
            },
        };
        const feed = new MultiProviderFeed(new BarStore());
        feed.registerProvider('lux', provider);
        return { feed, releaseBars: release, infoCalls: () => infoCalls };
    }

    it('flips the session toggle while the new market is still loading, and re-probes nothing', async () => {
        const { feed, releaseBars, infoCalls } = gatedFeed();
        const cell = makeCell({ symbol: 'LUX:BTCUSDT' }, { feed });
        await settle();
        expect(cell.sessionAvailable).toBe(false); // a 24x7 market has no RTH/ETH to offer
        const beforeSwitch = infoCalls();

        cell.setSymbol('LUX:ES1!');
        await settle();
        // The bars are STILL held — yet the chrome already knows this market has sessions.
        expect(cell.sessionAvailable).toBe(true);
        // …and the five probes a switch fans out shared one round trip.
        expect(infoCalls() - beforeSwitch).toBe(1);

        releaseBars();
        await settle();
        expect(cell.sessionAvailable).toBe(true); // the committed pass is idempotent
        expect(infoCalls() - beforeSwitch).toBe(1);
        cell.destroy();
    });

    it('drops a verdict that lands after the cell moved on', async () => {
        const { feed, releaseBars } = gatedFeed();
        const cell = makeCell({ symbol: 'LUX:BTCUSDT' }, { feed });
        await settle();

        cell.setSymbol('LUX:ES1!');
        cell.setSymbol('LUX:BTCUSDT'); // re-picked before the first verdict could land
        await settle();
        expect(cell.sessionAvailable).toBe(false);
        releaseBars();
        await settle();
        expect(cell.sessionAvailable).toBe(false);
        cell.destroy();
    });
});

describe('ChartCell volume on a symbol whose source has no volume', () => {
    /**
     * One provider: `MACRO` is stated to carry no volume, `BTCUSDT` states nothing about it.
     * By default the bars wait a macrotask, so the facts are known when the first candles
     * paint; `holdFacts` keeps the facts in flight until released, so the candles win.
     */
    function factsFeed(opts: { holdFacts?: boolean } = {}): { feed: MultiProviderFeed; releaseFacts: () => void } {
        let release: () => void = () => {};
        const gate = opts.holdFacts ? new Promise<void>((r) => (release = r)) : Promise.resolve();
        const provider: DataProvider = {
            getBars: async () => {
                if (!opts.holdFacts) await new Promise((r) => setTimeout(r, 0));
                return makeBars(60);
            },
            listSymbols: () => Promise.resolve([{ ticker: 'MACRO' }, { ticker: 'BTCUSDT' }]),
            getSymbolInfo: async (ticker) => {
                await gate;
                return ticker === 'MACRO' ? { ticker, volume: false } : { ticker };
            },
        };
        const feed = new MultiProviderFeed(new BarStore());
        void feed.registerProvider('lux', provider);
        return { feed, releaseFacts: () => release() };
    }

    it('a fresh cell neither adds nor saves a volume indicator there', async () => {
        const { feed } = factsFeed();
        const cell = makeCell({ symbol: 'LUX:MACRO' }, { feed });
        await cell.chart.ready();
        await settle();
        expect(volumeOf(cell)).toBeUndefined();
        expect(cell.dehydrate().indicators!.natives).toEqual([]);
        cell.destroy();
    });

    it('a fresh cell on a symbol that says nothing about volume still gets it', async () => {
        const { feed } = factsFeed();
        const cell = makeCell({ symbol: 'LUX:BTCUSDT' }, { feed });
        await cell.chart.ready();
        await settle();
        expect(volumeOf(cell)).toBeDefined();
        expect(cell.dehydrate().indicators!.natives).toEqual(['volume']);
        cell.destroy();
    });

    it('a saved volume indicator stays there', async () => {
        const { feed } = factsFeed();
        const cell = makeCell({ symbol: 'LUX:MACRO', indicators: { natives: ['volume'], manifest: [] } } as Partial<CellBoot>, { feed });
        await cell.chart.ready();
        await settle();
        expect(volumeOf(cell)).toBeDefined();
        expect(cell.dehydrate().indicators!.natives).toEqual(['volume']);
        cell.destroy();
    });

    it('a save while the facts are in flight keeps the owed volume, and the facts settle it', async () => {
        for (const [symbol, natives] of [['LUX:BTCUSDT', ['volume']], ['LUX:MACRO', []]] as const) {
            const { feed, releaseFacts } = factsFeed({ holdFacts: true });
            const cell = makeCell({ symbol }, { feed });
            await cell.chart.ready();
            await settle();
            // The first candles are in and the add waits on the facts: a save now must not
            // read back as the user removing the volume indicator.
            expect(volumeOf(cell)).toBeUndefined();
            expect(cell.dehydrate().indicators!.natives).toEqual(['volume']);

            releaseFacts();
            await settle();
            expect(cell.dehydrate().indicators!.natives).toEqual(natives);
            expect(volumeOf(cell) !== undefined).toBe(natives.length > 0);
            cell.destroy();
        }
    });
});

describe('ChartCell indicator picker library', () => {
    // Vela is now the name of whole charting products built on this library, so the
    // library's own indicators can't be filed under "Vela" in their picker.
    it('files the built-in indicators under "Built-in", never under the product name', async () => {
        const cell = makeCell();
        await settle();
        const natives = cell.libraryRows().filter((r) => r.native);
        expect(natives.length).toBeGreaterThan(0);
        expect(new Set(natives.map((r) => r.category))).toEqual(new Set(['Built-in']));
        cell.destroy();
    });
});

describe('ChartCell status line parts are saved with the chart', () => {
    type ToggleRow = { kind: string; id?: string; get?: () => boolean; set?: (v: boolean) => void };
    /** The Status line tab's switch for one part, as the settings dialog shows it. */
    const statusLineRow = (id: string): ToggleRow => {
        const tab = lastRenderer!.settingsSections.find((s) => s.id === 'status-line')!;
        return (tab.rows as ToggleRow[]).find((r) => r.kind === 'toggle' && r.id === id)!;
    };

    it('a part switched off in the Status line tab is saved and asks for a save', async () => {
        const onStateDirty = vi.fn();
        const cell = makeCell({}, { statusline: true, onStateDirty });
        await settle();
        onStateDirty.mockClear();
        statusLineRow('ohlc').set!(false);
        expect(onStateDirty).toHaveBeenCalled();
        expect(cell.dehydrate().statuslineParts).toEqual({ logo: true, name: true, market: true, ohlc: false, change: true });
        cell.destroy();
    });

    it('a chart reopened from a saved document shows the parts it was saved with', async () => {
        const cell = makeCell({ statuslineParts: { market: false, ohlc: false, change: false } }, { statusline: true });
        await settle();
        expect(statusLineRow('name').get!()).toBe(true);
        expect(statusLineRow('market').get!()).toBe(false);
        expect(statusLineRow('ohlc').get!()).toBe(false);
        expect(statusLineRow('change').get!()).toBe(false);
        expect(cell.dehydrate().statuslineParts).toEqual({ logo: true, name: true, market: false, ohlc: false, change: false });
        cell.destroy();
    });

    it('applying a saved document to an open chart brings its status line back to the saved parts', async () => {
        const cell = makeCell({}, { statusline: true });
        await settle();
        cell.rehydrate({ ...SEED, statuslineParts: { ohlc: false, change: false } });
        expect(statusLineRow('ohlc').get!()).toBe(false);
        expect(statusLineRow('change').get!()).toBe(false);
        expect(statusLineRow('market').get!()).toBe(true);
        cell.destroy();
    });
});

describe('ChartCell price scale around a shared-scale comparison survives a saved document', () => {
    /** A renderer with a price scale: the mode and the log switch are features, and the
     *  config document carries both (the real renderer's `priceScale` slice). */
    class ScaleRenderer extends TrackedRenderer {
        override readonly features: readonly string[] = ['scaleMode', 'logScale'];
        mode = 'price';
        log = false;
        override applyFeature(key: string, value: unknown): void {
            if (key === 'scaleMode') this.mode = String(value);
            else if (key === 'logScale') this.log = Boolean(value);
            else super.applyFeature(key, value);
        }
        override readFeature(key: string): unknown {
            if (key === 'scaleMode') return this.mode;
            if (key === 'logScale') return this.log;
            return super.readFeature(key);
        }
        getConfig(): unknown {
            return { priceScale: { mode: this.mode, log: this.log } };
        }
        override applyConfig(config: unknown): void {
            const scale = (config as { priceScale?: { mode?: string; log?: boolean } } | null)?.priceScale;
            if (typeof scale?.mode === 'string') this.mode = scale.mode;
            if (typeof scale?.log === 'boolean') this.log = scale.log;
            super.applyConfig(config);
        }
    }

    const scaleCell = (seed: Partial<CellBoot> = {}): ChartCell =>
        makeCell({ indicators: { natives: [], manifest: [] }, ...seed } as Partial<CellBoot>, {
            chartDefaults: { renderer: ScaleRenderer, drawings: false } as CellDeps['chartDefaults'],
        });
    const scaleOf = (cell: ChartCell) => ({ mode: cell.chart.renderer.get('scaleMode'), log: cell.chart.renderer.get('logScale') });
    const REGULAR = { mode: 'price', log: false };
    const PERCENT = { mode: 'percent', log: false };

    /** The cell's state as a storage adapter hands it back: through the document codec. */
    const saved = (cell: ChartCell): CellState => {
        const { id: _id, ...state } = decodeState(encodeState({ version: 1, layout: '1', charts: [{ id: 'c1', ...cell.dehydrate() }] }))!.charts[0]!;
        return state;
    };
    /** A page reload: the cell is torn down and a new one boots from its saved state. */
    const reload = async (cell: ChartCell): Promise<ChartCell> => {
        const state = saved(cell);
        cell.destroy();
        const next = scaleCell(state as Partial<CellBoot>);
        await settle();
        return next;
    };

    it('removing the last comparison after a reload returns the axis to the scale it had before', async () => {
        let cell = scaleCell();
        await settle();
        cell.addCompare('BINANCE:ETHUSDT');
        expect(scaleOf(cell)).toEqual(PERCENT);

        cell = await reload(cell);
        expect(cell.compareItems()).toHaveLength(1);
        expect(scaleOf(cell)).toEqual(PERCENT);
        cell.removeCompare(cell.compareItems()[0]!.id);
        expect(scaleOf(cell)).toEqual(REGULAR);
        cell.destroy();
    });

    it('returns to a logarithmic scale too', async () => {
        let cell = scaleCell();
        await settle();
        cell.chart.renderer.set('logScale', true);
        cell.addCompare('BINANCE:ETHUSDT');
        expect(scaleOf(cell)).toEqual(PERCENT);

        cell = await reload(cell);
        cell.removeCompare(cell.compareItems()[0]!.id);
        expect(scaleOf(cell)).toEqual({ mode: 'price', log: true });
        cell.destroy();
    });

    it('a saved document applied to an open chart carries the earlier scale as well', async () => {
        const cell = scaleCell();
        await settle();
        cell.addCompare('BINANCE:ETHUSDT');
        const state = saved(cell);

        cell.rehydrate(state);
        await settle();
        expect(scaleOf(cell)).toEqual(PERCENT);
        cell.removeCompare(cell.compareItems()[0]!.id);
        expect(scaleOf(cell)).toEqual(REGULAR);

        // …and onto a chart that holds no comparison yet (a saved workspace or tab switched in).
        cell.rehydrate(state);
        await settle();
        expect(cell.compareItems()).toHaveLength(1);
        expect(scaleOf(cell)).toEqual(PERCENT);
        cell.removeCompare(cell.compareItems()[0]!.id);
        expect(scaleOf(cell)).toEqual(REGULAR);
        cell.destroy();
    });

    it('a chart that was on Percent before the comparison stays on Percent, reload or not', async () => {
        let cell = scaleCell();
        await settle();
        cell.chart.renderer.set('scaleMode', 'percent');
        cell.addCompare('BINANCE:ETHUSDT');
        cell.removeCompare(cell.compareItems()[0]!.id);
        expect(scaleOf(cell)).toEqual(PERCENT);

        cell.addCompare('BINANCE:ETHUSDT');
        expect(cell.dehydrate().scaleBeforeCompare).toBeUndefined();
        cell = await reload(cell);
        cell.removeCompare(cell.compareItems()[0]!.id);
        expect(scaleOf(cell)).toEqual(PERCENT);
        cell.destroy();
    });

    it('with two shared comparisons the axis waits for the last one to leave', async () => {
        let cell = scaleCell();
        await settle();
        cell.addCompare('BINANCE:ETHUSDT');
        cell.addCompare('BINANCE:SOLUSDT');

        cell = await reload(cell);
        expect(cell.compareItems()).toHaveLength(2);
        cell.removeCompare(cell.compareItems()[0]!.id);
        expect(scaleOf(cell)).toEqual(PERCENT);
        cell.removeCompare(cell.compareItems()[0]!.id);
        expect(scaleOf(cell)).toEqual(REGULAR);
        cell.destroy();
    });

    it('moving the only shared comparison to its own price scale after a reload restores the axis', async () => {
        let cell = scaleCell();
        await settle();
        cell.addCompare('BINANCE:ETHUSDT');

        cell = await reload(cell);
        cell.chart.indicators().find((h) => h.nativeType === 'compare')!.setInputs({ scale: 'new-scale' });
        expect(scaleOf(cell)).toEqual(REGULAR);
        cell.destroy();
    });

    it('undo and redo of a removal made after a reload follow the comparison', async () => {
        let cell = scaleCell();
        await settle();
        cell.addCompare('BINANCE:ETHUSDT');

        cell = await reload(cell);
        cell.removeCompare(cell.compareItems()[0]!.id);
        expect(scaleOf(cell)).toEqual(REGULAR);
        cell.history.undo();
        expect(cell.compareItems()).toHaveLength(1);
        expect(scaleOf(cell)).toEqual(PERCENT);
        cell.history.redo();
        expect(cell.compareItems()).toHaveLength(0);
        expect(scaleOf(cell)).toEqual(REGULAR);
        cell.destroy();
    });

    it('the earlier scale is saved only while a comparison holds the axis on Percent', async () => {
        const cell = scaleCell();
        await settle();
        expect(cell.dehydrate().scaleBeforeCompare).toBeUndefined();
        cell.addCompare('BINANCE:ETHUSDT');
        expect(cell.dehydrate().scaleBeforeCompare).toEqual(REGULAR);
        cell.removeCompare(cell.compareItems()[0]!.id);
        expect(cell.dehydrate().scaleBeforeCompare).toBeUndefined();
        // A comparison on its own scale never touches the axis: nothing to return to.
        cell.addCompare('BINANCE:ETHUSDT', 'new-scale');
        expect(scaleOf(cell)).toEqual(REGULAR);
        expect(cell.dehydrate().scaleBeforeCompare).toBeUndefined();
        cell.destroy();
    });

    it('a document without the earlier scale, or naming one with no shared comparison, leaves the axis alone', async () => {
        // Saved before the earlier scale was written: nothing says the trader was not on Percent.
        let cell = scaleCell();
        await settle();
        cell.addCompare('BINANCE:ETHUSDT');
        const { scaleBeforeCompare: _dropped, ...legacy } = saved(cell);
        cell.destroy();
        cell = scaleCell(legacy as Partial<CellBoot>);
        await settle();
        cell.removeCompare(cell.compareItems()[0]!.id);
        expect(scaleOf(cell)).toEqual(PERCENT);
        cell.destroy();

        // A stray earlier scale on a chart with no shared comparison must not wait for a later one.
        cell = scaleCell({ scaleBeforeCompare: REGULAR, rendererConfig: { priceScale: PERCENT } } as Partial<CellBoot>);
        await settle();
        expect(cell.dehydrate().scaleBeforeCompare).toBeUndefined();
        cell.addCompare('BINANCE:ETHUSDT');
        cell.removeCompare(cell.compareItems()[0]!.id);
        expect(scaleOf(cell)).toEqual(PERCENT);
        cell.destroy();
    });

    it('applying a document replaces the earlier scale the open chart remembered', async () => {
        const cell = scaleCell();
        await settle();
        cell.addCompare('BINANCE:ETHUSDT');
        // The incoming chart is on Percent by the trader's own choice and compares nothing:
        // dropping the open chart's comparison must not pull it back to Regular.
        cell.rehydrate({ ...SEED, rendererConfig: { priceScale: PERCENT }, indicators: { natives: [], manifest: [] } });
        await settle();
        expect(cell.compareItems()).toHaveLength(0);
        expect(scaleOf(cell)).toEqual(PERCENT);
        expect(cell.dehydrate().scaleBeforeCompare).toBeUndefined();
        cell.destroy();
    });
});

/**
 * Where a native sits over or under the candles is part of a saved layout. The renderer keys it by the id the
 * native runs under, which every chart gives anew: in a document it is on the native's own ledger entry.
 */
describe('the stacking of natives across a reload', () => {
    let latest: StackingRenderer;
    class StackingRenderer extends FakeRenderer {
        series: Record<string, number> = {};
        constructor() {
            super();
            latest = this;
        }
        override mountIndicator(model: IndicatorModel): IndicatorRenderHandle {
            // As the real renderer does: behind everything, unless a key waits for that id.
            this.series[model.id] ??= Math.min(0, ...Object.values(this.series)) - 1;
            return super.mountIndicator(model);
        }
        getConfig(): unknown {
            return { stacking: { candles: 0, series: { ...this.series } } };
        }
        override applyConfig(config: unknown): void {
            Object.assign(this.series, (config as { stacking?: { series?: Record<string, number> } } | null)?.stacking?.series);
            super.applyConfig(config);
        }
    }
    const stackingCell = (seed: Partial<CellBoot> = {}): ChartCell =>
        makeCell({ indicators: { natives: [], manifest: [] }, ...seed } as Partial<CellBoot>, { chartDefaults: { renderer: StackingRenderer, drawings: false } as CellDeps['chartDefaults'] });
    const placeOf = (cell: ChartCell, type: string): number => latest.series[cell.chart.indicators().find((h) => h.nativeType === type)!.id]!;

    it('each native comes back where it was, whatever ids came and went before', async () => {
        const cell = stackingCell();
        await settle();
        const gone = cell.chart.addNativeIndicator('sma');
        cell.chart.addNativeIndicator('aroon');
        cell.chart.addNativeIndicator('rsi');
        await settle();
        gone.remove();
        const rsi = cell.chart.indicators().find((h) => h.nativeType === 'rsi')!;
        rsi.setLegendValuesVisible(false);
        cell.chart.renderer.applyConfig({ stacking: { series: { [rsi.id]: 5 } } });
        const before = { aroon: placeOf(cell, 'aroon'), rsi: placeOf(cell, 'rsi') };
        expect([before.aroon < 0, before.rsi]).toEqual([true, 5]);

        const state = cell.dehydrate();
        expect(Object.keys((state.rendererConfig as { stacking: { series: object } }).stacking.series)).toEqual([]);
        cell.destroy();
        const saved = encodeState({ version: 1, layout: '1', charts: [{ id: 'c1', ...state }] });
        const next = stackingCell(decodeState(saved)!.charts[0]!);
        await settle();
        expect({ aroon: placeOf(next, 'aroon'), rsi: placeOf(next, 'rsi') }).toEqual(before);
        expect(next.chart.indicators().find((h) => h.nativeType === 'rsi')!.legendValuesVisible).toBe(false);
        next.destroy();
    });

    it('a layout saved with places by id gives them to nobody: its natives take their default ones, behind the candles', async () => {
        const cell = stackingCell({
            rendererConfig: { stacking: { candles: 0, series: { 'native-1': 4, 'native-2': 7, 'ind-1': 3 } } },
            indicators: { natives: ['aroon', { type: 'rsi', inputs: { length: 21 } }], manifest: [] },
        } as Partial<CellBoot>);
        await settle();
        expect([placeOf(cell, 'aroon') < 0, placeOf(cell, 'rsi') < 0, latest.series['ind-1']]).toEqual([true, true, 3]);
        cell.destroy();
    });
});
