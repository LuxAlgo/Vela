// A replay that starts before the loaded history: it loads a screen of bars past the start so
// the chart opens with candles to read, and when the source serves nothing that old it starts
// a screen into what it does serve and says so — never on a lone candle at the oldest bar.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { Vela } from '../src/index';
import { WorkspaceReplay, type WorkspaceReplayHost } from '../src/workspace/WorkspaceReplay';
import type { IChartRenderer, RendererCapabilities, IndicatorRenderHandle, VisibleRange } from '../src/core/ports/IChartRenderer';
import type { MarketDataFeed, BarRange } from '../src/core/ports/MarketDataFeed';
import type { MarketConfig } from '../src/core/options';
import type { OHLCV } from '../src/core/model/ohlcv';
import type { IndicatorModel } from '../src/core/model/indicator';
import type { Unsubscribe } from '../src/core/util/types';
import type { VelaEventMap } from '../src/core/events/types';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const END = Date.UTC(2026, 9, 31); // the newest bar of every series opens here
const SPAN = 60 * DAY; // how far back each market's history goes, at most

const flush = async (): Promise<void> => {
    for (let i = 0; i < 8; i += 1) await new Promise((r) => setTimeout(r, 0));
};

const tfMs = (tf: string | undefined): number => (tf === '5' ? 5 * MIN : tf === 'D' ? DAY : HOUR);

/** Every bar of `tf` from `start` to {@link END}, close = its open time in minutes (identifiable). */
function series(tf: string | undefined, start = END - SPAN): OHLCV[] {
    const step = tfMs(tf);
    const out: OHLCV[] = [];
    for (let t = Math.ceil(start / step) * step; t <= END; t += step) {
        const v = t / MIN;
        out.push({ time: t, open: v, high: v + 1, low: v - 1, close: v, volume: 1 });
    }
    return out;
}

/**
 * Serves the newest `plan` bars of each timeframe and nothing older — the way a plan caps the
 * history a source lets a chart load. `starts` gives a symbol a later first bar (a younger
 * market). `fail` makes every ranged fetch throw.
 */
class PlanFeed implements MarketDataFeed {
    rangeCalls: BarRange[] = [];
    fail = false;
    constructor(
        private readonly plan = Infinity,
        private readonly starts: Record<string, number> = {},
    ) {}

    served(cfg: MarketConfig): OHLCV[] {
        let all = series(cfg.timeframe, this.starts[cfg.symbol ?? ''] ?? END - SPAN);
        if (cfg.symbol === 'WEEKDAYS') all = all.filter((b) => ![0, 6].includes(new Date(b.time).getUTCDay()));
        return Number.isFinite(this.plan) ? all.slice(-this.plan) : all;
    }
    async load(cfg: MarketConfig): Promise<OHLCV[]> {
        if (cfg.data?.length) return cfg.data;
        return this.served(cfg).slice(-(cfg.bars ?? 500));
    }
    async loadRange(cfg: MarketConfig, r: BarRange): Promise<OHLCV[]> {
        this.rangeCalls.push({ ...r });
        if (this.fail) throw new Error('network down');
        let out = this.served(cfg).filter((b) => (r.from == null || b.time >= r.from) && (r.to == null || b.time <= r.to));
        if (r.limit != null && out.length > r.limit) out = out.slice(-r.limit);
        return out;
    }
    subscribe(): Unsubscribe {
        return () => {};
    }
}

