// The heatmap's renderer layer: one per heatmap on a chart. It turns the grid into the
// frame, hands the frame to a painter, copies the painter's image onto its own canvas,
// and draws what belongs with the cells (value labels, the profile). What must sit above
// the candles — the pointer readout, the color bar — is the overlay layer's (overlay.ts),
// which reads the state this layer leaves in `shown`.
import type { VelaTheme } from '../core/options';
import type { PaneBounds } from '../renderers/native/core/CoordinateSystem';
import { beginPlotFrame } from '../renderers/native/core/plotDirection';
import type { RendererLayerArgs, RendererLayerInstance } from '../renderers/native/layers';
import { HeatFramer, type HeatFrame } from './frame';
import { HEAT_EMPTY_BELOW, type HeatmapGrid } from './grid';
import { CanvasHeatPainter, type HeatImage, type HeatPainter } from './paint2d';
import { GlHeatPainter, gpuHeatmapAvailable, gpuHeatmapMaxSide } from './paintGl';
import { colorIndex, lutCss, lutLuminance, rampPosition, rampStrength, resolveContours, resolveScale, type HeatLook, type ResolvedScale } from './scale';
import type { HeatmapView } from './types';

/** What a heatmap's data side hands its layer through the data channel. */
export interface HeatmapPayload {
    grid: HeatmapGrid;
    view: HeatmapView;
    /** Ask the chart for another frame (a late result, a restored GPU context). */
    poke(): void;
}

/** What the last painted frame showed, for the overlay layer. */
export interface ShownHeatmap {
    frame: HeatFrame;
    scale: ResolvedScale;
    grid: HeatmapGrid;
    view: HeatmapView;
    bounds: PaneBounds;
    format: (value: number) => string;
    /** The frame clock of the data frame that produced it. */
    stamp: number;
    /** Which painter drew it. */
    painter: HeatPainter['kind'];
    /** The price the two ramps split at, or `null`. */
    splitPrice: number | null;
}

/** How long automatic color bounds are kept while the data keeps changing. A scale that
 *  re-read its bounds on every live tick would make every color drift. */
const AUTO_BOUNDS_MS = 1000;
const CANVAS_MAX_SIDE = 8192;
const LABEL_MIN_W = 30;
const LABEL_MIN_H = 10;
const LABEL_BUDGET = 2500;

const layersByRenderer = new WeakMap<object, Set<HeatmapLayer>>();

/** The heatmap layers painting on one renderer, keyed by its coordinate system (the one
 *  object every layer of a renderer is handed). */
export function heatmapLayersOn(coords: object): ReadonlySet<HeatmapLayer> | undefined {
    return layersByRenderer.get(coords);
}

function isPayload(data: unknown): data is HeatmapPayload {
    const p = data as HeatmapPayload | undefined;
    return !!p && typeof p === 'object' && typeof p.grid?.column === 'function' && typeof p.view === 'object';
}

export function gapOf(view: HeatmapView): readonly [number, number] {
    const g = view.gap;
    const pair: readonly [number, number] = typeof g === 'number' ? [g, g] : (g ?? [0, 0]);
    // A blended edge is no edge to leave a gap at.
    if (view.mark === 'surface') return [0, 0];
    return view.mark === 'smooth' ? [pair[0], 0] : pair;
}

export class HeatmapLayer implements RendererLayerInstance {
    /** Set by each paint, cleared when the heatmap has nothing to show. */
    shown: ShownHeatmap | null = null;

    private canvas: HTMLCanvasElement | null = null;
    private ctx: CanvasRenderingContext2D | null = null;
    private readonly framer = new HeatFramer();
    private gl: GlHeatPainter | null = null;
    private cpu: CanvasHeatPainter | null = null;
    private home: object | null = null;
    private payload: HeatmapPayload | null = null;

    private scale: ResolvedScale | null = null;
    private scaleKey = '';
    private scaleGrid: HeatmapGrid | null = null;
    private scaleVersion = -1;
    private scaleStructure = -1;
    private scaleAt = 0;
    private boundsTimer: ReturnType<typeof setTimeout> | null = null;
    /** Whether the canvas holds anything to clear. */
    private inked = false;

    mount(canvas: HTMLCanvasElement): void {
        this.canvas = canvas;
        this.ctx = null;
    }

