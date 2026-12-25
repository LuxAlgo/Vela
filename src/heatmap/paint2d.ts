// The plain-canvas painter: colors the frame into an ImageData. It is what runs where the
// GPU painter cannot (no WebGL2, a lost context, a software rasterizer), and the reference
// the GPU painter is checked against.
//
// Its cost is the work per PIXEL, so each mark takes the path with the least of it:
// - tiles and bands are one color along a cell's width: one lookup per cell, native fills
//   for the pixels, and a tile's pixel rows copied from the first;
// - beads, dots and ellipses have one color and one size per cell: both are worked out once
//   per cell row, and each pixel row fills the part of the shape that crosses it;
// - the surface differs at every pixel, so it is worked out on a grid the pane's size
//   allows and stretched;
// - contour lines need every pixel's value: marks that carry them are painted per pixel.
import type { HeatFrame } from './frame';
import { HEAT_EMPTY_BELOW } from './grid';
import { LUT_SIZE } from './palettes';
import { beadSize, colorIndex, contourBand, dotSize, ELLIPSE_EDGE, ELLIPSE_FEATHER, ELLIPSE_MIN_RADIUS, ellipseHeight, ellipseWidth, rampPosition, rampStrength, type HeatLook, type ResolvedContours, type ResolvedScale } from './scale';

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
/** An ellipse that reaches under this many pixels from its center is small: its pixels are
 *  visited one by one, without first working out which it inks. */
const SMALL_SHAPE = 4;
/** How far off a pixel's place in the window may be, as a share of the place: the frame
 *  keeps it in single precision (two units in its last place). */
const PLACE_PRECISION = 2.4e-7;
/** Below this many pixels a plain loop beats the call overhead of `fill`. */
const FILL_FROM = 12;
const fround = Math.fround;

function pack(r: number, g: number, b: number, a: number): number {
    return LITTLE_ENDIAN ? ((a << 24) | (b << 16) | (g << 8) | r) >>> 0 : ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
}

const INV_FEATHER = 1 / ELLIPSE_FEATHER;

/**
 * How much of a pixel a soft-edged ellipse inks. `k` is the length of the pixel's offset
 * from the ellipse's center over its radii, and `g` that of the same offset over the
 * squared radii: `g / k` is then the length of one pixel, measured in radii. The ink is
 * whole inside, and fades over the feather or over a pixel, whichever is wider.
 */
function softInk(k: number, g: number): number {
    // The shader's rule: with `band` the wider of the feather and `g / k`, how far across
    // the edge the pixel sits is `(k - (EDGE - band / 2)) / band`. Written here with one
    // over the band (the smaller of two numbers), it costs one division instead of two.
    const u = (k - ELLIPSE_EDGE) * Math.min(INV_FEATHER, g > 0 ? k / g : Infinity) + 0.5;
    return u <= 0 ? 1 : u >= 1 ? 0 : 1 - u * u * (3 - 2 * u);
}

