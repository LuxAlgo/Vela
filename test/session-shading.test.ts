import { describe, expect, it } from 'vitest';
import { expandSessionZones, parseSessionSpec, SessionShadingTracker, type SessionZonesUpdate } from '../src/widget/session-shading';
import { bandEdgeSlot, clipHighlightRect } from '../src/renderers/native/backdrop/BackdropRenderer';
import { barTimeToLogical } from '../src/renderers/native/core/bar-time';
import { SceneGraph } from '../src/renderers/native/core/SceneGraph';
import { OVERNIGHT_SHADE, mergeConfig } from '../src/renderers/native/core/chartConfig';
import { NativeRenderer } from '../src/renderers/native/NativeRenderer';
import type { DataControl } from '../src/core/DataControl';
import type { SymbolInfo } from '../src/core/ports/MarketDataFeed';

const H = 3_600_000;
const DAY = 24 * H;

/** The US-equities shape as LuxProvider publishes it. */
const US_EQUITIES = {
    ticker: 'AAPL',
    session: '0930-1600',
    session_extended: '0400-2000',
    timezone: 'America/New_York',
};

/** An overnight roll market: the trading day ROLLS at the 17:00 evening open, so the
 *  extended tape wraps midnight. */
const OVERNIGHT_MARKET = {
    ticker: 'ROLL',
    session: '0830-1515',
    session_extended: '1700-1600',
    timezone: 'America/Chicago',
};

describe('parseSessionSpec', () => {
    it('reads the regular + extended vocabulary and the market timezone', () => {
        expect(parseSessionSpec(US_EQUITIES)).toEqual({
            regular: { start: 9 * 60 + 30, end: 16 * 60 },
            extended: { start: 4 * 60, end: 20 * 60 },
            overnight: false,
            timezone: 'America/New_York',
        });
    });

    it('reads an overnight extended vocabulary as a wrap-around roll tape', () => {
        expect(parseSessionSpec(OVERNIGHT_MARKET)).toEqual({
            regular: { start: 8 * 60 + 30, end: 15 * 60 + 15 },
            extended: { start: 17 * 60, end: 16 * 60 },
            overnight: true,
            timezone: 'America/Chicago',
        });
    });

    it('ignores an overnight extended window whose tail does not reach the regular close', () => {
        const spec = parseSessionSpec({ ...OVERNIGHT_MARKET, session_extended: '1700-1200' });
        expect(spec?.extended).toEqual({ start: 0, end: 1440 });
        expect(spec?.overnight).toBe(false);
    });

    it('reports no session structure for continuous markets and missing metadata', () => {
        expect(parseSessionSpec(undefined)).toBeNull();
        expect(parseSessionSpec({ ticker: 'BTC/USDT', session: '24x7' })).toBeNull();
        expect(parseSessionSpec({ ticker: 'X', session: '' })).toBeNull();
    });

    it('bounds the bands by the full civil day when no extended vocabulary is declared', () => {
        const spec = parseSessionSpec({ ticker: 'AAPL', session: '0930-1600', timezone: 'America/New_York' });
        expect(spec?.extended).toEqual({ start: 0, end: 1440 });
    });

    it('ignores an extended vocabulary that does not contain the regular window', () => {
        const spec = parseSessionSpec({ ...US_EQUITIES, session_extended: '1000-1200' });
        expect(spec?.extended).toEqual({ start: 0, end: 1440 });
    });

    it('rejects overnight windows — they do not describe a same-day pre/post split', () => {
        expect(parseSessionSpec({ ticker: 'GC', session: '1700-1600' })).toBeNull();
    });
});

