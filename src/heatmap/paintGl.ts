// The GPU painter. The window's values sit in a float texture and the color is worked out
// per pixel in the fragment shader, so a pan, a zoom or a change of the color scale
// uploads no cell it already sent: only the two small pixel maps, the columns and rows that
// came into view, and a live tick's one column.
//
// Every heatmap on the page paints through ONE WebGL2 context, on a canvas that is never
// in the document, and copies the result onto its own layer canvas. Browsers keep only a
// limited number of live contexts per page and drop the oldest past it; a context per
// heatmap would use that budget up in a multi-chart layout. It also leaves each layer
// canvas a plain 2D canvas, which is what the renderer's own handling of layer canvases
// expects.
import type { HeatFrame, HeatWindow, HeatWrite } from './frame';
import { LUT_SIZE } from './palettes';
import type { HeatImage, HeatPainter } from './paint2d';
import { ELLIPSE_EDGE, ELLIPSE_FEATHER, ELLIPSE_MIN_RADIUS, MAX_CONTOUR_LEVELS, MAX_CONTOUR_PX, type HeatLook, type ResolvedScale } from './scale';
import type { HeatmapMark } from './types';

const MARK: Record<HeatmapMark, number> = { tiles: 0, smooth: 1, beads: 2, dots: 3, surface: 4, ellipses: 5 };

