import { msg } from '../../../core/i18n/message';
import { textOf } from '../../../core/i18n/text';
import type { MessageLike, Translator } from '../../../core/i18n/types';
import type { VelaTheme } from '../../../core/options';
import type { Drawing, DrawingToolDefaults, DrawingToolTemplate, RegressionStyle, VwapStyle, SerializedDrawing, SettingsField } from '../../../core/drawings';
import {
    DEFAULT_DRAWING_COLOR,
    TEXT_SIZE_OPTIONS,
    LINE_STYLE_OPTIONS,
    GLYPH_OPTIONS,
    STAMP_SIZE_OPTIONS,
    DEDEKIND_CURVATURE_OPTIONS,
    MACH_WAVE_COUNT_OPTIONS,
    MACH_NUMBER_OPTIONS,
    FibRatios,
    PositionTool,
    Magnifier,
    magnifierTimeframeLabel,
    magnifierTimeframesBelow,
    effectiveFillColor,
} from '../../../core/drawings';
import { icon, svg24, svg24Solid } from '../../../core/icons';
import type { DrawingActionView } from '../../../core/ports/IChartRenderer';
import { applyChromeTokens } from '../../shared/theme-tokens';
import { contrastColor } from '../../shared/drawing-geometry';
import { NumberInput } from '@luxalgo/vela-ui/number-input';
import { TextArea } from '@luxalgo/vela-ui/text-area';
import { buildColorPicker } from '@luxalgo/vela-ui/color-picker';
import { Popover, closeOpenPopovers } from '@luxalgo/vela-ui/popover';
import { DrawingSettingsPanel, readPath, type DrawingPanelEnv } from './DrawingSettingsPanel';
import { MARKER_CONTROLS } from './LineMarkerControls';
import { STYLE_MENU_TEXT, openStyleMenu } from './DrawingStyleMenu';
import { css } from '@luxalgo/vela-ui/css';
import { disposeWithin } from '@luxalgo/vela-ui/dispose';
import { t } from '@luxalgo/vela-ui/t';


const TEXT = {
    icon: msg('drawing.bar.icon', 'Icon'),
    iconSize: msg('drawing.bar.iconSize', 'Icon size'),
    lowerTimeframe: msg('drawing.bar.lowerTimeframe', 'Lower timeframe'),
    upCandles: msg('drawing.bar.upCandles', 'Up candles'),
    downCandles: msg('drawing.bar.downCandles', 'Down candles'),
    lineColor: msg('drawing.bar.lineColor', 'Line color'),
    lineWidth: msg('drawing.bar.lineWidth', 'Line width'),
    lineStyle: msg('drawing.bar.lineStyle', 'Line style'),
    fill: msg('drawing.bar.fill', 'Fill'),
    profitZone: msg('drawing.bar.profitZone', 'Profit zone'),
    lossZone: msg('drawing.bar.lossZone', 'Loss zone'),
    midlineColor: msg('drawing.bar.midlineColor', 'Midline color'),
    midlineStyle: msg('drawing.bar.midlineStyle', 'Midline style'),
    upperLineColor: msg('drawing.bar.upperLineColor', 'Upper line color'),
    upperLineStyle: msg('drawing.bar.upperLineStyle', 'Upper line style'),
    lowerLineColor: msg('drawing.bar.lowerLineColor', 'Lower line color'),
    lowerLineStyle: msg('drawing.bar.lowerLineStyle', 'Lower line style'),
    upperFill: msg('drawing.bar.upperFill', 'Upper fill'),
    lowerFill: msg('drawing.bar.lowerFill', 'Lower fill'),
    showRSquared: msg('drawing.bar.showRSquared', 'Show R²'),
    vwapColor: msg('drawing.bar.vwapColor', 'VWAP color'),
    vwapStyle: msg('drawing.bar.vwapStyle', 'VWAP style'),
    bandMultiplier: msg('drawing.bar.bandMultiplier', 'Band multiplier'),
    upperBandColor: msg('drawing.bar.upperBandColor', 'Upper band color'),
    lowerBandColor: msg('drawing.bar.lowerBandColor', 'Lower band color'),
    bandFill: msg('drawing.bar.bandFill', 'Band fill'),
    maxCurvature: msg('drawing.bar.maxCurvature', 'Max curvature'),
    machNumber: msg('drawing.bar.machNumber', 'Mach number'),
    waves: msg('drawing.bar.waves', 'Waves'),
    showPrice: msg('drawing.bar.showPrice', 'Show price'),
    showDate: msg('drawing.bar.showDate', 'Show date'),
    textColor: msg('drawing.bar.textColor', 'Text color'),
    textSize: msg('drawing.bar.textSize', 'Text size'),
    bold: msg('drawing.bar.bold', 'Bold'),
    italic: msg('drawing.bar.italic', 'Italic'),
    text: msg('drawing.bar.text', 'Text'),
    numbersSize: msg('drawing.bar.numbersSize', 'Numbers size'),
    labelSize: msg('drawing.bar.labelSize', 'Label size'),
    settings: msg('drawing.bar.settings', 'Settings'),
    lock: msg('drawing.bar.lock', 'Lock'),
    delete: msg('drawing.bar.delete', 'Delete'),
    label: msg('drawing.bar.label', 'Label…'),
    more: msg('drawing.bar.more', 'More'),
    duplicate: msg('drawing.bar.duplicate', 'Duplicate'),
    bringToFront: msg('drawing.bar.bringToFront', 'Bring to front'),
    sendToBack: msg('drawing.bar.sendToBack', 'Send to back'),
    resetSettings: msg('drawing.bar.resetSettings', 'Reset settings'),
    noLowerTimeframeAvailable: msg('drawing.bar.noLowerTimeframeAvailable', 'No lower timeframe available'),
    inUse: msg('drawing.bar.inUse', 'In use'),
};


/** A `{ path: value }` patch emitted as the user edits a control. */
export type SettingsPatch = Record<string, unknown>;

/** The actions a settings popup can invoke (wired by the controller to intents). With several
 *  drawings selected every action applies to all of them. */
export interface SettingsActions {
    /** The current live PRIMARY instance (sync rebuilds instances, so panels re-read through this). */
    resolve(): Drawing | null;
    patch(p: SettingsPatch): void;
    setLocked(v: boolean): void;
    reorder(to: 'front' | 'back'): void;
    /** Clone the drawing(s) in place (the copies become the selection). */
    duplicate(): void;
    resetSettings(): void;
    remove(): void;
    /** Restore a serialized snapshot (Cancel in the settings panel). */
    restore?(doc: SerializedDrawing): void;
    /** The saved styles of the drawing's tool. */
    templates?(): readonly DrawingToolTemplate[];
    /** Save the drawing's current look as a named style for its tool. */
    saveTemplate?(name: string): void;
    /** Delete one of the tool's saved styles. */
    removeTemplate?(name: string): void;
    /** Apply a whole set of tool settings (a style) as one edit. */
    applyToolSettings?(settings: DrawingToolDefaults): void;
    /** Show a style on the drawing without committing it; `null` puts the drawing back. */
    preview?(settings: DrawingToolDefaults | null): void;
    /** The host-contributed actions of the drawing (one drawing only — a multi-selection has none). */
    extras?(): readonly DrawingActionView[];
}

/** The value of a control whose drawings disagree — the bar shows it as "mixed" and the first
 *  edit unifies them. */
export const MIXED: unique symbol = Symbol('mixed');
export type Mixed = typeof MIXED;

/** The settings paths every one of `drawings` supports — what a multi-selection bar can edit.
 *  A read-only row is no setting: its path is never one of them. */
export function sharedPaths(drawings: readonly Drawing[]): Set<string> {
    const editable = (d: Drawing): string[] => d.schema().fields.filter((f) => f.kind !== 'readout').map((f) => f.path);
    const [first, ...rest] = drawings;
    const paths = new Set(first ? editable(first) : []);
    for (const d of rest) {
        const own = new Set(editable(d));
        for (const p of paths) if (!own.has(p)) paths.delete(p);
    }
    return paths;
}

/** The paths the bar's own blocks answer for, on the bar or under its text field: a `quick`
 *  field at one of them adds no second control. */
const BAR_PATHS = new Set([
    'glyph',
    'size',
    'magnifier.timeframe',
    'magnifier.upColor',
    'magnifier.downColor',
    'style.lineColor',
    'style.lineWidth',
    'style.lineStyle',
    ...MARKER_CONTROLS.map((m) => m.path),
    'style.fillColor',
    'profitColor',
    'lossColor',
    'reg.midColor',
    'reg.midStyle',
    'reg.upperColor',
    'reg.upperStyle',
    'reg.lowerColor',
    'reg.lowerStyle',
    'reg.upperFill',
    'reg.lowerFill',
    'reg.showR2',
    'vwap.midColor',
    'vwap.midStyle',
    'vwap.multiplier',
    'vwap.upperColor',
    'vwap.lowerColor',
    'vwap.bandFill',
    'maxCurvature',
    'mach',
    'waveCount',
    'showPrice',
    'showDate',
    'text.value',
    'text.color',
    'text.size',
    'text.bold',
    'text.italic',
]);

