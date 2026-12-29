import { msg } from '../../../core/i18n/message';
import { sourceText } from '../../../core/i18n/text';
import { englishTranslator } from '../../../core/i18n/translator';
import type { MessageLike, Translator } from '../../../core/i18n/types';
import type { VelaTheme } from '../../../core/options';
import type {
    Drawing,
    DrawingIntent,
    DrawingHit,
    DrawingMode,
    DrawingPoint,
    DrawingReadoutRow,
    DrawingSeriesGateway,
    DrawingSnapSource,
    SnapTarget,
    DrawingToolDefaults,
    DrawingToolTemplate,
    DrawingTypeKey,
    IDrawingsRendererPort,
    Projector,
    SerializedDrawing,
    SnapMode,
    ToolbarDefinition,
} from '../../../core/drawings';
import { applyToolDefaults, captureToolTemplate, deserializeDrawing, getDrawingType, reportDrawingError, resetDrawingSettings, reviveDrawing, shownOnTimeframe, Callout, Magnifier, TextLabel } from '../../../core/drawings';
import { formatTimeStamp } from '../chrome/ticks';
import type { Unsubscribe } from '../../../core/util/types';
import type { DrawingActionView } from '../../../core/ports/IChartRenderer';
import { contrastColor, namedFontSize, labelLineHeight, TEXT_FRAME_INSET, TEXT_FRAME_RISE } from '../../shared/drawing-geometry';
import { withAlpha } from '../core/chartConfig';
import { blendOver, splitColor } from '@luxalgo/vela-ui/color-picker';
import { DrawingPainter, handleIdsFor, type PaintTargets } from './DrawingPainter';
import { DrawingInteraction } from './DrawingInteraction';
import { DrawingSettingsPopup, type PopupAnchor } from './DrawingSettingsPopup';
import { DrawingToolbar, TOOLBAR_WIDTH, TOOLBAR_COLLAPSED_WIDTH } from './DrawingToolbar';
import { MeasureOverlay } from './MeasureOverlay';
import { topDrawingAt, deletableSelection, deleteTargets, HIT_TOLERANCE } from './DrawingHitTester';
import { keyToDrawingAction, isEditingText } from './DrawingKeys';
import type { DrawingSlice } from '../core/SceneGraph';
import { beginPlotFrame } from '../core/plotDirection';

/** Shown in the inline editor while a label carries no text yet. */
const TEXT_PLACEHOLDER = msg('drawing.inlineEditor.placeholder', 'Enter Text');
/** Extra width past the measured glyphs so the caret has somewhere to sit. */
const CARET_ROOM = 8;
/** The editor's border weight; its padding is the shared TEXT_FRAME inset/rise minus this, so the
 *  border lands exactly on the frame the painter draws — the box doesn't move when editing starts. */
const EDITOR_BORDER = 1;

/** The drawings whose text is typed straight onto the chart rather than through the settings popup. */
type InlineEditable = Callout | TextLabel;

function isInlineEditable(d: Drawing | null | undefined): d is InlineEditable {
    return d instanceof Callout || d instanceof TextLabel;
}

/** What the controller needs from the native renderer (coords + theme + dpr). */
export interface UserDrawingDeps {
    projector(): Projector;
    dpr(): number;
    theme(): VelaTheme;
    /** Ask the renderer to recompute per-pane autoscale (series + Pine drawings; user drawings do not fold in). */
    requestScaleUpdate(): void;
    /** The pane's series z keys (candles + indicators), ascending — the boundaries a drawing's
     *  z is slotted against to decide which interleave layer (if any) it paints on. */
    seriesBoundaries(paneId: string): readonly number[];
    /** The candles' own z key, or null off the price pane — a new drawing starts just under it. */
    priceZ(paneId: string): number | null;
    /** Ask the renderer for a data-layer repaint — needed when a drawing that paints INSIDE the
     *  series stack changed, since its pixels live in the backend composite, not on this layer. */
    requestDataPaint(): void;
    /** The chart's active series look — price style plus the RESOLVED series colors — so
     *  content that mirrors the series (the magnifier's inset) matches it exactly. */
    seriesLook(): { style: string; upColor: string; downColor: string; lineColor: string };
    /** One chart bar in ms (the chart's own timeframe) — pickers drop choices at/above it. */
    chartBarMs(): number;
    /** The chart's time zone (IANA name) — the settings panel shows point times in it. */
    timeZone?(): string;
    /** Decimals of the symbol's price increment, or null when unknown — point prices in the
     *  settings panel are shown to it. */
    priceDecimals?(): number | null;
    /** The element the settings panel mounts in (the `dialogHost` feature). Null or absent: the plot. */
    dialogHost?(): HTMLElement | null;
    /** Snap a data point to the nearest candle (time + OHLC), per magnet `mode` + the cursor pixel. */
    snap(point: DrawingPoint, paneId: string, mode: SnapMode, cursorPx?: { x: number; y: number }): DrawingPoint;
    /** Set the sticky magnet mode (driven by the toolbar's 3-state button). */
    setSnapMode(mode: SnapMode): void;
    /** Reserve `px` of left gutter for the docked toolbar (0 releases it) — the plot insets to its right. */
    setToolbarGutter(px: number): void;
    /** The chart's translator (toolbar, settings, labels painted on drawings). Absent: English. */
    i18n?(): Translator;
    /** Ensure the drawings canvas has its full plot backing store before painting. */
    ensureCanvas?(): void;
    /** Release the drawings canvas backing store when nothing needs to be drawn. */
    releaseCanvas?(): void;
    /** The chips a pane's price scale already shows (the last price, indicator values): the
     *  drawings' price chips make room around them. Absent: none. */
    scaleChips?(paneId: string): readonly { top: number; height: number }[];
    /** A price as the pane's scale writes it ('' when the pane shows no values). Absent: the
     *  drawing's own price format. */
    scaleText?(price: number, paneId: string): string;
}

/** How near the pointer a host's snap target (or another drawing's) has to be to take the point. */
const SNAP_TARGET_PX = 8;

/**
 * Which interleave layer a drawing belongs to: the first series boundary at-or-above its z —
 * the slice painted just before that series, so a drawing TYING a series' z paints under it.
 * Null when the drawing clears every boundary and belongs on the top canvas instead.
 */
export function sliceKeyFor(zIndex: number, boundaries: readonly number[]): number | null {
    if (boundaries.length === 0 || zIndex > boundaries[boundaries.length - 1]!) return null;
    return boundaries.find((b) => b >= zIndex)!;
}

const EMPTY_USER_SLICES: ReadonlyMap<string, DrawingSlice[]> = new Map();

/**
 * The native renderer's implementation of {@link IDrawingsRendererPort}. Owns the top
 * drawings canvas (L1.5, over the series) plus the INTERLEAVE layers — prepainted
 * plot-sized canvases handed to the geometry backend for the drawings whose z puts
 * them under a series (below the candles, between two indicators) — the interaction
 * state machine (place/select), the settings popup, and hit-testing. The core
 * `DrawingController` is the source of truth — this projects its `syncDrawings`
 * snapshots and reports gestures back as intents. It never holds authoritative
 * state beyond the current projection.
 */
export class UserDrawingController implements IDrawingsRendererPort {
    private ctx: CanvasRenderingContext2D | null = null;
    private painted = false;
    hasPriceTags = false;
    private drawings: Drawing[] = [];
    /** Ids painted on an interleave layer this frame — the top canvas paints only their handles. */
    private sliced = new Set<string>();
    /** Interleaved drawings mid-drag: painted on the top canvas, left out of their slice. */
    private lifted = new Set<string>();
    /** Cached slice canvases, keyed `paneId|beforeZ`, reused across frames to avoid churn. */
    private readonly sliceCache = new Map<string, HTMLCanvasElement>();
    /** Series boundaries per pane as of the last `prepareSlices` — lets a repaint between data
     *  frames split front/interleaved consistently instead of flickering a drawing onto the
     *  wrong layer for a frame. */
    private lastBounds = new Map<string, readonly number[]>();
    private selectedIds = new Set<string>(); // selected drawings (handles shown); [first] drives the popup
    private hoveredId: string | null = null; // the drawing under the cursor (its handles show)
    private hoverPart: string | null = null; // the named part of it under the cursor
    private hoverCursor: string | null = null; // that part's cursor, when it names one
    private hoverTip: { text: string; x: number; y: number } | null = null; // that part's tip, at the pointer
    private snapSources: DrawingSnapSource[] = []; // the host's extra magnet targets
    private activeTool: DrawingTypeKey | null = null;
    private activeToolDefaults: DrawingToolDefaults | undefined; // the armed tool's remembered settings (seed the placement ghost)
    private toolTemplates: Readonly<Partial<Record<DrawingTypeKey, DrawingToolTemplate[]>>> = {}; // saved styles, per tool
    private intentCb: ((i: DrawingIntent) => void) | null = null;
    /** Another chart's in-progress placement, mirrored here as a ghost (drawings sync). */
    private externalGhost: Drawing | null = null;
    /** Core-pushed series gateway (finer-timeframe bars for data-driven drawings). */
    private seriesGw: DrawingSeriesGateway | null = null;
    private seriesGwUnsub: Unsubscribe | null = null;
    /** Last draft fingerprint reported upstream — gates the per-render emission to actual changes. */
    private lastDraftKey: string | null = null;
    /** Last drag fingerprint reported upstream (null: no drag reported), and the frame that
     *  will report the drag's next shape. */
    private lastDragKey: string | null = null;
    private dragFrame: number | null = null;
    /** The drawings as the core last pushed them, and the ids shown in another chart's drag
     *  shape instead (drawings sync) — the records those go back to. */
    private storeDocs: readonly SerializedDrawing[] = [];
    private externalDragIds = new Set<string>();
    // Transient ruler — not a persistent drawing. It reads the live projector lazily
    // (never during construction), so its ends stay on their time and price as the chart moves.
    private readonly measure = new MeasureOverlay(() => this.deps.projector());
    private toolbarVisible = false; // mirrors showToolbar (drives the gutter reservation)
    private toolbarCollapsed = false; // the bar is a slim expand-strip (narrower gutter)
    /** Mobile chrome: the docked bar is suppressed (the shell provides its own tool
     *  picker) while `toolbarVisible` keeps the host's INTENT for a later desktop flip. */
    private mobileLayout = false;
    /** Self-serve Ctrl+Z / Ctrl+Y as drawing undo/redo. A host that owns a UNIFIED
     *  history (drawings + app ops in one timeline) turns this off so the chords
     *  bubble to its keymap instead — see the renderer's `historyChords` feature. */
    historyChords = true;
    private measureMode = false; // the ruler is armed (placing a measurement)
    private eraserMode = false; // click/drag over a drawing deletes it
    private erasing = false; // a button is held during eraser mode (so a drag erases multiple)
    // The inline on-chart text editor: its element, the id of the drawing it edits, the text it
    // opened with (so Escape can put it back), and the text the core currently holds (so an edit is
    // reported exactly when it actually changes).
    private textEditor: { el: HTMLTextAreaElement; id: string; initial: string; stored: string } | null = null;