const VERTEX = `#version 300 es
void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// Mirrors scale.ts (`rampPosition`, `colorIndex`, `contourBand`, `dotSize`, `beadSize`,
// `ellipseWidth`, `ellipseHeight`) line for line, and holds the value and mark rules the
// canvas painter follows: that one arranges the same arithmetic to visit fewer pixels, and
// must give the same ones. Change them together.
const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uData;
uniform sampler2D uX;
uniform sampler2D uY;
uniform sampler2D uLut;
uniform int uCanvasH;
uniform ivec2 uPane;
uniform int uRows;
uniform int uCols;
uniform int uMark;
uniform int uLutRows;
uniform int uTransform;
uniform float uPow;
uniform float uLo;
uniform float uInvSpan;
uniform float uMid;
uniform int uDiverging;
uniform int uHideBelow;
uniform int uHideAbove;
uniform int uSteps;
uniform int uContourPx;
uniform int uLevelCount;
uniform float uLevels[${MAX_CONTOUR_LEVELS}];
uniform float uContourStep;
uniform vec4 uContourColor;
out vec4 o;
const float EMPTY = -3.0e38;
const float EMPTY_BELOW = -1.0e38;
const float FEATHER = ${ELLIPSE_FEATHER};
const float EDGE = ${ELLIPSE_EDGE};
const float MIN_RADIUS = ${ELLIPSE_MIN_RADIUS};

float cell(int c, int r) {
    return texelFetch(uData, ivec2(r, c), 0).r;
}

float blendRows(int c, float wc) {
    float rc = wc - 0.5;
    float fl = floor(rc);
    // The window wraps around: the row under slot 0 is in the last one.
    int below = int(fl) < 0 ? uRows - 1 : int(fl);
    float va = cell(c, below);
    float vb = cell(c, below + 1 == uRows ? 0 : below + 1);
    if (va < EMPTY_BELOW) return vb;
    if (vb < EMPTY_BELOW) return va;
    return va + (vb - va) * (rc - fl);
}

// The value shown at a pixel of the pane, and its map entries. EMPTY where there is none.
float valueAt(ivec2 p, out vec2 xs, out vec2 ys) {
    xs = vec2(-1.0);
    ys = vec2(-1.0);
    if (p.x < 0 || p.y < 0 || p.x >= uPane.x || p.y >= uPane.y) return EMPTY;
    xs = texelFetch(uX, ivec2(p.x, 0), 0).rg;
    ys = texelFetch(uY, ivec2(p.y, 0), 0).rg;
    if (xs.x < 0.0 || ys.x < 0.0) return EMPTY;
    int c = int(xs.x);
    if (uMark == 1) return blendRows(c, ys.x);
    float v = cell(c, int(ys.x));
    if (uMark != 4 || v < EMPTY_BELOW) return v;
    float cx = xs.x - 0.5;
    float cf = floor(cx);
    int left = int(cf) < 0 ? uCols - 1 : int(cf);
    float a = blendRows(left, ys.x);
    float b = blendRows(left + 1 == uCols ? 0 : left + 1, ys.x);
    if (a < EMPTY_BELOW) return b;
    if (b < EMPTY_BELOW) return a;
    return a + (b - a) * (cx - cf);
}

int band(float v) {
    if (uContourStep > 0.0) return int(floor(v / uContourStep));
    int n = 0;
    for (int i = 0; i < ${MAX_CONTOUR_LEVELS}; i++) {
        if (i < uLevelCount && v > uLevels[i]) n++;
    }
    return n;
}

float curve(float v) {
    if (uTransform == 0) return v;
    float a = abs(v);
    float t = uTransform == 1 ? sqrt(a) : uTransform == 2 ? log(1.0 + a) : pow(a, uPow);
    return v < 0.0 ? -t : t;
}

float rampPosition(float v) {
    float n;
    bool negative = false;
    if (uDiverging == 1) {
        float d = v - uMid;
        negative = d < 0.0;
        n = (curve(abs(d)) - uLo) * uInvSpan;
    } else {
        n = (curve(v) - uLo) * uInvSpan;
    }
    if (n < 0.0) {
        if (uHideBelow == 1) return -1.0;
        n = 0.0;
    }
    if (n > 1.0) {
        if (uHideAbove == 1) return -1.0;
        n = 1.0;
    }
    if (uSteps > 1) n = min(floor(n * float(uSteps)), float(uSteps - 1)) / float(uSteps - 1);
    return uDiverging == 1 ? 0.5 + (negative ? -0.5 : 0.5) * n : n;
}

float strengthOf(float t) {
    return uDiverging == 1 ? abs(t - 0.5) * 2.0 : t;
}

// How much of a pixel a disc or an ellipse inks, from the pixel's offset from its center.
// A hard shape has an edge a pixel wide. A soft one fades over the outer FEATHER of its
// radius, or over a pixel where that is wider, around the same middle (EDGE).
float roundInk(vec2 d, vec2 radii, bool soft) {
    vec2 q = d / radii;
    float k = length(q);
    float g = length(q / radii);
    // The distance to the edge, to the first order: exact for a disc.
    if (!soft) return clamp(0.5 - (g > 0.0 ? k * (k - 1.0) / g : -min(radii.x, radii.y)), 0.0, 1.0);
    // g / k is the length of one pixel, measured in radii.
    float band = k > 0.0 ? max(FEATHER, g / k) : FEATHER;
    float u = clamp((k - (EDGE - 0.5 * band)) / band, 0.0, 1.0);
    return 1.0 - u * u * (3.0 - 2.0 * u);
}

vec2 ellipseRadii(float cellW, float rowPx, float strength) {
    return max(vec2(0.75, MIN_RADIUS), 0.5 * vec2(cellW * (1.0 + 0.27 * strength), rowPx * min(1.0, 0.12 + strength)));
}

// The window column at a pixel column of the pane: -1 between cells, -2 off the pane.
int columnAt(int x) {
    if (x < 0 || x >= uPane.x) return -2;
    float c = texelFetch(uX, ivec2(x, 0), 0).r;
    return c < 0.0 ? -1 : int(c);
}

void main() {
    o = vec4(0.0);
    ivec2 fc = ivec2(gl_FragCoord.xy);
    ivec2 p = ivec2(fc.x, uCanvasH - 1 - fc.y);
    vec2 xs;
    vec2 ys;
    float v = valueAt(p, xs, ys);
    bool empty = v < EMPTY_BELOW;
    // An empty cell shows nothing of its own, but an ellipse beside it may reach into it.
    if (empty && (uMark != 5 || xs.x < 0.0 || ys.x < 0.0)) return;
    if (!empty && uContourPx > 0) {
        int own = band(v);
        vec2 tx;
        vec2 ty;
        for (int i = 1; i <= ${MAX_CONTOUR_PX}; i++) {
            if (i > uContourPx) break;
            float right = valueAt(p + ivec2(i, 0), tx, ty);
            float below = valueAt(p + ivec2(0, i), tx, ty);
            if ((right >= EMPTY_BELOW && band(right) != own) || (below >= EMPTY_BELOW && band(below) != own)) {
                o = uContourColor;
                return;
            }
        }
    }
    float t = empty ? -1.0 : rampPosition(v);
    if (t < 0.0 && uMark != 5) return;
    float rowPx = abs(ys.y);
    float fy = ys.x - floor(ys.x);
    float cover = 1.0;
    if (uMark == 2) {
        float size = max(1.0 / max(rowPx, 1.0), 0.18 + 0.82 * strengthOf(t));
        if (abs(fy - 0.5) > size * 0.5) return;
    } else if (uMark == 3) {
        float cellW = xs.y;
        float side = min(cellW, rowPx);
        if (side >= 3.0) {
            vec2 d = vec2((xs.x - floor(xs.x) - 0.5) * cellW, (fy - 0.5) * rowPx);
            cover = roundInk(d, vec2(max(0.75, 0.5 * side * (0.22 + 0.78 * strengthOf(t)))), false);
            if (cover <= 0.0) return;
        }
    } else if (uMark == 5) {
        float cellW = xs.y;
        float fx = xs.x - floor(xs.x);
        float dy = (fy - 0.5) * rowPx;
        // Every column has its ellipse, however narrow: seen from far, a level is still one
        // mark per column, each as tall as its value. Only a row too thin for one is filled.
        if (t < 0.0) cover = 0.0;
        else if (rowPx >= 3.0) cover = roundInk(vec2((fx - 0.5) * cellW, dy), ellipseRadii(cellW, rowPx, strengthOf(t)), true);
        // The ellipses of the cells on each side reach into this one when they are wider
        // than their cell. Where two meet, the pixel shows the one that inks it more. A
        // pixel its own cell inks whole has nothing to gain from them, and in a row too
        // thin for ellipses no cell reaches out: neither looks.
        int own = int(xs.x);
        for (int s = 0; s < 2; s++) {
            if (cover >= 1.0 || rowPx < 3.0) break;
            int side = s == 0 ? -1 : 1;
            // The pixel column just past this cell's edge: placed from where the pixel sits
            // in the cell, then stepped onto the exact one.
            int n = int(floor(float(p.x) + 1.0 + (side < 0 ? -fx : 1.0 - fx) * cellW)) + (side < 0 ? -1 : 0);
            for (int i = 0; i < 4; i++) {
                if (columnAt(n) == own) n += side;
                else if (columnAt(n - side) != own) n -= side;
                else break;
            }
            if (n < 0 || n >= uPane.x) continue;
            vec2 nxs = texelFetch(uX, ivec2(n, 0), 0).rg;
            // An ellipse under 3 pixels wide keeps to its cell: it has no edge to speak of
            // past it. So does every cell of a row too thin for ellipses.
            if (nxs.x < 0.0 || min(nxs.y, rowPx) < 3.0) continue;
            float nv = cell(int(nxs.x), int(ys.x));
            if (nv < EMPTY_BELOW) continue;
            float nt = rampPosition(nv);
            if (nt < 0.0) continue;
            float ink = roundInk(vec2(float(p.x - n) + (nxs.x - floor(nxs.x) - 0.5) * nxs.y, dy), ellipseRadii(nxs.y, rowPx, strengthOf(nt)), true);
            if (ink > cover) {
                cover = ink;
                t = nt;
            }
        }
        if (cover <= 0.0) return;
    }
    int lutRow = uLutRows == 2 && ys.y < 0.0 ? 1 : 0;
    vec4 k = texelFetch(uLut, ivec2(int(t * ${LUT_SIZE - 1}.0 + 0.5), lutRow), 0);
    o = vec4(k.rgb * k.a, k.a) * cover;
}`;