/** One value read off every drawing: the shared value when they all agree, else {@link MIXED}. */
export function commonValue<T>(drawings: readonly Drawing[], read: (d: Drawing) => T): T | Mixed {
    const first = read(drawings[0]!);
    return drawings.every((d) => read(d) === first) ? first : MIXED;
}

/** The distinct values a mixed control spans (first-seen order) — the "in use" shortcuts. */
function distinctValues<T>(drawings: readonly Drawing[], read: (d: Drawing) => T): T[] {
    return [...new Set(drawings.map(read))];
}

/** The drawing's pixel bounding box, so the toolbar floats clear of it (not over it). */
export interface PopupAnchor {
    x: number;
    y: number;
    w: number;
    h: number;
}

const BTN = 30; // icon-button side (px)
const ICON = 21; // icon glyph side (px)
const STYLE_ID = 'vela-drawing-popup-styles';
const STYLE_REV = '4';

/** Inject the scoped styles that inline cssText can't reach (`:focus`, scrollbar
 *  pseudo-elements). Idempotent — one shared sheet for all popups. */
function ensureStyles(): void {
    if (typeof document === 'undefined') return;
    const existing = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
    if (existing?.dataset.rev === STYLE_REV) return;
    const s = existing ?? document.createElement('style');
    s.id = STYLE_ID;
    s.dataset.rev = STYLE_REV;
    s.textContent = css`@layer vela.chrome {

.vela-dpop-btn{background:transparent;color:${t.fg.muted};transition:background ${t.dur.fast} ease,color ${t.dur.fast} ease;}
.vela-dpop-btn:hover{background:${t.hover.strong};color:${t.fg.bright};}
.vela-dpop-btn[data-active='1']{background:${t.active};color:${t.fg.bright};}
/* Mixed (a multi-selection disagrees): the active fill at half strength behind a dashed ring. */
.vela-dpop-btn[data-active='mixed']{background:${t.hover.strong};color:${t.fg.bright};outline:1px dashed ${t.fg.muted};outline-offset:-2px;}
.vela-dpop-item{background:transparent;transition:background ${t.dur.fast} ease;}
.vela-dpop-item:hover{background:${t.hover.strong};}
.vela-dpop-item[data-active='1']{background:${t.active};}
/* A finger needs a wider grab zone than a cursor — grow the move handle on touch-first
   devices (the glyph stays centered; only the hit target widens). */
@media (pointer: coarse){.vela-dpop-grip{width:${BTN + 14}px !important;}}
}`;
    if (!existing) document.head.appendChild(s);
}

/**
 * A compact **horizontal** quick toolbar for the selected drawing: a leading move handle,
 * a row of icon controls (color/width/style/fill/text), then the trailing group — settings
 * wheel, lock, delete, and a kebab overflow (bring to front / send to back / reset
 * settings). A floating hover-label flips above/below the bar depending on where it
 * sits. Floats clear of the drawing (never over it) but is freely draggable. Controls
 * present themselves from the drawing's `schema()` paths, so each type only shows what
 * it supports. Pure vanilla DOM on the renderer `wrapper` (embeds anywhere).
 */
export class DrawingSettingsPopup {
    private el: HTMLDivElement | null = null;
    private tipEl: HTMLDivElement | null = null; // floating hover-label (above/below the toolbar)
    private textPanel: HTMLDivElement | null = null;
    private readonly panel: DrawingSettingsPanel;
    private readonly barWatchers: Array<(d: Drawing) => void> = [];
    /** The single drawing the bar is open on (a multi-selection has no settings panel). */
    private current: { drawing: Drawing; actions: SettingsActions; anchor: PopupAnchor | null } | null = null;
    private colorPop: Popover | null = null;
    private colorOwner: HTMLElement | null = null;
    private menuPop: Popover | null = null;
    private menuOwner: HTMLElement | null = null;
    private theme: VelaTheme;
    private onClose: ((e?: PointerEvent) => void) | null = null;

    constructor(
        private readonly host: HTMLElement,
        theme: VelaTheme,
        /** What the chart tells the bar and its settings panel (its timeframe, time zone, price precision). */
        env: Partial<DrawingPanelEnv> = {},
    ) {
        this.theme = theme;
        this.chartBarMs = env.chartBarMs ?? (() => 0);
        this.i18n = env.i18n ?? null;
        this.panel = new DrawingSettingsPanel(host, theme, {
            chartBarMs: this.chartBarMs,
            timeZone: env.timeZone ?? (() => 'UTC'),
            priceDecimals: env.priceDecimals ?? (() => null),
            ...(env.dialogHost ? { dialogHost: env.dialogHost } : {}),
            ...(env.i18n ? { i18n: env.i18n } : {}),
        });
    }

    /** The chart's translator (absent: English). */
    private readonly i18n: (() => Translator) | null;

    private t(m: MessageLike, values?: Record<string, string | number>): string {
        return textOf(this.i18n?.() ?? null, m, values);
    }

    /** Human label for a named size (`small` → `Small`) — the dropdown menu row text. */
    private sizeLabel(v: string | number): string {
        const opt = TEXT_SIZE_OPTIONS.find((o) => o.value === v);
        return opt ? this.t(opt.label) : capitalize(String(v));
    }

    /** Human label for a line style (`dashed` → `Dashed`) — the dropdown menu row text. */
    private styleLabel(v: string | number): string {
        const opt = LINE_STYLE_OPTIONS.find((o) => o.value === v);
        return opt ? this.t(opt.label) : capitalize(String(v));
    }

    /** One chart bar in ms — timeframe pickers drop the choices at/above it. */
    private readonly chartBarMs: () => number;

    setTheme(theme: VelaTheme): void {
        this.theme = theme;
        this.panel.setTheme(theme);
    }

    isOpen(): boolean {
        return this.el != null;
    }

    /** Whether `node` belongs to this popup — the bar, its host-floated color/menu shells,
     *  or a kit popover (select list / color chip) portaled into the chart host. */
    contains(node: Node | null): boolean {
        return node != null && (this.isOwnChrome(node) || this.panel.contains(node));
    }

    /** Open the full settings panel for the drawing the bar is open on. False when there is
     *  none (no bar, or a multi-selection). */
    openPanel(): boolean {
        const cur = this.current;
        if (!cur) return false;
        this.hideTip();
        this.closeColorPopover();
        this.closeMenu();
        this.panel.open(cur.drawing, cur.actions, cur.anchor, this.barBox());
        return true;
    }

    /** The toolbar's box in host pixels — where the gear that opens the panel sits. */
    private barBox(): PopupAnchor | null {
        if (!this.el) return null;
        const host = this.host.getBoundingClientRect();
        const r = this.el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return null;
        return { x: r.left - host.left, y: r.top - host.top, w: r.width, h: r.height };
    }

    /** The chart was resized: keep the toolbar and the panel open, nudged back into view. */
    keepInView(): void {
        this.reposition();
        this.panel.keepInView();
    }

    /** The drawings changed under the panel (a drag, an undo) — let it re-read them. */
    syncPanel(): void {
        this.panel.sync();
        if (!this.barWatchers.length) return;
        const drawing = this.current?.actions.resolve();
        if (drawing) for (const sync of this.barWatchers) sync(drawing);
    }

