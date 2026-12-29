/**
 * Clean-room tick generation for the native renderer's axes.
 *  - `priceTicks`: 1/2/5×10ⁿ "nice numbers" for the price axis.
 *  - `timeTicks`: a UTC-aligned ladder for the time axis (crypto/24-7 friendly;
 *    DST/session-aware ticks are a later refinement — see the plan's risk list).
 */
import type { CoordinateSystem } from '../core/CoordinateSystem';
import type { PctScale } from '../core/SceneGraph';
import { ENGLISH_FORMAT } from '../../../core/format/formatters';
import { tickDecimals } from '../../../core/format/numbers';
import type { FormatSurface, ResolvedFormatters, TimeTickUnit } from '../../../core/format/types';
import { displayZone, tzOffsetMs } from './tz';

export function priceTicks(min: number, max: number, target = 6): number[] {
    if (!(max > min) || !Number.isFinite(min) || !Number.isFinite(max)) return [];
    const raw = (max - min) / Math.max(1, target);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
    const decimals = Math.max(0, -Math.floor(Math.log10(step)) + 1);
    const start = Math.ceil(min / step) * step;
    if (!(step > 0) || start + step === start) return [];
    // Count the ticks up front and index them: accumulating `v += step` can stall
    // when the float spacing changes inside the range (e.g. across a power of two).
    const count = Math.floor((max - start) / step + 1e-6) + 1;
    if (!(count > 0) || count > 1000) return [];
    const out: number[] = [];
    for (let i = 0; i < count; i += 1) {
        out.push(Number((start + i * step).toFixed(decimals)));
    }
    return out;
}

/** The least distance between two labels of a price scale that follows rows, px. */
const ROW_LABEL_PX = 24;

/** Whether a logarithmic window is wide enough (about a decade) for ticks by decade. */
const spansDecades = (scale: { min: number; max: number; log?: boolean }): boolean => !!scale.log && Math.log10(scale.max) - Math.log10(scale.min) >= 1.1;

/**
 * Ticks on the edges of rows `step` tall in price, counted from zero: every edge, or one in
 * 2, 5, 10… where they are too close together to label. Null when no such tick would be of
 * use (a step that is no positive number, or taller than the window), so the caller keeps
 * its round numbers.
 */
export function rowTicks(scale: { min: number; max: number; log?: boolean }, heightPx: number, step: number): number[] | null {
    const min = Math.min(scale.min, scale.max);
    const max = Math.max(scale.min, scale.max);
    if (!(step > 0) || !Number.isFinite(step) || !(max > min) || !Number.isFinite(max - min) || !(heightPx > 0)) return null;
    // On a logarithmic scale rows are thinnest at the top of the window.
    const px = scale.log && min > 0 ? (heightPx * step) / (max * Math.log(max / min)) : (heightPx * step) / (max - min);
    let every = 0;
    for (let decade = 1; every === 0 && decade <= 1e12; decade *= 10) {
        every = [1, 2, 5].map((unit) => unit * decade).find((n) => n * px >= ROW_LABEL_PX) ?? 0;
    }
    if (every === 0) return null;
    const stride = every * step;
    const near = 1e-9 * (max / stride); // an edge the window ends on is in it, whatever the division leaves
    const first = Math.ceil(min / stride - near);
    const last = Math.floor(max / stride + near);
    if (!(last >= first)) return null;
    // Multiplied, never added up, and cleared of the digits the multiplication leaves.
    return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * stride).toPrecision(12)));
}

/** Decimals to show for a price, derived from the tick step magnitude. */
export function priceDecimals(min: number, max: number, target = 6): number {
    if (!(max > min)) return 2;
    const raw = (max - min) / Math.max(1, target);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
    return Math.max(0, Math.min(8, -Math.floor(Math.log10(step)) + 1));
}

/**
 * Nice ticks for a logarithmic axis. Over a wide range (≥ ~1 decade) it places
 * 1/2/5 per decade; over a narrow range (the common zoomed view) log ≈ linear,
 * so it falls back to dense linear nice-numbers — positioned via the log mapping.
 */
