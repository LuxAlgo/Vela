// The heatmaps' overlay layer: what has to read above the candles whatever depth the
// heatmap itself sits at — the outline and readout of the cell under the pointer, the
// magnifier, the color bar. One instance per chart serves every heatmap on it.
import type { VelaTheme } from '../core/options';
import type { Translator } from '../core/i18n/types';
import { beginPlotFrame } from '../renderers/native/core/plotDirection';
import type { RendererLayerArgs, RendererLayerInstance } from '../renderers/native/layers';
import { frameCellAt, windowValue, type FrameCell } from './frame';
import { heatmapLayersOn, type ShownHeatmap } from './layer';
import { LUT_SIZE } from './palettes';
import { colorIndex, lutCss, lutLuminance, type ResolvedScale } from './scale';
import type { HeatmapCorner } from './types';

/** The overlay's layer id. */
export const HEATMAP_OVERLAY_ID = 'vela.heatmap.overlay';

const BAR_W = 10;
const BAR_H = 112;
const LEGEND_CLEARANCE = 34;
const PAD = 8;
const MAG_COLS = 5;
const MAG_ROWS = 7;
const MAG_CELL_W = 46;
const MAG_CELL_H = 18;
const MAG_GUTTER = 62;

/** A price with the decimals its row height calls for. */
function priceText(i18n: Translator, price: number, rowSpan: number): string {
    const span = Math.abs(rowSpan);
    const decimals = span >= 1 || span === 0 ? (Number.isInteger(span) && Number.isInteger(price) ? 0 : 2) : Math.min(8, Math.ceil(-Math.log10(span)) + 1);
    return i18n.format.price(price, { decimals });
}

function plate(ctx: CanvasRenderingContext2D, theme: VelaTheme, x: number, y: number, w: number, h: number): void {
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = theme.background;
    ctx.beginPath();
    ctx.roundRect?.(x, y, w, h, 4);
    if (!ctx.roundRect) ctx.rect(x, y, w, h);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = theme.borderColor;
    ctx.lineWidth = 1;
    ctx.stroke();
}

export class HeatmapOverlay implements RendererLayerInstance {
    private canvas: HTMLCanvasElement | null = null;
    private ctx: CanvasRenderingContext2D | null = null;
    private pending: RendererLayerArgs | null = null;
    private inked = false;
    /** The frame clock of the latest DATA frame (a pointer move repaints this layer alone). */
    private dataStamp = NaN;

    mount(canvas: HTMLCanvasElement): void {
        this.canvas = canvas;
        this.ctx = null;
    }

    render(args: RendererLayerArgs): void {
        // Painted once every layer of this cycle has run: a heatmap layer later in the
        // pile than this one has not yet said what it shows.
        const first = this.pending === null;
        this.pending = args;
        if (first) queueMicrotask(() => this.paint());
    }

    /**
     * No opinion on the base painting. The renderer asks this of every layer on a data
     * frame and never on a pointer-only frame, which is how this layer tells the two
     * apart: a heatmap that painted in the latest data frame is on screen, and one that
     * did not (hidden, or its pane folded) is not, however long ago it last painted.
     */
    modulateBase(args: RendererLayerArgs): null {
        this.dataStamp = args.nowMs;
        return null;
    }

    destroy(): void {
        this.pending = null;
        this.canvas = null;
        this.ctx = null;
        this.inked = false;
    }

    private paint(): void {
        const args = this.pending;
        this.pending = null;
        const canvas = this.canvas;
        if (!args || !canvas) return;
        if (this.inked) {
            const clearCtx = this.ctx ?? (this.ctx = canvas.getContext('2d'));
            if (clearCtx) {
                clearCtx.setTransform(1, 0, 0, 1, 0, 0);
                clearCtx.clearRect(0, 0, canvas.width, canvas.height);
            }
            this.inked = false;
        }
        const layers = heatmapLayersOn(args.coords);
        if (!layers || layers.size === 0) return;
        const colorbars: ShownHeatmap[] = [];
        let hover: { shown: ShownHeatmap; cell: FrameCell } | null = null;
        for (const layer of layers) {
            const shown = layer.shown;
            if (!shown || shown.stamp !== this.dataStamp) continue;
            if (shown.view.colorbar) colorbars.push(shown);
            const cursor = args.cursor;
            if (cursor && (shown.view.hover ?? 'readout') !== 'none') {
                const cell = frameCellAt(shown.frame, cursor.x, cursor.y);
                if (cell) hover = { shown, cell };
            }
        }
        if (colorbars.length === 0 && !hover) return;
        const ctx = this.ctx ?? (this.ctx = canvas.getContext('2d'));
        if (!ctx) return;
        beginPlotFrame(ctx, args.coords.dpr);
        for (const shown of colorbars) {
            this.paintColorbar(ctx, args, shown);
            this.inked = true;
        }
        if (hover && args.cursor) {
            this.inked = true;
            const { shown, cell } = hover;
            ctx.strokeStyle = args.theme.textColor;
            ctx.lineWidth = 1;
            ctx.strokeRect(cell.x0 + 0.5, cell.y0 + 0.5, Math.max(1, cell.x1 - cell.x0 - 1), Math.max(1, cell.y1 - cell.y0 - 1));
            if (shown.view.hover === 'magnifier') this.paintMagnifier(ctx, args, shown, cell);
            else this.paintReadout(ctx, args, shown, cell);
        }
    }