    /** Open the quick toolbar for `drawings` (one, or a whole multi-selection), floating clear of
     *  their `anchor` box. With several drawings the bar shows only the controls they ALL support,
     *  a control whose values differ reads as mixed, and every edit applies to all of them —
     *  per-drawing panels (levels, position sizing, the text field) stay single-drawing only.
     *  `onClose` fires on a dismissal (an outside press, or Escape in the text field — not a
     *  programmatic close), with the dismissing press when there is one, so the caller can tell a
     *  modifier press (multi-select) from a plain one. */
    open(drawings: readonly Drawing[], anchor: PopupAnchor | null, actions: SettingsActions, onClose?: (e?: PointerEvent) => void): void {
        const drawing = drawings[0];
        // Re-opening the bar on the drawing the settings panel edits (a click on it, the end of
        // a drag) keeps the panel as it is.
        const keepPanel = this.panel.isOpen() && drawings.length === 1 && drawing != null && this.current?.drawing.id === drawing.id;
        this.close(keepPanel);
        if (!drawing) return;
        this.current = drawings.length === 1 ? { drawing, actions, anchor } : null;
        ensureStyles();
        this.onClose = onClose ?? null;
        const t = this.theme;
        const multi = drawings.length > 1;
        const schema = drawing.schema();
        const paths = sharedPaths(drawings);
        const common = <T>(read: (d: Drawing) => T): T | Mixed => commonValue(drawings, read);
        const every = (pred: (d: Drawing) => boolean): boolean => drawings.every(pred);
        /** A color swatch over the drawings: shared color, or striped with the colors in use. */
        const swatch = (tip: string, glyph: string, read: (d: Drawing) => string, path: string): HTMLButtonElement =>
            this.colorButton(tip, glyph, common(read), (v) => actions.patch({ [path]: v }), undefined, distinctValues(drawings, read));
        // Text-first annotations (and computed labels) wear their text controls on the bar; on a
        // shape that merely CAN carry a label they stay beside the label field — and a
        // multi-selection has no label field, so its text styling always sits on the bar.
        const textOnBar = multi || schema.textIsContent === true || !paths.has('text.value');

        const el = document.createElement('div');
        el.className = 'vela-dpop';
        el.style.cssText = `position:absolute;z-index:22;background:${t.background};border:1px solid var(--vela-border);border-radius:var(--vela-radius-lg);box-shadow:var(--vela-shadow);color:${t.textColor};font:var(--vela-font-size-md) ${t.fontFamily};display:flex;flex-direction:column;pointer-events:auto;overflow:hidden;width:max-content;max-width:calc(100% - 8px);`;
        applyChromeTokens(el, t);
        // Engaging any control in the bar dismisses an open color popover / dropdown menu (they live
        // outside `el` and stop their own pointerdowns, so this only fires for the OTHER controls —
        // and a dropdown trigger stops its own pointerdown so it can toggle its menu on click).
        // Kit Select / ColorField do not stop pointerdown — skip them so a re-click can toggle.
        el.addEventListener('pointerdown', (e) => {
            const t = e.target as HTMLElement | null;
            if (t?.closest('.vela-select-trigger, .vela-color-field')) return;
            closeOpenPopovers();
        });

        // One row while it fits the chart; on a narrower chart (a phone in portrait) the row wraps
        // instead of running past the edge, where the chart would clip the trailing actions. The
        // `width: max-content` above keeps it from wrapping early just because it sits near the
        // right edge, and the 8 px cap matches the 4 px side margin `position()` keeps.
        const bar = document.createElement('div');
        bar.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:2px;padding:4px;';

        // Leading move handle — drag the whole toolbar anywhere on the chart.
        bar.appendChild(this.dragHandle());
        // The drawing's styles lead the bar: one drawing's look is what a style saves and applies.
        if (!multi && actions.applyToolSettings) {
            bar.appendChild(this.stylesButton(actions));
            bar.appendChild(this.divider());
        }

        if (paths.has('glyph')) {
            const cur = common((d) => (d as unknown as { glyph?: string }).glyph ?? GLYPH_OPTIONS[0]!);
            bar.appendChild(this.dropdown(this.t(TEXT.icon), GLYPH_OPTIONS, cur, (g) => glyphIcon(g), (v) => actions.patch({ glyph: v })));
        }
        if (paths.has('size')) {
            const sz = common((d) => (d as unknown as { size?: string }).size ?? 'normal');
            bar.appendChild(this.dropdown(this.t(TEXT.iconSize), STAMP_SIZE_OPTIONS, sz, (s) => stampSizeIcon(s), (v) => actions.patch({ size: v }), { label: (v) => this.sizeLabel(v) }));
        }
        // Magnifier: the lower-timeframe pick is the tool's one behavior control — it leads the
        // bar (text-only: the label IS the glyph); the inset candles' up/down colors ride along.
        // Only timeframes strictly below the chart's are offered; unset colors show the theme's
        // series colors (the inset follows the chart series until the user recolors it).
        if (paths.has('magnifier.timeframe') && every((d) => d instanceof Magnifier)) {
            const mag = (d: Drawing): Magnifier => d as Magnifier;
            const options = magnifierTimeframesBelow(this.chartBarMs());
            if (options.length > 0) {
                bar.appendChild(
                    this.dropdown(this.t(TEXT.lowerTimeframe), options.map((o) => o.value), common((d) => mag(d).magnifier.timeframe), () => '', (v) => actions.patch({ 'magnifier.timeframe': v }), {
                        label: (v) => this.t(magnifierTimeframeLabel(String(v))),
                        labelInTrigger: true,
                    }),
                );
            }
            bar.appendChild(swatch(this.t(TEXT.upCandles), BUCKET_ICON, (d) => mag(d).magnifier.upColor || t.upColor, 'magnifier.upColor'));
            bar.appendChild(swatch(this.t(TEXT.downCandles), BUCKET_ICON, (d) => mag(d).magnifier.downColor || t.downColor, 'magnifier.downColor'));
        }
        // The magnifier's unset border means the theme's contrast ink — the swatch shows that
        // effective color (same idea as effectiveFillColor below), not the generic blue default.
        if (paths.has('style.lineColor')) bar.appendChild(swatch(this.t(TEXT.lineColor), BRUSH_ICON, (d) => d.style.lineColor || (d instanceof Magnifier ? contrastColor(this.theme.background) : DEFAULT_DRAWING_COLOR), 'style.lineColor'));
        if (paths.has('style.lineWidth')) {
            // A marker-width field (floor above the hairline ladder, e.g. the
            // highlighter's 4–60) can't live in the 1–4 dropdown — a free numeric
            // input honoring the schema's declared range replaces it. Only when EVERY
            // selected drawing is a marker, though: mixed with a hairline tool the
            // ladder is the range they all accept.
            const widthField = (d: Drawing) => d.schema().fields.find((f) => f.path === 'style.lineWidth');
            const wf = widthField(drawing);
            const width = common((d) => d.style.lineWidth);
            const markers = every((d) => {
                const f = widthField(d);
                return f?.kind === 'number' && (f.min ?? 1) > 1;
            });
            if (markers && wf?.kind === 'number') {
                bar.appendChild(this.numberInput(this.t(TEXT.lineWidth), width, wf.min ?? 1, wf.max ?? 60, wf.step ?? 1, (v) => actions.patch({ 'style.lineWidth': v })));
            } else {
                bar.appendChild(this.dropdown(this.t(TEXT.lineWidth), [1, 2, 3, 4], width, (w) => lineIcon(w, 'solid'), (v) => actions.patch({ 'style.lineWidth': v }), { label: (v) => `${v}px`, labelInTrigger: true }));
            }
        }
        if (paths.has('style.lineStyle')) bar.appendChild(this.dropdown(this.t(TEXT.lineStyle), LINE_STYLE_OPTIONS.map((o) => o.value), common((d) => d.style.lineStyle), (s) => lineIcon(2, s), (v) => actions.patch({ 'style.lineStyle': v }), { label: (v) => this.styleLabel(v) }));
        for (const { path, label, read, options } of MARKER_CONTROLS) {
            if (!paths.has(path)) continue;
            const choice = (v: string | number) => options.find((o) => o.value === v)!;
            const title = this.t(label);
            const button = this.dropdown(title, options.map((o) => o.value), common(read), (v) => choice(v).html, (v) => actions.patch({ [path]: v }), {
                label: (v) => this.t(choice(v).label),
                read,
            });
            button.setAttribute('aria-label', title);
            bar.appendChild(button);
        }
        // initialize the Fill swatch to the color actually painted (validity tint / line-color wash /
        // background fallback), not a stale default — same source the renderer fills with.
        if (paths.has('style.fillColor')) bar.appendChild(swatch(this.t(TEXT.fill), BUCKET_ICON, (d) => effectiveFillColor(d, this.theme) ?? d.style.fillColor ?? DEFAULT_DRAWING_COLOR, 'style.fillColor'));
        // Fixed-range VP: all settings live in the settings panel (nothing inline on the quick bar).
        // Position tool: zone colors sit on the bar; risk/reward numbers + display toggles live
        // in the gear panel (they drive the loss/size labels).
        const isPosition = paths.has('riskPercent') && every((d) => d instanceof PositionTool);
        if (isPosition) {
            const pos = (d: Drawing): PositionTool => d as PositionTool;
            bar.appendChild(swatch(this.t(TEXT.profitZone), BUCKET_ICON, (d) => pos(d).profitColor, 'profitColor'));
            bar.appendChild(swatch(this.t(TEXT.lossZone), BUCKET_ICON, (d) => pos(d).lossColor, 'lossColor'));
        }
        // Regression channel: per-line color + style, the two area fills, and the R² toggle.
        const regOf = (d: Drawing): RegressionStyle | undefined => (d as unknown as { reg?: RegressionStyle }).reg;
        if (paths.has('reg.midColor') && every((d) => regOf(d) != null)) {
            const reg = (d: Drawing): RegressionStyle => regOf(d)!;
            const styles = LINE_STYLE_OPTIONS.map((o) => o.value);
            bar.appendChild(swatch(this.t(TEXT.midlineColor), BRUSH_ICON, (d) => reg(d).midColor, 'reg.midColor'));
            bar.appendChild(this.dropdown(this.t(TEXT.midlineStyle), styles, common((d) => reg(d).midStyle), (s) => lineIcon(2, s), (v) => actions.patch({ 'reg.midStyle': v }), { label: (v) => this.styleLabel(v) }));
            bar.appendChild(swatch(this.t(TEXT.upperLineColor), BRUSH_ICON, (d) => reg(d).upperColor, 'reg.upperColor'));
            bar.appendChild(this.dropdown(this.t(TEXT.upperLineStyle), styles, common((d) => reg(d).upperStyle), (s) => lineIcon(2, s), (v) => actions.patch({ 'reg.upperStyle': v }), { label: (v) => this.styleLabel(v) }));
            bar.appendChild(swatch(this.t(TEXT.lowerLineColor), BRUSH_ICON, (d) => reg(d).lowerColor, 'reg.lowerColor'));
            bar.appendChild(this.dropdown(this.t(TEXT.lowerLineStyle), styles, common((d) => reg(d).lowerStyle), (s) => lineIcon(2, s), (v) => actions.patch({ 'reg.lowerStyle': v }), { label: (v) => this.styleLabel(v) }));
            bar.appendChild(swatch(this.t(TEXT.upperFill), BUCKET_ICON, (d) => reg(d).upperFill, 'reg.upperFill'));
            bar.appendChild(swatch(this.t(TEXT.lowerFill), BUCKET_ICON, (d) => reg(d).lowerFill, 'reg.lowerFill'));
            bar.appendChild(this.toggle(this.t(TEXT.showRSquared), R2_ICON, common((d) => reg(d).showR2), (v) => actions.patch({ 'reg.showR2': v })));
        }
        // Anchored VWAP: midline color + style, band σ-multiplier, the two band-line colors, and the fill.
        const vwapOf = (d: Drawing): VwapStyle | undefined => (d as unknown as { vwap?: VwapStyle }).vwap;
        if (paths.has('vwap.midColor') && every((d) => vwapOf(d) != null)) {
            const vwap = (d: Drawing): VwapStyle => vwapOf(d)!;
            const styles = LINE_STYLE_OPTIONS.map((o) => o.value);
            const MULTS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5];
            bar.appendChild(swatch(this.t(TEXT.vwapColor), BRUSH_ICON, (d) => vwap(d).midColor, 'vwap.midColor'));
            bar.appendChild(this.dropdown(this.t(TEXT.vwapStyle), styles, common((d) => vwap(d).midStyle), (s) => lineIcon(2, s), (v) => actions.patch({ 'vwap.midStyle': v }), { label: (v) => this.styleLabel(v) }));
            bar.appendChild(
                this.dropdown(this.t(TEXT.bandMultiplier), MULTS, common((d) => vwap(d).multiplier), () => BANDS_ICON, (v) => actions.patch({ 'vwap.multiplier': v }), {
                    label: (v) => `${v}σ`,
                    labelInTrigger: true,
                }),
            );
            bar.appendChild(swatch(this.t(TEXT.upperBandColor), BRUSH_ICON, (d) => vwap(d).upperColor, 'vwap.upperColor'));
            bar.appendChild(swatch(this.t(TEXT.lowerBandColor), BRUSH_ICON, (d) => vwap(d).lowerColor, 'vwap.lowerColor'));
            bar.appendChild(swatch(this.t(TEXT.bandFill), BUCKET_ICON, (d) => vwap(d).bandFill, 'vwap.bandFill'));
        }
        // Dedekind tessellation: max circle curvature (tessellation density).
        if (paths.has('maxCurvature')) {
            const cur = common((d) => (d as unknown as { maxCurvature?: number }).maxCurvature ?? 24);
            bar.appendChild(
                this.dropdown(this.t(TEXT.maxCurvature), DEDEKIND_CURVATURE_OPTIONS, cur, () => DEDEKIND_ICON, (v) => actions.patch({ maxCurvature: v }), {
                    label: (v) => `n=${v}`,
                    labelInTrigger: true,
                }),
            );
        }
        // Mach figures: wave count + (supersonic) Mach number.
        if (paths.has('mach')) {
            const cur = common((d) => (d as unknown as { mach?: number }).mach ?? 2);
            bar.appendChild(
                this.dropdown(this.t(TEXT.machNumber), MACH_NUMBER_OPTIONS, cur, () => SUPERSONIC_ICON, (v) => actions.patch({ mach: v }), {
                    label: (v) => `M=${v}`,
                    labelInTrigger: true,
                }),
            );
        }
        if (paths.has('waveCount')) {
            const cur = common((d) => (d as unknown as { waveCount?: number }).waveCount ?? 6);
            bar.appendChild(
                this.dropdown(this.t(TEXT.waves), MACH_WAVE_COUNT_OPTIONS, cur, () => SONIC_ICON, (v) => actions.patch({ waveCount: v }), {
                    label: (v) => `${v}`,
                    labelInTrigger: true,
                }),
            );
        }
        // Range toggles + computed-label text styling (drawings whose label is computed, not typed).
        const flags = (d: Drawing): { showPrice?: boolean; showDate?: boolean } => d as unknown as { showPrice?: boolean; showDate?: boolean };
        if (paths.has('showPrice')) bar.appendChild(this.toggle(this.t(TEXT.showPrice), PRICE_DELTA_ICON, common((d) => flags(d).showPrice !== false), (v) => actions.patch({ showPrice: v })));
        if (paths.has('showDate')) bar.appendChild(this.toggle(this.t(TEXT.showDate), DATE_DELTA_ICON, common((d) => flags(d).showDate !== false), (v) => actions.patch({ showDate: v })));
        if (paths.has('text.color') && textOnBar) bar.appendChild(swatch(this.t(TEXT.textColor), TYPE_ICON, (d) => d.text?.color || t.textColor, 'text.color'));
        if (paths.has('text.size') && textOnBar) bar.appendChild(this.dropdown(this.t(TEXT.textSize), TEXT_SIZE_OPTIONS.map((o) => o.value), common((d) => d.text?.size ?? 'normal'), (s) => labelSizeIcon(s), (v) => actions.patch({ 'text.size': v }), { label: (v) => this.sizeLabel(v) }));
        // Bold/italic live under the text field; a computed label has no field (nor does a
        // multi-selection), so they go on the bar.
        const textField = !multi && paths.has('text.value');
        if (paths.has('text.bold') && !textField) bar.appendChild(this.toggle(this.t(TEXT.bold), BOLD_ICON, common((d) => !!d.text?.bold), (v) => actions.patch({ 'text.bold': v })));
        if (paths.has('text.italic') && !textField) bar.appendChild(this.toggle(this.t(TEXT.italic), ITALIC_ICON, common((d) => !!d.text?.italic), (v) => actions.patch({ 'text.italic': v })));
        if (textField) bar.appendChild(this.iconBtn(this.t(TEXT.text), TYPE_ICON, () => this.toggleTextPanel(drawing, actions, !textOnBar)));
        // The two level-text sizes are the fib family's own fields: another levelled tool (a
        // Mach figure, one registered from outside) has none to patch.
        if (every((d) => d instanceof FibRatios)) {
            const fib = (d: Drawing): FibRatios => d as FibRatios;
            const sizes = TEXT_SIZE_OPTIONS.map((o) => o.value);
            bar.appendChild(this.dropdown(this.t(TEXT.numbersSize), sizes, common((d) => fib(d).numbersSize ?? 'small'), (s) => numbersSizeIcon(s), (v) => actions.patch({ numbersSize: v }), { label: (v) => this.sizeLabel(v) }));
            bar.appendChild(this.dropdown(this.t(TEXT.labelSize), sizes, common((d) => fib(d).labelsSize ?? 'normal'), (s) => labelSizeIcon(s), (v) => actions.patch({ labelsSize: v }), { label: (v) => this.sizeLabel(v) }));
        }
        // A tool's own fields that ask for a place on the bar, after the bar's own controls.
        for (const f of schema.fields) {
            if (!f.quick || !paths.has(f.path) || BAR_PATHS.has(f.path)) continue;
            const control = this.quickControl(f, drawings, actions);
            if (!control) continue;
            control.dataset.quick = f.path;
            bar.appendChild(control);
        }