    private readonly painter = new DrawingPainter();
    private readonly interaction: DrawingInteraction;
    private readonly popup: DrawingSettingsPopup;
    /** The open popup is the multi-selection bar (vs one drawing's own) — decides what a
     *  shrinking selection does with it. */
    private popupMulti = false;
    private readonly toolbar: DrawingToolbar;
    /** Host-contributed actions of one drawing, resolved each time its toolbar opens. */
    private drawingActions: ((drawingId: string) => DrawingActionView[]) | null = null;

    constructor(
        private readonly toolbarHost: HTMLElement, // the left gutter (docked toolbar)
        private readonly overlayHost: HTMLElement, // the inset plot (settings popup + inline editor float over drawings)
        private readonly canvas: HTMLCanvasElement,
        private readonly deps: UserDrawingDeps,
    ) {
        this.popup = new DrawingSettingsPopup(overlayHost, deps.theme(), {
            chartBarMs: () => deps.chartBarMs(),
            timeZone: () => deps.timeZone?.() ?? 'UTC',
            priceDecimals: () => deps.priceDecimals?.() ?? null,
            dialogHost: () => deps.dialogHost?.() ?? null,
            i18n: () => this.i18n(),
        });
        this.toolbar = new DrawingToolbar(
            toolbarHost,
            deps.theme(),
            (type) => this.emit({ kind: 'arm', type }),
            (mode) => {
                this.deps.setSnapMode(mode);
                this.emit({ kind: 'snap-mode', mode }); // keep the core mirror (+ external toolbars) in sync
            },
            () => this.withModeIntent(() => this.toggleMeasure()),
            () => this.withModeIntent(() => this.toggleEraser()),
            (type, on) => this.emit({ kind: 'favorite', type, on }),
            (on) => this.emit({ kind: 'stay-mode', on }),
            {
                onCollapse: (collapsed) => {
                    this.toolbarCollapsed = collapsed;
                    this.syncToolbarGutter();
                },
                i18n: () => this.i18n(),
            },
        );
        this.interaction = new DrawingInteraction({
            projector: () => this.deps.projector(),
            activeTool: () => this.activeTool,
            drawings: () => this.onScreen(),
            hoveredId: () => this.hoveredId,
            selectedIds: () => this.selectedIds,
            emit: (i) => this.emit(i),
            changed: () => {
                this.syncLift(); // a live drag paints its drawing on top, out of the series stack
                this.render();
            },
            openSettings: (id, x, y) => this.onDrawingClick(id, x, y),
            snap: (pt, paneId, mode, cursorPx, skipId) => this.snapPoint(pt, paneId, mode, cursorPx, skipId),
            toolDefaults: () => this.activeToolDefaults,
        });
        this.painter.onAsset = this.invalidate;
    }

    /** Something a drawing paints from arrived late (a computed result, an image): repaint
     *  both this layer and the layers under the series. */
    private readonly invalidate = (): void => {
        this.invalidateSlices();
        this.render();
    };

    /** Core push: the host's extra magnet targets. */
    setSnapSources(sources: readonly DrawingSnapSource[]): void {
        this.snapSources = [...sources];
    }

    /**
     * The magnet, with more to snap to than the candles: the host's sources and the points
     * the other drawings offer. A target takes the point from close by, in weak and strong
     * mode alike, and only when it is nearer than the candle point the magnet found. A level
     * (a price alone) or a time alone snaps that axis and leaves the other to the candle.
     */
    private snapPoint(pt: DrawingPoint, paneId: string, mode: SnapMode, cursorPx?: { x: number; y: number }, skipId?: string): DrawingPoint {
        const candle = this.deps.snap(pt, paneId, mode, cursorPx);
        if (mode === 'off') return candle;
        const targets: SnapTarget[] = [];
        // A source or a tool that throws offers nothing: the pointer path must not fail on it.
        for (const source of this.snapSources) {
            try {
                targets.push(...source({ paneId, time: pt.time, price: pt.price }));
            } catch (err) {
                reportDrawingError('snap source', 'targets', err);
            }
        }
        for (const d of this.onScreen()) {
            if (!d.visible || d.paneId !== paneId || d.id === skipId) continue;
            try {
                targets.push(...d.snapTargets());
            } catch (err) {
                reportDrawingError(d.type, 'snapTargets', err);
            }
        }
        if (targets.length === 0) return candle;
        const proj = this.deps.projector();
        const cx = cursorPx?.x ?? proj.xOf(pt.time);
        const cy = cursorPx?.y ?? proj.yOf(pt.price, paneId) ?? 0;
        const snapped = candle.time !== pt.time || candle.price !== pt.price;
        const candleY = proj.yOf(candle.price, paneId);
        let best = candle;
        let bestDist = snapped && candleY != null ? Math.hypot(proj.xOf(candle.time) - cx, candleY - cy) : Infinity;
        for (const t of targets) {
            const y = t.price !== undefined ? proj.yOf(t.price, paneId) : cy;
            if (y == null) continue;
            const dist = Math.hypot(t.time !== undefined ? proj.xOf(t.time) - cx : 0, y - cy);
            // Written so a target that is not a number (NaN compares false) is left out too.
            if (!(dist <= SNAP_TARGET_PX) || !(dist < bestDist)) continue;
            best = { time: t.time ?? candle.time, price: t.price ?? candle.price };
            bestDist = dist;
        }
        return best;
    }

    /** A click on a drawing (press and release, no drag): tell the host where it landed,
     *  let the drawing act on it, and otherwise open its settings bar. */
    private onDrawingClick(id: string, x: number, y: number): void {
        const proj = this.deps.projector();
        const hit = this.drawings.find((d) => d.id === id);
        if (!hit) return;
        const part = hit.hitInfo(x, y, proj, HIT_TOLERANCE)?.part ?? null;
        const pt = proj.pxToPoint(x, y, hit.paneId);
        this.emit({ kind: 'click', id, part, time: pt.time, price: pt.price });
        // A listener may have edited the drawing: the instance is then a new one.
        const d = this.drawings.find((x) => x.id === id);
        if (!d) return;
        if (!d.locked && d.onClick(part)) {
            this.render();
            this.emit({ kind: 'edit', doc: d.serialize() });
            return;
        }
        this.openSettingsById(id, x, y);
    }

    /** The drawing under a plot pixel and the part of it there. */
    drawingAt(x: number, y: number): { id: string; part: string | null } | null {
        const proj = this.deps.projector();
        const hit = topDrawingAt(this.onScreen(), x, y, proj, HIT_TOLERANCE);
        return hit ? { id: hit.id, part: hit.hitInfo(x, y, proj, HIT_TOLERANCE)?.part ?? null } : null;
    }

    hoveredDrawing(): { id: string; part: string | null } | null {
        return this.hoveredId ? { id: this.hoveredId, part: this.hoverPart } : null;
    }

    /** A drawing's price at a time, from the instance painted here (it holds what the
     *  drawing computed from the chart's bars). */
    drawingValueAt(id: string, time: number): number | null {
        return this.drawings.find((d) => d.id === id)?.valueAt(time, this.deps.projector()) ?? null;
    }

    drawingReadout(id: string): DrawingReadoutRow[] {
        return this.drawings.find((d) => d.id === id)?.readout() ?? [];
    }

    /** The values the visible drawings report, one group per drawing that reports any. */
    readoutGroups(): Array<{ name: string; rows: Array<{ label: string; value: string; color: string }> }> {
        const out: Array<{ name: string; rows: Array<{ label: string; value: string; color: string }> }> = [];
        for (const d of this.onScreen()) {
            if (!d.visible) continue;
            const rows = d.readout();
            if (rows.length === 0) continue;
            out.push({
                name: getDrawingType(d.type, this.i18n())?.label ?? d.type,
                rows: rows.map((r) => ({ label: this.t(r.label), value: r.value, color: r.color ?? '' })),
            });
        }
        return out;
    }

    /** The chart's translator (English until the renderer hands one over). */
    private i18n(): Translator {
        return this.deps.i18n?.() ?? englishTranslator();
    }

    private t(m: MessageLike): string {
        return this.i18n().t(m);
    }

    /** The chart's language changed: the toolbar relabels, an open settings bar closes (it
     *  reopens in the new language), and labels painted on drawings repaint. */
    relocalize(): void {
        this.toolbar.relabel();
        this.popup.close();
        this.render();
    }

    /** Wire the host-contributed drawing actions. An open toolbar keeps its buttons; the
     *  next one opened shows the new set. */
    setDrawingActions(provider: ((drawingId: string) => DrawingActionView[]) | null): void {
        this.drawingActions = provider;
    }

    // ── IDrawingsRendererPort (commands down) ──
    setToolbar(def: ToolbarDefinition): void {
        this.toolbar.setDefinition(def);
    }

