// The heatmap's fragment shader (src/heatmap/paintGl.ts), ported to JavaScript statement for
// statement and in single precision, as a GPU runs it. Tests paint a frame with the canvas
// painter and compare it with this: the two painters are meant to draw the same pixels, and
// no test environment has a GPU to ask. Change it with the shader.
import type { HeatFrame } from '../../src/heatmap/frame';
import { LUT_SIZE } from '../../src/heatmap/palettes';
import type { HeatLook, ResolvedScale } from '../../src/heatmap/scale';

const EMPTY = -3.0e38;
const EMPTY_BELOW = -1.0e38;
const MARK = { tiles: 0, smooth: 1, beads: 2, dots: 3, surface: 4 } as const;
const f = Math.fround;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** The straight (not premultiplied) RGBA the shader gives a pixel of the pane, alpha from 0 to 255. */
export function shaderPixel(frame: HeatFrame, scale: ResolvedScale, look: HeatLook, x: number, y: number): [number, number, number, number] {
    const { win, wPx, hPx, xmap, ymap } = frame;
    const mark = MARK[look.mark];
    const cell = (c: number, r: number): number => win.data[c * win.rows + r]!;
    const blendRows = (c: number, wc: number): number => {
        const rc = f(wc - 0.5);
        const fl = Math.floor(rc);
        const va = cell(c, clamp(fl, 0, win.rows - 1));
        const vb = cell(c, clamp(fl + 1, 0, win.rows - 1));
        if (va < EMPTY_BELOW) return vb;
        if (vb < EMPTY_BELOW) return va;
        return f(va + f(f(vb - va) * f(rc - fl)));
    };
    const valueAt = (px: number, py: number): { v: number; xs: [number, number]; ys: [number, number] } => {
        const out = { v: EMPTY, xs: [-1, -1] as [number, number], ys: [-1, -1] as [number, number] };
        if (px < 0 || py < 0 || px >= wPx || py >= hPx) return out;
        out.xs = [xmap[px * 2]!, xmap[px * 2 + 1]!];
        out.ys = [ymap[py * 2]!, ymap[py * 2 + 1]!];
        if (out.xs[0] < 0 || out.ys[0] < 0) return out;
        const c = Math.trunc(out.xs[0]);
        if (mark === 1) out.v = blendRows(c, out.ys[0]);
        else {
            out.v = cell(c, Math.trunc(out.ys[0]));
            if (mark === 4 && out.v >= EMPTY_BELOW) {
                const cx = f(out.xs[0] - 0.5);
                const cf = Math.floor(cx);
                const a = blendRows(clamp(cf, 0, win.cols - 1), out.ys[0]);
                const b = blendRows(clamp(cf + 1, 0, win.cols - 1), out.ys[0]);
                out.v = a < EMPTY_BELOW ? b : b < EMPTY_BELOW ? a : f(a + f(f(b - a) * f(cx - cf)));
            }
        }
        return out;
    };
    const contours = look.contours;
    const band = (v: number): number => {
        if (!contours) return 0;
        if (contours.step > 0) return Math.floor(f(v / contours.step));
        let n = 0;
        for (let i = 0; i < contours.count; i += 1) if (v > contours.levels[i]!) n += 1;
        return n;
    };
    const curve = (v: number): number => {
        if (scale.transform === 0) return v;
        const a = Math.abs(v);
        const t = f(scale.transform === 1 ? Math.sqrt(a) : scale.transform === 2 ? Math.log(f(1 + a)) : Math.pow(a, scale.pow));
        return v < 0 ? -t : t;
    };
    const rampPosition = (v: number): number => {
        let n: number;
        let negative = false;
        if (scale.diverging) {
            const d = f(v - scale.mid);
            negative = d < 0;
            n = f(f(curve(Math.abs(d)) - scale.lo) * scale.invSpan);
        } else {
            n = f(f(curve(v) - scale.lo) * scale.invSpan);
        }
        if (n < 0) {
            if (scale.hideBelow) return -1;
            n = 0;
        }
        if (n > 1) {
            if (scale.hideAbove) return -1;
            n = 1;
        }
        if (scale.steps > 1) n = Math.min(Math.floor(f(n * scale.steps)), scale.steps - 1) / (scale.steps - 1);
        return scale.diverging ? 0.5 + (negative ? -0.5 : 0.5) * n : n;
    };

    const { v, xs, ys } = valueAt(x, y);
    if (v < EMPTY_BELOW) return [0, 0, 0, 0];
    if (contours) {
        const own = band(v);
        for (let i = 1; i <= contours.px; i += 1) {
            const right = valueAt(x + i, y).v;
            const below = valueAt(x, y + i).v;
            if ((right >= EMPTY_BELOW && band(right) !== own) || (below >= EMPTY_BELOW && band(below) !== own)) return [...contours.rgba];
        }
    }
    const t = rampPosition(v);
    if (t < 0) return [0, 0, 0, 0];
    const strength = scale.diverging ? Math.abs(t - 0.5) * 2 : t;
    const rowPx = Math.abs(ys[1]);
    const fy = ys[0] - Math.floor(ys[0]);
    let cover = 1;
    if (mark === 2) {
        const size = Math.max(1 / Math.max(rowPx, 1), 0.18 + 0.82 * strength);
        if (Math.abs(fy - 0.5) > size * 0.5) return [0, 0, 0, 0];
    } else if (mark === 3) {
        const cellW = xs[1];
        const side = Math.min(cellW, rowPx);
        if (side >= 3) {
            const radius = Math.max(0.75, 0.5 * side * (0.22 + 0.78 * strength));
            cover = radius - Math.hypot((xs[0] - Math.floor(xs[0]) - 0.5) * cellW, (fy - 0.5) * rowPx) + 0.5;
            if (cover <= 0) return [0, 0, 0, 0];
            cover = Math.min(cover, 1);
        }
    }
    const lutRow = scale.lutRows === 2 && ys[1] < 0 ? 1 : 0;
    const o = (lutRow * LUT_SIZE + Math.trunc(t * (LUT_SIZE - 1) + 0.5)) * 4;
    return [scale.lut[o]!, scale.lut[o + 1]!, scale.lut[o + 2]!, scale.lut[o + 3]! * cover];
}

/**
 * A `document` whose canvases hold what was put on them: all the canvas painter asks of
 * one. Read the pixels back from `canvas.image`.
 */
export function canvasDocument(): { createElement(tag: string): unknown } {
    return {
        createElement: () => {
            const canvas = {
                width: 0,
                height: 0,
                image: null as ImageData | null,
                getContext: () => ({
                    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
                    putImageData: (image: ImageData) => void (canvas.image = image),
                }),
            };
            return canvas;
        },
    };
}