    /** The price span of a window row. */
    private rowPrices(shown: ShownHeatmap, r: number): [number, number] {
        const { win } = shown.frame;
        const row = r * win.rowFactor;
        return [shown.grid.rowLow(row), shown.grid.rowLow(row + win.rowFactor)];
    }

    private paintReadout(ctx: CanvasRenderingContext2D, args: RendererLayerArgs, shown: ShownHeatmap, cell: FrameCell): void {
        const [low, high] = this.rowPrices(shown, cell.r);
        const value = cell.value === null ? '—' : shown.format(cell.value);
        const range = `${priceText(args.i18n, low, high - low)} – ${priceText(args.i18n, high, high - low)}`;
        const font = args.theme.fontFamily;
        ctx.font = `600 11px ${font}`;
        const wValue = ctx.measureText(value).width;
        ctx.font = `10px ${font}`;
        const wRange = ctx.measureText(range).width;
        const w = Math.max(wValue, wRange) + PAD * 2;
        const h = 36;
        const cursor = args.cursor!;
        let x = cursor.x + 14;
        let y = cursor.y + 14;
        if (x + w > args.coords.width - 2) x = cursor.x - 14 - w;
        if (y + h > shown.bounds.top + shown.bounds.height - 2) y = cursor.y - 14 - h;
        plate(ctx, args.theme, x, y, w, h);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        if (cell.value !== null) {
            const idx = colorIndex(shown.scale, cell.value);
            if (idx >= 0) {
                ctx.fillStyle = lutCss(shown.scale, idx, cell.below ? 1 : 0);
                ctx.fillRect(x + 1, y + 4, 3, h - 8);
            }
        }
        ctx.fillStyle = args.theme.textColor;
        ctx.font = `600 11px ${font}`;
        ctx.fillText(value, x + PAD, y + 12);
        ctx.globalAlpha = 0.7;
        ctx.font = `10px ${font}`;
        ctx.fillText(range, x + PAD, y + 26);
        ctx.globalAlpha = 1;
    }

    /** A card of the cells around the pointer, enlarged, each with its value and its row's price. */
    private paintMagnifier(ctx: CanvasRenderingContext2D, args: RendererLayerArgs, shown: ShownHeatmap, cell: FrameCell): void {
        const { win } = shown.frame;
        const w = MAG_GUTTER + MAG_COLS * MAG_CELL_W + PAD;
        const h = MAG_ROWS * MAG_CELL_H + PAD * 2;
        const cursor = args.cursor!;
        let x = cursor.x + 18;
        let y = cursor.y + 18;
        if (x + w > args.coords.width - 2) x = cursor.x - 18 - w;
        if (y + h > args.coords.height - 2) y = cursor.y - 18 - h;
        x = Math.max(2, x);
        y = Math.max(2, y);
        plate(ctx, args.theme, x, y, w, h);
        const font = args.theme.fontFamily;
        const halfC = MAG_COLS >> 1;
        const halfR = MAG_ROWS >> 1;
        const extent = shown.grid.rowExtent();
        // Prices rise up the card unless the pane's scale is flipped, like the cells they enlarge.
        const up = args.scale.invert ? -1 : 1;
        ctx.textBaseline = 'middle';
        for (let j = 0; j < MAG_ROWS; j += 1) {
            const r = cell.r + (halfR - j) * up;
            const cy = y + PAD + j * MAG_CELL_H;
            // Each row takes the ramp of its own side of the split price.
            let lutRow = 0;
            if (extent && r * win.rowFactor <= extent[1] && (r + 1) * win.rowFactor > extent[0]) {
                const [low, high] = this.rowPrices(shown, r);
                if (shown.scale.lutRows === 2 && shown.splitPrice !== null && (low + high) / 2 < shown.splitPrice) lutRow = 1;
                ctx.font = `10px ${font}`;
                ctx.textAlign = 'right';
                ctx.fillStyle = args.theme.textColor;
                ctx.globalAlpha = j === halfR ? 1 : 0.6;
                ctx.fillText(priceText(args.i18n, low, high - low), x + MAG_GUTTER - 6, cy + MAG_CELL_H / 2);
                ctx.globalAlpha = 1;
            }
            for (let i = 0; i < MAG_COLS; i += 1) {
                const b = cell.b + i - halfC;
                const cx = x + MAG_GUTTER + i * MAG_CELL_W;
                const v = windowValue(win, b, r);
                const idx = v === null ? -1 : colorIndex(shown.scale, v);
                if (idx >= 0) {
                    ctx.fillStyle = lutCss(shown.scale, idx, lutRow);
                    ctx.fillRect(cx, cy, MAG_CELL_W - 1, MAG_CELL_H - 1);
                }
                if (v !== null) {
                    ctx.font = `10px ${font}`;
                    ctx.textAlign = 'center';
                    ctx.fillStyle = idx >= 0 ? (lutLuminance(shown.scale, idx, lutRow) > 0.55 ? '#000000' : '#ffffff') : args.theme.textColor;
                    ctx.globalAlpha = idx >= 0 ? 1 : 0.5;
                    ctx.fillText(shown.format(v), cx + (MAG_CELL_W - 1) / 2, cy + MAG_CELL_H / 2, MAG_CELL_W - 5);
                    ctx.globalAlpha = 1;
                }
            }
        }
        ctx.strokeStyle = args.theme.textColor;
        ctx.lineWidth = 1;
        ctx.strokeRect(x + MAG_GUTTER + halfC * MAG_CELL_W - 0.5, y + PAD + halfR * MAG_CELL_H - 0.5, MAG_CELL_W, MAG_CELL_H);
    }