    showToolbar(visible: boolean): void {
        this.toolbarVisible = visible;
        this.toolbar.setVisible(visible && !this.mobileLayout);
        this.syncToolbarGutter(); // reserve/release the left gutter so the bar never overlaps the plot
    }

    /** Mobile suppresses the docked toolbar (hover flyouts don't work with touch; the
     *  shell's own drawer picks tools instead) and releases its gutter; flipping back
     *  to desktop restores whatever `showToolbar` last asked for. */
    setLayoutMode(mode: 'mobile' | 'desktop'): void {
        const mobile = mode === 'mobile';
        if (mobile !== this.mobileLayout) {
            // The other layout presents an edit differently, so what is open closes with this one.
            this.finishTextEditor(true);
            this.popup.close();
        }
        this.mobileLayout = mobile;
        this.toolbar.setVisible(this.toolbarVisible && !this.mobileLayout);
        this.syncToolbarGutter();
    }

    /** The gutter follows the bar's current footprint: hidden 0, collapsed a slim strip, else full width. */
    private syncToolbarGutter(): void {
        const shown = this.toolbarVisible && !this.mobileLayout;
        this.deps.setToolbarGutter(shown ? (this.toolbarCollapsed ? TOOLBAR_COLLAPSED_WIDTH : TOOLBAR_WIDTH) : 0);
    }

    /** Core push: the series gateway data-driven drawings read finer-timeframe bars
     *  through (surfaced to them as `Projector.seriesInRange`). A landed background
     *  fetch repaints both this layer and the interleave slices under the series. */
    setSeriesGateway(gateway: DrawingSeriesGateway): void {
        this.seriesGwUnsub?.();
        this.seriesGw = gateway;
        this.seriesGwUnsub = gateway.onUpdate(() => {
            this.invalidateSlices();
            this.render();
            this.deps.requestDataPaint();
        });
    }

    /** The pushed series gateway, or null before the core provides one. */
    get seriesGateway(): DrawingSeriesGateway | null {
        return this.seriesGw;
    }

    /** Core push: mirror (or clear) another chart's in-progress placement as a ghost. */
    setExternalGhost(doc: SerializedDrawing | null): void {
        this.externalGhost = doc ? deserializeDrawing(doc) : null;
        this.render();
    }

    /** Core push: show drawings in another chart's drag shapes (`null`/`[]` puts them back). */
    setExternalDrag(docs: readonly SerializedDrawing[] | null): void {
        const next = new Map((docs ?? []).map((doc) => [doc.id, doc]));
        if (next.size === 0 && this.externalDragIds.size === 0) return;
        const stored = new Map(this.storeDocs.map((doc) => [doc.id, doc]));
        const shown = new Set<string>();
        this.drawings = this.drawings.map((d) => {
            const remote = next.get(d.id);
            const doc = remote ?? (this.externalDragIds.has(d.id) ? stored.get(d.id) : undefined);
            if (!doc) return d;
            if (remote) shown.add(d.id);
            const fresh = reviveDrawing(doc);
            fresh.mount({ prev: d, invalidate: this.invalidate });
            return fresh;
        });
        this.externalDragIds = shown;
        this.invalidateSlices();
        this.render();
        this.deps.requestScaleUpdate();
    }

    syncDrawings(docs: readonly SerializedDrawing[]): void {
        this.storeDocs = docs;
        this.externalDragIds.clear(); // the store is the truth again: a mirrored drag ends with it
        // Every drawing is rebuilt from its record (one of an unregistered type as a
        // placeholder); each new instance is handed the one it replaces, so what a drawing
        // computed from the chart's bars is not computed again for a re-sync.
        const prev = new Map(this.drawings.map((d) => [d.id, d]));
        this.drawings = docs.map((doc) => reviveDrawing(doc));
        for (const d of this.drawings) d.mount({ prev: prev.get(d.id) ?? null, invalidate: this.invalidate });
        // The drawing under the pointer can vanish from under it (deleted, undone, replaced).
        if (this.hoveredId && !this.drawings.some((d) => d.id === this.hoveredId)) this.setHover(null, null, 0, 0);
        // The edited drawing can vanish from under the editor (deleted, erased, undone) — take the
        // editor with it instead of leaving a live textarea over nothing.
        if (this.textEditor && !this.editedDrawing(this.textEditor.id)) this.closeTextEditor();
        this.invalidateSlices();
        this.render();
        this.deps.requestScaleUpdate();
        this.popup.syncPanel();
    }

    /** The pane's series stack in z terms — how the core places a new drawing (just under
     *  `price`) and computes "front of everything" / "behind everything" for the reorders. */
    stackRange(paneId: string): { front: number; back: number; price?: number } {
        const b = this.deps.seriesBoundaries(paneId);
        return { front: Math.max(0, ...b), back: Math.min(0, ...b), price: this.deps.priceZ(paneId) ?? undefined };
    }

    /**
     * Union of the visible drawings' price ranges on `paneId` whose time extent
     * intersects [fromTime, toTime]. Hidden drawings and full-width references
     * (hline → null extent) are handled too. `only` narrows it to some of the drawings.
     * The pane's scale does not use this as it is (see {@link autoscaleRangeForPane}): it
     * answers "what do the drawings span", for a caller that wants to frame them.
     */
    priceRangeForPane(paneId: string, fromTime: number, toTime: number, only?: (d: Drawing) => boolean): { min: number; max: number } | null {
        let lo = Infinity;
        let hi = -Infinity;
        for (const d of this.drawings) {
            if (!d.visible || d.paneId !== paneId || (only && !only(d))) continue;
            const ext = d.timeExtent();
            if (ext && (ext.max < fromTime || ext.min > toTime)) continue; // off-screen in time
            const pr = d.priceRange();
            // A range that is not two numbers (a tool's own, computed from nothing) spans nothing.
            if (!pr || !Number.isFinite(pr.min) || !Number.isFinite(pr.max)) continue;
            if (pr.min < lo) lo = pr.min;
            if (pr.max > hi) hi = pr.max;
        }
        return lo <= hi ? { min: lo, max: hi } : null;
    }

    /**
     * What the pane's price scale has to keep in view for its drawings: the range of the
     * ones that ask for it (`Drawing.autoscales()`) and show on this timeframe. An ordinary
     * drawing never widens the scale: placing one in the empty margin must not pull the
     * window after the cursor.
     */
    autoscaleRangeForPane(paneId: string, fromTime: number, toTime: number): { min: number; max: number } | null {
        const barMs = this.deps.chartBarMs();
        return this.priceRangeForPane(paneId, fromTime, toTime, (d) => d.autoscales() && shownOnTimeframe(d.showOn, barMs));
    }

    setActiveTool(type: DrawingTypeKey | null, lastStyle?: SerializedDrawing['style'], defaults?: DrawingToolDefaults): void {
        if (type != null) {
            this.finishTextEditor(true); // arming a real tool ends an open inline edit (keeping the text)
            // Picking a drawing tool cancels the ruler and the eraser — a mutual-exclusion
            // side effect the core (and any external toolbar) learns via the mode intent.
            this.withModeIntent(() => {
                if (this.measureMode) this.exitMeasure();
                if (this.eraserMode) this.exitEraser();
            });
        }
        this.activeTool = type;
        // Seeds the placement ghost so it matches what will be committed; a caller that only
        // knows the style still gets a matching color.
        this.activeToolDefaults = defaults ?? (lastStyle ? { style: lastStyle } : undefined);
        this.toolbar.setActiveTool(type);
        if (type == null) this.interaction.onToolCleared();
        else this.clearSelection(); // arming a tool dismisses an open settings popup + selection
        this.render();
    }

    /** Core push: the favorite tool set changed — reflect the flyout stars. */
    setFavorites(types: readonly DrawingTypeKey[]): void {
        this.toolbar.setFavorites(types);
    }

    /** Core push: every tool's saved styles — the settings panel's style menu reads them. */
    setToolTemplates(map: Readonly<Partial<Record<DrawingTypeKey, DrawingToolTemplate[]>>>): void {
        this.toolTemplates = map;
    }

    /** Core push: per-tool shortcut hints (display strings) shown in the toolbar flyouts. */
    setToolShortcuts(map: Readonly<Partial<Record<DrawingTypeKey, string>>>): void {
        this.toolbar.setShortcuts(map);
    }

    /** Core push: set the sticky magnet mode. Applies to the renderer + reflects on the
     *  in-chart toolbar WITHOUT notifying back (the caller already holds the value). */
    setSnapMode(mode: SnapMode): void {
        this.deps.setSnapMode(mode);
        this.toolbar.setMagnetMode(mode);
    }

    /** Core push: stay-in-drawing-mode — reflect on the toolbar without notifying back. */
    setStayMode(on: boolean): void {
        this.toolbar.setStayMode(on);
    }

    /** Core push: enter/exit measure or eraser (`null` = none). Reuses the toolbar
     *  toggles so the mutual exclusion (and the button highlights) stay in one place;
     *  any ACTUAL change is reported back through the mode intent. */
    setMode(mode: DrawingMode): void {
        this.withModeIntent(() => {
            if (mode === 'measure') {
                if (!this.measureMode) this.toggleMeasure();
            } else if (mode === 'eraser') {
                if (!this.eraserMode) this.toggleEraser();
            } else {
                if (this.measureMode) this.exitMeasure();
                if (this.eraserMode) this.exitEraser();
            }
        });
    }

    /** The current renderer-local mode (measure/eraser/none). */
    private modeOf(): DrawingMode {
        return this.measureMode ? 'measure' : this.eraserMode ? 'eraser' : null;
    }

    /** Run a state transition and report the mode ONCE if it actually changed — the
     *  single choke point that keeps toggles, mutual exclusions, and core pushes from
     *  double-emitting (an equal-value intent is dropped core-side anyway). */
    private withModeIntent(fn: () => void): void {
        const before = this.modeOf();
        fn();
        const after = this.modeOf();
        if (after !== before) this.emit({ kind: 'mode', mode: after });
    }