export function logPriceTicks(min: number, max: number, target = 6): number[] {
    if (min <= 0 || !(max > min) || !Number.isFinite(min) || !Number.isFinite(max)) return [];
    if (Math.log10(max) - Math.log10(min) < 1.1) return priceTicks(min, max, target);
    const out: number[] = [];
    const startExp = Math.floor(Math.log10(min));
    const endExp = Math.ceil(Math.log10(max));
    for (let e = startExp; e <= endExp; e += 1) {
        for (const m of [1, 2, 5]) {
            const v = m * Math.pow(10, e);
            if (v >= min && v <= max) out.push(v);
        }
    }
    return out;
}

/** Decimals to show for a single price value (for log axes where the step varies). */
export function valueDecimals(v: number): number {
    const a = Math.abs(v);
    if (a >= 100) return 0;
    if (a >= 1) return 2;
    if (a >= 0.01) return 4;
    return 6;
}

/**
 * Decimals for a price-axis label, by precedence:
 *  1. the exchange symbol's tick size (`mintick`) when known — the instrument's TRUE
 *     precision, so it doesn't drift with zoom;
 *  2. otherwise the zoom-derived "nice step" formula (the only source before symbol
 *     metadata loads, or for offline / non-exchange data).
 * A result of 0 is floored to 2 so a price never renders as a bare integer.
 */
export function axisDecimals(scale: { min: number; max: number }, heightPx: number, mintick?: number): number {
    const d = mintick != null && mintick > 0 ? tickDecimals(mintick) : priceDecimals(scale.min, scale.max, tickCount(heightPx));
    return d === 0 ? 2 : d;
}

/** Price-axis label density: ~one tick per 50px of pane height (like LwC). */
export function tickCount(paneHeightPx: number): number {
    return Math.max(2, Math.min(16, Math.round(paneHeightPx / 50)));
}

/** Price ticks for a pane: log ticks if logarithmic, else height-adaptive nice numbers. */
export function paneTicks(scale: { min: number; max: number; log?: boolean }, heightPx: number): number[] {
    return scale.log
        ? logPriceTicks(scale.min, scale.max, tickCount(heightPx))
        : priceTicks(scale.min, scale.max, tickCount(heightPx));
}

/** A price → percent-change vs baseline. */
function toPct(price: number, baseline: number): number {
    return (price / baseline - 1) * 100;
}

/** A price → value indexed to 100 at the baseline (`baseline` reads exactly 100). */
function toIndex(price: number, baseline: number): number {
    return (price / baseline) * 100;
}

// Every label below goes through the chart's formatters (`fmt`, from `chart.i18n.format`);
// without them, the built-in English formatting applies.

/** Format a percent change with a sign (`+2.34%` / `-1.20%`). */
export function formatPct(pct: number, fmt: ResolvedFormatters = ENGLISH_FORMAT, surface: FormatSurface = 'priceAxis'): string {
    return fmt.price(pct, { decimals: 2, mode: 'percent', surface });
}

/** Format an indexed-to-100 value (plain number, two decimals, e.g. `103.45`). */
export function formatIndex(idx: number, fmt: ResolvedFormatters = ENGLISH_FORMAT, surface: FormatSurface = 'priceAxis'): string {
    return fmt.price(idx, { decimals: 2, mode: 'indexed', surface });
}

/** Abbreviate a magnitude with a K/M/B suffix (e.g. `1.2M`) — for volume axes, where a
 *  raw `1234567.00` reads poorly. Small values keep up to two decimals, dropping trailing
 *  zeros; a bare `0` stays `0`. */
export function formatCompactValue(v: number, fmt: ResolvedFormatters = ENGLISH_FORMAT, surface: FormatSurface = 'priceAxis'): string {
    return fmt.compact(v, { decimals: 2, trimZeros: true, surface });
}

