// A PLAYGROUND-ONLY data provider: two synthetic markets with trading sessions, so the
// pages can exercise what a 24x7 crypto venue never shows — the session toggle (regular,
// extended and all hours), the session shading and the market-status badge. Written
// against the public `DataProvider` port; nothing in src/ knows it exists.
//
// `ALLHOURS` trades like a stock that added an overnight session, in New York time:
//   regular   09:30–16:00
//   extended  04:00–20:00 (pre-market + regular + post-market)
//   all       21:00 the evening before → 20:00, Sunday evening to Friday evening
// `DAYHOURS` is the same market without the overnight session: it declares no
// `session_all`, so the chart offers it no third choice and never asks it for `all`.
// Bars are a pure function of their open time, so the three sessions agree wherever they
// overlap and a reload paints the same chart. No holidays.
//
// Try it: pick `synthetic:ALLHOURS` or `synthetic:DAYHOURS` in the symbol search (or
// `ws.active.setSymbol(...)`).
import type { DataProvider, SymbolDescriptor, ProviderInfo } from '../src/core/ports/DataProvider';
import type { BarRange, SymbolInfo } from '../src/core/ports/MarketDataFeed';
import type { OHLCV } from '../src/core/model/ohlcv';

/** The market with an overnight session, and the one without. */
const ALL_HOURS = 'ALLHOURS';
const DAY_HOURS = 'DAYHOURS';
const ZONE = 'America/New_York';
const MINUTE = 60_000;
const DAY = 86_400_000;

type Session = 'regular' | 'extended' | 'all';
/** The tape a request runs: a market without an overnight session answers `all` with its extended one. */
const sessionOf = (ticker: string, v: unknown): Session => (v === 'all' ? (ticker === ALL_HOURS ? 'all' : 'extended') : v === 'extended' ? 'extended' : 'regular');

const civil = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

/** The New York weekday (0 = Sunday), civil date and minute of the day at `ms`. */
function civilAt(ms: number): { weekday: number; year: number; month: number; day: number; minutes: number } {
    const parts = civil.formatToParts(ms);
    const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
    return {
        weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')),
        year: Number(get('year')),
        month: Number(get('month')),
        day: Number(get('day')),
        minutes: (Number(get('hour')) % 24) * 60 + Number(get('minute')),
    };
}

/** Is the market open at `ms` in `session`? Friday's tape ends at 20:00; Sunday's starts at 21:00. */
function isOpen(ms: number, session: Session): boolean {
    const { weekday, minutes } = civilAt(ms);
    const tradingDay = weekday >= 1 && weekday <= 5;
    if (session === 'regular') return tradingDay && minutes >= 570 && minutes < 960;
    if (session === 'extended') return tradingDay && minutes >= 240 && minutes < 1200;
    return (tradingDay && minutes < 1200) || (weekday <= 4 && minutes >= 1260);
}

/** The epoch of `minutes` into a New York civil day (its noon offset applies). A negative
 *  count reaches into the evening before — no DST change ever lands there. */
function civilEpoch(year: number, month: number, day: number, minutes: number): number {
    const naive = Date.UTC(year, month - 1, day);
    const noon = civilAt(naive + 720 * MINUTE);
    const offset = Date.UTC(noon.year, noon.month - 1, noon.day, 0, noon.minutes) - (naive + 720 * MINUTE);
    return naive + minutes * MINUTE - offset;
}

/** A smooth, deterministic price path — the same value for the same instant, forever. */
function priceAt(ms: number): number {
    const t = ms / MINUTE;
    return 200 + 18 * Math.sin(t / 2900) + 6 * Math.sin(t / 410) + 1.6 * Math.sin(t / 37) + 0.4 * Math.sin(t / 3.1);
}

function barAt(time: number, spanMs: number): OHLCV {
    const open = priceAt(time);
    const close = priceAt(time + spanMs);
    const mid = priceAt(time + spanMs / 2);
    const wick = 0.05 + 0.1 * Math.abs(Math.sin(time / 97_000));
    // Thin overnight, busiest in regular hours — so the phases read apart in the volume pane.
    const depth = isOpen(time, 'regular') ? 1 : isOpen(time, 'extended') ? 0.35 : 0.12;
    return {
        time,
        open,
        high: Math.max(open, close, mid) + wick,
        low: Math.min(open, close, mid) - wick,
        close,
        volume: Math.round(depth * (spanMs / MINUTE) * (600 + 400 * Math.abs(Math.sin(time / 1_300_000)))),
    };
}

