// The plain-canvas painter: colors the frame into an ImageData. It is what runs where the
// GPU painter cannot (no WebGL2, a lost context, a software rasterizer), and the reference
// the GPU painter is checked against.
//
// Its cost is the work per PIXEL, so each mark takes the path with the least of it:
// - tiles and bands are one color along a cell's width: one lookup per cell, native fills
//   for the pixels, and a tile's pixel rows copied from the first;
// - beads and dots have one color and one size per cell: both are worked out once per
//   cell row, and each pixel row fills the part of the shape that crosses it;
// - the surface differs at every pixel, so it is worked out on a grid the pane's size
//   allows and stretched;
// - contour lines need every pixel's value: marks that carry them are painted per pixel.
import type { HeatFrame } from './frame';
import { HEAT_EMPTY_BELOW } from './grid';
import { LUT_SIZE } from './palettes';
import { beadSize, colorIndex, contourBand, dotSize, rampPosition, rampStrength, type HeatLook, type ResolvedContours, type ResolvedScale } from './scale';

/** One frame's cells as an image, to stretch over the pane. */
export interface HeatImage {
    source: CanvasImageSource;
    /** The cells fill the top-left `width` × `height` pixels of `source`. */
    width: number;
    height: number;
    /** The image is coarser than the pane: smooth it as it is stretched. */
    smooth: boolean;
}

export interface HeatPainter {
    readonly kind: 'webgl2' | 'canvas2d';
    /** Paint the frame. `null` when this painter cannot paint right now. */
    paint(frame: HeatFrame, scale: ResolvedScale, look: HeatLook): HeatImage | null;
    dispose(): void;
}

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
/** A band index no value has: the pixel shows no value. */
const NO_BAND = 0x7fffffff;
/**
 * The most pixels the surface is worked out for. A larger pane gets a coarser grid, which
 * the browser smooths as it stretches it: on a field that is blended already the eye sees
 * no difference, and the cost stays that of a small pane.
 */
const SURFACE_PIXEL_BUDGET = 250_000;
/** Below this many pixels a plain loop beats the call overhead of `fill`. */
const FILL_FROM = 12;
const fround = Math.fround;

function pack(r: number, g: number, b: number, a: number): number {
    return LITTLE_ENDIAN ? ((a << 24) | (b << 16) | (g << 8) | r) >>> 0 : ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
}

/** How many pane pixels one worked-out pixel of the surface stands for, along each axis. */
export function surfaceStride(pixels: number): number {
    return Math.max(1, Math.min(4, Math.ceil(Math.sqrt(pixels / SURFACE_PIXEL_BUDGET))));
}

export class CanvasHeatPainter implements HeatPainter {
    readonly kind = 'canvas2d' as const;
    private canvas: HTMLCanvasElement | null = null;
    private ctx: CanvasRenderingContext2D | null = null;
    private image: ImageData | null = null;
    private buf: Uint32Array | null = null;
    private bands: Int32Array | null = null;
    private rowValues = new Float32Array(0);
    /** Per window column, for the cell row being painted: its color entry (-1: nothing to
     *  draw), its strength, and its contour band. */
    private cellIndex = new Int16Array(0);
    private cellStrength = new Float32Array(0);
    private cellBand = new Int32Array(0);
    private readonly lut32 = new Uint32Array(LUT_SIZE * 2);
    private lutId = -1;