/**
 * Axis ticks for a pane as `{ price, label }` — the single source both the gridlines
 * (which need the pixel position from `price`) and the axis labels consume, so they
 * always agree. In percent / indexed mode (`pct` set) the ticks are nice ROUND percents
 * or index values mapped back to price; otherwise nice round prices. Linear only for
 * percent/indexed (the affine price↔percent map keeps the geometry identical to a linear
 * price axis). `format:'volume'` abbreviates the labels (K/M/B) — used for a volume-only pane.
 * `format:'none'` yields no ticks at all — an unscaled pane (content not value-mapped) draws
 * neither labels nor the gridlines that would ride them. `priceStep` puts absolute prices on
 * the edges of the rows a layer lays out ({@link rowTicks}) instead of round numbers.
 */
export function paneAxisTicks(
    scale: { min: number; max: number; log?: boolean },
    heightPx: number,
    pct?: PctScale,
    mintick?: number,
    format?: 'volume' | 'none',
    fmt: ResolvedFormatters = ENGLISH_FORMAT,
    priceStep?: number,
): Array<{ price: number; label: string }> {
    if (format === 'none') return [];
    if (pct) {
        const { baseline, indexed } = pct;
        const lo = Math.min(scale.min, scale.max);
        const hi = Math.max(scale.min, scale.max);
        if (indexed) {
            const iLo = toIndex(lo, baseline);
            const iHi = toIndex(hi, baseline);
            return priceTicks(iLo, iHi, tickCount(heightPx)).map((idx) => ({ price: (baseline * idx) / 100, label: formatIndex(idx, fmt) }));
        }
        const pLo = toPct(lo, baseline);
        const pHi = toPct(hi, baseline);
        return priceTicks(pLo, pHi, tickCount(heightPx)).map((p) => ({ price: baseline * (1 + p / 100), label: formatPct(p, fmt) }));
    }
    if (format === 'volume') {
        return paneTicks(scale, heightPx).map((price) => ({ price, label: formatCompactValue(price, fmt) }));
    }
    const rows = priceStep !== undefined && !spansDecades(scale) ? rowTicks(scale, heightPx, priceStep) : null;
    return (rows ?? paneTicks(scale, heightPx)).map((price) => ({ price, label: formatPriceLabel(scale, heightPx, price, mintick, fmt) }));
}

/** Format a single price for an axis chip in the pane's mode (percent / indexed vs absolute; a
 *  volume pane abbreviates with K/M/B; an unscaled pane yields '' — callers skip the chip). */
export function formatAxisValue(
    scale: { min: number; max: number; log?: boolean },
    heightPx: number,
    value: number,
    pct?: PctScale,
    mintick?: number,
    format?: 'volume' | 'none',
    fmt: ResolvedFormatters = ENGLISH_FORMAT,
    surface: FormatSurface = 'priceAxis',
): string {
    if (format === 'none') return '';
    if (pct) return pct.indexed ? formatIndex(toIndex(value, pct.baseline), fmt, surface) : formatPct(toPct(value, pct.baseline), fmt, surface);
    if (format === 'volume') return formatCompactValue(value, fmt, surface);
    return formatPriceLabel(scale, heightPx, value, mintick, fmt, surface);
}

/**
 * Format a price for an axis/chip. Decimals come from {@link axisDecimals} (exchange
 * tick size when known, else the zoom-derived formula, floored at 2), EXCEPT on wide
 * (multi-decade) log scales which use per-value decimals so tiny + huge prices both
 * read well. Shared by the price axis, the current-price line, and the crosshair so
 * they always agree.
 */
export function formatPriceLabel(
    scale: { min: number; max: number; log?: boolean },
    heightPx: number,
    value: number,
    mintick?: number,
    fmt: ResolvedFormatters = ENGLISH_FORMAT,
    surface: FormatSurface = 'priceAxis',
): string {
    const wideLog = spansDecades(scale);
    const valueD = wideLog ? valueDecimals(value) : 0;
    const decimals = wideLog ? (valueD === 0 ? 2 : valueD) : axisDecimals(scale, heightPx, mintick);
    return fmt.price(value, { decimals, mintick, mode: 'price', surface });
}