/** Minutes per bar for an intraday timeframe (`'5'`, `'60'`), or null for daily and coarser. */
function intradayMinutes(timeframe: string): number | null {
    const n = Number(timeframe);
    return Number.isFinite(n) && n > 0 && n < 1440 ? n : null;
}

/** Every request the provider received, newest last — read by the playground's probes. */
export interface SessionRequest {
    via: 'getBars' | 'getCalendar';
    ticker: string;
    timeframe?: string;
    session: string | undefined;
}

export class SyntheticSessionProvider implements DataProvider {
    readonly requests: SessionRequest[] = [];

    info(): ProviderInfo {
        return { name: 'synthetic', displayName: 'Synthetic', requiresApiKey: false, supportedTimeframes: ['1', '5', '15', '30', '60', '240', 'D'], capabilities: { enumerate: true, stream: false, symbolInfo: true } };
    }

    listSymbols(): Promise<SymbolDescriptor[]> {
        return Promise.resolve([
            { ticker: ALL_HOURS, description: 'Synthetic market with regular, extended and all-hours sessions', type: 'stock' },
            { ticker: DAY_HOURS, description: 'Synthetic market with regular and extended sessions', type: 'stock' },
        ]);
    }

    getSymbolInfo(ticker: string): Promise<SymbolInfo> {
        return Promise.resolve({
            ticker,
            description: 'Synthetic session market',
            type: 'stock',
            timezone: ZONE,
            session: '0930-1600',
            session_extended: '0400-2000',
            ...(ticker === ALL_HOURS ? { session_all: '2100-2000' } : {}),
            mintick: 0.01,
            timeframes: { finest: '1' },
        });
    }

    getBars(ticker: string, timeframe: string, range: BarRange): Promise<OHLCV[]> {
        this.requests.push({ via: 'getBars', ticker, timeframe, session: range.session });
        const session = sessionOf(ticker, range.session);
        const limit = Math.min(range.limit ?? 500, 20_000);
        const to = Math.min(range.to ?? Date.now(), Date.now());
        const from = range.from ?? -Infinity;
        const minutes = intradayMinutes(timeframe);
        const out: OHLCV[] = [];
        if (minutes === null) {
            // Daily bars: one per trading day, stamped at its UTC midnight.
            for (let t = Math.floor(to / DAY) * DAY; out.length < limit && t >= from && t > to - 20_000 * DAY; t -= DAY) {
                const weekday = new Date(t).getUTCDay();
                if (weekday >= 1 && weekday <= 5) out.push(barAt(t, DAY));
            }
            return Promise.resolve(out.reverse());
        }
        const span = minutes * MINUTE;
        // A bar belongs to the session its OPEN falls in; closed time yields no bars.
        for (let t = Math.floor(to / span) * span, scanned = 0; out.length < limit && t >= from && scanned < 400_000; t -= span, scanned += 1) {
            if (isOpen(t, session)) out.push(barAt(t, span));
        }
        return Promise.resolve(out.reverse());
    }

    getCalendar(ticker: string, range: { from: number; to: number; session?: string }): Promise<ReadonlyArray<readonly [number, number]>> {
        this.requests.push({ via: 'getCalendar', ticker, session: range.session });
        const session = sessionOf(ticker, range.session);
        const [start, end] = session === 'regular' ? [570, 960] : session === 'extended' ? [240, 1200] : [1260 - 1440, 1200];
        const windows: Array<readonly [number, number]> = [];
        const seen = new Set<string>();
        for (let cursor = range.from - 2 * DAY; cursor < range.to + 2 * DAY; cursor += DAY / 2) {
            const day = civilAt(cursor);
            const key = `${day.year}-${day.month}-${day.day}`;
            if (seen.has(key) || day.weekday < 1 || day.weekday > 5) continue;
            seen.add(key);
            // A negative start is the evening before: the all-hours day opens at 21:00.
            const open = civilEpoch(day.year, day.month, day.day, start);
            const close = civilEpoch(day.year, day.month, day.day, end);
            if (close > range.from && open < range.to) windows.push([open, close]);
        }
        return Promise.resolve(windows.sort((a, b) => a[0] - b[0]));
    }
}