    paint(frame: HeatFrame, scale: ResolvedScale, look: HeatLook): HeatImage | null {
        const { wPx, hPx } = frame;
        if (!this.canvas) {
            this.canvas = document.createElement('canvas');
            this.ctx = this.canvas.getContext('2d');
        }
        const ctx = this.ctx;
        if (!ctx) return null;
        const { mark, contours } = look;
        // Only the surface is coarsened (a dot's edge would blur), and less when it carries
        // contour lines, which soften with it.
        const stride = mark === 'surface' ? Math.min(contours ? 2 : 4, surfaceStride(wPx * hPx)) : 1;
        const width = Math.ceil(wPx / stride);
        const height = Math.ceil(hPx / stride);
        if (!this.image || this.image.width !== width || this.image.height !== height) {
            this.canvas.width = width;
            this.canvas.height = height;
            this.image = ctx.createImageData(width, height);
            this.buf = new Uint32Array(this.image.data.buffer);
            this.bands = null;
        }
        if (this.lutId !== scale.id) {
            this.lutId = scale.id;
            const src = scale.lut;
            for (let i = 0; i < LUT_SIZE * scale.lutRows; i += 1) this.lut32[i] = pack(src[i * 4]!, src[i * 4 + 1]!, src[i * 4 + 2]!, src[i * 4 + 3]!);
        }
        if (mark === 'surface' || (mark === 'smooth' && contours)) this.paintField(frame, scale, look, stride, width, height);
        else if (mark === 'smooth' || (mark === 'tiles' && !contours)) this.paintCells(frame, scale, mark);
        else this.paintShapes(frame, scale, look);
        ctx.putImageData(this.image, 0, 0);
        return { source: this.canvas, width, height, smooth: stride > 1 };
    }

    dispose(): void {
        this.canvas = null;
        this.ctx = null;
        this.image = null;
        this.buf = null;
        this.bands = null;
    }

    /** Tiles and bands: one color per cell and pixel row. */
    private paintCells(frame: HeatFrame, scale: ResolvedScale, mark: HeatLook['mark']): void {
        const { win, wPx, hPx, ymap, xRuns, xRunCount } = frame;
        const buf = this.buf!;
        const lut = this.lut32;
        const { data, rows } = win;
        const split = scale.lutRows === 2;
        const tiles = mark === 'tiles';
        let prevRow = -2;
        let prevLut = -1;
        let prevOff = -1;
        for (let py = 0; py < hPx; py += 1) {
            const off = py * wPx;
            const wc = ymap[py * 2]!;
            if (wc < 0) {
                buf.fill(0, off, off + wPx);
                prevRow = -2;
                continue;
            }
            const lutOff = split && ymap[py * 2 + 1]! < 0 ? LUT_SIZE : 0;
            const r = wc | 0;
            if (tiles) {
                // Every pixel row of one cell row is the same line: paint it once, copy it down.
                if (r === prevRow && lutOff === prevLut) {
                    buf.copyWithin(off, prevOff, prevOff + wPx);
                    continue;
                }
                prevRow = r;
                prevLut = lutOff;
                prevOff = off;
            }
            buf.fill(0, off, off + wPx);
            for (let i = 0; i < xRunCount; i += 1) {
                const base = xRuns[i * 3]! * rows;
                const v = tiles ? data[base + r]! : blendRows(data, base, rows, wc);
                if (v < HEAT_EMPTY_BELOW) continue;
                const idx = colorIndex(scale, v);
                if (idx < 0) continue;
                const color = lut[lutOff + idx]!;
                const xa = off + xRuns[i * 3 + 1]!;
                const xb = off + xRuns[i * 3 + 2]!;
                if (xb - xa < FILL_FROM) for (let x = xa; x < xb; x += 1) buf[x] = color;
                else buf.fill(color, xa, xb);
            }
        }
    }