export interface TimeTick {
    time: number;
    label: string;
    major: boolean;
    /** A date representing a compressed gap. Give the other axis labels first choice of space. */
    gapDate?: boolean;
}

interface TimeTickCandidate {
    time: number;
    unit: TimeTickUnit;
    major: boolean;
}

const DEFAULT_TIME_TICK_TARGET = 8;
const TIME_LABEL_EDGE_INSET = 20;
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;

const STEP_LADDER = [
    SEC, 5 * SEC, 15 * SEC, 30 * SEC,
    MIN, 5 * MIN, 15 * MIN, 30 * MIN,
    HOUR, 2 * HOUR, 4 * HOUR, 6 * HOUR, 12 * HOUR,
    DAY, 2 * DAY, WEEK, MONTH, 3 * MONTH, YEAR,
];

/**
 * The crosshair's time-axis chip: `Sun 30 Aug '26 19:00`. Always the full calendar date
 * (weekday, day, month, two-digit year) so the stamp is unambiguous however far the view
 * is scrolled; the wall-clock time is appended only when bars are intraday — on a daily
 * or coarser bar the hh:mm would just echo the bar's open and add noise. A daily or coarser
 * bar reads its UTC date in every zone (see {@link displayZone}).
 */
export function formatTimeStamp(
    ms: number,
    timeZone: string,
    barIntervalMs: number,
    fmt: ResolvedFormatters = ENGLISH_FORMAT,
    surface: FormatSurface = 'crosshair',
    withSeconds?: boolean,
): string {
    const showSeconds = withSeconds ?? (barIntervalMs > 0 && barIntervalMs < MIN);
    return fmt.timeStamp(ms, { timeZone: displayZone(timeZone, barIntervalMs), withTime: barIntervalMs < DAY, withSeconds: showSeconds, surface });
}

function pickStep(targetMs: number): number {
    for (const step of STEP_LADDER) if (step >= targetMs) return step;
    return STEP_LADDER[STEP_LADDER.length - 1]!;
}

export function isTimeLabelWithinAxis(x: number, width: number): boolean {
    return x >= TIME_LABEL_EDGE_INSET && x <= width - TIME_LABEL_EDGE_INSET;
}

/** Shared time-tick selection for vertical gridlines and axis labels. */
export function viewportTimeTicks(
    coords: CoordinateSystem,
    timeZone: string,
    target = DEFAULT_TIME_TICK_TARGET,
    fmt = ENGLISH_FORMAT,
): TimeTick[] {
    const range = coords.visibleTimeRange();
    const { from, to } = range;
    // The zone formatter reads whole seconds. Sample at the same precision to keep midnight exact.
    const midpoint = Math.floor((from + to) / (2 * SEC)) * SEC;
    const offset = tzOffsetMs(midpoint, displayZone(timeZone, coords.barInterval));
    const firstBar = coords.logicalToTime(0);
    const inGap = (time: number) => coords.isInCompressedGap(time);
    const ticks = timeTickCandidates(from, to, target, offset, firstBar, inGap);
    const format = (tick: TimeTickCandidate) => formatTimeTick(tick, offset, fmt);
    if (coords.barInterval <= 0 || coords.barInterval >= DAY) return ticks.map(format);

    const gridTicks = target === DEFAULT_TIME_TICK_TARGET
        ? ticks
        : timeTickCandidates(from, to, DEFAULT_TIME_TICK_TARGET, offset, firstBar, inGap);
    const ordinaryDate = (tick: TimeTickCandidate) => tick.unit === 'day' && new Date(tick.time + offset).getUTCDate() !== 1;
    const replacements = coalescedGapDates(coords, gridTicks, ordinaryDate, offset, range);
    if (replacements.size === 0) return ticks.map(format);

    // The grid and axis share the replacement in affected gaps. Each keeps its own
    // tick density everywhere else, including gaps with no repeated dates.
    const selected = ticks.filter((tick) => !ordinaryDate(tick) || !inGap(tick.time) ||
        !replacements.has(Math.floor(coords.timeToLogical(tick.time)))).map(format);
    for (const date of replacements.values()) {
        if (selected.some((tick) => tick.time === date.time)) continue;
        const axisDate = ticks.find((tick) => tick.time === date.time);
        const tick = format(axisDate ?? date);
        if (!axisDate || inGap(date.time)) tick.gapDate = true;
        selected.push(tick);
    }
    return selected.sort((a, b) => a.time - b.time);
}