const UNIFORMS = [
    'uData',
    'uX',
    'uY',
    'uLut',
    'uCanvasH',
    'uPane',
    'uRows',
    'uCols',
    'uMark',
    'uLutRows',
    'uTransform',
    'uPow',
    'uLo',
    'uInvSpan',
    'uMid',
    'uDiverging',
    'uHideBelow',
    'uHideAbove',
    'uSteps',
    'uContourPx',
    'uLevelCount',
    'uLevels',
    'uContourStep',
    'uContourColor',
] as const;
type UniformName = (typeof UNIFORMS)[number];

/** The page's one heatmap context. */
class SharedContext {
    readonly canvas: HTMLCanvasElement;
    readonly gl: WebGL2RenderingContext;
    program: WebGLProgram | null = null;
    uniforms = {} as Record<UniformName, WebGLUniformLocation | null>;
    lost = false;
    failed = false;
    /** Counts the context's lives: every texture made in an earlier one is gone. */
    generation = 1;
    maxTexture = 2048;
    readonly restored = new Set<() => void>();

    constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
        this.canvas = canvas;
        this.gl = gl;
        canvas.addEventListener('webglcontextlost', (e) => {
            e.preventDefault(); // without it the browser never restores the context
            this.lost = true;
        });
        canvas.addEventListener('webglcontextrestored', () => {
            this.lost = false;
            this.generation += 1;
            this.build();
            for (const cb of [...this.restored]) cb();
        });
        this.build();
    }

    private build(): void {
        const gl = this.gl;
        const compile = (type: number, src: string): WebGLShader | null => {
            const s = gl.createShader(type);
            if (!s) return null;
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (gl.getShaderParameter(s, gl.COMPILE_STATUS)) return s;
            console.warn('[vela] heatmap shader failed to compile; using the canvas painter.', gl.getShaderInfoLog(s));
            gl.deleteShader(s);
            return null;
        };
        this.program = null;
        const vs = compile(gl.VERTEX_SHADER, VERTEX);
        const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
        const program = vs && fs ? gl.createProgram() : null;
        if (!program || !vs || !fs) {
            this.failed = true;
            return;
        }
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            console.warn('[vela] heatmap shader failed to link; using the canvas painter.', gl.getProgramInfoLog(program));
            this.failed = true;
            return;
        }
        this.failed = false;
        this.program = program;
        for (const name of UNIFORMS) this.uniforms[name] = gl.getUniformLocation(program, name);
        gl.useProgram(program);
        gl.uniform1i(this.uniforms.uData, 0);
        gl.uniform1i(this.uniforms.uX, 1);
        gl.uniform1i(this.uniforms.uY, 2);
        gl.uniform1i(this.uniforms.uLut, 3);
        this.maxTexture = Math.min(8192, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
        gl.disable(gl.BLEND);
        gl.disable(gl.DEPTH_TEST);
        gl.clearColor(0, 0, 0, 0);
    }
}