    private paintColorbar(ctx: CanvasRenderingContext2D, args: RendererLayerArgs, shown: ShownHeatmap): void {
        const { scale, bounds, view, format } = shown;
        const option = typeof view.colorbar === 'object' ? view.colorbar : {};
        const position: HeatmapCorner = option.position ?? 'top-right';
        const title = option.title ? args.i18n.t(option.title) : '';
        const font = args.theme.fontFamily;
        const labels = scale.diverging ? [format(scale.mid + scale.max), format(scale.mid), format(scale.mid - scale.max)] : [format(scale.max), format(scale.min)];
        ctx.font = `10px ${font}`;
        const wLabels = Math.max(...labels.map((l) => ctx.measureText(l).width), title ? ctx.measureText(title).width - BAR_W * scale.lutRows - 6 : 0);
        const barH = Math.max(40, Math.min(BAR_H, bounds.height - 44 - (title ? 14 : 0)));
        const w = PAD * 2 + BAR_W * scale.lutRows + (scale.lutRows - 1) * 2 + 6 + wLabels;
        const h = PAD * 2 + barH + (title ? 14 : 0);
        if (h > bounds.height - 8) return;
        const left = position.endsWith('left');
        const x = left ? 10 : args.coords.width - w - 10;
        // The top-left corner of a pane holds its legend rows: start under the first one.
        const y = position.startsWith('top') ? bounds.top + (left ? LEGEND_CLEARANCE : 10) : bounds.top + bounds.height - h - 10;
        plate(ctx, args.theme, x, y, w, h);
        ctx.fillStyle = args.theme.textColor;
        ctx.textAlign = 'left';
        let top = y + PAD;
        if (title) {
            ctx.textBaseline = 'top';
            ctx.fillText(title, x + PAD, top);
            top += 14;
        }
        for (let row = 0; row < scale.lutRows; row += 1) this.paintRamp(ctx, scale, row, x + PAD + row * (BAR_W + 2), top, barH);
        const lx = x + PAD + BAR_W * scale.lutRows + (scale.lutRows - 1) * 2 + 6;
        ctx.fillStyle = args.theme.textColor;
        ctx.textBaseline = 'top';
        ctx.fillText(labels[0]!, lx, top - 1);
        ctx.textBaseline = 'bottom';
        ctx.fillText(labels[labels.length - 1]!, lx, top + barH + 1);
        if (labels.length === 3) {
            ctx.textBaseline = 'middle';
            ctx.fillText(labels[1]!, lx, top + barH / 2);
        }
    }

    /** One ramp, strongest color on top, drawn as two-pixel bands. */
    private paintRamp(ctx: CanvasRenderingContext2D, scale: ResolvedScale, row: number, x: number, y: number, h: number): void {
        const bands = Math.max(1, Math.floor(h / 2));
        for (let i = 0; i < bands; i += 1) {
            let t = 1 - i / Math.max(1, bands - 1);
            if (scale.steps > 1) t = Math.min(Math.floor(t * scale.steps), scale.steps - 1) / (scale.steps - 1);
            ctx.fillStyle = lutCss(scale, Math.round(t * (LUT_SIZE - 1)), row);
            ctx.fillRect(x, y + (i * h) / bands, BAR_W, h / bands + 0.5);
        }
    }
}