        // Trailing group: the settings wheel sits just left of the lock, and a kebab overflow
        // (z-order + reset) sits just right of delete. The settings panel edits one drawing (its
        // points, levels, sizing) — it stays off a multi-selection.
        // The group wraps as one, so a narrow chart never splits the actions across rows.
        const trailing = document.createElement('div');
        trailing.style.cssText = 'display:flex;flex-wrap:nowrap;align-items:center;gap:2px;';
        trailing.appendChild(this.divider());
        // Host-contributed actions act on one drawing: they lead the trailing group, before the wheel.
        if (!multi) {
            for (const extra of actions.extras?.() ?? []) {
                if (!extra.toolbar) continue;
                const b = this.iconBtn(extra.label, icon(extra.icon), () => extra.run());
                b.setAttribute('aria-label', extra.label);
                b.dataset.drawingAction = extra.id;
                trailing.appendChild(b);
            }
        }
        if (!multi) trailing.appendChild(this.iconBtn(this.t(TEXT.settings), GEAR_ICON, () => this.openPanel()));
        trailing.appendChild(this.toggle(this.t(TEXT.lock), LOCK_ICON, common((d) => d.locked), (v) => actions.setLocked(v), UNLOCK_ICON));
        const del = this.iconBtn(this.t(TEXT.delete), TRASH_ICON, () => actions.remove());
        del.style.color = 'var(--vela-danger)';
        trailing.appendChild(del);
        trailing.appendChild(this.kebabButton(actions, multi));
        bar.appendChild(trailing);