let shared: SharedContext | null | undefined;
/** The shared context runs on a software rasterizer: WebGL2 without a GPU behind it. */
let software = false;
/** The names WebGL implementations that run on the CPU report. */
const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|software|basic render/i;

function rendererName(gl: WebGL2RenderingContext): string {
    const plain = String(gl.getParameter(gl.RENDERER) ?? '');
    // Some browsers answer with a placeholder here and keep the name behind an extension;
    // others answer with the name, and warn in the console when the extension is asked for.
    if (!/^webkit webgl$/i.test(plain.trim()) && plain !== '') return plain;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return String((info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null) ?? plain);
}

function sharedContext(): SharedContext | null {
    if (shared !== undefined) return shared;
    shared = null;
    if (typeof document === 'undefined') return null;
    const attributes: WebGLContextAttributes = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false };
    try {
        const canvas = document.createElement('canvas');
        // First ask for a context only if it is hardware-accelerated; a context the
        // browser grants only without that condition is a software one.
        let gl = canvas.getContext('webgl2', { ...attributes, failIfMajorPerformanceCaveat: true });
        if (!gl) {
            gl = canvas.getContext('webgl2', attributes);
            software = gl !== null;
        }
        // Some setups grant a software context without calling it a caveat: its name tells.
        if (gl && !software) software = SOFTWARE_RENDERER.test(rendererName(gl));
        if (gl) {
            const ctx = new SharedContext(canvas, gl);
            if (!ctx.failed) shared = ctx;
        }
    } catch {
        shared = null;
    }
    return shared;
}

