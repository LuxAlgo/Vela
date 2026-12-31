import { zoneOffsetMs } from '../../format/dates';
import type { OHLCV } from '../../model/ohlcv';
import { effectiveSession } from '../../options';
import type { SymbolInfo } from '../../ports/MarketDataFeed';
import { parseWindow } from '../../session-spec';
import type { NativeIndicatorContext } from '../NativeIndicator';

const DAY = 86_400_000;
type Window = readonly [number, number];
export type SessionKey = (bar: OHLCV) => number;

/** Shift the civil clock by the selected opening time. A break inside a trading
 * day can split its calendar into several open windows without starting a new day. */
function declaredKey(info: SymbolInfo, session: string): SessionKey | undefined {
    const hours = session === 'all' ? info.session_all : session === 'extended' ? info.session_extended ?? '0000-2400' : info.session;
    const tape = parseWindow(hours, true);
    if (!tape) return undefined;
    const open = tape.start * 60_000;
    // A forming bar triggers a full recompute. Closed bars need only one Intl lookup
    // each, and a trimmed history must not be kept alive by the cache.
    const days = new WeakMap<OHLCV, number>();
    return (bar) => {
        const hit = days.get(bar);
        if (hit !== undefined) return hit;
        const time = bar.sourceTime ?? bar.time;
        const day = Math.floor((time + zoneOffsetMs(time, info.timezone ?? 'UTC') - open) / DAY);
        days.set(bar, day);
        return day;
    };
}

/** A provider may declare a session without publishing simple HHMM-HHMM hours.
 * In that case its resolved calendar supplies the actual boundaries. */
export class SessionKeys {
    private readonly session: string;
    private readonly declared?: SessionKey;
    private coverage?: { from: number; to: number };
    private windows: readonly Window[] = [];

    constructor(private readonly ctx: NativeIndicatorContext, info: SymbolInfo) {
        this.session = effectiveSession(ctx.session, info) ?? 'regular';
        this.declared = declaredKey(info, this.session);
    }

    forBars(bars: readonly OHLCV[], refresh: () => void): SessionKey | undefined {
        if (this.declared || !bars.length) return this.declared;
        const { data, symbol } = this.ctx;
        const resolved = data.resolve(symbol);
        const provider = resolved && data.providerInstance(resolved.provider);
        if (!resolved || !provider?.getCalendar) return undefined;
        const first = bars[0]!;
        const last = bars[bars.length - 1]!;
        const start = first.sourceTime ?? first.time;
        const end = last.sourceTime ?? last.time;
        if (!this.coverage || start < this.coverage.from || end >= this.coverage.to) {
            const range = { from: start - DAY, to: end + 2 * DAY, session: this.session };
            this.coverage = range;
            const requests: Promise<readonly Window[]>[] = [];
            // Providers can cap a calendar response. Overlap the requests so a
            // clipped, overnight window keeps the start from the earlier page.
            for (let from = range.from; from < range.to; from += 365 * DAY) {
                requests.push(provider.getCalendar(resolved.ticker, { from, to: Math.min(from + 366 * DAY, range.to), session: this.session }));
            }
            void Promise.all(requests).then((pages) => {
                if (this.coverage !== range) return;
                const windows: Window[] = [];
                for (const page of pages) {
                    for (const window of page) {
                        const prev = windows[windows.length - 1];
                        if (prev && prev[1] > window[0]) windows[windows.length - 1] = [prev[0], Math.max(prev[1], window[1])];
                        else windows.push(window);
                    }
                }
                this.windows = windows;
                refresh();
            }, () => { /* Keep UTC outside the last known calendar. */ });
        }
        if (!this.windows.length) return undefined;
        // A compute walks the sorted bars once, including any newly prepended history.
        let i = 0;
        return (bar) => {
            const time = bar.sourceTime ?? bar.time;
            while (i < this.windows.length && time >= this.windows[i]![1]) i++;
            const window = this.windows[i];
            return window && time >= window[0] ? window[0] : Math.floor(time / DAY) * DAY;
        };
    }
}
