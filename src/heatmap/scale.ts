// Value → color. `resolveScale` turns the declared scale and the data's distribution into
// numbers; `colorIndex` maps one value to an entry of the lookup table. The GPU painter's
// shader repeats `colorIndex` line for line — change the two together.
//
// The shader works in single precision, on values stored in single precision. Where a
// rounding decides what is drawn (a value exactly on a bound that hides, on a class edge,
// on a contour step), this file rounds to single precision at the same places, so both
// painters decide alike.
import { buildLut, LUT_SIZE, rgba } from './palettes';
import type { HeatmapContours, HeatmapMark, HeatmapPalette, HeatmapScale } from './types';

/** A scale with every bound decided, ready for a painter. */
export interface ResolvedScale {
    diverging: boolean;
    mid: number;
    /** 0 linear, 1 square root, 2 logarithm, 3 power. */
    transform: 0 | 1 | 2 | 3;
    pow: number;
    /** The low bound after the transform, and one over the transformed span. */
    lo: number;
    invSpan: number;
    /** The bounds as values: `min`/`max`, or distances from `mid` when diverging. */
    min: number;
    max: number;
    hideBelow: boolean;
    hideAbove: boolean;
    /** Number of flat color classes; 0 for a continuous ramp. */
    steps: number;
    /** `lutRows` lookup tables of `LUT_SIZE` RGBA entries. Row 0 colors the cells above
     *  the split price (every cell without a split), row 1 the cells below it. */
    lut: Uint8Array;
    lutRows: 1 | 2;
    /** The split price, `'last'` for the chart's latest price, or `null` without a split. */
    splitAt: number | 'last' | null;
    /** Distinct for every resolved scale: painters key their uploaded copies on it. */
    id: number;
}

let nextId = 1;

/** Curve a value the way the scale's transform says, keeping its sign. */
export function transformValue(v: number, transform: number, pow: number): number {
    if (transform === 0) return v;
    const a = Math.abs(v);
    const t = transform === 1 ? Math.sqrt(a) : transform === 2 ? Math.log(Math.fround(1 + a)) : Math.pow(a, pow);
    return v < 0 ? -t : t;
}

/** The `q` quantile (0 to 1) of an ascending array, linearly interpolated. */
export function quantile(sorted: ArrayLike<number>, q: number): number {
    const n = sorted.length;
    if (n === 0) return NaN;
    const p = Math.min(1, Math.max(0, q)) * (n - 1);
    const i = Math.floor(p);
    const a = sorted[i]!;
    const b = sorted[Math.min(n - 1, i + 1)]!;
    return a + (b - a) * (p - i);
}

function defaultPalette(scale: HeatmapScale): HeatmapPalette {
    return scale.palette ?? (scale.mid !== undefined ? 'redblue' : 'viridis');
}

/**
 * Decide a scale's bounds. `sample` is the data the automatic bounds are read from (see
 * `HeatmapGrid.sample`); it is not read when both bounds are given.
 */