/**
 * Whether the GPU painter is the one to use on this device. On a software rasterizer it
 * runs, but far slower than the canvas painter (measured: over 100 ms a frame against 4),
 * so it is used there only when `force` asks for it by name.
 */
export function gpuHeatmapAvailable(force = false): boolean {
    const s = sharedContext();
    return s !== null && !s.failed && (force || !software);
}

/** Whether the GPU painter would run on a software rasterizer here. */
export function gpuHeatmapIsSoftware(): boolean {
    return sharedContext() !== null && software;
}

/** The largest window side the GPU painter accepts on this device (0 without a GPU painter). */
export function gpuHeatmapMaxSide(): number {
    return sharedContext()?.maxTexture ?? 0;
}

/** The shared context itself, for a test that makes the browser drop it and bring it back. */
export function gpuHeatmapContext(): WebGL2RenderingContext | null {
    return sharedContext()?.gl ?? null;
}

export class GlHeatPainter implements HeatPainter {
    readonly kind = 'webgl2' as const;
    private generation = 0;
    private texData: WebGLTexture | null = null;
    private texX: WebGLTexture | null = null;
    private texY: WebGLTexture | null = null;
    private texLut: WebGLTexture | null = null;
    private winId = 0;
    private winRev = 0;
    private xSize = 0;
    private ySize = 0;
    private lutId = -1;
    private readonly onRestored: () => void;

    /** `onRestored` runs when a lost context came back: ask for a repaint. */
    constructor(onRestored: () => void = () => {}) {
        this.onRestored = onRestored;
        sharedContext()?.restored.add(this.onRestored);
    }

    paint(frame: HeatFrame, scale: ResolvedScale, look: HeatLook): HeatImage | null {
        const s = sharedContext();
        if (!s || s.lost || s.failed || !s.program || s.gl.isContextLost()) return null;
        const gl = s.gl;
        const { win, wPx, hPx } = frame;
        if (win.rows > s.maxTexture || win.cols > s.maxTexture || wPx > s.maxTexture || hPx > s.maxTexture) return null;
        if (this.generation !== s.generation) {
            this.generation = s.generation;
            this.texData = this.texX = this.texY = this.texLut = null;
            this.winId = 0;
            this.xSize = this.ySize = 0;
            this.lutId = -1;
        }
        // The canvas only grows: charts of different sizes share it without resizing it
        // back and forth, and each paints in its top-left corner.
        if (s.canvas.width < wPx || s.canvas.height < hPx) {
            s.canvas.width = Math.max(s.canvas.width, wPx);
            s.canvas.height = Math.max(s.canvas.height, hPx);
        }
        const canvasH = s.canvas.height;
        gl.viewport(0, canvasH - hPx, wPx, hPx);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, canvasH - hPx, wPx, hPx);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(s.program);

