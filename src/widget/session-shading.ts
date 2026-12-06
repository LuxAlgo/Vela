// Session-zone expansion + tracker behind the session chart shading (pre/post-market on
// day-split tapes, one extended-hours phase on overnight roll tapes, plus the overnight
// phase of an all-hours tape). The bands are
// computed LOCALLY from the symbol's declared session vocabulary (`syminfo.session`,
// e.g. `0930-1600`, optional `session_extended`, e.g. `0400-2000` or overnight
// `1700-1600`, optional `session_all`, e.g. `2100-2000`, all in the market's `timezone`)
// — the same timestamps the time axis already understands — so shading is
// synchronous: it paints the moment symbol info is known and follows any pan/zoom depth
// with zero network round trips. Holiday precision is deliberately NOT this feature's
// job: a non-trading day has no bars, so its (unshaded) hours collapse out of the bar
// axis anyway — the resolved calendar (`DataProvider.getCalendar`) stays the truth for
// consumers that genuinely need holidays (market-status badges, session profiles).
// Symbols with no session vocabulary (crypto `24x7`) report null — nothing shaded.
import type { DataControl } from '../core/DataControl';
import type { MarketSession } from '../core/options';
import type { VisibleRange } from '../core/ports/IChartRenderer';
import type { SymbolInfo } from '../core/ports/MarketDataFeed';
import type { CalendarWindow } from './market-status';
import { isVariableDurationTimeframe } from '../data/timeframe';
import { timeframeMs } from './timeframe';

/** The `sessionZones` feature payload: `[start, end)` epoch-ms bands per phase.
 *  Day-split tapes populate `pre`/`post`; overnight roll tapes (the extended window
 *  wraps midnight) have no same-day split and populate the single `extended` phase
 *  instead. `overnight` — the hours an all-hours tape trades outside the extended one —
 *  is present only in the all-hours view of a symbol that declares that tape. */
export interface SessionZonesUpdate {
    pre: CalendarWindow[];
    post: CalendarWindow[];
    extended: CalendarWindow[];
    overnight?: CalendarWindow[];
}

/** One `[start, end)` window as minutes into the market's civil day. */
interface DayWindow {
    start: number;
    end: number;
}

/** A symbol's session structure, as declared by its metadata — enough to expand
 *  session bands over any time range without asking the provider anything else. */
export interface SessionSpec {
    regular: DayWindow;
    /** With `overnight`, `end < start`: the tape wraps midnight (evening → next day). */
    extended: DayWindow;
    /** Roll markets (`1700-1600`): one continuous extended phase, no same-day pre/post
     *  split exists. */
    overnight: boolean;
    /** The all-hours tape (`session_all`), when declared on a day-split market beside a
     *  same-day extended window it contains; `end <= start` when it wraps midnight (the
     *  trading day starts the evening before). Absent otherwise — roll tapes included. */
    all?: DayWindow;
    timezone: string;
}

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** Parse an `HHMM-HHMM` vocabulary into civil-day minutes. Overnight windows
 *  (`start >= end` — a tape that wraps midnight) only make sense for the extended
 *  spelling on roll markets and for the all-hours spelling; callers opt in via
 *  `allowOvernight`. */
