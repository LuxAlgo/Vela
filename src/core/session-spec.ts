import type { SymbolInfo } from './ports/MarketDataFeed';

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

/** Parse an `HHMM-HHMM` vocabulary into civil-day minutes. Overnight windows
 *  (`start >= end` — a tape that wraps midnight) only make sense for the extended
 *  spelling on roll markets and for the all-hours spelling; callers opt in via
 *  `allowOvernight`. */
export function parseWindow(text: unknown, allowOvernight = false): DayWindow | null {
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