    /**
     * Beads and dots, and tiles under contour lines. A cell's color and size are worked out
     * once per cell row; each pixel row then draws what of the shape crosses it.
     */
    private paintShapes(frame: HeatFrame, scale: ResolvedScale, look: HeatLook): void {
        const { win, wPx, hPx, xmap, ymap, xRuns, xRunCount } = frame;
        const buf = this.buf!;
        const lut = this.lut32;
        const src = scale.lut;
        const { data, rows, cols } = win;
        const { mark, contours } = look;
        const split = scale.lutRows === 2;
        const bands = contours ? (this.bands ??= new Int32Array(wPx * hPx)) : null;
        const beads = mark === 'beads';
        const dots = mark === 'dots';
        if (this.cellIndex.length < cols) {
            this.cellIndex = new Int16Array(cols);
            this.cellStrength = new Float32Array(cols);
            this.cellBand = new Int32Array(cols);
        }
        const cellIndex = this.cellIndex;
        const cellStrength = this.cellStrength;
        const cellBand = this.cellBand;
        let widest = 0;
        for (let i = 0; i < xRunCount; i += 1) widest = Math.max(widest, xmap[xRuns[i * 3 + 1]! * 2 + 1]!);
        let cached = -1;
        // The last pixel row painted flat (the same along a cell row's whole height), the
        // cell row it belongs to and its ramp: what a later pixel row may be copied from.
        let flatRow = -1;
        let flatOff = -1;
        let flatLut = -1;
        for (let py = 0; py < hPx; py += 1) {
            const off = py * wPx;
            const wc = ymap[py * 2]!;
            if (wc < 0) {
                buf.fill(0, off, off + wPx);
                bands?.fill(NO_BAND, off, off + wPx);
                flatOff = -1;
                continue;
            }
            const signedHeight = ymap[py * 2 + 1]!;
            const lutOff = split && signedHeight < 0 ? LUT_SIZE : 0;
            const r = wc | 0;
            const rowPx = Math.abs(signedHeight);
            // Tiles, and dots in cells too small to hold a disc, are the same on every
            // pixel row of a cell row: paint the first, copy it down.
            if (!beads && (!dots || rowPx < 3 || widest < 3)) {
                if (r === flatRow && lutOff === flatLut && flatOff >= 0) {
                    buf.copyWithin(off, flatOff, flatOff + wPx);
                    bands?.copyWithin(off, flatOff, flatOff + wPx);
                    continue;
                }
                flatRow = r;
                flatOff = off;
                flatLut = lutOff;
            } else flatOff = -1;
            buf.fill(0, off, off + wPx);
            const fy = wc - r;
            const dy = (fy - 0.5) * rowPx;
            if (r !== cached) {
                cached = r;
                for (let i = 0; i < xRunCount; i += 1) {
                    const c = xRuns[i * 3]!;
                    const v = data[c * rows + r]!;
                    cellIndex[c] = -1;
                    cellBand[c] = NO_BAND;
                    if (v < HEAT_EMPTY_BELOW) continue;
                    if (contours) cellBand[c] = contourBand(contours, v);
                    const t = rampPosition(scale, v);
                    if (t < 0) continue;
                    cellIndex[c] = (t * (LUT_SIZE - 1) + 0.5) | 0;
                    cellStrength[c] = rampStrength(scale, t);
                }
            }
            if (bands) bands.fill(NO_BAND, off, off + wPx);
            for (let i = 0; i < xRunCount; i += 1) {
                const c = xRuns[i * 3]!;
                const xa = xRuns[i * 3 + 1]!;
                const xb = xRuns[i * 3 + 2]!;
                if (bands) bands.fill(cellBand[c]!, off + xa, off + xb);
                const idx = cellIndex[c]!;
                if (idx < 0) continue;
                const color = lut[lutOff + idx]!;
                if (beads) {
                    if (Math.abs(fy - 0.5) > beadSize(cellStrength[c]!, rowPx) * 0.5) continue;
                } else if (dots) {
                    const cellPx = xmap[xa * 2 + 1]!;
                    const side = cellPx < rowPx ? cellPx : rowPx;
                    // A cell too small to hold a disc is filled, as a tile.
                    if (side >= 3) {
                        const radius = Math.max(0.75, 0.5 * side * dotSize(cellStrength[c]!));
                        const reach = radius + 0.5;
                        if (Math.abs(dy) >= reach) continue;
                        // A pixel's distance from the disc's center grows by one per pixel, so
                        // the pixels the disc reaches, and those it covers whole, are known
                        // without visiting the others. Both are taken with a pixel of margin:
                        // every pixel on the disc's edge is worked out on its own.
                        const center = xa - (xmap[xa * 2]! - c - 0.5) * cellPx;
                        const outer = Math.sqrt(reach * reach - dy * dy);
                        const from = Math.max(xa, Math.floor(center - outer) - 1);
                        const to = Math.min(xb, Math.ceil(center + outer) + 2);
                        let solidFrom = to;
                        let solidTo = to;
                        const core = radius - 0.5;
                        if (core > 1 && core * core > dy * dy) {
                            const inner = Math.sqrt(core * core - dy * dy) - 1;
                            const sa = Math.max(from, Math.ceil(center - inner));
                            const sb = Math.min(to, Math.floor(center + inner) + 1);
                            if (inner > 0 && sb > sa) {
                                solidFrom = sa;
                                solidTo = sb;
                            }
                        }
                        const o = (lutOff + idx) * 4;
                        for (let px = from; px < to; px += 1) {
                            if (px === solidFrom) {
                                buf.fill(color, off + solidFrom, off + solidTo);
                                px = solidTo - 1;
                                continue;
                            }
                            const dx = (xmap[px * 2]! - c - 0.5) * cellPx;
                            const d2 = dx * dx + dy * dy;
                            if (d2 >= reach * reach) continue;
                            const cover = reach - Math.sqrt(d2);
                            // The disc's edge: the color at the share of the pixel it covers.
                            buf[off + px] = cover < 1 ? pack(src[o]!, src[o + 1]!, src[o + 2]!, Math.round(src[o + 3]! * cover)) : color;
                        }
                        continue;
                    }
                }
                if (xb - xa < FILL_FROM) for (let x = off + xa; x < off + xb; x += 1) buf[x] = color;
                else buf.fill(color, off + xa, off + xb);
            }
        }
        if (bands && contours) this.inkContours(bands, contours, wPx, hPx, contours.px);
    }