    setSelection(ids: readonly string[]): void {
        // A shape drawing painted under the series shows its selected state there, and that
        // layer only repaints with the data.
        const changed = [...ids.filter((id) => !this.selectedIds.has(id)), ...[...this.selectedIds].filter((id) => !ids.includes(id))];
        if (changed.some((id) => this.underSeries(id))) this.invalidateSlices();
        this.selectedIds = new Set(ids);
        // A multi-selection gets ONE bar for all of its drawings; when it shrinks back to a single
        // drawing that drawing's own bar takes over, and an emptied selection takes the bar away.
        if (ids.length >= 2) this.openSettingsForSelection(ids);
        else if (this.popupMulti) {
            this.popupMulti = false;
            this.popup.close();
            if (ids.length === 1) this.openSettingsById(ids[0]!, 0, 0);
        }
        this.render();
    }

    /** Programmatic twin of clicking the drawing: highlight it + float its settings popup. */
    openSettings(id: string): void {
        this.openSettingsById(id, 0, 0);
    }

    onDrawingIntent(cb: (intent: DrawingIntent) => void): Unsubscribe {
        this.intentCb = cb;
        return () => {
            if (this.intentCb === cb) this.intentCb = null;
        };
    }

    // ── pointer/keyboard entry points (driven by InputController/KeyboardController) ──
    /** Should the drawing layer win this press (vs pan)? */
    claim(x: number, y: number): boolean {
        if (this.measureMode || this.eraserMode) return true; // these modes capture their clicks (no pan)
        if (this.magnifierChipAt(x, y)) return true; // the chip is a dropdown trigger, never a pan start
        return this.interaction.claim(x, y);
    }

    /** The topmost visible (unlocked) magnifier whose timeframe chip contains (x, y) —
     *  the chip's rect is what the painter measured last frame. */
    private magnifierChipAt(x: number, y: number): Magnifier | null {
        const shown = this.onScreen();
        for (let i = shown.length - 1; i >= 0; i -= 1) {
            const d = shown[i]!;
            if (!(d instanceof Magnifier) || !d.visible || d.locked) continue;
            const r = d.chipRect;
            if (r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return d;
        }
        return null;
    }

    /** Open the on-chart chip's timeframe menu; the pick patches the drawing like a
     *  settings-popup edit (same intent, same undo step). */
    private openMagnifierChipMenu(drawing: Magnifier): void {
        const rect = drawing.chipRect;
        if (!rect) return;
        const id = drawing.id;
        this.popup.openMagnifierTimeframeMenu(rect, drawing.magnifier.timeframe, (value) => {
            const d = this.drawings.find((x) => x.id === id);
            if (!(d instanceof Magnifier)) return;
            d.applySettings({ 'magnifier.timeframe': value });
            this.render();
            this.emit({ kind: 'edit', doc: d.serialize() });
        });
    }

    /** Delete the (unlocked) drawing under the cursor. True when one was removed.
     *  Shared by the eraser (click + drag) and the middle-click shortcut; the latter passes
     *  `withSelection` so a hit on a member of a multi-selection removes the selection's
     *  unlocked members — whichever member was hit, locked or not. */
    deleteAt(x: number, y: number, withSelection = false): boolean {
        const hit = topDrawingAt(this.onScreen(), x, y, this.deps.projector(), HIT_TOLERANCE);
        if (!hit) return false;
        const ids = deleteTargets(hit, this.selectedIds, this.drawings, withSelection);
        if (ids.length === 0) return false;
        this.popup.close();
        this.emit({ kind: 'delete', ids });
        return true;
    }

    /** Shift+press on the empty plot: arm the measure ruler AND start it at (x, y) in one
     *  gesture — the equivalent of clicking the toolbar's Measure button, then pressing.
     *  `snap` is the effective magnet (sticky mode, or Ctrl/Cmd-forced strong). Returns
     *  false when a mode/tool is already active (the normal press path owns it). */
    beginMeasureAt(x: number, y: number, snap: SnapMode = 'off'): boolean {
        if (this.measureMode || this.eraserMode || this.activeTool != null) return false;
        this.withModeIntent(() => this.toggleMeasure());
        const g = this.interaction.snapCursor(x, y, snap);
        this.measure.down(x, y, g.x, g.y);
        this.render();
        return true;
    }

    /** A press landed on the chart: a finished transient measurement clears (the ruler vanishes on the
     *  next press / pan / zoom), and an open inline edit ends. This runs for EVERY press, including the
     *  ones the drawings layer doesn't claim — a press on empty chart is a pan, and the editor may not
     *  hold focus (the settings popup can), so neither `pointerDown` nor blur would end the edit. */
    clearTransient(): void {
        if (this.textEditor) this.finishTextEditor(true); // clicking off the text keeps what was typed
        if (this.measure.isFinished()) {
            this.measure.clear();
            this.render();
        }
    }

    /** Ctrl/Cmd+press on the empty plot: sweep a selection box (adds the drawings it touches to
     *  the selection). Returns false when a mode/tool is active (the normal press path owns it). */
    beginMarqueeAt(x: number, y: number): boolean {
        if (this.measureMode || this.eraserMode || !this.interaction.beginMarquee(x, y)) return false;
        this.render();
        return true;
    }

    pointerDown(x: number, y: number, snap: SnapMode = 'off', shift = false, mod = false): void {
        if (this.eraserMode) {
            this.erasing = true; // hold to drag-erase across multiple drawings
            this.deleteAt(x, y);
            return;
        }
        if (this.measureMode) {
            const g = this.interaction.snapCursor(x, y, snap);
            this.measure.down(x, y, g.x, g.y);
            // 2nd click finishes → disarm (reported as a mode change), keep the ruler shown.
            if (this.measure.isFinished()) this.withModeIntent(() => this.exitMeasure(false));
            this.render();
            return;
        }
        // The magnifier's timeframe chip swallows its press: it opens the pick menu instead
        // of selecting/dragging the drawing under it (no tool armed — placement wins then).
        if (this.activeTool == null) {
            const chipOwner = this.magnifierChipAt(x, y);
            if (chipOwner) {
                this.openMagnifierChipMenu(chipOwner);
                return;
            }
        }
        this.interaction.down(x, y, snap, shift, mod); // the popup self-dismisses on any outside press
    }

    pointerMove(x: number, y: number, snap: SnapMode = 'off', shift = false, mod = false): void {
        if (this.eraserMode) {
            if (this.erasing) this.deleteAt(x, y); // erase only while the button is held (not on hover)
            return;
        }
        if (this.measureMode) {
            const g = this.interaction.snapCursor(x, y, snap);
            this.measure.move(g.x, g.y); // click-move-click: the cursor sizes the ruler with no button down
            this.render();
            return;
        }
        this.interaction.move(x, y, snap, shift);
        this.noteDrag();
        this.updateHover(x, y, mod); // show handles for the drawing under the cursor
    }

    /** Track which drawing is hovered so its handles appear on hover (and only then). While
     *  Ctrl/Cmd is held the cursor is picking a selection — handles then mark only what IS
     *  selected, so a hovered candidate doesn't already read as selected. */
    private updateHover(x: number, y: number, mod = false): void {
        let id: string | null = null;
        let info: DrawingHit | null = null;
        if (!mod && this.activeTool == null && !this.interaction.isPlacing() && !this.interaction.isDragging()) {
            const proj = this.deps.projector();
            const hit = topDrawingAt(this.onScreen(), x, y, proj, HIT_TOLERANCE);
            id = hit?.id ?? null;
            info = hit ? hit.hitInfo(x, y, proj, HIT_TOLERANCE) : null;
        }
        this.setHover(id, info, x, y);
    }

    /** Record what the pointer is over: the drawing, the part of it, and that part's cursor
     *  and tip. A change of drawing or part is reported upstream; a tip follows the pointer. */
    private setHover(id: string | null, info: DrawingHit | null, x: number, y: number): void {
        const part = info?.part ?? null;
        const hadTip = this.hoverTip != null;
        this.hoverCursor = info?.cursor ?? null;
        this.hoverTip = info?.tip ? { text: info.tip, x, y } : null;
        const changed = id !== this.hoveredId || part !== this.hoverPart;
        if (changed) {
            const before = this.hoveredId;
            this.hoveredId = id;
            this.hoverPart = part;
            // A drawing painted under the series shows its hover state there: that layer
            // only repaints with the data.
            if (this.underSeries(before) || this.underSeries(id)) this.invalidateSlices();
            this.intentCb?.({ kind: 'hover', id, part });
        }
        if (changed || hadTip || this.hoverTip) this.render();
    }

    /** Whether the drawing paints (as shapes) on a layer under the series. */
    private underSeries(id: string | null): boolean {
        const d = id ? this.drawings.find((x) => x.id === id) : null;
        return !!d && typeof d.shapes === 'function' && this.isInterleaved(d);
    }

    /** Drop the hover (its handles) — the pointer no longer reaches the drawings. */
    clearHover(): void {
        if (this.hoveredId == null && !this.hoverTip) return;
        this.setHover(null, null, 0, 0);
    }

    pointerUp(x: number, y: number, snap: SnapMode = 'off'): void {
        if (this.eraserMode) {
            this.erasing = false;
            return;
        }
        if (this.measureMode) {
            const g = this.interaction.snapCursor(x, y, snap);
            this.measure.up(x, y, g.x, g.y); // press-drag-release finishes the ruler in one gesture
            if (this.measure.isFinished()) this.withModeIntent(() => this.exitMeasure(false));
            this.render();
            return;
        }
        // A drag of a SELECTED drawing dismissed its bar on the press (but kept the selection —
        // see onPopupDismissed); once the drag lands, bring the bar back over the moved drawings.
        const dragged = this.interaction.isDragging() ? this.interaction.pressedId() : null;
        this.interaction.up(x, y); // commit a drag, or open settings on a no-move click
        this.noteDrag(); // after the edit: a host sees the drag's end once the drawings hold its result
        if (dragged && this.selectedIds.has(dragged) && !this.popup.isOpen()) {
            if (this.selectedIds.size >= 2) this.openSettingsForSelection(this.selectionIds());
            else this.openSettingsById(dragged, x, y);
        }
    }

    /** Toggle the transient ruler. Arming it clears any drawing tool + selection. */
    private toggleMeasure(): void {
        if (this.measureMode) {
            this.exitMeasure();
            return;
        }
        if (this.eraserMode) this.exitEraser(); // only one renderer-local mode at a time
        this.measure.clear();
        this.measureMode = true;
        this.emit({ kind: 'arm', type: null }); // clear any armed drawing tool (core-authoritative)
        this.clearSelection();
        this.toolbar.setMeasureActive(true);
        this.render();
    }

    /** Toggle the eraser: click/drag over a drawing to delete it. Mutually exclusive with the
     *  ruler + any armed drawing tool. */
    private toggleEraser(): void {
        if (this.eraserMode) {
            this.exitEraser();
            return;
        }
        if (this.measureMode) this.exitMeasure();
        this.eraserMode = true;
        this.erasing = false;
        this.emit({ kind: 'arm', type: null }); // drop any armed drawing tool
        this.clearSelection();
        this.toolbar.setEraserActive(true);
        this.render();
    }

    private exitEraser(): void {
        this.eraserMode = false;
        this.erasing = false;
        this.toolbar.setEraserActive(false);
        this.render();
    }

    /** Leave ruler mode. `clearGraphic` keeps a just-finished measurement on screen (false). */
    private exitMeasure(clearGraphic = true): void {
        this.measureMode = false;
        this.interaction.clearSnapMarker();
        if (clearGraphic) this.measure.clear();
        this.toolbar.setMeasureActive(false);
        this.render();
    }

    /**
     * Open an inline textarea over the drawing's own text so it is typed directly on the chart:
     * a callout fills its bubble, a plain text label sits exactly where the glyphs paint (the
     * canvas label is muted meanwhile, so what you type IS what the chart shows) inside a thin frame
     * that marks the text as being edited. An empty label shows a placeholder. Enter breaks the line,
     * a press on the chart (or Ctrl/Cmd+Enter) keeps the text, Escape puts back what was there. The
     * editor and the settings popup are one unit: reaching for a control in the popup does not end
     * the edit.
     */
    private editTextInline(id: string): void {
        const d = this.editedDrawing(id);
        if (!d) return;
        this.closeTextEditor();
        const initial = d.text?.value ?? '';
        const css = this.inlineEditorCss(d, initial);
        if (!css) return;
        const ta = document.createElement('textarea');
        ta.value = initial;
        ta.placeholder = this.t(TEXT_PLACEHOLDER);
        ta.spellcheck = false;
        ta.style.cssText = css;
        // live: the canvas bubble / hit box follow the typed text (and the editor re-lays out around it)
        const sync = (): void => {
            this.editedDrawing(id)?.applySettings({ 'text.value': ta.value });
            this.render();
        };
        ta.addEventListener('input', sync);
        ta.addEventListener('pointerdown', (e) => e.stopPropagation());
        ta.addEventListener('keydown', (e) => {
            e.stopPropagation();
            // Enter breaks the line — the break is inserted here rather than left to the textarea's
            // default so it lands whatever else handled the key. Ctrl/Cmd+Enter is the keyboard way
            // to finish, for anyone who'd rather not click off the text.
            if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                const at = ta.selectionStart;
                ta.setRangeText('\n', at, ta.selectionEnd, 'end');
                sync();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                this.finishTextEditor(true);
            } else if (e.key === 'Escape') {
                e.preventDefault();
                this.finishTextEditor(false);
            }
        });
        ta.addEventListener('blur', (e) => {
            // Reaching for a control in the settings popup keeps the edit alive — but hand the text
            // over to the core first, so the popup's own patches build on it instead of a re-sync
            // dropping it.
            if (this.popup.contains((e as FocusEvent).relatedTarget as Node | null)) this.storeText(ta.value);
            else this.finishTextEditor(true); // clicking away keeps the text
        });
        this.overlayHost.appendChild(ta);
        this.textEditor = { el: ta, id, initial, stored: initial };
        ta.focus();
        // Caret at the end, nothing selected: reopening existing text with everything highlighted
        // reads as a rename/resize box rather than in-place editing (and one keystroke would
        // replace the whole annotation).
        ta.setSelectionRange(ta.value.length, ta.value.length);
    }