describe('expandSessionZones', () => {
    const spec = parseSessionSpec(US_EQUITIES)!;

    it('emits one pre and one post band per weekday at the exact market-time edges', () => {
        // Mon 2024-03-04, EST (UTC-5): 04:00 ET = 09:00 UTC.
        const monday0400 = Date.UTC(2024, 2, 4, 9);
        const zones = expandSessionZones(spec, monday0400, monday0400 + 12 * H);
        expect(zones.pre).toContainEqual([monday0400, monday0400 + 5.5 * H]); // 04:00–09:30
        expect(zones.post).toContainEqual([monday0400 + 12 * H, monday0400 + 16 * H]); // 16:00–20:00
    });

    it('skips weekends', () => {
        // Sat 2024-03-09 00:00 UTC → Sun 2024-03-10 24:00 UTC covers no trading day
        // once the surrounding Friday/Monday bands are filtered out.
        const zones = expandSessionZones(spec, Date.UTC(2024, 2, 9), Date.UTC(2024, 2, 11));
        const saturday = Date.UTC(2024, 2, 9);
        const sunday = Date.UTC(2024, 2, 10);
        const insideWeekend = (b: readonly [number, number]): boolean => b[0] >= saturday && b[1] <= sunday + DAY;
        expect(zones.pre.some(insideWeekend)).toBe(false);
        expect(zones.post.some(insideWeekend)).toBe(false);
    });

    it('tracks the DST offset change across a transition week', () => {
        // Fri 2024-03-08 is EST (UTC-5), Mon 2024-03-11 is EDT (UTC-4).
        const friday = Date.UTC(2024, 2, 8, 12);
        const monday = Date.UTC(2024, 2, 11, 12);
        const zones = expandSessionZones(spec, friday - DAY, monday + DAY);
        expect(zones.pre).toContainEqual([Date.UTC(2024, 2, 8, 9), Date.UTC(2024, 2, 8, 14, 30)]);
        expect(zones.pre).toContainEqual([Date.UTC(2024, 2, 11, 8), Date.UTC(2024, 2, 11, 13, 30)]);
    });

    it('covers arbitrarily deep ranges without a lookback cutoff', () => {
        const to = Date.UTC(2024, 0, 5);
        const from = to - 1_100 * DAY; // ~3 years
        const zones = expandSessionZones(spec, from, to);
        expect(zones.pre.length).toBeGreaterThan(700);
        expect(zones.pre[0]![0]).toBeLessThan(from + 4 * DAY);
        expect(zones.pre[zones.pre.length - 1]![1]).toBeGreaterThan(to - 4 * DAY);
        for (let i = 1; i < zones.pre.length; i += 1) {
            expect(zones.pre[i]![0]).toBeGreaterThan(zones.pre[i - 1]![1]);
        }
    });

    it('emits nothing for a bogus timezone rather than misplacing bands', () => {
        const zones = expandSessionZones({ ...spec, timezone: 'Not/AZone' }, 0, 7 * DAY);
        expect(zones).toEqual({ pre: [], post: [], extended: [] });
    });
});

describe('expandSessionZones — overnight roll tapes', () => {
    const spec = parseSessionSpec(OVERNIGHT_MARKET)!;

    it('shades the whole overnight as ONE extended band, seamless across midnight', () => {
        // Mon 2024-03-04, CST (UTC-6). The Sunday 17:00 CT evening open runs unbroken
        // into Monday's 08:30 CT regular open: 23:00 UTC Sun 3rd → 14:30 UTC Mon 4th.
        const zones = expandSessionZones(spec, Date.UTC(2024, 2, 3, 12), Date.UTC(2024, 2, 5, 23));
        expect(zones.pre).toEqual([]);
        expect(zones.post).toEqual([]);
        expect(zones.extended).toContainEqual([Date.UTC(2024, 2, 3, 23), Date.UTC(2024, 2, 4, 14, 30)]);
        // Monday's own evening rolls into Tuesday the same way.
        expect(zones.extended).toContainEqual([Date.UTC(2024, 2, 4, 23), Date.UTC(2024, 2, 5, 14, 30)]);
    });

    it('shades the post-close tail up to the tape end (15:15–16:00 CT)', () => {
        const zones = expandSessionZones(spec, Date.UTC(2024, 2, 4), Date.UTC(2024, 2, 5));
        expect(zones.extended).toContainEqual([Date.UTC(2024, 2, 4, 21, 15), Date.UTC(2024, 2, 4, 22)]);
    });

    it('emits no Friday evening and nothing on Saturday', () => {
        // Fri 2024-03-01 closes at 16:00 CT (22:00 UTC); the next band is Sunday's
        // 17:00 CT evening open (23:00 UTC Mar 3). Nothing may land in between.
        const zones = expandSessionZones(spec, Date.UTC(2024, 1, 29), Date.UTC(2024, 2, 4));
        const gapFrom = Date.UTC(2024, 2, 1, 22);
        const gapTo = Date.UTC(2024, 2, 3, 23);
        expect(zones.extended.some(([s, e]) => s < gapTo && e > gapFrom)).toBe(false);
    });
});