function coalescedGapDates(
    coords: CoordinateSystem,
    gridTicks: readonly TimeTickCandidate[],
    ordinaryDate: (tick: TimeTickCandidate) => boolean,
    offsetMs: number,
    range: { from: number; to: number },
): Map<number, TimeTickCandidate> {
    const datesByGap = new Map<number, TimeTickCandidate[]>();
    for (const tick of gridTicks) {
        if (tick.unit !== 'day' && tick.unit !== 'month' && tick.unit !== 'year') continue;
        if (!coords.isInCompressedGap(tick.time)) continue;
        const slot = Math.floor(coords.timeToLogical(tick.time));
        const dates = datesByGap.get(slot);
        if (dates) dates.push(tick);
        else datesByGap.set(slot, [tick]);
    }

    const replacements = new Map<number, TimeTickCandidate>();
    for (const [slot, dates] of datesByGap) {
        const ordinary = dates.filter(ordinaryDate);
        if (ordinary.length < 2) continue;
        // Prefer a date on the reopening bar, then calendar landmarks, then ordinary
        // dates. Near an edge, use the first date the axis can display.
        const landmarks = dates.filter((tick) => !ordinaryDate(tick)).reverse();
        const ranked = [...landmarks, ...ordinary.reverse()];
        const nextBar = coords.logicalToTime(slot + 1);
        const reopeningDate = Math.floor((nextBar + offsetMs) / DAY) * DAY - offsetMs;
        if (reopeningDate >= range.from && reopeningDate <= range.to &&
            (reopeningDate === nextBar || (coords.isInCompressedGap(reopeningDate) && Math.floor(coords.timeToLogical(reopeningDate)) === slot)) &&
            !ranked.some((tick) => tick.time === reopeningDate)) {
            const monthStart = new Date(reopeningDate + offsetMs).getUTCDate() === 1;
            const reopening = gridTicks.find((tick) => tick.time === reopeningDate) ??
                { time: reopeningDate, unit: monthStart ? 'month' : 'day', major: monthStart };
            ranked.splice(reopeningDate === nextBar ? 0 : landmarks.length, 0, reopening);
        }
        const visible = ranked.find((tick) => isTimeLabelWithinAxis(coords.timeToX(tick.time), coords.width));
        replacements.set(slot, visible ?? ranked[0]!);
    }
    return replacements;
}

function formatTimeTick({ time, unit, major }: TimeTickCandidate, offsetMs: number, fmt: ResolvedFormatters): TimeTick {
    return { time, label: fmt.timeTick(time, { unit, major, offsetMs, surface: 'timeAxis' }), major };
}

/**
 * UTC-aligned tick ladder for the time axis. `offsetMs` shifts alignment + labels into
 * a chosen time zone (0 ⇒ UTC): ticks land on local midnights/hours and the returned
 * `time` is the REAL epoch-ms (zoned alignment undone) so the X mapping stays correct.
 * `notBeforeMs` (the first bar's time) leaves out the ticks before it: the empty past
 * carries no dates. The step still follows the whole span, so the ticks that remain keep
 * the density of the view.
 */