    render(args: RendererLayerArgs): void {
        const canvas = this.canvas;
        if (!canvas) return;
        if (!this.home) {
            this.home = args.coords;
            let set = layersByRenderer.get(args.coords);
            if (!set) layersByRenderer.set(args.coords, (set = new Set()));
            set.add(this);
        }
        const payload = isPayload(args.data) ? args.data : null;
        this.payload = payload;

        // A layer with nothing on it (the idle base layer of a type, a hidden heatmap) has
        // nothing to clear either.
        if (this.inked) {
            const clearCtx = this.ctx ?? (this.ctx = canvas.getContext('2d'));
            if (clearCtx) {
                clearCtx.setTransform(1, 0, 0, 1, 0, 0);
                clearCtx.clearRect(0, 0, canvas.width, canvas.height);
            }
            this.inked = false;
        }
        this.shown = null;
        if (!payload) {
            this.release();
            return;
        }

        const { grid, view } = payload;
        const scale = this.resolve(payload, args.nowMs);
        const lastClose = args.bars[args.bars.length - 1]?.close;
        const splitPrice = scale.splitAt === 'last' ? (lastClose ?? null) : scale.splitAt;
        const wantGl = view.backend !== 'canvas2d' && gpuHeatmapAvailable(view.backend === 'webgl2');
        const frame = this.framer.compute({
            grid,
            coords: args.coords,
            scale: args.scale,
            bounds: args.bounds,
            gap: gapOf(view),
            extendLast: view.extendLast === true,
            maxSide: wantGl ? gpuHeatmapMaxSide() : CANVAS_MAX_SIDE,
            splitPrice,
        });
        if (!frame) return;

        const mark = view.mark ?? 'tiles';
        const look: HeatLook = { mark, contours: resolveContours(view.contours, frame.dpr, args.theme.textColor) };
        let image: HeatImage | null = null;
        let painter: HeatPainter['kind'] = 'webgl2';
        if (wantGl) image = (this.gl ??= new GlHeatPainter(() => this.repaint())).paint(frame, scale, look);
        // The GPU painter declines while its context is lost; the canvas painter covers the gap.
        if (!image && view.backend !== 'webgl2') {
            image = (this.cpu ??= new CanvasHeatPainter()).paint(frame, scale, look);
            painter = 'canvas2d';
        }
        if (!image) return;
        const ctx = this.ctx ?? (this.ctx = canvas.getContext('2d'));
        if (!ctx) return;
        this.inked = true;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = Math.min(1, Math.max(0, view.opacity ?? 1));
        ctx.imageSmoothingEnabled = image.smooth;
        ctx.drawImage(image.source, 0, 0, image.width, image.height, 0, frame.topPx, frame.wPx, frame.hPx);
        ctx.globalAlpha = 1;

        const format = view.format ?? ((v: number): string => args.i18n.format.compact(v, { decimals: 2 }));
        this.shown = { frame, scale, grid, view, bounds: args.bounds, format, stamp: args.nowMs, painter, splitPrice };

        if (!view.labels && !view.profile) return;
        beginPlotFrame(ctx, frame.dpr);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, args.bounds.top, args.coords.width, args.bounds.height);
        ctx.clip();
        if (view.profile) this.paintProfile(ctx, args, this.shown, splitPrice);
        // Blended marks have no one value per cell to print.
        if (view.labels && mark !== 'smooth' && mark !== 'surface') this.paintLabels(ctx, this.shown, args.theme);
        ctx.restore();
    }

    /** Ask the chart for a frame (a restored GPU context, color bounds that are due). */
    private repaint(): void {
        this.payload?.poke();
    }

    /**
     * Let go of everything held for the heatmap that was shown: the window of its cells,
     * the painters' buffers and textures, its scale. The layer outlives the heatmap (a
     * type's base layer lives as long as the chart), and would keep its grid reachable.
     */
    private release(): void {
        if (this.boundsTimer !== null) clearTimeout(this.boundsTimer);
        this.boundsTimer = null;
        this.framer.reset();
        this.gl?.dispose();
        this.cpu?.dispose();
        this.gl = null;
        this.cpu = null;
        this.scale = null;
        this.scaleGrid = null;
        this.scaleKey = '';
    }

    destroy(): void {
        if (this.home) layersByRenderer.get(this.home)?.delete(this);
        this.release();
        this.shown = null;
        this.payload = null;
        this.canvas = null;
        this.ctx = null;
    }

    private resolve(payload: HeatmapPayload, nowMs: number): ResolvedScale {
        const options = payload.view.scale ?? {};
        const grid = payload.grid;
        const key = JSON.stringify(options);
        const auto = options.min === undefined || options.max === undefined;
        const changed = grid.version !== this.scaleVersion;
        const due = auto && changed && (grid.structure !== this.scaleStructure || nowMs - this.scaleAt >= AUTO_BOUNDS_MS);
        if (!this.scale || key !== this.scaleKey || grid !== this.scaleGrid || due) {
            this.scale = resolveScale(options, auto ? grid.sample() : []);
            this.scaleKey = key;
            this.scaleGrid = grid;
            this.scaleVersion = grid.version;
            this.scaleStructure = grid.structure;
            this.scaleAt = nowMs;
        } else if (auto && changed && this.boundsTimer === null) {
            // The bounds are older than the data. If no frame comes on its own, ask for one.
            this.boundsTimer = setTimeout(() => {
                this.boundsTimer = null;
                this.repaint();
            }, AUTO_BOUNDS_MS);
        }
        return this.scale;
    }

    /** Each cell's value inside it, where the cell is large enough to hold the text. */
    private paintLabels(ctx: CanvasRenderingContext2D, shown: ShownHeatmap, theme: VelaTheme): void {
        const { frame, scale, view, format } = shown;
        const { win, ymap, xRuns, xRunCount, hPx, dpr, topPx } = frame;
        // A bead, a dot or an ellipse leaves most of its cell to the chart's background: the
        // text reads against that, not against the mark's color.
        const onBackground = view.mark === 'beads' || view.mark === 'dots' || view.mark === 'ellipses';
        const fixed = (typeof view.labels === 'object' ? view.labels.color : undefined) ?? (onBackground ? theme.textColor : undefined);
        ctx.font = `10px ${theme.fontFamily}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        let budget = LABEL_BUDGET;
        for (let ya = 0; ya < hPx && budget > 0; ) {
            const wc = ymap[ya * 2]!;
            const r = Math.floor(wc);
            let yb = ya + 1;
            while (yb < hPx && Math.floor(ymap[yb * 2]!) === r) yb += 1;
            if (wc >= 0 && (yb - ya) / dpr >= LABEL_MIN_H) {
                const lutRow = ymap[ya * 2 + 1]! < 0 ? 1 : 0;
                const cy = (topPx + (ya + yb) / 2) / dpr;
                for (let i = 0; i < xRunCount && budget > 0; i += 1) {
                    const w = (xRuns[i * 3 + 2]! - xRuns[i * 3 + 1]!) / dpr;
                    if (w < LABEL_MIN_W) continue;
                    const v = win.data[xRuns[i * 3]! * win.rows + r]!;
                    if (v < HEAT_EMPTY_BELOW) continue;
                    const idx = colorIndex(scale, v);
                    if (idx < 0) continue;
                    const text = format(v);
                    if (text.length * 6 > w - 4) continue;
                    ctx.fillStyle = fixed ?? (lutLuminance(scale, idx, lutRow) > 0.55 ? '#000000' : '#ffffff');
                    ctx.fillText(text, (xRuns[i * 3 + 1]! + xRuns[i * 3 + 2]!) / 2 / dpr, cy);
                    budget -= 1;
                }
            }
            ya = yb;
        }
    }

    /** The newest column as bars against the right edge, colored like its cells. */
    private paintProfile(ctx: CanvasRenderingContext2D, args: RendererLayerArgs, shown: ShownHeatmap, splitPrice: number | null): void {
        const { grid, scale, view, frame } = shown;
        const col = grid.column(0, grid.firstIndex + grid.size - 1);
        if (!col || col.values.length === 0) return;
        const share = typeof view.profile === 'object' && view.profile.width ? view.profile.width : 0.12;
        const maxW = args.coords.width * Math.min(0.6, Math.max(0.02, share));
        const right = args.coords.width;
        // One bar per window row, so rows thinner than a pixel combine the way the cells do.
        const group = frame.win.rowFactor;
        const from = Math.max(col.row0, frame.win.r0 * group);
        const to = Math.min(col.row0 + col.values.length, (frame.win.r0 + frame.win.rows) * group);
        ctx.globalAlpha = 0.85 * Math.min(1, Math.max(0, view.opacity ?? 1));
        for (let row = Math.floor(from / group) * group; row < to; row += group) {
            let v = -Infinity;
            let any = false;
            for (let k = Math.max(row, col.row0); k < Math.min(row + group, col.row0 + col.values.length); k += 1) {
                const x = col.values[k - col.row0]!;
                if (x < HEAT_EMPTY_BELOW) continue;
                if (!any || Math.abs(x) > Math.abs(v)) v = x;
                any = true;
            }
            if (!any) continue;
            const t = rampPosition(scale, v);
            if (t < 0) continue;
            const low = grid.rowLow(row);
            const high = grid.rowLow(row + group);
            const y0 = args.coords.priceToY(high, args.scale, args.bounds);
            const y1 = args.coords.priceToY(low, args.scale, args.bounds);
            const top = Math.min(y0, y1);
            const h = Math.max(1 / frame.dpr, Math.abs(y1 - y0) - (Math.abs(y1 - y0) > 3 ? 1 : 0));
            const w = Math.max(1, maxW * rampStrength(scale, t));
            ctx.fillStyle = lutCss(scale, (t * 255 + 0.5) | 0, splitPrice !== null && (low + high) / 2 < splitPrice ? 1 : 0);
            ctx.fillRect(right - w, top, w, h);
        }
        ctx.globalAlpha = 1;
    }
}