    /**
     * The surface, and bands under contour lines: a value per pixel.
     * `width` × `height` pixels of the image, each standing for `stride` pane pixels a side.
     */
    private paintField(frame: HeatFrame, scale: ResolvedScale, look: HeatLook, stride: number, width: number, height: number): void {
        const { win, wPx, hPx, xmap, ymap, xRuns, xRunCount } = frame;
        const buf = this.buf!;
        const lut = this.lut32;
        const { data, rows, cols } = win;
        const { contours } = look;
        const split = scale.lutRows === 2;
        const { diverging, transform, pow, lo, invSpan, mid, hideBelow, hideAbove, steps } = scale;
        const bands = contours ? (this.bands ??= new Int32Array(width * height)) : null;
        const surface = look.mark === 'surface';
        const step = contours ? contours.step : 0;
        const half = stride >> 1;

        // The surface blends each pixel between two columns' values at its row. Those are
        // the same for every pixel of a pixel row: worked out once per row, per column.
        let first = cols;
        let last = -1;
        for (let i = 0; i < xRunCount; i += 1) {
            const c = xRuns[i * 3]!;
            if (c < first) first = c;
            if (c > last) last = c;
        }
        first = Math.max(0, first - 1);
        last = Math.min(cols - 1, last + 1);
        if (surface && this.rowValues.length < cols) this.rowValues = new Float32Array(cols);
        const rowValues = this.rowValues;
        const top = cols - 1;

        for (let j = 0; j < height; j += 1) {
            const off = j * width;
            const py = Math.min(hPx - 1, j * stride + half);
            const wc = ymap[py * 2]!;
            if (wc < 0) {
                buf.fill(0, off, off + width);
                bands?.fill(NO_BAND, off, off + width);
                continue;
            }
            const lutOff = split && ymap[py * 2 + 1]! < 0 ? LUT_SIZE : 0;
            const r = wc | 0;
            if (surface) for (let c = first; c <= last; c += 1) rowValues[c] = blendRows(data, c * rows, rows, wc);
            for (let i = 0; i < width; i += 1) {
                const at = off + i;
                buf[at] = 0;
                if (bands) bands[at] = NO_BAND;
                const px = Math.min(wPx - 1, i * stride + half);
                const xc = xmap[px * 2]!;
                if (xc < 0) continue;
                const c = xc | 0;
                let v: number;
                if (!surface) v = blendRows(data, c * rows, rows, wc);
                else {
                    v = data[c * rows + r]!;
                    if (v >= HEAT_EMPTY_BELOW) {
                        // Blend toward the neighbouring column, from this column's center to the next one's.
                        const cx = xc - 0.5;
                        const cf = Math.floor(cx);
                        const a = rowValues[cf < 0 ? 0 : cf]!;
                        const b = rowValues[cf >= top ? top : cf + 1]!;
                        v = a < HEAT_EMPTY_BELOW ? b : b < HEAT_EMPTY_BELOW ? a : a + (b - a) * (cx - cf);
                    }
                }
                if (v < HEAT_EMPTY_BELOW) continue;
                // `contourBand` for a step, written out for the same reason as below.
                if (bands) bands[at] = step > 0 ? Math.floor(fround(v / step)) : contourBand(contours!, v);
                // `rampPosition`, written out: a call per pixel costs more than the math.
                // It rounds to single precision where that function does.
                let d = v;
                let negative = false;
                if (diverging) {
                    d = fround(d - mid);
                    if (d < 0) {
                        negative = true;
                        d = -d;
                    }
                }
                if (transform !== 0) {
                    const a = d < 0 ? -d : d;
                    const m = fround(transform === 1 ? Math.sqrt(a) : transform === 2 ? Math.log(fround(1 + a)) : Math.pow(a, pow));
                    d = d < 0 ? -m : m;
                }
                let n = fround(fround(d - lo) * invSpan);
                if (n < 0) {
                    if (hideBelow) continue;
                    n = 0;
                } else if (n > 1) {
                    if (hideAbove) continue;
                    n = 1;
                }
                if (steps > 1) n = Math.min(Math.floor(fround(n * steps)), steps - 1) / (steps - 1);
                const t = diverging ? 0.5 + (negative ? -0.5 : 0.5) * n : n;
                buf[at] = lut[lutOff + ((t * (LUT_SIZE - 1) + 0.5) | 0)]!;
            }
        }
        if (bands && contours) this.inkContours(bands, contours, width, height, Math.max(1, Math.round(contours.px / stride)));
    }