        el.append(bar);
        this.host.appendChild(el);
        this.el = el;
        // Hover-label: a floating tooltip that flips above/below the toolbar based on where it sits.
        el.addEventListener('mouseover', (e) => {
            const target = (e.target as HTMLElement).closest('[data-tip]') as HTMLElement | null;
            if (target) this.showTip(target);
            else this.hideTip();
        });
        el.addEventListener('mouseleave', () => this.hideTip());
        this.position(anchor);
        // Bubble phase (not capture): the chart canvas's pointerdown handler runs FIRST, so it can
        // claim a press on an off-body handle (e.g. an ellipse corner) before this dismiss deselects.
        setTimeout(() => document.addEventListener('pointerdown', this.onOutside), 0);
    }

    close(keepPanel = false): void {
        document.removeEventListener('pointerdown', this.onOutside);
        this.closeColorPopover();
        this.closeMenu();
        this.hideTip();
        if (!keepPanel) this.panel.close();
        disposeWithin(this.el);
        this.el?.remove();
        this.el = null;
        this.barWatchers.length = 0;
        this.textPanel = null;
        this.onClose = null;
        this.current = null;
    }

    destroy(): void {
        this.close();
    }

    private readonly onOutside = (e: Event): void => {
        const node = e.target as Node;
        if (this.panel.isOpen()) {
            if (this.panel.contains(node) || this.isOwnChrome(node)) return;
            // A press on the chart is the chart's: dragging the drawing keeps the panel open,
            // while picking another drawing or the empty plot ends the edit through the selection.
            if (this.host.contains(node)) return;
            this.panel.close();
            return;
        }
        if (this.isOwnChrome(node)) return;
        const cb = this.onClose;
        this.close();
        cb?.(e as PointerEvent);
    };

    /** Bar, host-floated shells, and kit popovers (select list / color chip) portaled into `host`. */
    private isOwnChrome(node: Node): boolean {
        if (this.el?.contains(node) || this.colorPop?.el.contains(node) || this.menuPop?.el.contains(node)) return true;
        const el = node instanceof Element ? node : node.parentElement;
        if (!el) return false;
        const pop = el.closest('.vela-popover');
        return pop != null && this.host.contains(pop);
    }

    /** The expandable text editor (toggled by the Text button): the field itself, with bold/italic
     *  under it, plus color and size when those aren't already on the bar. */
    private toggleTextPanel(drawing: Drawing, actions: SettingsActions, withColorAndSize: boolean): void {
        if (this.textPanel) {
            disposeWithin(this.textPanel);
            this.textPanel.remove();
            this.textPanel = null;
            this.reposition();
            return;
        }
        // `drawing` is the instance the toolbar opened on; every edit since has replaced it.
        const text = (actions.resolve() ?? drawing).text;
        // Textarea on top; format controls sit in a footer row so they never cover typed text.
        const panel = document.createElement('div');
        panel.style.cssText = `padding:6px;border-top:1px solid var(--vela-border);display:flex;flex-direction:column;gap:4px;`;
        const ta = new TextArea({
            value: text?.value ?? '',
            rows: 1,
            size: 'sm',
            autoGrow: true,
            maxLines: 4,
            placeholder: this.t(TEXT.label),
            onChange: (v) => {
                actions.patch({ 'text.value': v });
                this.reposition();
            },
        });
        ta.el.style.minWidth = '220px';
        ta.input.addEventListener('input', () => {
            actions.patch({ 'text.value': ta.input.value });
            this.reposition();
        });
        ta.input.addEventListener('keydown', (e) => {
            e.stopPropagation();
            if (e.key === 'Escape') {
                e.preventDefault();
                const cb = this.onClose;
                this.close();
                cb?.();
            }
        });

        const tools = document.createElement('div');
        tools.style.cssText = `display:flex;align-items:center;justify-content:flex-start;gap:0;transform:scale(0.8);transform-origin:left center;`;
        if (withColorAndSize) {
            // text color defaults to the ACTUAL rendered color (theme text color when unset)
            tools.append(
                this.colorButton(this.t(TEXT.textColor), TYPE_ICON, text?.color || this.theme.textColor, (v) => actions.patch({ 'text.color': v }), 14),
                this.dropdown(this.t(TEXT.textSize), TEXT_SIZE_OPTIONS.map((o) => o.value), text?.size ?? 'normal', (s) => sizeIcon(s), (v) => actions.patch({ 'text.size': v }), { label: (v) => this.sizeLabel(v) }),
            );
        }
        tools.append(
            this.toggle(this.t(TEXT.bold), BOLD_ICON, !!text?.bold, (v) => actions.patch({ 'text.bold': v })),
            this.toggle(this.t(TEXT.italic), ITALIC_ICON, !!text?.italic, (v) => actions.patch({ 'text.italic': v })),
        );

        panel.append(ta.el, tools);
        this.el?.appendChild(panel);
        this.textPanel = panel;
        this.reposition();
        ta.input.focus();
    }

    // ── positioning ──
    private position(anchor: PopupAnchor | null): void {
        const el = this.el;
        if (!el) return;
        const host = this.host.getBoundingClientRect();
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        const gap = 10;
        let left = host.width / 2 - w / 2;
        let top = 12;
        if (anchor) {
            left = anchor.x + anchor.w / 2 - w / 2;
            top = anchor.y - h - gap; // above the drawing
            if (top < 4) top = anchor.y + anchor.h + gap; // no room above → below
        }
        el.style.left = `${Math.max(4, Math.min(left, host.width - w - 4))}px`;
        el.style.top = `${Math.max(4, Math.min(top, host.height - h - 4))}px`;
    }

    /** Keep the toolbar where it is when its size changes (a panel toggled, or the user dragged it) —
     *  grow in place and only nudge back into view, so opening the gear doesn't make it leap away. */
    private reposition(): void {
        const el = this.el;
        if (!el) return;
        const host = this.host.getBoundingClientRect();
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        const left = parseFloat(el.style.left) || 0;
        const top = parseFloat(el.style.top) || 0;
        el.style.left = `${Math.max(4, Math.min(left, host.width - w - 4))}px`;
        el.style.top = `${Math.max(4, Math.min(top, host.height - h - 4))}px`;
    }


    private base(tip: string): HTMLButtonElement {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.tip = tip; // the custom tip strip reads this (no native `title` — that tooltip is noisy)
        b.className = 'vela-dpop-btn';
        b.style.cssText = `width:${BTN}px;height:${BTN}px;display:flex;align-items:center;justify-content:center;cursor:pointer;color:inherit;border:none;border-radius:5px;padding:0;`;
        return b;
    }

    private iconBtn(tip: string, icon: string, onClick: () => void): HTMLButtonElement {
        const b = this.base(tip);
        b.innerHTML = sized(icon);
        b.addEventListener('click', onClick);
        return b;
    }

    /** The leading grip: press-and-drag it to move the whole toolbar around the chart.
     *  Deliberately quiet — a dim icon with no hover fill and no tooltip, so it reads as chrome. */
    private dragHandle(): HTMLButtonElement {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'vela-dpop-grip';
        // touch-action:none — the handle owns its touches: without it the browser claims
        // the move for scrolling and CANCELS the pointer stream, which is why the bar
        // could barely be dragged on a phone.
        b.style.cssText = `width:${BTN}px;height:${BTN}px;display:flex;align-items:center;justify-content:center;background:transparent;border:none;padding:0;cursor:grab;touch-action:none;color:var(--vela-fg-faint);`;
        b.innerHTML = sized(GRIP_ICON);
        b.addEventListener('pointerdown', (e) => {
            const el = this.el;
            if (!el || (e as PointerEvent).button !== 0) return;
            e.preventDefault();
            e.stopPropagation(); // don't let the bar's pointerdown close popovers, and don't dismiss
            this.hideTip();
            this.closeColorPopover();
            this.closeMenu();
            const host = this.host.getBoundingClientRect();
            const startX = (e as PointerEvent).clientX;
            const startY = (e as PointerEvent).clientY;
            const origLeft = parseFloat(el.style.left) || 0;
            const origTop = parseFloat(el.style.top) || 0;
            b.style.cursor = 'grabbing';
            // Capture keeps the move stream on the handle even when a finger (a far
            // blunter pointer than a cursor) slides off the 30px grip mid-drag.
            try {
                b.setPointerCapture((e as PointerEvent).pointerId);
            } catch {
                /* detached target or a test double without capture support */
            }
            const move = (ev: PointerEvent): void => {
                const w = el.offsetWidth;
                const h = el.offsetHeight;
                const nx = origLeft + (ev.clientX - startX);
                const ny = origTop + (ev.clientY - startY);
                el.style.left = `${Math.max(4, Math.min(nx, host.width - w - 4))}px`;
                el.style.top = `${Math.max(4, Math.min(ny, host.height - h - 4))}px`;
            };
            const up = (): void => {
                b.style.cursor = 'grab';
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
                window.removeEventListener('pointercancel', up);
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
            window.addEventListener('pointercancel', up);
        });
        return b;
    }

    /** The bar's styles button: the looks saved for the drawing's tool, saving its current look
     *  and going back to the tool's defaults. A pick rebuilds the bar so its controls show the
     *  new look, where the bar stands. */
    private stylesButton(actions: SettingsActions): HTMLButtonElement {
        const b = this.base(this.t(STYLE_MENU_TEXT.styles));
        b.innerHTML = sized(BOOKMARK_ICON);
        b.dataset.styles = '';
        b.setAttribute('aria-label', this.t(STYLE_MENU_TEXT.styles));
        b.setAttribute('aria-haspopup', 'menu');
        b.setAttribute('aria-expanded', 'false');
        b.addEventListener('pointerdown', (e) => e.stopPropagation());
        b.addEventListener('click', (e) => {
            e.stopPropagation();
            if (this.menuOwner === b) {
                this.closeMenu();
                return;
            }
            this.closeMenu();
            this.hideTip();
            const drawing = actions.resolve();
            const bar = this.el;
            if (!drawing || !bar) return;
            // Where the bar stands now: a pick keeps it there, even if it was dragged.
            const at = { left: bar.style.left, top: bar.style.top };
            const pop = openStyleMenu(b, {
                host: this.host,
                theme: this.theme,
                t: (m, values) => this.t(m, values),
                live: () => actions.resolve() ?? drawing,
                actions,
                align: 'start',
                focusFirst: e.detail === 0,
                onApplied: (restoreFocus) => this.rebuildInPlace(bar, at, restoreFocus),
                onSavedChange: () => this.panel.sync(),
                onClose: () => {
                    if (this.menuPop === pop) {
                        this.menuPop = null;
                        this.menuOwner = null;
                    }
                },
            });
            this.menuPop = pop;
            this.menuOwner = b;
        });
        return b;
    }

    /** After a style change, show the bar for the drawing as it is now at `at`, where `was` stood:
     *  rebuilt so its controls show the new look, unless the change already rebuilt it (a reset
     *  reopens the bar). The keyboard stays on the styles button. */
    private rebuildInPlace(was: HTMLElement, at: { left: string; top: string }, restoreFocus: boolean): void {
        const cur = this.current;
        const drawing = cur?.actions.resolve();
        if (!cur || !drawing) return;
        const focused = restoreFocus || was.contains(document.activeElement);
        if (this.el === was) this.open([drawing], cur.anchor, cur.actions, this.onClose ?? undefined);
        const el = this.el;
        if (!el) return;
        el.style.left = at.left;
        el.style.top = at.top;
        this.reposition();
        if (focused) el.querySelector<HTMLElement>('[data-styles]')?.focus();
    }

    /** The trailing kebab overflow — duplicate, z-order actions, reset settings, then the
     *  host-contributed menu actions. Those act on one drawing, so a multi-selection has
     *  none, and they are read each time the menu opens. */
    private kebabButton(actions: SettingsActions, multi: boolean): HTMLButtonElement {
        const b = this.base(this.t(TEXT.more));
        b.innerHTML = sized(KEBAB_ICON);
        // Stop the trigger's own pointerdown from reaching `el` (which would pre-close the menu),
        // so a re-click can toggle it shut in the click handler below.
        b.addEventListener('pointerdown', (e) => e.stopPropagation());
        b.addEventListener('click', (e) => {
            e.stopPropagation();
            if (this.menuOwner === b) {
                this.closeMenu();
                return;
            }
            this.openActionMenu(b, [
                { icon: CLONE_ICON, label: this.t(TEXT.duplicate), onClick: () => actions.duplicate() },
                { icon: FRONT_ICON, label: this.t(TEXT.bringToFront), onClick: () => actions.reorder('front') },
                { icon: BACK_ICON, label: this.t(TEXT.sendToBack), onClick: () => actions.reorder('back') },
                { icon: RESET_ICON, label: this.t(TEXT.resetSettings), onClick: () => actions.resetSettings() },
                ...(multi ? [] : (actions.extras?.() ?? []))
                    .filter((extra) => extra.menu)
                    .map((extra) => ({ icon: icon(extra.icon), label: extra.label, action: extra.id, onClick: () => extra.run() })),
            ]);
        });
        return b;
    }

    /** Host-anchored floating shell (stays inside the chart). Content is filled after
     *  construction so `fill` can close over the live `Popover` without hitting TDZ. */
    private hostFloat(anchor: HTMLElement, opts: { align?: 'start' | 'end'; zIndex: number; padding: string; onClose?: () => void; fill: (el: HTMLElement, pop: Popover) => void }): Popover {
        const t = this.theme;
        const pop = new Popover({
            trigger: anchor,
            host: this.host,
            theme: t,
            position: 'absolute',
            collisionBoundary: this.host,
            boundaryInset: 4,
            viewportInset: 0,
            sideOffset: 6,
            align: opts.align ?? 'start',
            zIndex: opts.zIndex,
            onClose: () => {
                if (this.menuPop === pop) { this.menuPop = null; this.menuOwner = null; }
                if (this.colorPop === pop) { this.colorPop = null; this.colorOwner = null; }
                // A fresh popover per open: closing discards it.
                disposeWithin(pop.el);
                opts.onClose?.();
            },
        });
        const el = pop.el;
        el.style.background = t.background;
        el.style.border = '1px solid var(--vela-border)';
        el.style.borderRadius = 'var(--vela-radius-lg)';
        el.style.boxShadow = 'var(--vela-shadow)';
        el.style.padding = opts.padding;
        el.style.display = 'flex';
        el.style.flexDirection = 'column';
        el.style.gap = '1px';
        el.style.color = t.textColor;
        el.style.font = `var(--vela-font-size-md) ${t.fontFamily}`;
        el.style.pointerEvents = 'auto';
        opts.fill(el, pop);
        pop.show();
        return pop;
    }

    /**
     * A standalone timeframe menu for the magnifier's ON-CHART chip. The chip lives on
     * canvas, so a transient invisible anchor is dropped at its pixel rect for the popover
     * to position against, and removed again when the menu closes. Independent of the
     * quick toolbar — the chip works without selecting the drawing first.
     */
    openMagnifierTimeframeMenu(rect: { x: number; y: number; w: number; h: number }, current: string, onPick: (value: string) => void): void {
        ensureStyles();
        closeOpenPopovers();
        const options = magnifierTimeframesBelow(this.chartBarMs());
        const anchor = document.createElement('div');
        anchor.style.cssText = `position:absolute;left:${rect.x}px;top:${rect.y}px;width:${rect.w}px;height:${rect.h}px;pointer-events:none;`;
        this.host.appendChild(anchor);
        this.menuPop = this.hostFloat(anchor, {
            zIndex: 26,
            padding: '4px',
            onClose: () => anchor.remove(),
            fill: (menu, pop) => {
                if (options.length === 0) {
                    // The chart is already at the finest offered step — say so instead of
                    // presenting an empty (or lying) list.
                    const note = document.createElement('div');
                    note.style.cssText = 'padding:6px 10px;opacity:0.65;white-space:nowrap;';
                    note.textContent = this.t(TEXT.noLowerTimeframeAvailable);
                    menu.appendChild(note);
                    return;
                }
                for (const o of options) {
                    const item = document.createElement('button');
                    item.type = 'button';
                    item.className = 'vela-dpop-item';
                    item.dataset.active = o.value === current ? '1' : '0';
                    item.style.cssText = 'display:flex;align-items:center;min-width:88px;padding:5px 10px;border:none;border-radius:5px;color:inherit;cursor:pointer;text-align:left;font:inherit;font-variant-numeric:tabular-nums;';
                    item.textContent = this.t(o.label);
                    item.addEventListener('click', (e) => {
                        e.stopPropagation();
                        pop.hide();
                        onPick(o.value);
                    });
                    menu.appendChild(item);
                }
            },
        });
        this.menuOwner = anchor;
    }

    /** A floating list of one-shot actions (icon + label rows) opened by the kebab. `action`
     *  is the id of a host-contributed row. */
    private openActionMenu(anchor: HTMLElement, rows: readonly { icon: string; label: string; action?: string; onClick: () => void }[]): void {
        this.menuPop = this.hostFloat(anchor, {
            align: 'end',
            zIndex: 26,
            padding: '4px',
            fill: (menu, pop) => {
                for (const row of rows) {
                    const item = document.createElement('button');
                    item.type = 'button';
                    item.className = 'vela-dpop-item';
                    item.style.cssText = 'display:flex;align-items:center;gap:9px;min-width:150px;padding:6px 9px;border:none;border-radius:5px;color:inherit;cursor:pointer;text-align:left;font:inherit;';
                    if (row.action) item.dataset.drawingAction = row.action;
                    const ic = document.createElement('span');
                    ic.style.cssText = 'display:flex;flex:none;width:20px;justify-content:center;';
                    ic.innerHTML = sized(row.icon, 18);
                    const tx = document.createElement('span');
                    tx.textContent = row.label;
                    tx.style.cssText = 'flex:1;';
                    item.append(ic, tx);
                    item.addEventListener('click', (e) => {
                        e.stopPropagation();
                        pop.hide();
                        row.onClick();
                    });
                    menu.appendChild(item);
                }
            },
        });
        this.menuOwner = anchor;
    }

    /** The floating hover-label. Sits just above or below the toolbar depending on where it floats,
     *  and tracks the hovered control horizontally — a styled replacement for the native `title`. */
    private showTip(target: HTMLElement): void {
        const text = target.dataset.tip;
        if (!text) {
            this.hideTip();
            return;
        }
        const t = this.theme;
        if (!this.tipEl) {
            const tp = document.createElement('div');
            tp.style.cssText = `position:absolute;z-index:27;pointer-events:none;white-space:nowrap;background:${t.textColor};color:${t.background};padding:3px 7px;border-radius:5px;font:var(--vela-font-size-sm) ${t.fontFamily};box-shadow:var(--vela-shadow);`;
            this.host.appendChild(tp);
            this.tipEl = tp;
        }
        const tip = this.tipEl;
        tip.textContent = text;
        const hr = this.host.getBoundingClientRect();
        const br = target.getBoundingClientRect();
        const tw = tip.offsetWidth;
        const th = tip.offsetHeight;
        const gap = 6;
        let left = br.left - hr.left + br.width / 2 - tw / 2;
        left = Math.max(4, Math.min(left, hr.width - tw - 4));
        // Hug the hovered control — just above it, dropping below only when there's no room above.
        const aboveTop = br.top - hr.top - th - gap;
        const top = aboveTop >= 4 ? aboveTop : br.bottom - hr.top + gap;
        tip.style.left = `${Math.round(left)}px`;
        tip.style.top = `${Math.round(top)}px`;
    }

    private hideTip(): void {
        this.tipEl?.remove();
        this.tipEl = null;
    }

    /** An on/off button. A mixed state (the selected drawings disagree) reads as half-lit and
     *  the first click turns it ON for all of them. `off` swaps in a distinct glyph while the
     *  toggle is off (a lock reads as an open padlock until it is engaged); mixed shows `icon`. */
    private toggle(tip: string, icon: string, active: boolean | Mixed, onChange: (v: boolean) => void, off?: string): HTMLButtonElement {
        const b = this.base(tip);
        // `data-active` alone drives the fill — the stylesheet owns idle/hover/active/mixed.
        const set = (on: boolean | Mixed): void => {
            b.dataset.active = on === MIXED ? 'mixed' : on ? '1' : '0';
            b.innerHTML = sized(off && on === false ? off : icon);
        };
        set(active);
        let on = active;
        b.addEventListener('click', () => {
            on = on === MIXED ? true : !on;
            set(on);
            onChange(on);
        });
        return b;
    }

    /** The bar control of a schema field marked `quick`, by its kind. Null for a kind the bar
     *  has no compact control for: a text field needs room to type in, and a read-only row
     *  is not a setting. */
    private quickControl(f: SettingsField, drawings: readonly Drawing[], actions: SettingsActions): HTMLElement | null {
        const tip = this.t(f.label);
        const set = (v: unknown): void => actions.patch({ [f.path]: v });
        const read = (d: Drawing): unknown => readPath(d, f.path);
        switch (f.kind) {
            case 'color': {
                const color = (d: Drawing): string => (read(d) as string | undefined) || (f.fallback ? (readPath(d, f.fallback) as string | undefined) : undefined) || DEFAULT_DRAWING_COLOR;
                return this.colorButton(tip, BRUSH_ICON, commonValue(drawings, color), set, undefined, distinctValues(drawings, color));
            }
            case 'boolean':
                return this.labelToggle(tip, commonValue(drawings, (d) => read(d) !== false && read(d) != null), set);
            case 'lineStyle':
                return this.dropdown(tip, LINE_STYLE_OPTIONS.map((o) => o.value), commonValue(drawings, (d) => String(read(d) ?? 'solid')), (s) => lineIcon(2, s), set, { label: (v) => this.styleLabel(v) });
            case 'select': {
                const options = f.options ?? [];
                if (options.length === 0) return null;
                const label = (v: string | number): string => {
                    const opt = options.find((o) => o.value === v);
                    return opt ? this.t(opt.label) : String(v);
                };
                return this.dropdown(tip, options.map((o) => o.value), commonValue(drawings, (d) => String(read(d) ?? options[0]!.value)), () => '', set, { label, labelInTrigger: true });
            }
            case 'number':
            case 'opacity':
                return this.numberInput(tip, commonValue(drawings, (d) => Number(read(d) ?? 0)), f.min, f.max, f.step ?? 1, set);
            default:
                return null;
        }
    }

    /** An on/off button that reads as its label: a tool's own flag has no glyph to show.
     *  Mixed reads half-lit, and the first click turns it on for every drawing. */
    private labelToggle(label: string, active: boolean | Mixed, onChange: (v: boolean) => void): HTMLButtonElement {
        const b = this.base(label);
        b.style.width = 'auto';
        b.style.padding = '0 8px';
        b.style.whiteSpace = 'nowrap';
        b.textContent = label;
        let on = active;
        const paint = (): void => {
            b.dataset.active = on === MIXED ? 'mixed' : on ? '1' : '0';
            b.setAttribute('aria-pressed', on === MIXED ? 'mixed' : String(on));
        };
        paint();
        b.addEventListener('click', () => {
            on = on === MIXED ? true : !on;
            paint();
            onChange(on);
        });
        return b;
    }

    /** An inline numeric field: a stroke width that outgrows the 1–4px ladder, or a tool's
     *  own number. The value is clamped to the declared min/max on commit. A mixed value
     *  shows an empty field with a dash until a number is typed for all. */
    private numberInput(tip: string, value: number | Mixed, min: number | undefined, max: number | undefined, step: number, onChange: (v: number) => void): HTMLElement {
        const ni = new NumberInput({
            i18n: this.i18n?.() ?? null,
            value: value === MIXED ? (min ?? 0) : value,
            min,
            max,
            step,
            integer: step >= 1 && Number.isInteger(step),
            size: 'sm',
            fill: false,
            compact: true,
            commit: 'blur',
            title: tip,
            onChange,
        });
        if (value === MIXED) {
            ni.input.value = '';
            ni.input.placeholder = '—';
        }
        ni.el.dataset.tip = tip;
        trapChartKeys(ni.el);
        return ni.el;
    }

    /** A pick-one dropdown: the trigger shows the current value's glyph (plus an optional inline
     *  text label — e.g. `2px` — for controls that would otherwise look alike), and clicking it
     *  opens a floating list of every option so a value is one click away (no cycling through).
     *  A mixed value shows a dash in the trigger and highlights no row. */
    private dropdown(
        tip: string,
        values: readonly (string | number)[],
        current: string | number | Mixed,
        render: (v: string | number) => string,
        onChange: (v: string | number) => void,
        opts: { label?: (v: string | number) => string; labelInTrigger?: boolean; read?: (d: Drawing) => string | number } = {},
    ): HTMLButtonElement {
        const b = this.base(tip);
        b.style.width = 'auto';
        b.style.minWidth = `${BTN}px`;
        b.style.padding = '0 4px';
        b.style.gap = '2px';
        let cur = current;
        const paint = (v: string | number | Mixed): void => {
            b.replaceChildren();
            if (v === MIXED) {
                const dash = document.createElement('span');
                dash.textContent = '—';
                dash.style.cssText = 'min-width:18px;text-align:center;opacity:0.85;';
                b.appendChild(dash);
            }
            const glyph = v === MIXED ? '' : render(v);
            if (glyph) {
                // An empty glyph means a text-only control (e.g. the magnifier's timeframe) —
                // the trigger then shows just the label + chevron.
                const ic = document.createElement('span');
                ic.style.cssText = 'display:flex;';
                ic.innerHTML = sized(glyph);
                b.appendChild(ic);
            }
            if (opts.label && opts.labelInTrigger && v !== MIXED) {
                const tx = document.createElement('span');
                tx.textContent = opts.label(v);
                tx.style.cssText = 'font-size:11px;opacity:0.85;font-variant-numeric:tabular-nums;';
                b.appendChild(tx);
            }
            const ch = document.createElement('span');
            ch.style.cssText = 'display:flex;opacity:0.55;';
            ch.innerHTML = sized(CHEVRON_ICON, 12);
            b.appendChild(ch);
        };
        paint(cur);
        // Follow changes made in the full panel, including Cancel and undo.
        const read = opts.read;
        if (read && this.current) {
            this.barWatchers.push((d) => {
                const next = read(d);
                if (cur === next) return;
                cur = next;
                paint(cur);
            });
        }
        // Stop the trigger's own pointerdown from reaching `el` (which would pre-close the menu),
        // so a re-click can toggle it shut in the click handler below.
        b.addEventListener('pointerdown', (e) => e.stopPropagation());
        b.addEventListener('click', (e) => {
            e.stopPropagation();
            if (this.menuOwner === b) {
                this.closeMenu();
                return;
            }
            this.openMenu(b, values, cur, render, opts.label, (v) => {
                cur = v;
                paint(v);
                onChange(v);
            });
        });
        return b;
    }

    /** The floating option list opened by a {@link dropdown} trigger. Each row shows the option's
     *  glyph (and text label when one is supplied); the current value is highlighted. */
    private openMenu(
        anchor: HTMLElement,
        values: readonly (string | number)[],
        current: string | number | Mixed,
        render: (v: string | number) => string,
        label: ((v: string | number) => string) | undefined,
        onPick: (v: string | number) => void,
    ): void {
        this.menuPop = this.hostFloat(anchor, {
            zIndex: 26,
            padding: '4px',
            fill: (menu, pop) => {
                for (const v of values) {
                    const active = v === current;
                    const item = document.createElement('button');
                    item.type = 'button';
                    item.className = 'vela-dpop-item';
                    item.dataset.active = active ? '1' : '0';
                    item.style.cssText = `display:flex;align-items:center;gap:8px;${label ? 'min-width:118px;' : ''}padding:5px 8px;border:none;border-radius:5px;color:inherit;cursor:pointer;text-align:left;font:inherit;`;
                    const glyph = render(v);
                    if (glyph) {
                        const ic = document.createElement('span');
                        ic.style.cssText = 'display:flex;flex:none;width:22px;justify-content:center;';
                        ic.innerHTML = sized(glyph, 18);
                        item.appendChild(ic);
                    }
                    if (label) {
                        const tx = document.createElement('span');
                        tx.textContent = label(v);
                        tx.style.cssText = 'flex:1;font-variant-numeric:tabular-nums;';
                        item.appendChild(tx);
                    }
                    item.addEventListener('click', (e) => {
                        e.stopPropagation();
                        pop.hide();
                        onPick(v);
                    });
                    menu.appendChild(item);
                }
            },
        });
        this.menuOwner = anchor;
    }

    private closeMenu(): void {
        this.menuPop?.hide();
    }

    /** A color control: an `icon` over a thin **colored underline** showing the current
     *  value (the common idiom), with an invisible native picker overlaid to edit it.
     *  `iconSize` shrinks it for the floating text controls. A mixed color paints the
     *  underline striped with the colors `used` across the selection, and the picker then
     *  leads with those colors so unifying onto one of them is a single click. */
    private colorButton(tip: string, icon: string, color: string | Mixed, onChange: (v: string) => void, iconSize = 17, used: readonly string[] = []): HTMLButtonElement {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.tip = tip;
        b.className = 'vela-dpop-btn';
        b.style.cssText = `position:relative;width:${BTN}px;height:${BTN}px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;cursor:pointer;border-radius:5px;border:none;color:inherit;padding:0;`;
        const ic = document.createElement('span');
        ic.style.cssText = 'display:flex;';
        ic.innerHTML = sized(icon, iconSize);
        const bar = document.createElement('span');
        bar.style.cssText = `display:block;height:3px;width:${Math.round(iconSize * 0.85)}px;border-radius:2px;background:${color === MIXED ? stripes(used) : color};`;
        b.append(ic, bar);
        let cur = color;
        // Stop the swatch's own pointerdown from reaching `el` (which would pre-close the popover),
        // so a re-click toggles it shut instead of closing-then-reopening.
        b.addEventListener('pointerdown', (e) => e.stopPropagation());
        b.addEventListener('click', (e) => {
            e.stopPropagation();
            // A mixed picker starts from the first color in use — some real value must seed the sliders.
            const seed = cur === MIXED ? used[0] ?? DEFAULT_DRAWING_COLOR : cur;
            this.toggleColorPopover(b, seed, cur === MIXED ? used : [], (v) => {
                cur = v;
                bar.style.background = v;
                onChange(v);
            });
        });
        return b;
    }

    /** Open the color popover for `anchor`, or close it if it's already this anchor's (toggle). */
    private toggleColorPopover(anchor: HTMLElement, color: string, used: readonly string[], onChange: (v: string) => void): void {
        if (this.colorOwner === anchor) {
            this.closeColorPopover();
            return;
        }
        this.openColorPopover(anchor, color, used, onChange);
    }

    /** A floating RGB picker + opacity slider anchored to a color swatch — emits `#RRGGBB(AA)`.
     *  `used` (a mixed swatch's colors) leads the picker as one-click unify shortcuts. */
    private openColorPopover(anchor: HTMLElement, color: string, used: readonly string[], onChange: (v: string) => void): void {
        const t = this.theme;
        this.colorPop = this.hostFloat(anchor, {
            zIndex: 25,
            padding: '10px',
            fill: (el, pop) => {
                if (used.length > 1) {
                    const row = document.createElement('div');
                    row.style.cssText = 'display:flex;align-items:center;gap:6px;padding-bottom:9px;border-bottom:1px solid var(--vela-border);';
                    const lbl = document.createElement('span');
                    lbl.textContent = this.t(TEXT.inUse);
                    lbl.style.cssText = 'font:var(--vela-font-size-sm) inherit;opacity:0.7;margin-right:2px;';
                    row.appendChild(lbl);
                    for (const c of used) {
                        const sw = document.createElement('button');
                        sw.type = 'button';
                        sw.dataset.tip = c;
                        sw.style.cssText = `width:18px;height:18px;border-radius:4px;border:1px solid var(--vela-border-strong);cursor:pointer;background:${c};padding:0;`;
                        sw.addEventListener('click', (e) => {
                            e.stopPropagation();
                            pop.hide();
                            onChange(c);
                        });
                        row.appendChild(sw);
                    }
                    el.appendChild(row);
                }
                el.appendChild(buildColorPicker(color, t, onChange, { i18n: this.i18n?.() ?? null }));
            },
        });
        this.colorOwner = anchor;
    }

    private closeColorPopover(): void {
        this.colorPop?.hide();
    }

    private divider(): HTMLElement {
        const d = document.createElement('div');
        d.style.cssText = 'width:1px;height:18px;margin:0 3px;background:var(--vela-border);';
        return d;
    }
}