class Renderer implements IChartRenderer {
    readonly capabilities: RendererCapabilities = {
        panes: true, paneManagement: false, fills: 'primitive', bgcolor: 'primitive', hline: 'native',
        markers: true, barcolor: 'approximated', perPointColor: true, drawings: true, userDrawings: false, tables: true, inputsUI: true,
    };
    readonly name = 'fake';
    readonly features: readonly string[] = [];
    bars: OHLCV[] = [];
    /** What the view shows, as a count of the newest bars (null ≡ no view). */
    viewBars: number | null = null;
    applyFeature(): void {}
    readFeature(): unknown { return undefined; }
    mount(): void {}
    setTheme(): void {}
    resize(): void {}
    destroy(): void {}
    setBars(bars: OHLCV[]): void { this.bars = [...bars]; }
    updateBar(bar: OHLCV): void {
        const last = this.bars[this.bars.length - 1];
        if (last && last.time === bar.time) this.bars[this.bars.length - 1] = bar;
        else this.bars.push(bar);
    }
    setNativeData(): void {}
    ensurePane(): void {}
    removePane(): void {}
    mountIndicator(m: IndicatorModel): IndicatorRenderHandle { return { id: m.id }; }
    updateIndicator(): void {}
    removeIndicator(): void {}
    setIndicatorInputs(): void {}
    setIndicatorVisible(): void {}
    onInputChange(): Unsubscribe { return () => {}; }
    onRemoveIndicator(): Unsubscribe { return () => {}; }
    onCrosshairMove(): Unsubscribe { return () => {}; }
    onClick(): Unsubscribe { return () => {}; }
    getVisibleRange(): VisibleRange | null {
        if (this.viewBars == null || this.bars.length === 0) return null;
        return { from: this.bars[Math.max(0, this.bars.length - this.viewBars)]!.time, to: this.bars[this.bars.length - 1]!.time };
    }
    setVisibleRange(): void {}
    onViewportChange(): Unsubscribe { return () => {}; }
}

const charts: Vela[] = [];
function make(opts: { plan?: number; timeframe?: string; bars?: number; symbol?: string; starts?: Record<string, number>; data?: OHLCV[] } = {}) {
    const feed = new PlanFeed(opts.plan, opts.starts);
    const renderer = new Renderer();
    const chart = new Vela(
        {} as HTMLElement,
        { symbol: opts.symbol ?? 'AAA', timeframe: opts.timeframe ?? '60', bars: opts.bars ?? 500, live: true, volume: false, ...(opts.data ? { data: opts.data } : {}) },
        { renderer, dataFeed: feed },
    );
    charts.push(chart);
    const starts: Array<VelaEventMap['replay:start']> = [];
    chart.on('replay:start', (e) => starts.push(e));
    return { chart, feed, renderer, starts };
}

afterEach(() => {
    for (const c of charts.splice(0)) c.destroy();
    vi.restoreAllMocks();
});