    /** Hand the edited text to the core (once per actual change) without ending the edit. */
    private storeText(value: string): void {
        const ed = this.textEditor;
        const d = ed && this.editedDrawing(ed.id);
        if (!ed || !d) return;
        d.applySettings({ 'text.value': value });
        if (value !== ed.stored) {
            ed.stored = value;
            this.emit({ kind: 'edit', doc: d.serialize() });
        }
    }

    /** The drawing an inline editor may edit, resolved fresh from the current projection (a core
     *  sync replaces the instances, so the editor holds an id rather than the object). */
    private editedDrawing(id: string): InlineEditable | null {
        const d = this.drawings.find((x) => x.id === id);
        return isInlineEditable(d) ? d : null;
    }

    /** Close the inline editor, keeping (`commit`) or reverting the typed text. A text label left
     *  with nothing in it would paint nothing at all, so it's dropped rather than left invisible. */
    private finishTextEditor(commit: boolean): void {
        const ed = this.textEditor;
        if (!ed) return;
        const value = commit ? ed.el.value : ed.initial;
        this.closeTextEditor();
        const d = this.editedDrawing(ed.id);
        if (!d) return; // deleted from under the editor
        d.applySettings({ 'text.value': value });
        this.render();
        if (d instanceof TextLabel && value.trim() === '') {
            this.clearSelection(); // its settings popup would outlive the drawing
            this.emit({ kind: 'delete', ids: [d.id] });
        } else if (value !== ed.stored) this.emit({ kind: 'edit', doc: d.serialize() });
    }

    /** Absolute position + text metrics for the inline editor, so the typed glyphs land where the
     *  painter would draw them. Null when the drawing has no on-screen box (off-pane anchor). */
    private inlineEditorCss(d: InlineEditable, value: string): string | null {
        const proj = this.deps.projector();
        const theme = this.deps.theme();
        const text = d.text;
        const fs = namedFontSize(text?.size ?? 'normal');
        const font = `${text?.italic ? 'italic ' : ''}${text?.bold ? 'bold ' : ''}${fs}px ${theme.fontFamily}`;
        const base = 'position:absolute;z-index:24;box-sizing:border-box;resize:none;overflow:hidden;margin:0;outline:none;pointer-events:auto;text-align:left;';
        if (d instanceof Callout) {
            const box = d.box(proj);
            if (!box) return null;
            const fill = d.style.fillColor ?? theme.background;
            return (
                base +
                `left:${Math.round(box.x)}px;top:${Math.round(box.y)}px;width:${Math.round(box.w)}px;height:${Math.round(box.h)}px;` +
                `padding:5px 8px;border-radius:5px;border:1px solid ${d.style.lineColor ?? theme.borderColor};` +
                `background:${blendOver(fill, theme.background, splitColor(fill).alpha)};color:${text?.color ?? theme.textColor};font:${font};`
            );
        }
        const anchor = d.handlePoints(proj)[0];
        if (!anchor) return null;
        const lh = labelLineHeight(fs);
        const lines = (value || this.t(TEXT_PLACEHOLDER)).split('\n');
        const w = Math.ceil(this.measureTextWidth(lines, font)) + CARET_ROOM;
        // The painter draws the label at (anchor + 2) with a `top` baseline; a textarea centers each
        // glyph in its line box, so lift it by half the leading to keep both in the same place. The
        // frame then grows outwards around that origin rather than pushing the text off it.
        return (
            base +
            `left:${Math.round(anchor[0] + 2) - TEXT_FRAME_INSET}px;top:${Math.round(anchor[1] + 2 - (lh - fs) / 2) - TEXT_FRAME_RISE}px;` +
            `width:${w + TEXT_FRAME_INSET * 2}px;height:${lines.length * lh + TEXT_FRAME_RISE * 2}px;` +
            `padding:${TEXT_FRAME_RISE - EDITOR_BORDER}px ${TEXT_FRAME_INSET - EDITOR_BORDER}px;` +
            `border:${EDITOR_BORDER}px solid ${withAlpha(theme.textColor, 0.3)};border-radius:4px;` +
            `background:transparent;color:${text?.color ?? theme.textColor};font:${font};line-height:${lh}px;white-space:pre;`
        );
    }

    /** Lazily acquire the drawings canvas 2D context so untouched charts allocate no backing store. */
    private context(): CanvasRenderingContext2D | null {
        return this.ctx ?? (this.ctx = this.canvas.getContext('2d'));
    }

    /** Widest of `lines` at `font`, measured on the drawings canvas (transform-independent). */
    private measureTextWidth(lines: readonly string[], font: string): number {
        const ctx = this.context();
        if (!ctx) return 120;
        const prev = ctx.font;
        ctx.font = font;
        const w = Math.max(8, ...lines.map((l) => ctx.measureText(l).width));
        ctx.font = prev;
        return w;
    }

    /** Keep an open editor glued to its drawing (typing, panning, zooming all move the anchor). */
    private layoutTextEditor(): void {
        const ed = this.textEditor;
        if (!ed) return;
        const d = this.editedDrawing(ed.id);
        const css = d && this.inlineEditorCss(d, ed.el.value);
        if (css) ed.el.style.cssText = css;
    }

    private closeTextEditor(): void {
        const ed = this.textEditor;
        if (!ed) return;
        this.textEditor = null; // null first: removing a focused textarea fires blur → re-entrant close
        ed.el.remove();
        this.render();
    }

    /** Cursor hint while hovering — `'pointer'` over a drawing/handle, else null. */
    cursorAt(x: number, y: number): string | null {
        if (this.eraserMode) return 'pointer'; // signal "click to delete" while erasing
        if (this.activeTool == null && this.magnifierChipAt(x, y)) return 'pointer'; // the chip is clickable
        const cursor = this.interaction.cursorAt(x, y);
        return cursor && this.hoverCursor ? this.hoverCursor : cursor; // a part may name its own
    }