// The toolbar's glyphs all come from the shared registry; only the PARAMETERIZED ones below
// (a line at a given width, a stamp at a given size) are generated here, since they encode a
// live style value rather than a fixed concept.
const BRUSH_ICON = icon('brush');
const BUCKET_ICON = icon('bucket');
const TYPE_ICON = icon('type');
const PRICE_DELTA_ICON = icon('price-delta');
const DATE_DELTA_ICON = icon('date-delta');
const LOCK_ICON = icon('lock');
const UNLOCK_ICON = icon('unlock');
const FRONT_ICON = icon('bring-front');
const BACK_ICON = icon('send-back');
const TRASH_ICON = icon('trash');
const BOLD_ICON = icon('bold');
const ITALIC_ICON = icon('italic');
const GRIP_ICON = icon('grip');
const KEBAB_ICON = icon('kebab');
const CLONE_ICON = icon('clone');
const RESET_ICON = icon('reset');
const GEAR_ICON = icon('gear');
const BOOKMARK_ICON = icon('bookmark');
const CHEVRON_ICON = icon('chevron-down');
const R2_ICON = icon('r-squared');
const BANDS_ICON = icon('bands');
const DEDEKIND_ICON = icon('dedekind');
const SONIC_ICON = icon('sonic');
const SUPERSONIC_ICON = icon('supersonic');