describe('SessionShadingTracker', () => {
    it('expands the NEWEST range when the viewport moves while metadata resolves', async () => {
        let resolveSi!: (si: SymbolInfo) => void;
        const data = { symbolInfo: () => new Promise<SymbolInfo>((r) => { resolveSi = r; }) } as unknown as DataControl;
        const updates: Array<SessionZonesUpdate | null> = [];
        const tracker = new SessionShadingTracker((zones) => updates.push(zones));
        const monday = Date.UTC(2024, 2, 4);
        tracker.track(data, 'AAPL', { session: 'extended', timeframe: '60', range: { from: monday, to: monday + DAY } });
        // A load's fit animation settles the viewport two weeks earlier before metadata lands.
        tracker.updateRange({ from: monday - 14 * DAY, to: monday - 13 * DAY });
        resolveSi(US_EQUITIES);
        await new Promise((r) => setTimeout(r, 0));
        const zones = updates[updates.length - 1]!;
        expect(zones.pre.some(([start]) => start < monday - 13 * DAY)).toBe(true);
        tracker.stop();
    });

    it('shades nothing on daily and higher timeframes — the bars aggregate whole sessions', async () => {
        const data = { symbolInfo: () => Promise.resolve<SymbolInfo>(US_EQUITIES) } as unknown as DataControl;
        const monday = Date.UTC(2024, 2, 4);
        for (const timeframe of ['1440', 'D', 'W', '43200']) {
            const updates: Array<SessionZonesUpdate | null> = [];
            const tracker = new SessionShadingTracker((zones) => updates.push(zones));
            tracker.track(data, 'AAPL', { session: 'extended', timeframe, range: { from: monday, to: monday + 30 * DAY } });
            await new Promise((r) => setTimeout(r, 0));
            expect(updates[updates.length - 1]).toEqual({ pre: [], post: [], extended: [] });
            tracker.stop();
        }
    });

    it('keeps shading intraday extended-session timeframes', async () => {
        const data = { symbolInfo: () => Promise.resolve<SymbolInfo>(US_EQUITIES) } as unknown as DataControl;
        const monday = Date.UTC(2024, 2, 4);
        for (const timeframe of ['1', '60', '240']) {
            const updates: Array<SessionZonesUpdate | null> = [];
            const tracker = new SessionShadingTracker((zones) => updates.push(zones));
            tracker.track(data, 'AAPL', { session: 'extended', timeframe, range: { from: monday, to: monday + DAY } });
            await new Promise((r) => setTimeout(r, 0));
            const zones = updates[updates.length - 1]!;
            expect(zones.pre.length).toBeGreaterThan(0);
            tracker.stop();
        }
    });

    it('reports the single extended phase for overnight roll tapes', async () => {
        const data = { symbolInfo: () => Promise.resolve<SymbolInfo>(OVERNIGHT_MARKET) } as unknown as DataControl;
        const monday = Date.UTC(2024, 2, 4);
        const updates: Array<SessionZonesUpdate | null> = [];
        const tracker = new SessionShadingTracker((zones) => updates.push(zones));
        tracker.track(data, 'ROLL', { session: 'extended', timeframe: '15', range: { from: monday, to: monday + DAY } });
        await new Promise((r) => setTimeout(r, 0));
        const zones = updates[updates.length - 1]!;
        expect(zones.extended.length).toBeGreaterThan(0);
        expect(zones.pre).toEqual([]);
        expect(zones.post).toEqual([]);
        tracker.stop();
    });
});

/** A day-split market that also declares an all-hours tape: the trading day runs from
 *  21:00 the evening before to 20:00, with one closed hour (20:00–21:00) between days. */
const ALL_HOURS = { ...US_EQUITIES, session_all: '2100-2000' };