    /** Right-click: an explicit escape back to the pointer. Cancels an in-progress
     *  placement or measurement, and also plain-disarms an armed-but-idle drawing
     *  tool or the eraser — so a right-click ALWAYS reverts to the pointer, even in
     *  stay-in-drawing-mode (where Escape would leave a drawing tool armed).
     *  Persistent toggles (magnet, stay-mode, favorites) are untouched. Returns
     *  whether the press was consumed; false lets the host's context menu open
     *  normally. */
    cancelPlacement(): boolean {
        if (this.measureMode || this.eraserMode) {
            this.withModeIntent(() => (this.measureMode ? this.exitMeasure() : this.exitEraser()));
            return true;
        }
        if (this.interaction.isPlacing()) {
            this.interaction.cancel(); // emits tool-finished → the core disarms (stay-mode/brush excepted)
            if (this.activeTool != null) this.emit({ kind: 'arm', type: null });
            return true;
        }
        if (this.activeTool != null) {
            this.emit({ kind: 'arm', type: null }); // armed, no anchor yet — just disarm
            return true;
        }
        return false;
    }

    /** Double-click over a drawing opens its full settings panel (a callout or text label edits
     *  its words in place instead) and suppresses the chart's view reset. Returns true only
     *  when a drawing is under the cursor. */
    dblClick(x: number, y: number): boolean {
        if (this.interaction.finishPlacing(true)) return true; // double-click finishes a polyline (drops the dup point)
        const hit = topDrawingAt(this.onScreen(), x, y, this.deps.projector(), HIT_TOLERANCE);
        if (isInlineEditable(hit)) {
            this.editTextInline(hit.id); // double-click a callout / text label → edit its text in place
            return true;
        }
        if (!hit) return false;
        if (this.popupMulti || !this.selectedIds.has(hit.id) || !this.popup.isOpen()) this.openSettingsById(hit.id, 0, 0);
        this.popup.openPanel();
        return true;
    }

    /** Keyboard pre-empt: Escape (popup/placing/selection), undo/redo, copy/paste/duplicate,
     *  delete (multi), and arrow-nudge. Stands down while a label text field is focused. */
    handleKey(e: KeyboardEvent): boolean {
        if (e.key === 'Escape') {
            if (this.textEditor) {
                this.finishTextEditor(false); // cancel the edit before the popup/selection
                return true;
            }
            if (this.popup.isOpen()) {
                this.clearSelection();
                return true;
            }
            if (this.interaction.cancel()) {
                this.noteDrag();
                return true;
            }
            if (this.measureMode) {
                this.withModeIntent(() => this.exitMeasure());
                return true;
            }
            if (this.selectedIds.size) {
                this.clearSelection();
                return true;
            }
            return false;
        }
        if (e.key === 'Enter' && this.interaction.finishPlacing(false)) return true; // Enter finishes a polyline
        const action = keyToDrawingAction(e, {
            hasSelection: this.selectedIds.size > 0,
            hasTarget: this.selectedIds.size > 0 || this.hoveredId != null,
            editingText: isEditingText(e.target),
        });
        if (!action) return false;
        switch (action.kind) {
            case 'undo':
                if (!this.historyChords) return false; // the host's keymap owns Ctrl+Z/Y
                this.emit({ kind: 'undo' });
                break;
            case 'redo':
                if (!this.historyChords) return false;
                this.emit({ kind: 'redo' });
                break;
            case 'copy':
                this.emit({ kind: 'copy', ids: this.selectionIds() });
                break;
            case 'paste':
                this.emit({ kind: 'paste' });
                break;
            case 'duplicate':
                this.emit({ kind: 'duplicate', ids: this.selectionIds() });
                break;
            case 'delete': {
                const ids = this.selectedIds.size ? this.deletableSelection() : this.hoveredId ? [this.hoveredId] : [];
                if (ids.length) {
                    this.popup.close();
                    this.emit({ kind: 'delete', ids });
                }
                break;
            }
            case 'nudge':
                this.nudgeSelection(action.dx, action.dy);
                break;
        }
        return true;
    }

    private selectionIds(): string[] {
        return [...this.selectedIds];
    }

    private deletableSelection(): string[] {
        return deletableSelection(this.selectedIds, this.drawings);
    }

    /** Move every selected (unlocked) drawing by a pixel delta — one edit/edit-many → one undo step. */
    private nudgeSelection(dx: number, dy: number): void {
        const proj = this.deps.projector();
        const docs: SerializedDrawing[] = [];
        for (const d of this.drawings) {
            if (!this.selectedIds.has(d.id) || d.locked) continue;
            const anchors = d.anchors.map((a) => {
                const y = proj.yOf(a.price, d.paneId);
                return y == null ? { time: a.time, price: a.price } : proj.pxToPoint(proj.xOf(a.time) + dx, y + dy, d.paneId);
            });
            const doc = d.serialize();
            doc.anchors = anchors;
            docs.push(doc);
        }
        if (docs.length === 1) this.emit({ kind: 'edit', doc: docs[0]! });
        else if (docs.length > 1) this.emit({ kind: 'edit-many', docs });
    }

    // ── lifecycle ──
    setTheme(theme: VelaTheme): void {
        this.popup.setTheme(theme);
        this.toolbar.setTheme(theme);
        this.render();
    }

    /** The chart changed size. An edit in progress stays open: the toolbar and panel are pulled
     *  back into view, and an inline text editor follows its drawing. Closing them here ended
     *  every edit on a phone, where focusing a field opens the on-screen keyboard and the
     *  keyboard resizes the chart. */
    onResize(): void {
        this.popup.keepInView();
        this.layoutTextEditor();
        this.render();
    }

    /** The drawings shown on the chart's current timeframe. One limited to other timeframes
     *  ("show on") is neither painted nor clickable here, but stays in the model: the object
     *  tree still lists it, and its own visibility flag is untouched. */
    private onScreen(): Drawing[] {
        const barMs = this.deps.chartBarMs();
        return this.drawings.filter((d) => shownOnTimeframe(d.showOn, barMs));
    }

    /** Whether the drawing's z puts it INSIDE the series stack (per the last-known boundaries)
     *  rather than over it — i.e. its body belongs to an interleave layer, not the top canvas. */
    private isInterleaved(d: Drawing): boolean {
        return sliceKeyFor(d.zIndex, this.lastBounds.get(d.paneId) ?? []) !== null;
    }

    /** A drawing that paints inside the series stack changed (content, not hover): its pixels
     *  live in the backend composite, so this layer alone can't show the change — ask for a
     *  data frame, which re-runs `prepareSlices` before the backend composites. */
    /** A drawing being dragged leaves its interleave slice for the top canvas, so each pointer
     *  move repaints one 2D layer instead of re-rasterizing and re-uploading a plot-sized slice
     *  texture through the data frame. The slices rebuild once as the drag starts and once as it
     *  ends (release, cancel), when the lifted set changes. */
    private syncLift(): void {
        const moving = this.interaction.movingIds();
        let same = moving.size === this.lifted.size;
        if (same) for (const id of moving) if (!this.lifted.has(id)) same = false;
        if (same) return;
        this.lifted = new Set(moving);
        this.invalidateSlices();
    }

    private invalidateSlices(): void {
        if (this.sliced.size > 0 || this.drawings.some((d) => this.isInterleaved(d))) this.deps.requestDataPaint();
    }

    /**
     * Rebuild the interleave layers for this data frame: bucket the visible drawings whose z
     * sits at-or-under a series boundary by the FIRST boundary at-or-above them (a tie paints
     * under that series), and paint each bucket on its own cached plot-sized canvas. Runs from
     * the renderer's data paint, just before the backend composites the scene.
     */
    prepareSlices(paneIds: readonly string[]): ReadonlyMap<string, DrawingSlice[]> {
        this.sliced.clear();
        this.lastBounds = new Map(paneIds.map((id) => [id, this.deps.seriesBoundaries(id)]));
        if (this.drawings.length === 0) {
            if (this.sliceCache.size > 0) this.clearSliceCache();
            return EMPTY_USER_SLICES;
        }
        const buckets = new Map<string, { paneId: string; beforeZ: number; drawings: Drawing[] }>(); // keyed `paneId|beforeZ`
        for (const d of this.onScreen()) {
            if (!d.visible || this.lifted.has(d.id)) continue; // a dragged drawing rides the top canvas
            const beforeZ = sliceKeyFor(d.zIndex, this.lastBounds.get(d.paneId) ?? []);
            if (beforeZ === null) continue; // over the stack → top canvas
            const key = `${d.paneId}|${beforeZ}`;
            const bucket = buckets.get(key);
            if (bucket) bucket.drawings.push(d);
            else buckets.set(key, { paneId: d.paneId, beforeZ, drawings: [d] });
            this.sliced.add(d.id);
        }
        if (buckets.size === 0) {
            if (this.sliceCache.size > 0) this.clearSliceCache();
            return EMPTY_USER_SLICES;
        }
        const out = new Map<string, DrawingSlice[]>();
        const dpr = this.deps.dpr();
        const proj = this.deps.projector();
        const theme = this.deps.theme();
        this.deps.ensureCanvas?.();
        for (const [key, { paneId, beforeZ, drawings }] of buckets) {
            let canvas = this.sliceCache.get(key);
            if (!canvas) {
                canvas = document.createElement('canvas');
                this.sliceCache.set(key, canvas);
            }
            if (canvas.width !== this.canvas.width || canvas.height !== this.canvas.height) {
                canvas.width = this.canvas.width;
                canvas.height = this.canvas.height;
            }
            const sctx = canvas.getContext('2d');
            if (!sctx) continue;
            beginPlotFrame(sctx, dpr);
            sctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
            this.painter.seriesLook = this.deps.seriesLook();
            this.painter.i18n = this.i18n();
            // The body only: handles and the shapes marked `front` paint on the top canvas.
            // A shape drawing still reads its selection and hover state here.
            this.painter.bodyOnly = true;
            try {
                this.painter.paintAll(sctx, drawings, proj, theme, { selected: this.selectedIds, hovered: this.hoveredId, hoverPart: this.hoverPart }, false);
            } finally {
                this.painter.bodyOnly = false;
            }
            const slices = out.get(paneId) ?? [];
            slices.push({ beforeZ, canvas });
            out.set(paneId, slices);
        }
        for (const [key, canvas] of [...this.sliceCache.entries()]) {
            if (!buckets.has(key)) {
                canvas.width = 0;
                canvas.height = 0;
                this.sliceCache.delete(key); // drop stale layers
            }
        }
        for (const slices of out.values()) slices.sort((a, b) => a.beforeZ - b.beforeZ);
        return out;
    }