/** A striped underline for a mixed color swatch: equal bands of every color in use (a neutral
 *  gray pair when nothing concrete is known), so the mix itself is visible without opening it. */
function stripes(colors: readonly string[]): string {
    const bands = colors.length > 1 ? colors : ['var(--vela-fg-faint)', 'var(--vela-fg-muted)'];
    const step = 100 / bands.length;
    const stops = bands.map((c, i) => `${c} ${i * step}% ${(i + 1) * step}%`).join(',');
    return `linear-gradient(90deg,${stops})`;
}

/** A line glyph at a given width + style (for the width/style dropdown glyphs). The stroke IS
 *  the value being previewed, so it overrides the tier's weight. */
function lineIcon(width: number | string, style: string | number): string {
    const dash = style === 'dashed' ? '5,3' : style === 'dotted' ? '1.5,3' : '';
    return svg24(`<line x1="3.5" y1="12" x2="20.5" y2="12" stroke-width="${Number(width) || 2}" stroke-dasharray="${dash}"/>`);
}

/** Typing in a bar field must not reach the chart (Delete would remove the drawing). */
function trapChartKeys(el: HTMLElement): void {
    el.addEventListener('keydown', (e) => e.stopPropagation());
}

/** A centered text glyph on the tier-B grid — the base of every generated preview below. */
function textGlyph(text: string, fontSize: number, y = 17, extra = ''): string {
    return svg24Solid(`<text x="12" y="${y}" font-size="${fontSize}" text-anchor="middle"${extra ? ' ' + extra : ''}>${text}</text>`);
}