export function resolveScale(scale: HeatmapScale = {}, sample: ArrayLike<number> = []): ResolvedScale {
    const f = Math.fround;
    const diverging = scale.mid !== undefined;
    const mid = f(scale.mid ?? 0);
    const t = scale.transform ?? 'linear';
    const transform = t === 'linear' ? 0 : t === 'sqrt' ? 1 : t === 'log' ? 2 : 3;
    const pow = f(typeof t === 'object' && t.pow > 0 ? t.pow : 1);

    let min = scale.min;
    let max = scale.max;
    if (min === undefined || max === undefined) {
        const robust = scale.robust === undefined ? [0.02, 0.98] : scale.robust === false ? [0, 1] : scale.robust;
        const sorted = new Float64Array(sample.length);
        for (let i = 0; i < sorted.length; i += 1) sorted[i] = diverging ? Math.abs(sample[i]! - mid) : sample[i]!;
        sorted.sort();
        if (sorted.length === 0) {
            min ??= 0;
            max ??= 1;
        } else {
            // A diverging scale starts at its middle unless told otherwise.
            min ??= diverging ? 0 : quantile(sorted, robust[0]!);
            max ??= quantile(sorted, robust[1]!);
        }
    }
    if (diverging) {
        min = Math.max(0, min);
        max = Math.max(0, max);
    }
    // A cell that holds a bound holds it in single precision: the bound is compared as such.
    const lo = f(transformValue(f(min), transform, pow));
    const hi = f(transformValue(f(max), transform, pow));
    const palette = defaultPalette(scale);
    const top = buildLut(palette, scale.reverse);
    const split = scale.split;
    let lut = top;
    if (split) {
        lut = new Uint8Array(LUT_SIZE * 8);
        lut.set(top, 0);
        lut.set(buildLut(split.below, scale.reverse), LUT_SIZE * 4);
    }
    return {
        diverging,
        mid,
        transform,
        pow,
        lo,
        invSpan: hi > lo ? f(1 / (hi - lo)) : 0,
        min,
        max,
        hideBelow: scale.below === 'hide',
        hideAbove: scale.above === 'hide',
        steps: scale.steps !== undefined && scale.steps >= 2 ? Math.floor(scale.steps) : 0,
        lut,
        lutRows: split ? 2 : 1,
        splitAt: split ? split.at : null,
        id: nextId++,
    };
}

/**
 * A value's position on the ramp, from 0 to 1, or -1 when the scale hides it. Empty cells
 * are the caller's to skip.
 */
export function rampPosition(s: ResolvedScale, v: number): number {
    const f = Math.fround;
    let c: number;
    let negative = false;
    if (s.diverging) {
        const d = f(f(v) - s.mid);
        negative = d < 0;
        c = f(transformValue(Math.abs(d), s.transform, s.pow));
    } else {
        c = f(transformValue(f(v), s.transform, s.pow));
    }
    let n = f(f(c - s.lo) * s.invSpan);
    if (n < 0) {
        if (s.hideBelow) return -1;
        n = 0;
    }
    if (n > 1) {
        if (s.hideAbove) return -1;
        n = 1;
    }
    if (s.steps > 1) n = Math.min(Math.floor(f(n * s.steps)), s.steps - 1) / (s.steps - 1);
    return s.diverging ? 0.5 + (negative ? -0.5 : 0.5) * n : n;
}

/** A value's entry in the lookup table (0 to `LUT_SIZE - 1`), or -1 when the scale hides it. */
export function colorIndex(s: ResolvedScale, v: number): number {
    const t = rampPosition(s, v);
    return t < 0 ? -1 : (t * (LUT_SIZE - 1) + 0.5) | 0;
}

/** How strong a ramp position is, from 0 to 1: the position itself, or its distance from
 *  the middle of a diverging ramp. Sizes the `'beads'`, `'dots'` and `'ellipses'` marks and
 *  the profile bars. */
export function rampStrength(s: ResolvedScale, t: number): number {
    return s.diverging ? Math.abs(t - 0.5) * 2 : t;
}

/** The most contour levels a painter takes. */
export const MAX_CONTOUR_LEVELS = 8;
/** The widest contour line a painter draws, in device pixels. */
export const MAX_CONTOUR_PX = 8;

/** Contour lines with everything decided, ready for a painter. */
export interface ResolvedContours {
    /** A line at every multiple of this; 0 to use `levels`. */
    step: number;
    /** `count` ascending values, padded to `MAX_CONTOUR_LEVELS`. */
    levels: Float32Array;
    count: number;
    /** Line width in device pixels, 1 to `MAX_CONTOUR_PX`. */
    px: number;
    /** Red, green, blue and alpha, 0 to 255. */
    rgba: [number, number, number, number];
}