/** A packed color with another alpha (0 to 255). */
function withAlpha(color: number, alpha: number): number {
    return LITTLE_ENDIAN ? ((color & 0x00ffffff) | (alpha << 24)) >>> 0 : ((color & 0xffffff00) | alpha) >>> 0;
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
    private rowInk = new Float64Array(0);
    private cellRx = new Float64Array(0);
    private cellRy = new Float64Array(0);
    private cellReach = new Float64Array(0);
    private cellIrx = new Float64Array(0);
    private cellIry = new Float64Array(0);
    private colDx = new Float64Array(0);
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
        else if (mark === 'ellipses') this.paintEllipses(frame, scale, look);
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
                        // every pixel on the disc's edge is worked out on its own. (And with
                        // the frame's precision: it holds a pixel's place as its column plus a
                        // fraction, in single precision, so under a wide cell far into the
                        // window a pixel is not `px - center` from the center to the last pixel.)
                        const slack = cellPx * (c + 1) * PLACE_PRECISION;
                        const center = xa - (xmap[xa * 2]! - c - 0.5) * cellPx;
                        const outer = Math.sqrt(reach * reach - dy * dy) + slack;
                        const from = Math.max(xa, Math.floor(center - outer) - 1);
                        const to = Math.min(xb, Math.ceil(center + outer) + 2);
                        let solidFrom = to;
                        let solidTo = to;
                        const core = radius - 0.5;
                        if (core > 1 && core * core > dy * dy) {
                            const inner = Math.sqrt(core * core - dy * dy) - 1 - slack;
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
     * Ellipses. As for beads and dots, a cell's color and size are worked out once per cell
     * row, and each pixel row then draws what of the ellipse crosses it. They have a method
     * of their own: they keep more per cell and per pixel than the other marks need, and an
     * ellipse may ink the cells beside its own.
     */
    private paintEllipses(frame: HeatFrame, scale: ResolvedScale, look: HeatLook): void {
        const { win, wPx, hPx, xmap, ymap, xRuns, xRunCount } = frame;
        const buf = this.buf!;
        const lut = this.lut32;
        const src = scale.lut;
        const { data, rows, cols } = win;
        const { contours } = look;
        const split = scale.lutRows === 2;
        const bands = contours ? (this.bands ??= new Int32Array(wPx * hPx)) : null;
        // (The three are sized together: `paintShapes` reads them too.)
        if (this.cellIndex.length < cols) {
            this.cellIndex = new Int16Array(cols);
            this.cellStrength = new Float32Array(cols);
            this.cellBand = new Int32Array(cols);
        }
        const cellIndex = this.cellIndex;
        const cellBand = this.cellBand;
        // Per run of pixels: the ellipse's radii for the cell row being painted, one over
        // each, and how far above and below its center it inks anything. Per run and not
        // per window column, because a column placed in two parts (its grid columns stand
        // on both sides of a stretch without one) has a width, so a radius, for each.
        if (this.cellRx.length < xRunCount) {
            this.cellRx = new Float64Array(xRunCount);
            this.cellRy = new Float64Array(xRunCount);
            this.cellReach = new Float64Array(xRunCount);
            this.cellIrx = new Float64Array(xRunCount);
            this.cellIry = new Float64Array(xRunCount);
        }
        const cellRx = this.cellRx;
        const cellRy = this.cellRy;
        const cellReach = this.cellReach;
        const cellIrx = this.cellIrx;
        const cellIry = this.cellIry;
        // And per pixel column: how far the pixel sits from the center of its cell, in
        // pixels. It is the same on every pixel row.
        let widest = 0;
        if (this.colDx.length < wPx) this.colDx = new Float64Array(wPx);
        const colDx = this.colDx;
        for (let i = 0; i < xRunCount; i += 1) {
            const c = xRuns[i * 3]!;
            const xa = xRuns[i * 3 + 1]!;
            const cellPx = xmap[xa * 2 + 1]!;
            if (cellPx > widest) widest = cellPx;
            for (let px = xa, xb = xRuns[i * 3 + 2]!; px < xb; px += 1) colDx[px] = (xmap[px * 2]! - c - 0.5) * cellPx;
        }
        // How much each pixel of the row being painted is inked so far. The ellipse of a
        // cell 3 pixels wide or more reaches into the cells beside it, and where two meet
        // the pixel shows the one that inks it more. Seen from far no cell is that wide,
        // and nothing needs keeping.
        const reaching = widest >= 3;
        if (reaching && this.rowInk.length < wPx) this.rowInk = new Float64Array(wPx);
        const rowInk = reaching ? this.rowInk : null;

        /**
         * One pixel row of the ellipse of the cell in column `c`, whose pixels are `xa` to
         * `xb` of the row at `off`, `dy` pixels from the ellipse's center. It may ink the
         * pixels `lo` to `hi`: its own cell's, and those of the cells that touch it.
         *
         * With `q` a pixel's offset from the center over the radii, the edge of the ellipse
         * (a pixel partly inked) lies where the length of `q` is between `core` and `reach`:
         * farther out the pixel is clear, farther in it is inked whole. So the pixels the
         * ellipse reaches on this row, and those it inks whole, are known without visiting
         * the others. Both are taken with a pixel of margin: every pixel on the edge is
         * worked out on its own.
         */
        const inkEllipse = (off: number, run: number, xa: number, xb: number, lo: number, hi: number, c: number, dy: number, color: number, alpha: number): void => {
            const rx = cellRx[run]!;
            const irx = cellIrx[run]!;
            const iry = cellIry[run]!;
            const least = rx < cellRy[run]! ? rx : cellRy[run]!;
            // The edge is the feather wide around its middle, or a pixel where that is
            // wider: at most a pixel across the smaller radius.
            const band = ELLIPSE_FEATHER > 1 / least ? ELLIPSE_FEATHER : 1 / least;
            const reach = ELLIPSE_EDGE + 0.5 * band;
            const core = ELLIPSE_EDGE - 0.5 * band;
            const qy = dy * iry;
            if (Math.abs(qy) >= reach) return;
            // A pixel's offset from the center comes from its own place in the cell. A pixel
            // of the cell beside is placed from the pixel of this cell that touches it.
            const first = colDx[xa]!;
            const last = colDx[xb - 1]!;
            const center = xa - first;
            // The frame holds a pixel's place as its column plus a fraction, in single
            // precision: under a wide cell far into the window that is not `px - center`
            // to the last pixel. The ranges below allow for it.
            const slack = xmap[xa * 2 + 1]! * (c + 1) * PLACE_PRECISION;
            let from: number;
            let to: number;
            let solidFrom: number;
            let solidTo: number;
            if (rx * reach < SMALL_SHAPE) {
                // A shape of a few pixels: working out which it inks on this row costs
                // more than visiting the few within its reach.
                const span = rx * reach + slack;
                from = Math.max(lo, Math.floor(center - span));
                to = Math.min(hi, Math.ceil(center + span) + 1);
                solidFrom = solidTo = to;
            } else {
                const outer = rx * Math.sqrt(reach * reach - qy * qy) + slack;
                from = Math.max(lo, Math.floor(center - outer) - 1);
                to = Math.min(hi, Math.ceil(center + outer) + 2);
                solidFrom = solidTo = to;
                if (core > 0 && core * core > qy * qy) {
                    const inner = rx * Math.sqrt(core * core - qy * qy) - 1 - slack;
                    const sa = Math.max(from, xa, Math.ceil(center - inner));
                    const sb = Math.min(to, xb, Math.floor(center + inner) + 1);
                    if (inner > 0 && sb > sa) {
                        solidFrom = sa;
                        solidTo = sb;
                    }
                }
            }
            const reach2 = reach * reach;
            const core2 = core > 0 ? core * core : -1;
            const qy2 = qy * qy;
            const gy = qy * iry;
            const gy2 = gy * gy;
            for (let px = from; px < to; px += 1) {
                if (px === solidFrom) {
                    buf.fill(color, off + solidFrom, off + solidTo);
                    rowInk?.fill(1, solidFrom, solidTo);
                    px = solidTo - 1;
                    continue;
                }
                const own = px >= xa && px < xb;
                const qx = (own ? colDx[px]! : px < xa ? px - xa + first : px - (xb - 1) + last) * irx;
                const k2 = qx * qx + qy2;
                if (k2 >= reach2) continue;
                let ink = 1;
                // Inside `core` the pixel is inked whole, whatever the edge is like there.
                if (k2 > core2) {
                    const gx = qx * irx;
                    ink = softInk(Math.sqrt(k2), Math.sqrt(gx * gx + gy2));
                }
                if (ink <= 0) continue;
                if (rowInk) {
                    // The shader tries a pixel's own cell first, then the cell on its left,
                    // then the one on its right, and a later one takes the pixel only where
                    // it inks it more. Cells are painted here from left to right, so a
                    // pixel meets the cell on its left first: its own cell takes it back
                    // when it inks it as much.
                    const had = rowInk[px]!;
                    if (own ? ink < had : ink <= had) continue;
                    rowInk[px] = ink < 1 ? ink : 1;
                }
                // The edge: the color at the share of the pixel the shape inks.
                buf[off + px] = ink < 1 ? withAlpha(color, Math.round(alpha * ink)) : color;
            }
        };
        let cached = -1;
        let cachedRowPx = -1;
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
            // A row too thin to hold ellipses is filled, as tiles: the same on every pixel
            // row of a cell row, so the first is painted and copied down. (An ellipse in a
            // narrow cell is still an ellipse.)
            if (rowPx < 3) {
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
            rowInk?.fill(0, 0, wPx);
            const dy = (wc - r - 0.5) * rowPx;
            // (The frame gives a cell row one height. A row whose pixel rows disagree is
            // worked out again rather than drawn with another row's sizes.)
            if (r !== cached || rowPx !== cachedRowPx) {
                cached = r;
                cachedRowPx = rowPx;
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
                    const strength = rampStrength(scale, t);
                    // An ellipse is drawn in every column, however narrow: seen from far, a
                    // level is still one mark per column, each as tall as its value. Only a
                    // row too thin for one is filled, as a tile: such a cell inks every
                    // pixel row, and needs no radii.
                    if (rowPx < 3) {
                        cellReach[i] = Infinity;
                        continue;
                    }
                    // Each radius comes from its own side of the cell.
                    const rx = Math.max(0.75, 0.5 * xmap[xRuns[i * 3 + 1]! * 2 + 1]! * ellipseWidth(strength));
                    const ry = Math.max(ELLIPSE_MIN_RADIUS, 0.5 * rowPx * ellipseHeight(strength));
                    cellRx[i] = rx;
                    cellRy[i] = ry;
                    cellIrx[i] = 1 / rx;
                    cellIry[i] = 1 / ry;
                    // How far above and below its center the ellipse inks anything, in pixels.
                    const least = rx < ry ? rx : ry;
                    cellReach[i] = ry * (ELLIPSE_EDGE + 0.5 * (ELLIPSE_FEATHER > 1 / least ? ELLIPSE_FEATHER : 1 / least));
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
                // Most pixel rows of a cell row pass over or under a small ellipse: seen
                // from far that is most of the work, so it is settled before anything
                // else of the cell is looked at.
                if (Math.abs(dy) >= cellReach[i]!) continue;
                const color = lut[lutOff + idx]!;
                if (cellReach[i]! !== Infinity) {
                    // A cell that holds an ellipse (the others are filled, below).
                    if (xmap[xa * 2 + 1]! < 3) {
                        // An ellipse under 3 pixels wide keeps to its cell: it has no edge
                        // to speak of past it. Seen from far every column holds one, so
                        // its pixel or two are worked out here, in place.
                        const irx = cellIrx[i]!;
                        const iry = cellIry[i]!;
                        const qy = dy * iry;
                        const qy2 = qy * qy;
                        const gy = qy * iry;
                        const gy2 = gy * gy;
                        const alpha = src[(lutOff + idx) * 4 + 3]!;
                        for (let px = xa; px < xb; px += 1) {
                            const qx = colDx[px]! * irx;
                            const gx = qx * irx;
                            const ink = softInk(Math.sqrt(qx * qx + qy2), Math.sqrt(gx * gx + gy2));
                            if (ink <= 0) continue;
                            if (rowInk) {
                                // The wider ellipse of the cell on the left may ink it more.
                                if (ink < rowInk[px]!) continue;
                                rowInk[px] = ink;
                            }
                            buf[off + px] = ink < 1 ? withAlpha(color, Math.round(alpha * ink)) : color;
                        }
                        continue;
                    }
                    // An ellipse may reach into the cells that touch its own.
                    const lo = i > 0 && xRuns[i * 3 - 1] === xa ? xRuns[i * 3 - 2]! : xa;
                    const hi = i + 1 < xRunCount && xRuns[i * 3 + 4] === xb ? xRuns[i * 3 + 5]! : xb;
                    inkEllipse(off, i, xa, xb, lo, hi, c, dy, color, src[(lutOff + idx) * 4 + 3]!);
                    continue;
                }
                if (xb - xa < FILL_FROM) for (let x = off + xa; x < off + xb; x += 1) buf[x] = color;
                else buf.fill(color, off + xa, off + xb);
                rowInk?.fill(1, xa, xb);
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
        // the same for every pixel of a pixel row: worked out once per row, per column in
        // view and the one on each side of it. (The window wraps around: past its last
        // column comes its first.)
        const top = cols - 1;
        const blended: number[] = [];
        if (surface) {
            if (this.rowValues.length < cols) this.rowValues = new Float32Array(cols);
            const near = new Set<number>();
            for (let i = 0; i < xRunCount; i += 1) {
                const c = xRuns[i * 3]!;
                near.add(c === 0 ? top : c - 1);
                near.add(c);
                near.add(c === top ? 0 : c + 1);
            }
            blended.push(...near);
        }
        const rowValues = this.rowValues;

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
            for (let k = 0; k < blended.length; k += 1) rowValues[blended[k]!] = blendRows(data, blended[k]! * rows, rows, wc);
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
                        const a = rowValues[cf < 0 ? top : cf]!;
                        const b = rowValues[cf === top ? 0 : cf + 1]!;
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
 * row's. `base` is the column's offset in the window, whose rows wrap around. A missing
 * neighbour leaves the other value as it is; the empty marker when both are missing.
 */
function blendRows(data: Float32Array, base: number, rows: number, wc: number): number {
    const rc = wc - 0.5;
    const fl = Math.floor(rc);
    const va = data[base + (fl < 0 ? rows - 1 : fl)]!;
    const vb = data[base + (fl + 1 === rows ? 0 : fl + 1)]!;
    if (va < HEAT_EMPTY_BELOW) return vb;
    if (vb < HEAT_EMPTY_BELOW) return va;
    return va + (vb - va) * (rc - fl);
}