function parseWindow(text: unknown, allowOvernight = false): DayWindow | null {
    if (typeof text !== 'string') return null;
    const m = /^(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(text);
    if (!m) return null;
    const start = Number(m[1]) * 60 + Number(m[2]);
    const end = Number(m[3]) * 60 + Number(m[4]); // `2400` = end of day
    if (end > 1440 || start >= 1440) return null;
    if (start >= end && !allowOvernight) return null;
    return { start, end };
}

/**
 * The session structure on a symbol's metadata, or null when it has none (continuous
 * markets, missing metadata). Recognized keys: `session` (regular hours, required),
 * `session_extended` (the full tape's bounds — must contain the regular window to
 * mean anything), `timezone`. An OVERNIGHT extended spelling (`1700-1600` — roll
 * markets, the trading day runs evening-to-evening) marks the spec `overnight`:
 * one continuous extended phase instead of a pre/post split. Without an extended
 * vocabulary the full civil day bounds the bands; hours no bar ever occupies collapse
 * out of the bar axis. `session_all` (the tape with every session — `2100-2000`) is kept
 * only beside a declared same-day `session_extended` it contains: its hours outside that
 * window are the overnight phase of the all-hours view.
 */
export function parseSessionSpec(si: SymbolInfo | undefined): SessionSpec | null {
    const session = si?.['session'];
    if (typeof session !== 'string' || session === '' || session === '24x7') return null;
    const regular = parseWindow(session);
    if (!regular) return null;
    const tz = si?.['timezone'];
    const timezone = typeof tz === 'string' && tz !== '' ? tz : 'Etc/UTC';
    const ext = parseWindow(si?.['session_extended'], true);
    if (ext && ext.start >= ext.end) {
        // Overnight tape: valid when the evening opens after the regular close and the
        // same-day tail reaches at least that close — the regular window then sits
        // wholly inside the wrapped span.
        if (ext.start >= regular.end && ext.end >= regular.end) return { regular, extended: ext, overnight: true, timezone };
        return { regular, extended: { start: 0, end: 1440 }, overnight: false, timezone };
    }
    const declared = ext !== null && ext.start <= regular.start && ext.end >= regular.end;
    const extended = declared ? ext : { start: 0, end: 1440 };
    const all = declared ? parseWindow(si?.['session_all'], true) : null;
    // A wrapped span holds the extended window in its same-day tail; a same-day one must
    // bracket it. Anything else declares nothing beyond the extended tape.
    const contains = all !== null && all.end >= extended.end && (all.start >= all.end || all.start <= extended.start);
    return { regular, extended, overnight: false, ...(all && contains ? { all } : {}), timezone };
}

const dtfCache = new Map<string, Intl.DateTimeFormat | null>();

/** Cached civil-time formatter for `tz` (constructing one is the expensive part);
 *  null when the timezone name is bogus — no shading beats wrong shading. Pinned to en-US
 *  whatever the chart's locale: its parts are parsed and its weekday compared to `'Sun'`,
 *  `'Sat'` and `'Fri'`, never shown. */
function civilFormatter(tz: string): Intl.DateTimeFormat | null {
    const cached = dtfCache.get(tz);
    if (cached !== undefined) return cached;
    let dtf: Intl.DateTimeFormat | null = null;
    try {
        dtf = new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            hourCycle: 'h23',
            weekday: 'short',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        dtf = null;
    }
    dtfCache.set(tz, dtf);
    return dtf;
}

interface CivilParts {
    weekday: string;
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
}

function civilParts(dtf: Intl.DateTimeFormat, ms: number): CivilParts {
    const parts = dtf.formatToParts(ms);
    const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? '';
    return {
        weekday: get('weekday'),
        year: Number(get('year')),
        month: Number(get('month')),
        day: Number(get('day')),
        hour: Number(get('hour')) % 24,
        minute: Number(get('minute')),
    };
}

/** Sort + join touching/overlapping bands (the evening head and the next civil day's
 *  continuation meet at midnight) so an overnight session paints as one seamless wash. */
function mergeAbutting(bands: CalendarWindow[]): CalendarWindow[] {
    const sorted = [...bands].sort((a, b) => a[0] - b[0]);
    const out: Array<[number, number]> = [];
    for (const [s, e] of sorted) {
        if (e <= s) continue;
        const last = out[out.length - 1];
        if (last && s <= last[1]) last[1] = Math.max(last[1], e);
        else out.push([s, e]);
    }
    return out;
}

/**
 * Expand a session spec into concrete session bands over `[from, to]` in the market's
 * timezone. Day-split tapes emit pre/post per weekday; overnight roll tapes emit the
 * single `extended` phase — Sun–Thu evening heads (Friday has none), each trading day's
 * continuation up to the regular open, and the post-close tail — merged across midnight
 * into seamless bands. With `allHours` on a spec that carries an all-hours tape, the
 * hours of that tape outside the extended window join as `overnight`: Sun–Thu evening
 * heads when the tape wraps, each trading day's stretch up to the extended open, and any
 * tail past the extended close. Per civil day, one offset sample at NOON anchors the minute
 * marks: DST transitions land in the small hours, so the noon offset is the day's
 * prevailing one for every session edge. Iterating in 24 h steps and de-duplicating by
 * civil date absorbs the 23/25 h transition days.
 */
export function expandSessionZones(spec: SessionSpec, from: number, to: number, allHours = false): SessionZonesUpdate {
    const pre: CalendarWindow[] = [];
    const post: CalendarWindow[] = [];
    const extended: CalendarWindow[] = [];
    const all = allHours ? spec.all : undefined;
    const wraps = all !== undefined && all.start >= all.end;
    const overnight: CalendarWindow[] = [];
    const dtf = civilFormatter(spec.timezone);
    if (!dtf || !Number.isFinite(from) || !Number.isFinite(to)) return { pre, post, extended, ...(all ? { overnight } : {}) };
    const seen = new Set<number>();
    for (let cursor = from - DAY_MS; cursor < to + DAY_MS; cursor += DAY_MS) {
        const civil = civilParts(dtf, cursor);
        const key = civil.year * 10_000 + civil.month * 100 + civil.day;
        if (!Number.isFinite(key) || seen.has(key)) continue;
        seen.add(key);
        const sunday = civil.weekday === 'Sun';
        if (civil.weekday === 'Sat' || (sunday && !spec.overnight && !wraps)) continue;
        // Civil midnight spelled as UTC; the noon offset turns civil minutes into epochs.
        const naive = Date.UTC(civil.year, civil.month - 1, civil.day);
        const noonGuess = naive + 720 * MINUTE_MS;
        const atNoon = civilParts(dtf, noonGuess);
        const offset = Date.UTC(atNoon.year, atNoon.month - 1, atNoon.day, atNoon.hour, atNoon.minute) - noonGuess;
        const at = (minutes: number): number => naive + minutes * MINUTE_MS - offset;
        if (spec.overnight) {
            if (!sunday) {
                extended.push([at(0), at(spec.regular.start)]);
                if (spec.regular.end < spec.extended.end) extended.push([at(spec.regular.end), at(spec.extended.end)]);
            }
            if (civil.weekday !== 'Fri') extended.push([at(spec.extended.start), at(1440)]);
            continue;
        }
        if (all) {
            // The evening head belongs to the NEXT trading date: Sunday has one, Friday none.
            if (wraps && civil.weekday !== 'Fri') overnight.push([at(all.start), at(1440)]);
            if (!sunday) {
                const head = wraps ? 0 : all.start;
                if (head < spec.extended.start) overnight.push([at(head), at(spec.extended.start)]);
                if (spec.extended.end < all.end) overnight.push([at(spec.extended.end), at(all.end)]);
            }
        }
        if (sunday) continue;
        if (spec.extended.start < spec.regular.start) pre.push([at(spec.extended.start), at(spec.regular.start)]);
        if (spec.regular.end < spec.extended.end) post.push([at(spec.regular.end), at(spec.extended.end)]);
    }
    return { pre, post, extended: mergeAbutting(extended), ...(all ? { overnight: mergeAbutting(overnight) } : {}) };
}

/** Recompute coverage reaches this far beyond the visible span on each side, so
 *  ordinary panning keeps landing inside the last expansion. */
const COVER_PAD_MIN_MS = 2 * DAY_MS;

/**
 * Keeps ONE chart's session shading honest and INSTANT: `track` resolves the symbol's
 * session spec once (symbol metadata — memoized by providers), then every range update
 * is a synchronous local expansion. Reports:
 *  - `null` — no session structure at all (continuous market / no metadata);
 *  - empty bands — sessions exist but there are no pre/post bar slots to shade: the
 *    REGULAR tape is shown, or the timeframe is daily+ (each bar aggregates whole
 *    sessions, so a band would just tint full-day candles);
 *  - the expanded bands — the extended tape is shown, or the all-hours one: on a symbol
 *    that declares that tape it adds the overnight phase, on any other it is the
 *    extended tape and shades as such. The renderer clips them to the
 *    loaded bar slots, so nothing paints before history or ahead of the current bar.
 */
export class SessionShadingTracker {
    /** Invalidates the one async step (metadata resolution) — bumped by track()/stop(). */
    private epoch = 0;
    private spec: SessionSpec | null = null;
    private ready = false;
    private session: MarketSession = 'regular';
    /** Whether one bar is shorter than a civil day — only then do pre/post bars exist. */
    private intraday = false;
    private covered: VisibleRange | null = null;
    /** The newest range seen — viewport moves during metadata resolution (a load's fit
     *  animation) must not be lost, so the resolution always expands the LATEST range. */
    private lastRange: VisibleRange | null = null;

    constructor(private readonly onZones: (zones: SessionZonesUpdate | null) => void) {}

    /** (Re)bind to a chart's data surface + market and expand once metadata lands. */
    track(data: DataControl, symbol: string, opts: { session: MarketSession; timeframe: string; range: VisibleRange }): void {
        const my = ++this.epoch;
        this.ready = false;
        this.spec = null;
        this.covered = null;
        this.session = opts.session;
        const tfMs = timeframeMs(opts.timeframe);
        this.intraday = isVariableDurationTimeframe(opts.timeframe) || (Number.isFinite(tfMs) && tfMs < DAY_MS);
        this.lastRange = opts.range;
        void data
            .symbolInfo(symbol)
            .catch(() => undefined)
            .then((si) => {
                if (my !== this.epoch) return;
                this.ready = true;
                this.spec = parseSessionSpec(si);
                this.emit(this.lastRange ?? opts.range, true);
            });
    }

    /** Follow a pan/zoom synchronously: bands are epoch-anchored, so only a range that
     *  leaves the last expansion's coverage needs a recompute — no fetch, no debounce. */
    updateRange(range: VisibleRange): void {
        this.lastRange = range;
        if (!this.ready) return;
        this.emit(range, false);
    }

    stop(): void {
        this.epoch += 1;
        this.ready = false;
        this.spec = null;
        this.covered = null;
        this.lastRange = null;
    }

    private emit(range: VisibleRange, force: boolean): void {
        if (!this.spec) {
            if (force) this.onZones(null);
            return;
        }
        if (this.session === 'regular' || !this.intraday) {
            // No extended-hours bars on screen: the regular tape collapses those hours
            // out of the bar axis, and a daily+ bar aggregates its whole day — either way
            // a band would land on the wrong pixels. Keep the structure known, shade nothing.
            if (force) this.onZones({ pre: [], post: [], extended: [] });
            return;
        }
        const from = Math.min(range.from, range.to);
        const to = Math.max(range.from, range.to);
        if (!Number.isFinite(from) || !Number.isFinite(to)) return;
        if (!force && this.covered && from >= this.covered.from && to <= this.covered.to) return;
        const pad = Math.max(to - from, COVER_PAD_MIN_MS);
        const covered = { from: from - pad, to: to + pad };
        this.covered = covered;
        this.onZones(expandSessionZones(this.spec, covered.from, covered.to, this.session === 'all'));
    }
}