describe('parseSessionSpec — the all-hours tape', () => {
    it('keeps a wrapping session_all beside the same-day extended window it contains', () => {
        expect(parseSessionSpec(ALL_HOURS)).toEqual({
            regular: { start: 9 * 60 + 30, end: 16 * 60 },
            extended: { start: 4 * 60, end: 20 * 60 },
            overnight: false, // NOT a roll tape: the extended window stays a same-day split
            all: { start: 21 * 60, end: 20 * 60 },
            timezone: 'America/New_York',
        });
    });

    it('keeps a same-day session_all that brackets the extended window', () => {
        expect(parseSessionSpec({ ...US_EQUITIES, session_all: '0200-2200' })?.all).toEqual({ start: 120, end: 22 * 60 });
    });

    it('ignores a session_all that does not contain the extended window, or has none to contain', () => {
        expect(parseSessionSpec({ ...US_EQUITIES, session_all: '2100-1800' })?.all).toBeUndefined(); // tail ends before 20:00
        expect(parseSessionSpec({ ...US_EQUITIES, session_all: '0500-2000' })?.all).toBeUndefined(); // opens after 04:00
        expect(parseSessionSpec({ ...US_EQUITIES, session_all: 'always' })?.all).toBeUndefined();
        expect(parseSessionSpec({ ticker: 'AAPL', session: '0930-1600', session_all: '2100-2000', timezone: 'America/New_York' })?.all).toBeUndefined();
    });

    it('leaves an overnight roll tape exactly as it is', () => {
        expect(parseSessionSpec({ ...OVERNIGHT_MARKET, session_all: '1615-1600' })).toEqual(parseSessionSpec(OVERNIGHT_MARKET));
    });
});