    /** Ink every pixel whose value is in another band than a neighbour within `reach`
     *  pixels to its right or below: it sits on a contour line. */
    private inkContours(bands: Int32Array, contours: ResolvedContours, width: number, height: number, reach: number): void {
        const buf = this.buf!;
        const ink = pack(contours.rgba[0], contours.rgba[1], contours.rgba[2], contours.rgba[3]);
        for (let py = 0; py < height; py += 1) {
            const off = py * width;
            for (let px = 0; px < width; px += 1) {
                const band = bands[off + px]!;
                if (band === NO_BAND) continue;
                for (let i = 1; i <= reach; i += 1) {
                    const right = px + i < width ? bands[off + px + i]! : NO_BAND;
                    const below = py + i < height ? bands[off + i * width + px]! : NO_BAND;
                    if ((right !== NO_BAND && right !== band) || (below !== NO_BAND && below !== band)) {
                        buf[off + px] = ink;
                        break;
                    }
                }
            }
        }
    }
}

/**
 * A column's value at a row coordinate, blended from the row's center toward the next
 * row's. `base` is the column's offset in the window. A missing neighbour leaves the
 * other value as it is; the empty marker when both are missing.
 */
function blendRows(data: Float32Array, base: number, rows: number, wc: number): number {
    const rc = wc - 0.5;
    const fl = Math.floor(rc);
    const va = data[base + (fl < 0 ? 0 : fl)]!;
    const vb = data[base + (fl + 1 >= rows ? rows - 1 : fl + 1)]!;
    if (va < HEAT_EMPTY_BELOW) return vb;
    if (vb < HEAT_EMPTY_BELOW) return va;
    return va + (vb - va) * (rc - fl);
}
