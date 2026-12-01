// Color ramps: the built-in ones, and the 256-entry lookup table every painter colors from.
import { BEARISH, BULLISH } from '../core/palette';
import { parseColor as parseCss } from '../renderers/native/backend/gl/color';
import { parseColor } from '../renderers/shared/drawing-geometry';
import { HEATMAP_RAMPS } from './ramps';
import type { HeatmapColorStop, HeatmapPalette, HeatmapPaletteName } from './types';

/** Entries in a lookup table. */
export const LUT_SIZE = 256;

type Rgba = [r: number, g: number, b: number, a: number];

const DIVERGING = new Set<HeatmapPaletteName>(['redblue', 'redgreen', 'coolwarm', 'spectral']);

/** The built-in ramp names. */
export const HEATMAP_PALETTES: readonly HeatmapPaletteName[] = [...(Object.keys(HEATMAP_RAMPS) as HeatmapPaletteName[]), 'redgreen'];

/** Whether a built-in ramp is diverging (its middle is the neutral color). */
export function isDivergingPalette(name: HeatmapPaletteName): boolean {
    return DIVERGING.has(name);
}

/** A CSS color as red, green and blue from 0 to 255, and alpha from 0 to 1. */
export function rgba(color: string): Rgba {
    const c = parseColor(color);
    if (c) return [c.r, c.g, c.b, c.a];
    // Other CSS forms (named colors, hsl) need the browser to resolve them.
    if (typeof document === 'undefined') return [0, 0, 0, 1];
    const [r, g, b, a] = parseCss(color);
    return [r * 255, g * 255, b * 255, a];
}

function faded(color: string): string {
    const [r, g, b] = rgba(color);
    return `rgba(${r},${g},${b},0)`;
}

/** A ramp as stops sorted by position. */
export function paletteStops(palette: HeatmapPalette): HeatmapColorStop[] {
    if (palette === 'redgreen') {
        // Falling and rising colors that fade to nothing at the neutral middle.
        return [
            { at: 0, color: BEARISH },
            { at: 0.5, color: faded(BEARISH) },
            { at: 0.5, color: faded(BULLISH) },
            { at: 1, color: BULLISH },
        ];
    }
    const list: readonly (string | HeatmapColorStop)[] = typeof palette === 'string' ? (HEATMAP_RAMPS[palette] ?? HEATMAP_RAMPS.viridis) : palette;
    if (list.length === 0) return paletteStops('viridis');
    const stops = list.map((s, i) => (typeof s === 'string' ? { at: list.length > 1 ? i / (list.length - 1) : 0, color: s } : { at: Math.min(1, Math.max(0, s.at)), color: s.color }));
    return stops.slice().sort((a, b) => a.at - b.at);
}

/**
 * A ramp as `LUT_SIZE` colors: 4 bytes each, red, green, blue and (unmultiplied) alpha.
 * Colors blend with their alpha taken into account, so a ramp that fades to transparent
 * does not darken on the way.
 */
export function buildLut(palette: HeatmapPalette, reverse = false): Uint8Array {
    const stops = paletteStops(palette).map((s) => ({ at: s.at, c: rgba(s.color) }));
    const out = new Uint8Array(LUT_SIZE * 4);
    for (let i = 0; i < LUT_SIZE; i += 1) {
        const u = (reverse ? LUT_SIZE - 1 - i : i) / (LUT_SIZE - 1);
        let j = 0;
        while (j < stops.length - 2 && u > stops[j + 1]!.at) j += 1;
        const a = stops[j]!;
        const b = stops[Math.min(stops.length - 1, j + 1)]!;
        const span = b.at - a.at;
        const f = span > 0 ? Math.min(1, Math.max(0, (u - a.at) / span)) : u >= b.at ? 1 : 0;
        const alpha = a.c[3] + (b.c[3] - a.c[3]) * f;
        const o = i * 4;
        for (let k = 0; k < 3; k += 1) {
            const pre = a.c[k]! * a.c[3] + (b.c[k]! * b.c[3] - a.c[k]! * a.c[3]) * f;
            out[o + k] = alpha > 0 ? Math.round(pre / alpha) : Math.round(a.c[k]! + (b.c[k]! - a.c[k]!) * f);
        }
        out[o + 3] = Math.round(alpha * 255);
    }
    return out;
}