        // The window: one texture row per window column, so a column is one contiguous upload.
        gl.activeTexture(gl.TEXTURE0);
        this.texData ??= this.texture(gl);
        gl.bindTexture(gl.TEXTURE_2D, this.texData);
        if (win.id !== this.winId) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, win.rows, win.cols, 0, gl.RED, gl.FLOAT, win.data);
        } else if (win.rev === this.winRev + 1) {
            for (const write of win.writes) this.upload(gl, win, write);
        } else if (win.rev !== this.winRev) {
            this.upload(gl, win, { c0: 0, c1: win.cols, s0: 0, s1: win.rows });
        }
        this.winId = win.id;
        this.winRev = win.rev;

        gl.activeTexture(gl.TEXTURE1);
        this.texX ??= this.texture(gl);
        gl.bindTexture(gl.TEXTURE_2D, this.texX);
        if (this.xSize !== wPx) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, wPx, 1, 0, gl.RG, gl.FLOAT, frame.xmap.subarray(0, wPx * 2));
            this.xSize = wPx;
        } else {
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, wPx, 1, gl.RG, gl.FLOAT, frame.xmap.subarray(0, wPx * 2));
        }

        gl.activeTexture(gl.TEXTURE2);
        this.texY ??= this.texture(gl);
        gl.bindTexture(gl.TEXTURE_2D, this.texY);
        if (this.ySize !== hPx) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, hPx, 1, 0, gl.RG, gl.FLOAT, frame.ymap.subarray(0, hPx * 2));
            this.ySize = hPx;
        } else {
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, hPx, 1, gl.RG, gl.FLOAT, frame.ymap.subarray(0, hPx * 2));
        }

        gl.activeTexture(gl.TEXTURE3);
        this.texLut ??= this.texture(gl);
        gl.bindTexture(gl.TEXTURE_2D, this.texLut);
        if (this.lutId !== scale.id) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, LUT_SIZE, scale.lutRows, 0, gl.RGBA, gl.UNSIGNED_BYTE, scale.lut.subarray(0, LUT_SIZE * 4 * scale.lutRows));
            this.lutId = scale.id;
        }

        const u = s.uniforms;
        gl.uniform1i(u.uCanvasH, canvasH);
        gl.uniform2i(u.uPane, wPx, hPx);
        gl.uniform1i(u.uRows, win.rows);
        gl.uniform1i(u.uCols, win.cols);
        gl.uniform1i(u.uMark, MARK[look.mark]);
        gl.uniform1i(u.uLutRows, scale.lutRows);
        gl.uniform1i(u.uTransform, scale.transform);
        gl.uniform1f(u.uPow, scale.pow);
        gl.uniform1f(u.uLo, scale.lo);
        gl.uniform1f(u.uInvSpan, scale.invSpan);
        gl.uniform1f(u.uMid, scale.mid);
        gl.uniform1i(u.uDiverging, scale.diverging ? 1 : 0);
        gl.uniform1i(u.uHideBelow, scale.hideBelow ? 1 : 0);
        gl.uniform1i(u.uHideAbove, scale.hideAbove ? 1 : 0);
        gl.uniform1i(u.uSteps, scale.steps);
        const contours = look.contours;
        gl.uniform1i(u.uContourPx, contours ? contours.px : 0);
        if (contours) {
            const [r, g, b, a] = contours.rgba;
            gl.uniform1i(u.uLevelCount, contours.count);
            gl.uniform1fv(u.uLevels, contours.levels);
            gl.uniform1f(u.uContourStep, contours.step);
            gl.uniform4f(u.uContourColor, (r * a) / 65025, (g * a) / 65025, (b * a) / 65025, a / 255);
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        return { source: s.canvas, width: wPx, height: hPx, smooth: false };
    }

    dispose(): void {
        const s = sharedContext();
        if (!s) return;
        s.restored.delete(this.onRestored);
        if (this.generation === s.generation && !s.lost) {
            for (const t of [this.texData, this.texX, this.texY, this.texLut]) if (t) s.gl.deleteTexture(t);
        }
        this.texData = this.texX = this.texY = this.texLut = null;
    }

    /** Send a block of the window's store to its place in the bound texture. */
    private upload(gl: WebGL2RenderingContext, win: HeatWindow, { c0, c1, s0, s1 }: HeatWrite): void {
        const { rows, data } = win;
        if (s0 === 0 && s1 === rows) {
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, c0, rows, c1 - c0, gl.RED, gl.FLOAT, data.subarray(c0 * rows, c1 * rows));
            return;
        }
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, rows);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, s0, c0, s1 - s0, c1 - c0, gl.RED, gl.FLOAT, data.subarray(c0 * rows + s0, (c1 - 1) * rows + s1));
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    }

    private texture(gl: WebGL2RenderingContext): WebGLTexture | null {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
    }
}