describe('replay before the loaded history', () => {
    it('opens with a screen of past candles, not just the bar at the start time', async () => {
        const { chart, renderer, starts } = make();
        await chart.ready();
        const from = renderer.bars[0]!.time - 10 * HOUR; // ten bars older than the loaded history

        await chart.replay.start({ from });

        expect(chart.replay.state.cursorTime).toBe(from);
        expect(renderer.bars[renderer.bars.length - 1]!.time).toBe(from);
        expect(renderer.bars.length).toBe(301); // the start bar and 300 before it
        expect(starts).toEqual([{ cursorTime: from, remaining: 509 }]); // not clamped
    });

    it('a market closed on weekends still opens with at least a screen of past candles', async () => {
        const { chart, renderer, starts } = make({ symbol: 'WEEKDAYS', bars: 300 });
        await chart.ready();
        const from = renderer.bars[0]!.time - 5 * DAY;

        await chart.replay.start({ from });

        const cursor = renderer.bars[renderer.bars.length - 1]!.time;
        expect(cursor).toBeLessThanOrEqual(from);
        expect(cursor).toBeGreaterThan(from - 3 * DAY); // the last bar open at that time, over a weekend at worst
        expect(renderer.bars.length).toBeGreaterThanOrEqual(301);
        expect(starts[0]!.clamped).toBeUndefined();
    });

    it('sizes the past it loads to what the view shows', async () => {
        const { chart, renderer } = make();
        await chart.ready();
        renderer.viewBars = 450;
        const from = renderer.bars[0]!.time - 10 * HOUR;

        await chart.replay.start({ from });

        expect(renderer.bars.length).toBe(451);
    });

    it('a start older than every bar the source serves starts a screen in and says so', async () => {
        const { chart, feed, renderer, starts } = make({ timeframe: '5', plan: 1000 });
        await chart.ready();
        const served = feed.served(chart.market);
        const from = served[0]!.time - 30 * DAY;

        await chart.replay.start({ from });

        expect(renderer.bars.length).toBe(300); // not one lone candle
        expect(renderer.bars[0]!.time).toBe(served[0]!.time);
        expect(chart.replay.state).toMatchObject({ active: true, cursorTime: served[299]!.time, remaining: 700 });
        expect(starts).toEqual([{ cursorTime: served[299]!.time, remaining: 700, clamped: true, requestedFrom: from, oldest: served[0]!.time }]);
    });

    it('with less than two screens of history, the clamped start shows half of it', async () => {
        const { chart, feed, renderer, starts } = make({ timeframe: '5', plan: 120, bars: 100 });
        await chart.ready();
        const served = feed.served(chart.market);

        await chart.replay.start({ from: served[0]!.time - DAY });

        expect(renderer.bars.length).toBe(60);
        expect(chart.replay.state.remaining).toBe(60);
        expect(starts[0]).toMatchObject({ clamped: true, oldest: served[0]!.time });
    });

    it('a timeframe switch carries the replay to the finer bars with a screen of past candles', async () => {
        const { chart, renderer, starts } = make();
        await chart.ready();
        const hourOpen = renderer.bars[200]!.time;
        await chart.replay.start({ from: hourOpen });

        await chart.setMarket({ timeframe: '5' }); // the newest 500 5m bars stop ~2 days back
        await flush();

        const fiveMinBefore = hourOpen + HOUR - 5 * MIN; // the last 5m bar of the revealed hour
        expect(chart.replay.state).toMatchObject({ active: true, cursorTime: fiveMinBefore });
        expect(renderer.bars.length).toBeGreaterThanOrEqual(300);
        expect(renderer.bars[renderer.bars.length - 1]!.time).toBe(fiveMinBefore);
        expect(starts[starts.length - 1]).toEqual({ cursorTime: fiveMinBefore, remaining: expect.any(Number) });
    });

    it('a timeframe switch that cannot reach the replay time clamps and says so, never silently', async () => {
        const { chart, feed, renderer, starts } = make({ plan: 1000 });
        await chart.ready();
        const hourOpen = renderer.bars[0]!.time; // ~20 days back: 1000 5m bars reach ~3.5 days
        await chart.replay.start({ from: hourOpen + 10 * HOUR });
        const ends: string[] = [];
        chart.on('replay:end', (e) => ends.push(e.reason));

        await chart.setMarket({ timeframe: '5' });
        await flush();

        const served = feed.served(chart.market);
        expect(chart.replay.state).toMatchObject({ active: true, cursorTime: served[299]!.time });
        expect(renderer.bars.length).toBe(300);
        expect(starts[starts.length - 1]).toMatchObject({ clamped: true, requestedFrom: hourOpen + 11 * HOUR - 5 * MIN, oldest: served[0]!.time });
        expect(ends).toEqual([]);
    });

    it('a fetch error while loading older history still clamps instead of showing one candle', async () => {
        const { chart, feed, renderer, starts } = make({ timeframe: '5' });
        await chart.ready();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        feed.fail = true;
        const oldest = renderer.bars[0]!.time;

        await chart.replay.start({ from: oldest - DAY });

        expect(feed.rangeCalls.length).toBeGreaterThan(0);
        expect(renderer.bars.length).toBe(250); // half of the 500 held
        expect(starts[0]).toMatchObject({ clamped: true, oldest });
    });

    it('a source that cannot load older history clamps without asking it', async () => {
        const data = series('60').slice(-400);
        const { chart, feed, renderer, starts } = make({ data });
        await chart.ready();

        await chart.replay.start({ from: data[0]!.time - DAY });

        expect(feed.rangeCalls).toEqual([]);
        expect(renderer.bars.length).toBe(200);
        expect(starts[0]).toMatchObject({ clamped: true, oldest: data[0]!.time });
    });

    it('stepping and playing carry on from a clamped start, and stopping puts the depth and the bars back', async () => {
        const { chart, feed, renderer } = make({ timeframe: '5', plan: 1000 });
        await chart.ready();
        const served = feed.served(chart.market);
        await chart.replay.start({ from: served[0]!.time - DAY });
        expect(chart.market.bars).toBeGreaterThan(500); // borrowed for the replay

        expect(chart.replay.step()).toBe(true);
        expect(chart.replay.state.cursorTime).toBe(served[300]!.time);
        expect(renderer.bars.length).toBe(301);
        chart.replay.play(5);
        await new Promise((r) => setTimeout(r, 60));
        chart.replay.pause();
        expect(renderer.bars.length).toBeGreaterThan(303);
        expect(chart.replay.state.cursorTime).toBe(renderer.bars[renderer.bars.length - 1]!.time);

        chart.replay.stop();
        await flush();
        expect(chart.market.bars).toBe(500);
        expect(renderer.bars.length).toBe(500);
        expect(renderer.bars[499]!.time).toBe(END);
    });

    it('a start inside the loaded history still cuts at once, from memory', async () => {
        const { chart, feed, renderer, starts } = make();
        await chart.ready();
        const from = renderer.bars[3]!.time;

        await chart.replay.start({ from });

        expect(feed.rangeCalls).toEqual([]);
        expect(renderer.bars.length).toBe(4);
        expect(starts).toEqual([{ cursorTime: from, remaining: 496 }]);
    });

    it('keeps waiting through session and timeframe switches until the new history reaches the replay clock', async () => {
        const { chart, renderer } = make({ timeframe: '5', plan: 1000 });
        const ends: string[] = [];
        chart.on('replay:end', (e) => ends.push(e.reason));
        await chart.ready();
        const clock = END - 10 * DAY; // within the hourly history, older than all the 5m bars
        await chart.replay.start({ from: clock - 5 * MIN, beforeHistory: 'wait' });

        await chart.setMarket({ session: 'extended' });
        await flush();
        expect(chart.replay.state).toMatchObject({ active: true, cursorTime: null, remaining: 1000 });
        expect(renderer.bars).toHaveLength(0);

        await chart.setMarket({ timeframe: '60' });
        await flush();
        expect(chart.replay.state.cursorTime).toBe(clock - HOUR);
        expect(ends).toEqual([]);
    });

    it("'wait' shows no bars and reveals the oldest one on the first step", async () => {
        const { chart, feed, renderer, starts } = make({ timeframe: '5', plan: 1000 });
        await chart.ready();
        const served = feed.served(chart.market);
        const from = served[0]!.time - DAY;

        await chart.replay.start({ from, beforeHistory: 'wait' });

        expect(renderer.bars).toEqual([]);
        expect(chart.replay.state).toMatchObject({ active: true, cursorTime: null, remaining: 1000, nextTime: served[0]!.time });
        expect(chart.replay.bounds).toEqual({ first: served[0]!.time, last: END });
        expect(starts).toEqual([{ cursorTime: from, remaining: 1000, waiting: true, requestedFrom: from, oldest: served[0]!.time }]);

        const bars: OHLCV[] = [];
        chart.on('bar', (b) => bars.push(b));
        expect(chart.replay.stepUpdate()).toBe(true);
        expect(renderer.bars.map((b) => b.time)).toEqual([served[0]!.time]);
        expect(bars.map((b) => b.time)).toEqual([served[0]!.time]);
        expect(chart.replay.step()).toBe(true);
        expect(renderer.bars.length).toBe(2);

        chart.replay.stop();
        await flush();
        expect(renderer.bars.length).toBe(500);
    });
});