export function timeTicks(
    fromMs: number,
    toMs: number,
    target = 8,
    offsetMs = 0,
    fmt: ResolvedFormatters = ENGLISH_FORMAT,
    notBeforeMs = -Infinity,
): TimeTick[] {
    return timeTickCandidates(fromMs, toMs, target, offsetMs, notBeforeMs)
        .map((tick) => formatTimeTick(tick, offsetMs, fmt));
}

function timeTickCandidates(
    fromMs: number,
    toMs: number,
    target: number,
    offsetMs: number,
    notBeforeMs: number,
    isInCompressedGap?: (time: number) => boolean,
): TimeTickCandidate[] {
    const span = toMs - fromMs;
    if (!(span > 0)) return [];
    const step = pickStep(span / Math.max(1, target));
    // Work in zoned space so `first`/steps align to local wall-clock, then undo the
    // shift on each tick's `time` for pixel placement on the real (UTC) axis.
    const zFrom = Math.max(fromMs, notBeforeMs) + offsetMs;
    const zTo = toMs + offsetMs;
    if (step >= MONTH) return calendarTicks(zFrom, zTo, step >= YEAR ? 12 * yearStep(span, target) : step >= 3 * MONTH ? 3 : 1, offsetMs);
    const first = Math.ceil(zFrom / step) * step;
    const clockUnit: TimeTickUnit = step < MIN ? 'second' : step < HOUR ? 'minute' : 'hour';
    const out: TimeTickCandidate[] = [];
    for (let zt = first; zt <= zTo; zt += step) {
        const t = zt - offsetMs;
        const d = new Date(zt);
        let unit: TimeTickUnit;
        let major = false;
        if (step < DAY) {
            major = d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
            // Keep exact calendar boundaries across closed sessions, including on seconds charts.
            if (zt % DAY !== 0 && isInCompressedGap?.(t)) continue;
            unit = major ? 'day' : clockUnit;
        } else if (step < YEAR) {
            major = d.getUTCDate() === 1;
            unit = major ? 'month' : 'day';
        } else {
            unit = 'year';
            major = true;
        }
        out.push({ time: t, unit, major });
    }
    return out;
}

/**
 * Month, quarter and year ticks on real calendar boundaries (the first of the month, in
 * zoned space). Fixed 30/365-day steps drift off the calendar by a day per leap year,
 * which puts each year label weeks before the January it names.
 */
function calendarTicks(zFrom: number, zTo: number, months: number, offsetMs: number): TimeTickCandidate[] {
    const d0 = new Date(zFrom);
    let idx = d0.getUTCFullYear() * 12 + d0.getUTCMonth();
    if (monthStart(idx) < zFrom) idx += 1;
    idx = Math.ceil(idx / months) * months;
    const unit: TimeTickUnit = months >= 12 ? 'year' : 'month';
    const out: TimeTickCandidate[] = [];
    for (let zt = monthStart(idx); zt <= zTo; idx += months, zt = monthStart(idx)) {
        out.push({ time: zt - offsetMs, unit, major: true });
    }
    return out;
}

/** Epoch ms of the first of a month, the month counted from year 0 (`year * 12 + month`).
 *  Not `Date.UTC`, which reads the years 0 to 99 as 1900 to 1999. */
function monthStart(monthIndex: number): number {
    const year = Math.floor(monthIndex / 12);
    return new Date(0).setUTCFullYear(year, monthIndex - year * 12, 1);
}

/**
 * Years between ticks once the ladder tops out at one year: 1, 2, 5, 10, 20, 50… A year
 * label is narrow, so the yearly step holds until more than two ticks would share a
 * target slot. Past that, a view spanning centuries (a short monthly series at the
 * minimum bar spacing) would otherwise get one gridline per year.
 */
function yearStep(spanMs: number, target: number): number {
    const need = spanMs / (2 * Math.max(1, target) * YEAR);
    if (!(need > 1)) return 1;
    const mag = Math.pow(10, Math.floor(Math.log10(need)));
    const norm = need / mag;
    return (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
}