    /** Release cached interleave slice canvases without touching the top layer's painted flag. */
    private clearSliceCache(): void {
        for (const canvas of this.sliceCache.values()) {
            canvas.width = 0;
            canvas.height = 0;
        }
        this.sliceCache.clear();
    }

    /** Release cached interleave slice canvases and mark the top layer clean (used on suspend). */
    releaseSlices(): void {
        this.clearSliceCache();
        this.painted = false;
    }

    /** Repaint the TOP drawings layer (called every data frame + on internal changes): the
     *  drawings over the series stack, every selection handle (interleaved drawings' included,
     *  or a drawing sent under the candles could never show what you grabbed), and the
     *  transients — the placing ghost, anchor markers, the snap ring, the ruler. */
    render(): void {
        const proj = this.deps.projector();
        const shown = this.onScreen();
        const clones = this.interaction.dragClones();
        const ghost = this.interaction.ghost();
        const step = this.interaction.placingStep();
        const markers = this.interaction.placingMarkers(proj);
        const m = this.interaction.snapMarker();
        const marquee = this.interaction.marqueeRect();
        this.layoutTextEditor();
        // Every placing change re-renders (deps.changed), so this catches each anchor
        // click, cursor move and cancel; the fingerprint gate drops the no-change frames.
        this.emitDraft(ghost);

        const hasContent =
            shown.length > 0 ||
            clones !== null ||
            ghost !== null ||
            this.externalGhost !== null ||
            step !== null ||
            this.activeTool !== null ||
            markers !== null ||
            m !== null ||
            this.measure.isActive() ||
            marquee !== null ||
            this.hoverTip !== null ||
            this.textEditor !== null;

        if (!hasContent) {
            this.hasPriceTags = false;
            if (this.painted) {
                this.painted = false;
                if (this.deps.releaseCanvas) {
                    this.deps.releaseCanvas();
                } else if (this.ctx && this.canvas.width > 0 && this.canvas.height > 0) {
                    const dpr = this.deps.dpr();
                    beginPlotFrame(this.ctx, dpr);
                    this.ctx.clearRect(0, 0, this.canvas.width / dpr, this.canvas.height / dpr);
                }
            } else {
                this.deps.releaseCanvas?.();
            }
            return;
        }

        this.deps.ensureCanvas?.();
        const ctx = this.context();
        if (!ctx) return;
        this.painted = true;
        const dpr = this.deps.dpr();
        beginPlotFrame(ctx, dpr);
        ctx.clearRect(0, 0, this.canvas.width / dpr, this.canvas.height / dpr);
        // A transparent inline editor overlays the label it edits — mute the canvas copy so the
        // typed text isn't drawn twice (the callout editor is opaque, so its label stays).
        const edited = this.textEditor ? this.editedDrawing(this.textEditor.id) : null;
        const targets: PaintTargets = {
            selected: this.selectedIds,
            hovered: this.hoveredId,
            hoverPart: this.hoverPart,
            dragged: this.interaction.activeDragId(),
            mutedLabel: edited instanceof TextLabel ? edited.id : null,
        };
        // Front (non-interleaved) drawings paint fully here; the ones interleaved into the series
        // stack painted their bodies on the backend layers, so only their handles come back on top
        // — buried under the candles they'd be unusable.
        this.painter.seriesLook = this.deps.seriesLook();
        this.painter.i18n = this.i18n();
        const onTop = (d: Drawing) => !this.isInterleaved(d) || this.lifted.has(d.id);
        this.painter.paintAll(ctx, shown.filter(onTop), proj, this.deps.theme(), targets);
        const under = shown.filter((d) => !onTop(d));
        this.painter.paintFront(ctx, under, proj, this.deps.theme(), targets);
        this.painter.paintHighlights(ctx, under, proj, handleIdsFor(targets));
        // A Ctrl-drag moves COPIES that are not in the store yet: paint them here, in full and with
        // handles, so they read as the real drawings they are about to become.
        if (clones) this.painter.paintAll(ctx, clones, proj, this.deps.theme(), { selected: new Set(clones.map((c) => c.id)) });
        if (ghost) this.painter.paintGhost(ctx, ghost, proj, this.deps.theme());
        // Remote strokes stay translucent until the other chart commits them.
        if (this.externalGhost) this.painter.paintGhost(ctx, this.externalGhost, proj, this.deps.theme(), true);
        // Armed-tool placement prompt (a type's `placementHint`): a bottom-center pill
        // telling the user what gesture to perform; it clears once placement starts.
        // A tool placed in several steps may prompt each one; that prompt stays up while
        // placing, since it tells the next click apart from the last.
        const stepHint = step ? step.draft.stepHint(step.index) : null;
        if (stepHint) this.painter.paintPlacementHint(ctx, this.t(stepHint), this.deps.theme(), proj.width, proj.height);
        else if (this.activeTool && !ghost) {
            const hint = getDrawingType(this.activeTool, this.i18n())?.placementHint;
            if (hint) this.painter.paintPlacementHint(ctx, hint, this.deps.theme(), proj.width, proj.height);
        }
        // While placing, show control circles on the points clicked so far (so the user
        // sees where each anchor — e.g. a pitchfork's pivot — landed before it completes).
        if (markers) this.painter.paintHandles(ctx, markers);
        // Magnet (Ctrl) affordance: a ring on the candle point the next anchor will snap to.
        const my = m ? proj.yOf(m.point.price, m.paneId) : null;
        if (m && my != null) this.painter.paintSnapRing(ctx, proj.xOf(m.point.time), my, this.deps.theme());
        // The transient ruler paints on top of everything (until cleared on the next press/pan/zoom).
        if (this.measure.isActive()) this.measure.paint(ctx, proj, this.deps.theme(), this.i18n());
        if (marquee) this.painter.paintMarquee(ctx, marquee);
        // Axis tags sit in the price gutter and on the time strip, outside every pane's clip.
        const zone = this.deps.timeZone?.() ?? 'UTC';
        const barMs = this.deps.chartBarMs();
        this.hasPriceTags = this.painter.paintAxisTags(ctx, shown, proj, this.deps.theme(), (time) => formatTimeStamp(time, zone, barMs, this.i18n().format), targets, {
            taken: this.deps.scaleChips ? (paneId) => this.deps.scaleChips!(paneId) : undefined,
            text: this.deps.scaleText ? (price, paneId) => this.deps.scaleText!(price, paneId) : undefined,
        });
        if (this.hoverTip) this.painter.paintTip(ctx, this.hoverTip.text, this.hoverTip.x, this.hoverTip.y, this.deps.theme(), proj.width);
    }

    destroy(): void {
        if (this.dragFrame != null) cancelAnimationFrame(this.dragFrame);
        this.dragFrame = null;
        this.closeTextEditor();
        this.popup.destroy();
        this.toolbar.destroy();
        for (const canvas of this.sliceCache.values()) {
            canvas.width = 0;
            canvas.height = 0;
        }
        this.sliceCache.clear();
        this.seriesGwUnsub?.();
        this.seriesGwUnsub = null;
        this.seriesGw = null;
        this.intentCb = null;
        this.drawings = [];
        this.ctx = null;
        this.painted = false;
    }

    /** Mark nothing as edited: close the popup + clear the selection (handles then follow hover). */
    private clearSelection(): void {
        this.popup.close();
        if (this.selectedIds.size) this.emit({ kind: 'select', ids: [] });
        this.render();
    }

    /** Dismiss-on-outside-press also clears the selection — except when the press is ABOUT the
     *  selection: it carries a multi-select modifier (Shift / Ctrl / Cmd — it will add to the
     *  selection or sweep a marquee onto it), or it landed on a drawing that is already selected
     *  (the canvas handler ran first and is holding it for a drag or a click), so the drawings
     *  whose bar just closed must stay selected. */
    private readonly onPopupDismissed = (e?: PointerEvent): void => {
        if (e && (e.shiftKey || e.ctrlKey || e.metaKey)) return;
        const pressed = this.interaction.pressedId();
        if (pressed && this.selectedIds.has(pressed)) return;
        this.clearSelection();
    };

    /** Report the live drawings' current state as one edit (one undo step, however many). */
    private emitEdits(drawings: readonly Drawing[]): void {
        const docs = drawings.map((d) => d.serialize());
        if (docs.length === 1) this.emit({ kind: 'edit', doc: docs[0]! });
        else if (docs.length > 1) this.emit({ kind: 'edit-many', docs });
    }