/** Decide the contour lines, or `null` when there are none to draw. */
export function resolveContours(contours: HeatmapContours | undefined, dpr: number, fallbackColor: string): ResolvedContours | null {
    if (!contours) return null;
    const step = contours.step !== undefined && contours.step > 0 && Number.isFinite(contours.step) ? Math.fround(contours.step) : 0;
    const list = (contours.levels ?? []).filter((v) => Number.isFinite(v)).sort((a, b) => a - b).slice(0, MAX_CONTOUR_LEVELS);
    if (step === 0 && list.length === 0) return null;
    const levels = new Float32Array(MAX_CONTOUR_LEVELS);
    levels.set(list);
    const [r, g, b, a] = rgba(contours.color ?? fallbackColor);
    return {
        step,
        levels,
        count: step > 0 ? 0 : list.length,
        // 1 to 3 CSS pixels, whatever the screen's density.
        px: Math.max(1, Math.min(MAX_CONTOUR_PX, Math.round(Math.min(3, Math.max(1, contours.width ?? 1)) * dpr))),
        rgba: [Math.round(r), Math.round(g), Math.round(b), Math.round(a * 255)],
    };
}

/**
 * Which side of the contour levels a value is on. Two neighbouring pixels in different
 * bands have a contour line between them.
 */
export function contourBand(c: ResolvedContours, v: number): number {
    if (c.step > 0) return Math.floor(Math.fround(v / c.step));
    let n = 0;
    for (let i = 0; i < c.count; i += 1) if (v > c.levels[i]!) n += 1;
    return n;
}

/** The share of its cell a dot's diameter takes: small for the weakest value, the whole
 *  cell for the strongest. Both painters use this one curve. */
export function dotSize(strength: number): number {
    return 0.22 + 0.78 * strength;
}

/**
 * The share of an ellipse's radius its soft edge takes: the ink is whole up to there and
 * fades to nothing at the radius. Where that is thinner than a pixel the edge is a pixel
 * wide, around the same middle, so a small ellipse keeps its size and stays smooth.
 */
export const ELLIPSE_FEATHER = 0.35;

/** The smallest an ellipse's vertical radius gets, in device pixels: the weakest value
 *  stays a mark that can be seen, not a hairline. */
export const ELLIPSE_MIN_RADIUS = 1.25;

/** Where the middle of an ellipse's soft edge sits, as a share of its radius. */
export const ELLIPSE_EDGE = 1 - ELLIPSE_FEATHER / 2;

/**
 * An ellipse's width over its cell's: the cell's own for the weakest value, a quarter more
 * for the strongest. Past 1 the soft edge reaches into the cells beside it, so a run of
 * large values reads as one band. Both painters use this curve.
 */
export function ellipseWidth(strength: number): number {
    return 1 + 0.27 * strength;
}

/** An ellipse's height over its cell's: a sliver for the weakest value, the whole row for
 *  the strongest. Both painters use this one curve. */
export function ellipseHeight(strength: number): number {
    return Math.min(1, 0.12 + strength);
}

/** The share of its row a bead covers: from a hairline for the weakest value to the whole
 *  row for the strongest. Both painters use this one curve. */
export function beadSize(strength: number, rowPx: number): number {
    return Math.max(1 / Math.max(rowPx, 1), 0.18 + 0.82 * strength);
}

/** What a painter draws with, besides the scale. */
export interface HeatLook {
    mark: HeatmapMark;
    contours: ResolvedContours | null;
}

/** A lookup-table entry as a CSS color. */
export function lutCss(s: ResolvedScale, index: number, row = 0): string {
    const o = ((row < s.lutRows ? row : 0) * LUT_SIZE + index) * 4;
    return `rgba(${s.lut[o]},${s.lut[o + 1]},${s.lut[o + 2]},${(s.lut[o + 3]! / 255).toFixed(3)})`;
}

/** The relative luminance (0 to 1) of a lookup-table entry, to pick a readable text color. */
export function lutLuminance(s: ResolvedScale, index: number, row = 0): number {
    const o = ((row < s.lutRows ? row : 0) * LUT_SIZE + index) * 4;
    return (0.299 * s.lut[o]! + 0.587 * s.lut[o + 1]! + 0.114 * s.lut[o + 2]!) / 255;
}