describe('workspace replay with a chart whose history starts later', () => {
    function workspace(cells: Array<{ id: string; chart: Vela }>): WorkspaceReplay {
        const host: WorkspaceReplayHost = { cells: () => cells, activeId: () => cells[0]!.id, onCells: () => () => {} };
        return new WorkspaceReplay(host);
    }

    it('the younger chart waits with no bars until the shared clock reaches its first one', async () => {
        const young = END - 10 * DAY; // NEW lists 10 days ago
        const a = make({ symbol: 'OLD', bars: 1000, starts: { NEW: young } });
        const b = make({ symbol: 'NEW', bars: 1000, starts: { NEW: young } });
        await Promise.all([a.chart.ready(), b.chart.ready()]);
        const replay = workspace([
            { id: 'a', chart: a.chart },
            { id: 'b', chart: b.chart },
        ]);
        const events: Array<VelaEventMap['replay:start']> = [];
        replay.on('replay:start', (e) => events.push(e));
        const from = young - 3 * HOUR; // the shared clock starts two hours before NEW's first bar opens

        await replay.start({ from, cell: 'a' });

        expect(a.renderer.bars[a.renderer.bars.length - 1]!.time).toBe(from);
        expect(b.renderer.bars).toEqual([]); // nothing from ahead of the clock
        expect(b.chart.replay.state).toMatchObject({ active: true, nextTime: young });
        expect(events).toEqual([{ cursorTime: from, remaining: expect.any(Number) }]);

        replay.step(); // clock → young - 1h
        replay.step(); // clock → young
        expect(b.renderer.bars).toEqual([]);
        replay.step(); // clock → young + 1h: NEW's first bar has closed
        expect(b.renderer.bars.map((x) => x.time)).toEqual([young]);
        expect(a.renderer.bars[a.renderer.bars.length - 1]!.time).toBe(young);
        replay.step();
        expect(b.renderer.bars.map((x) => x.time)).toEqual([young, young + HOUR]);
        replay.stop();
    });

    it.each(['a', 'b'])('switching to shorter history waits for the clock with %s as the reference', async (cell) => {
        const a = make();
        const b = make({ plan: 1000 });
        await Promise.all([a.chart.ready(), b.chart.ready()]);
        const replay = workspace([
            { id: 'a', chart: a.chart },
            { id: 'b', chart: b.chart },
        ]);
        const from = END - 10 * DAY;
        await replay.start({ from, cell });
        expect(b.chart.replay.state.cursorTime).toBe(from);

        await b.chart.setMarket({ timeframe: '5' });
        await flush();
        expect(b.chart.replay.state).toMatchObject({ active: true, cursorTime: null });
        expect(b.renderer.bars).toHaveLength(0);

        replay.step();
        let cursor: number | undefined;
        b.chart.on('replay:start', (e) => { cursor = e.cursorTime; });
        await b.chart.setMarket({ timeframe: '60' });
        await flush();
        expect(b.chart.replay.state.cursorTime).toBe(from + HOUR);
        expect(cursor).toBe(from + HOUR);
        replay.stop();
    });

    it('a start out of the reference chart\'s reach is reported as clamped by the workspace', async () => {
        const a = make({ symbol: 'OLD', timeframe: '5', plan: 1000 });
        const b = make({ symbol: 'OTHER', bars: 1000 });
        await Promise.all([a.chart.ready(), b.chart.ready()]);
        const replay = workspace([
            { id: 'a', chart: a.chart },
            { id: 'b', chart: b.chart },
        ]);
        const events: Array<VelaEventMap['replay:start']> = [];
        replay.on('replay:start', (e) => events.push(e));
        const served = a.feed.served(a.chart.market);
        const from = served[0]!.time - 5 * DAY;

        await replay.start({ from, cell: 'a' });

        const cursor = served[299]!.time;
        expect(a.chart.replay.state.cursorTime).toBe(cursor);
        expect(events).toEqual([{ cursorTime: cursor, remaining: 700, clamped: true, requestedFrom: from, oldest: served[0]!.time }]);
        // the other chart is cut at the clamped clock, not at the requested time
        const bLast = b.renderer.bars[b.renderer.bars.length - 1]!.time;
        expect(bLast + HOUR).toBeLessThanOrEqual(cursor + 5 * MIN);
        expect(bLast + 2 * HOUR).toBeGreaterThan(cursor + 5 * MIN);
        replay.stop();
    });
});