    /** The one bar for a multi-selection: it shows the controls all of its drawings share and
     *  every action applies to all of them. Floats clear of their combined bounds. */
    private openSettingsForSelection(ids: readonly string[]): void {
        const live = (): Drawing[] => ids.map((id) => this.drawings.find((d) => d.id === id)).filter((d): d is Drawing => d != null);
        const drawings = live();
        if (drawings.length < 2) return;
        const proj = this.deps.projector();
        let anchor: PopupAnchor | null = null;
        for (const d of drawings) {
            const b = d.bounds(proj);
            if (!b) continue;
            if (!anchor) anchor = { ...b };
            else {
                const right = Math.max(anchor.x + anchor.w, b.x + b.w);
                const bottom = Math.max(anchor.y + anchor.h, b.y + b.h);
                anchor.x = Math.min(anchor.x, b.x);
                anchor.y = Math.min(anchor.y, b.y);
                anchor.w = right - anchor.x;
                anchor.h = bottom - anchor.y;
            }
        }
        this.popupMulti = true;
        this.emit({ kind: 'settings', id: drawings[0]!.id });
        this.popup.open(drawings, anchor, {
            resolve: () => live()[0] ?? null,
            patch: (p) => {
                const ds = live();
                for (const d of ds) d.applySettings(p);
                this.render();
                this.emitEdits(ds);
            },
            setLocked: (v) => {
                const ds = live();
                for (const d of ds) d.locked = v;
                this.emitEdits(ds);
            },
            reorder: (to) => {
                for (const d of live()) this.emit({ kind: 'reorder', id: d.id, to });
            },
            duplicate: () => {
                this.popup.close();
                this.emit({ kind: 'duplicate', ids: live().map((d) => d.id) });
            },
            resetSettings: () => {
                const ds = live();
                for (const d of ds) resetDrawingSettings(d);
                this.render();
                this.emitEdits(ds);
                this.openSettingsForSelection(ids); // rebuild so the controls reflect the restored defaults
            },
            remove: () => {
                // Locked members are protected: they stay behind (still selected) while the rest go.
                const ids = live().filter((d) => !d.locked).map((d) => d.id);
                if (ids.length === 0) return;
                this.popup.close();
                this.emit({ kind: 'delete', ids });
            },
        }, this.onPopupDismissed);
    }

    /** A click on a drawing opens its settings toolbar (text labels edit text here too). */
    private openSettingsById(id: string, _x: number, _y: number): void {
        const drawing = this.drawings.find((d) => d.id === id);
        if (!drawing) return;
        const live = (): Drawing | undefined => this.drawings.find((d) => d.id === id);
        this.popupMulti = false;
        this.emit({ kind: 'select', ids: [id] }); // editing this drawing → it stays highlighted while the popup is open
        this.emit({ kind: 'settings', id });
        const anchor = drawing.bounds(this.deps.projector()); // float the toolbar clear of the drawing
        let previewBase: SerializedDrawing | null = null; // the look under a style being previewed
        this.popup.open([drawing], anchor, {
            // Sync rebuilds instances, so a panel that reads values back after a patch (e.g. the
            // position tool's price fields, where one edit can flip another level) resolves fresh.
            resolve: () => live() ?? null,
            patch: (p) => {
                const d = live();
                if (!d) return;
                d.applySettings(p);
                this.render();
                this.emit({ kind: 'edit', doc: d.serialize() });
            },
            setLocked: (v) => {
                const d = live();
                if (!d) return;
                d.locked = v;
                this.emit({ kind: 'edit', doc: d.serialize() });
            },
            reorder: (to) => this.emit({ kind: 'reorder', id, to }),
            duplicate: () => {
                // The copy lands on its source and becomes the selection (same as Ctrl/Cmd+D) —
                // ready to drag away; the source's popup would otherwise outlive its selection.
                this.finishTextEditor(true); // typed text is part of what gets copied
                this.popup.close();
                this.emit({ kind: 'duplicate', ids: [id] });
            },
            resetSettings: () => {
                const d = live();
                if (!d) return;
                resetDrawingSettings(d);
                this.render();
                this.emit({ kind: 'edit', doc: d.serialize() });
                // Rebuild the toolbar so controls reflect the restored defaults.
                this.openSettingsById(id, 0, 0);
            },
            restore: (doc) => {
                const d = live();
                if (!d) return;
                // A label added since the snapshot is emptied rather than dropped: an edit without
                // text leaves the core's text as it is.
                const text = doc.text ?? (d.text ? { ...d.text, value: '' } : undefined);
                restoreLook(d, { ...doc, text });
                d.anchors = doc.anchors.map((a) => ({ ...a }));
                d.showOn = doc.showOn ? [...doc.showOn] : undefined;
                this.render();
                this.emit({ kind: 'edit', doc: { ...doc, text } });
            },
            templates: () => this.toolTemplates[drawing.type] ?? [],
            extras: () => this.drawingActions?.(id) ?? [],
            saveTemplate: (name) => {
                const d = live();
                if (d) this.emit({ kind: 'template-save', type: d.type, name, settings: captureToolTemplate(d) });
            },
            removeTemplate: (name) => this.emit({ kind: 'template-remove', type: drawing.type, name }),
            applyToolSettings: (settings) => {
                const d = live();
                if (!d) return;
                applyToolDefaults(d, settings);
                this.render();
                this.emit({ kind: 'edit', doc: d.serialize() });
            },
            // A hovered style paints on the drawing without an edit; leaving puts the look back.
            preview: (settings) => {
                const d = live();
                if (!d) return;
                if (settings) {
                    if (previewBase) restoreLook(d, previewBase);
                    else previewBase = d.serialize();
                    applyToolDefaults(d, settings);
                } else if (previewBase) {
                    restoreLook(d, previewBase);
                    previewBase = null;
                } else return;
                this.render();
            },
            remove: () => {
                this.closeTextEditor(); // else the editor floats over the deleted label until it loses focus
                this.popup.close();
                this.emit({ kind: 'delete', ids: [id] });
            },
        }, this.onPopupDismissed);
    }

    /** A plain click on the empty plot: drop the selection. The popup's dismiss-on-outside-press
     *  does the same, but a selection can exist with no bar open (a lone Ctrl-click pick, a
     *  selection whose bar was dismissed by a modifier press) — this covers those. */
    deselect(): void {
        this.clearSelection();
    }

    /** Report placement progress upstream (`draft` intent) so the drawings sync can
     *  mirror the ghost live on linked charts. Called from every render; only actual
     *  shape changes emit, and the end of a placement emits one `null`. */
    private emitDraft(ghost: Drawing | null): void {
        const key = ghost
            ? JSON.stringify({ t: ghost.type, p: ghost.paneId, a: ghost.anchors, s: ghost.style, x: ghost.text })
            : null;
        if (key === this.lastDraftKey) return;
        this.lastDraftKey = key;
        this.intentCb?.({ kind: 'draft', doc: ghost ? ghost.serialize() : null });
    }

    /** A pointer move, release or cancel may have changed a drag: report its end at once,
     *  and its shapes on the next frame (one report per frame, however many moves). */
    private noteDrag(): void {
        if (this.interaction.movingIds().size === 0) {
            if (this.dragFrame != null) cancelAnimationFrame(this.dragFrame);
            this.dragFrame = null;
            this.flushDrag();
            return;
        }
        if (this.dragFrame != null) return;
        if (typeof requestAnimationFrame !== 'function') {
            this.flushDrag();
            return;
        }
        this.dragFrame = requestAnimationFrame(() => {
            this.dragFrame = null;
            this.flushDrag();
        });
    }

    /** Report the moving drawings' shapes upstream (`drag` intent), or `null` once nothing
     *  moves — only when that differs from the last report. */
    private flushDrag(): void {
        const moving = this.interaction.movingIds();
        const docs: SerializedDrawing[] = [];
        for (const id of moving) {
            const d = this.drawings.find((x) => x.id === id);
            if (d) docs.push(d.serialize());
        }
        const key = docs.length ? JSON.stringify(docs) : null;
        if (key === this.lastDragKey) return;
        this.lastDragKey = key;
        this.intentCb?.({ kind: 'drag', docs: docs.length ? docs : null });
    }

    private emit(i: DrawingIntent): void {
        // A freshly-placed drawing surfaces its editing UI by default once it's set: every type opens
        // its settings menu, and a text label / callout additionally opens its inline editor so the
        // caret is already waiting. Works for both click + drag finalize — the core reassigns the id,
        // so we diff the drawing set around the create to find the new one.
        if (i.kind === 'create') {
            // A fresh annotation FIXES its text ink at creation: max contrast against the
            // live theme's plot background, stored on the drawing itself — so a later theme
            // or background change never recolors what is already placed. A color the user
            // chose (or a deserialized document carries) always passes through untouched.
            if (i.doc.text && i.doc.text.color === undefined) {
                i.doc.text = { ...i.doc.text, color: contrastColor(this.deps.theme().background) };
            }
            // A fresh annotation's starter text ("Note") is written in the chart's language;
            // text the user already typed, or a deserialized document's, passes through.
            const placeholder = i.doc.text ? deserializeDrawing(i.doc)?.placeholderText() : null;
            if (i.doc.text && placeholder && i.doc.text.value === sourceText(placeholder)) {
                i.doc.text = { ...i.doc.text, value: this.t(placeholder) };
            }
            const before = new Set(this.drawings.map((d) => d.id));
            this.intentCb?.(i);
            // Defer past the sync + the placing click (which would otherwise steal focus / dismiss
            // the popup) before opening the editing UI on the new drawing.
            setTimeout(() => {
                const fresh = this.drawings.find((d) => !before.has(d.id));
                if (!fresh) return;
                this.openSettingsById(fresh.id, 0, 0);
                if (isInlineEditable(fresh)) this.editTextInline(fresh.id); // focus lands in the editor, not the bar
            }, 0);
            return;
        }
        if (i.kind === 'clone') {
            // A drag-to-duplicate ends like a click on the copy: its settings bar opens so it can be
            // restyled right away. Several copies need nothing here — the selection they become
            // brings up the multi-selection bar on its own (see setSelection).
            const before = new Set(this.drawings.map((d) => d.id));
            this.intentCb?.(i);
            const fresh = this.drawings.filter((d) => !before.has(d.id));
            if (fresh.length === 1) this.openSettingsById(fresh[0]!.id, 0, 0);
            return;
        }
        this.intentCb?.(i);
    }
}

/** Put a drawing's look (style, label, per-type settings) back to a serialized one. */
function restoreLook(d: Drawing, doc: SerializedDrawing): void {
    d.style = { ...doc.style };
    d.text = doc.text ? { ...doc.text } : undefined;
    if (doc.props !== undefined) d.applyProps(doc.props);
}