/** The current glyph rendered into the icon-stamp dropdown trigger. */
function glyphIcon(glyph: string | number): string {
    return textGlyph(String(glyph), 15);
}

/** A dot that grows with the chosen stamp size — the icon-size dropdown glyph. */
function stampSizeIcon(size: string | number): string {
    return textGlyph('●', (SIZE_PX[String(size)] ?? 13) + 4);
}

/** A letter glyph (S/M/L/H) for the text-size dropdown glyph. */
function sizeIcon(size: string | number): string {
    return textGlyph(String(size).charAt(0).toUpperCase(), 15);
}

/** The font px each named size renders the icon glyph at — so the button visibly grows. */
const SIZE_PX: Record<string, number> = { small: 10, normal: 13, large: 16, huge: 20 };

/** A "12" glyph that grows with the chosen size — the fib level-numbers size dropdown glyph. */
function numbersSizeIcon(size: string | number): string {
    return textGlyph('12', (SIZE_PX[String(size)] ?? 13) - 1, 16.5, 'font-weight="600"');
}

/** A "T" glyph that grows with the chosen size — the fib level-labels size dropdown glyph. */
function labelSizeIcon(size: string | number): string {
    return textGlyph('T', (SIZE_PX[String(size)] ?? 13) + 2);
}

function capitalize(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1);
}


/** Make an inline SVG fill the icon slot (default {@link ICON}px). */
function sized(svg: string, size: number = ICON): string {
    return svg.replace('<svg ', `<svg width="${size}" height="${size}" `);
}