describe('expandSessionZones — the all-hours view', () => {
    const spec = parseSessionSpec(ALL_HOURS)!;
    // The week of Mon 2026-12-07, EST (UTC-5): 21:00 ET = 02:00 UTC the next day.
    const from = Date.UTC(2026, 11, 6);
    const to = Date.UTC(2026, 11, 15);
    const overlaps = (bands: ReadonlyArray<readonly [number, number]>, a: number, b: number): boolean => bands.some(([s, e]) => s < b && e > a);

    it('shades three phases: overnight (21:00–04:00), pre (04:00–09:30), post (16:00–20:00)', () => {
        const zones = expandSessionZones(spec, from, to, true);
        // Sunday 21:00 ET runs unbroken across midnight into Monday's 04:00 ET extended open.
        expect(zones.overnight).toContainEqual([Date.UTC(2026, 11, 7, 2), Date.UTC(2026, 11, 7, 9)]);
        expect(zones.pre).toContainEqual([Date.UTC(2026, 11, 7, 9), Date.UTC(2026, 11, 7, 14, 30)]);
        expect(zones.post).toContainEqual([Date.UTC(2026, 11, 7, 21), Date.UTC(2026, 11, 8, 1)]);
        // Monday's own evening belongs to Tuesday's trading day.
        expect(zones.overnight).toContainEqual([Date.UTC(2026, 11, 8, 2), Date.UTC(2026, 11, 8, 9)]);
        expect(zones.extended).toEqual([]);
    });

    it('leaves the closed hour (20:00–21:00) unshaded', () => {
        const zones = expandSessionZones(spec, from, to, true);
        const closedFrom = Date.UTC(2026, 11, 8, 1); // Mon 20:00 ET
        const closedTo = Date.UTC(2026, 11, 8, 2); // Mon 21:00 ET
        for (const bands of [zones.pre, zones.post, zones.extended, zones.overnight!]) expect(overlaps(bands, closedFrom, closedTo)).toBe(false);
    });

    it('ends the week at Friday 20:00 and resumes on Sunday 21:00', () => {
        const zones = expandSessionZones(spec, from, to, true);
        // Thursday's evening still opens Friday's trading day…
        expect(zones.overnight).toContainEqual([Date.UTC(2026, 11, 11, 2), Date.UTC(2026, 11, 11, 9)]);
        // …but nothing lands between Fri 20:00 ET (Sat 01:00 UTC) and Sun 21:00 ET (Mon 02:00 UTC).
        const gapFrom = Date.UTC(2026, 11, 12, 1);
        const gapTo = Date.UTC(2026, 11, 14, 2);
        for (const bands of [zones.pre, zones.post, zones.overnight!]) expect(overlaps(bands, gapFrom, gapTo)).toBe(false);
        expect(zones.overnight).toContainEqual([gapTo, Date.UTC(2026, 11, 14, 9)]);
    });

    it('tracks the DST offset change across both transitions', () => {
        // Spring forward, Sun 2026-03-08: Friday is EST (UTC-5), Sunday evening is EDT (UTC-4).
        const spring = expandSessionZones(spec, Date.UTC(2026, 2, 5), Date.UTC(2026, 2, 10), true);
        expect(spring.overnight).toContainEqual([Date.UTC(2026, 2, 6, 2), Date.UTC(2026, 2, 6, 9)]);
        expect(spring.overnight).toContainEqual([Date.UTC(2026, 2, 9, 1), Date.UTC(2026, 2, 9, 8)]);
        // Fall back, Sun 2026-11-01: Friday is EDT, Sunday evening is EST.
        const fall = expandSessionZones(spec, Date.UTC(2026, 9, 29), Date.UTC(2026, 10, 3), true);
        expect(fall.overnight).toContainEqual([Date.UTC(2026, 9, 30, 1), Date.UTC(2026, 9, 30, 8)]);
        expect(fall.overnight).toContainEqual([Date.UTC(2026, 10, 2, 2), Date.UTC(2026, 10, 2, 9)]);
    });

    it('a same-day all-hours tape shades its stretches on both sides of the extended window', () => {
        const sameDay = parseSessionSpec({ ...US_EQUITIES, session_all: '0200-2200' })!;
        const zones = expandSessionZones(sameDay, from, to, true);
        expect(zones.overnight).toContainEqual([Date.UTC(2026, 11, 7, 7), Date.UTC(2026, 11, 7, 9)]); // 02:00–04:00 ET
        expect(zones.overnight).toContainEqual([Date.UTC(2026, 11, 8, 1), Date.UTC(2026, 11, 8, 3)]); // 20:00–22:00 ET
        // No evening head: nothing on Sunday.
        expect(overlaps(zones.overnight!, Date.UTC(2026, 11, 6, 5), Date.UTC(2026, 11, 7, 5))).toBe(false);
    });

    it('the extended view of the same symbol is exactly the view of one that declares no all-hours tape', () => {
        const plain = parseSessionSpec(US_EQUITIES)!;
        const zones = expandSessionZones(spec, from, to);
        expect(zones).toStrictEqual(expandSessionZones(plain, from, to));
        expect('overnight' in zones).toBe(false);
    });

    it('asking for all hours on a symbol that declares no such tape changes nothing', () => {
        for (const si of [US_EQUITIES, OVERNIGHT_MARKET, { ...OVERNIGHT_MARKET, session_all: '1615-1600' }]) {
            const plain = parseSessionSpec(si)!;
            const zones = expandSessionZones(plain, from, to, true);
            expect(zones).toStrictEqual(expandSessionZones(plain, from, to));
            expect('overnight' in zones).toBe(false);
        }
    });
});

describe('SessionShadingTracker — the all-hours view', () => {
    const monday = Date.UTC(2026, 11, 7);
    const track = async (si: SymbolInfo, session: 'regular' | 'extended' | 'all', timeframe = '15'): Promise<SessionZonesUpdate | null> => {
        const data = { symbolInfo: () => Promise.resolve<SymbolInfo>(si) } as unknown as DataControl;
        const updates: Array<SessionZonesUpdate | null> = [];
        const tracker = new SessionShadingTracker((zones) => updates.push(zones));
        tracker.track(data, si.ticker, { session, timeframe, range: { from: monday, to: monday + DAY } });
        await new Promise((r) => setTimeout(r, 0));
        tracker.stop();
        return updates[updates.length - 1]!;
    };

    it('reports the overnight phase beside pre and post', async () => {
        const zones = (await track(ALL_HOURS, 'all'))!;
        expect(zones.overnight).toContainEqual([Date.UTC(2026, 11, 7, 2), Date.UTC(2026, 11, 7, 9)]);
        expect(zones.pre.length).toBeGreaterThan(0);
        expect(zones.post.length).toBeGreaterThan(0);
    });

    it('the regular and extended views of that symbol stay as they were', async () => {
        expect(await track(ALL_HOURS, 'regular')).toStrictEqual({ pre: [], post: [], extended: [] });
        expect(await track(ALL_HOURS, 'extended')).toStrictEqual(await track(US_EQUITIES, 'extended'));
    });

    it('all hours on a symbol without that tape shades as its extended view does', async () => {
        expect(await track(US_EQUITIES, 'all')).toStrictEqual(await track(US_EQUITIES, 'extended'));
        expect(await track(OVERNIGHT_MARKET, 'all')).toStrictEqual(await track(OVERNIGHT_MARKET, 'extended'));
    });

    it('shades nothing on daily bars in the all-hours view either', async () => {
        expect(await track(ALL_HOURS, 'all', 'D')).toStrictEqual({ pre: [], post: [], extended: [] });
    });
});

describe('the overnight phase reaches the painted bands', () => {
    it('wears the overnight color, and a payload without the phase paints as before', () => {
        const scene = new SceneGraph();
        scene.sessionZones = { pre: [[10, 20]], post: [[30, 40]], extended: [] };
        const before = scene.sessionHighlightBands();
        expect(before).toHaveLength(2);
        scene.sessionZones = { pre: [[10, 20]], post: [[30, 40]], extended: [], overnight: [[0, 10]] };
        const bands = scene.sessionHighlightBands();
        expect(bands.slice(0, 2)).toEqual(before);
        expect(bands[2]).toEqual({ from: 0, to: 10, color: scene.style.sessions.overnightColor });
        expect(scene.style.sessions.overnightColor).not.toBe(scene.style.sessions.premarketColor);
        expect(scene.style.sessions.overnightColor).not.toBe(scene.style.sessions.postmarketColor);
    });

    it('the overnight color is a validated, persisted part of the session colors', () => {
        const base = new NativeRenderer().getConfig();
        expect(base.sessions.overnightColor).toBe(OVERNIGHT_SHADE);
        expect(mergeConfig(base, { sessions: { overnightColor: '#11223344' } }).sessions.overnightColor).toBe('#11223344');
        expect(mergeConfig(base, { sessions: { overnightColor: 42 } }).sessions.overnightColor).toBe(base.sessions.overnightColor);
        expect(mergeConfig(base, { sessions: { premarketColor: '#ff000022' } }).sessions.overnightColor).toBe(base.sessions.overnightColor);
    });
});

describe('session highlight history bounds', () => {
    it('clips shading before the first loaded bar and after the current bar', () => {
        expect(clipHighlightRect(-100, 80, 20, 200)).toEqual({ x: 20, width: 60 });
        expect(clipHighlightRect(150, 300, 20, 200)).toEqual({ x: 150, width: 50 });
        expect(clipHighlightRect(-100, 10, 20, 200)).toBeNull();
        expect(clipHighlightRect(210, 300, 20, 200)).toBeNull();
    });
});

describe('session band edges land BETWEEN candles, never through one', () => {
    // Five bars at a 15-unit pitch with a gap (a maintenance halt): 0, 15, 30 — halt — 105, 120.
    const times = [0, 15, 30, 105, 120];
    const edge = (ms: number): number => bandEdgeSlot(barTimeToLogical(ms, times, 15));

    it('an edge on an exact bar open sits at that bar slot start', () => {
        // A band starting at 15 owns bar 1 wholly: the edge is the 0/1 slot boundary.
        expect(edge(15)).toBe(0.5);
        // A band ENDING at 105 excludes bar 3: same boundary from the other side.
        expect(edge(105)).toBe(2.5);
    });

    it('an edge inside a bar gap resolves to the boundary after the last bar inside', () => {
        // A band ending at 60 (inside the halt, no bar there) still owns bar 2 wholly.
        expect(edge(60)).toBe(2.5);
    });

    it('an edge between bar opens owns the NEXT bar (bars belong by open time)', () => {
        // A band starting at 7 does not own bar 0 (opened at 0, before the band).
        expect(edge(7)).toBe(0.5);
    });
});
