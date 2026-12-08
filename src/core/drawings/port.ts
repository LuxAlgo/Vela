import type { Unsubscribe } from '../util/types';
import type { DrawingReadoutRow, DrawingTypeKey, SerializedDrawing, SnapTarget } from './Drawing';
import type { SnapMode } from './geometry';
import type { DrawingSeriesGateway } from './series';
import type { ToolbarDefinition } from './toolbar';
import type { DrawingToolDefaults, DrawingToolTemplate } from './defaults';

/**
 * The renderer-local drawing MODES beyond an armed tool: the transient measure ruler,
 * the eraser, or none. Mutually exclusive with each other and with any armed tool —
 * the renderer owns that exclusion; the core mirrors the outcome (see the `mode`
 * intent) so external UIs (a shared workspace toolbar) can reflect and drive it.
 */
export type DrawingMode = 'measure' | 'eraser' | null;

/**
 * Renderer→core INTENT. The renderer proposes a change from a user gesture; the
 * core {@link DrawingController} decides, mutates the store (the source of truth),
 * re-syncs, and emits a `drawing:*` event. A single discriminated union (vs one
 * callback per kind) because every arm routes to the same destination.
 */
export type DrawingIntent =
    | { kind: 'arm'; type: DrawingTypeKey | null }
    /** Placement in progress: the ghost's current shape after every anchor click and
     *  cursor move; `null` when placement ends (finalized OR cancelled). No store
     *  mutation — the core only re-emits it (`drawing:draft`) so a multi-chart host
     *  can mirror the ghost live. Optional — a renderer that never emits it simply
     *  syncs at completion. */
    | { kind: 'draft'; doc: SerializedDrawing | null }
    /** A drag of drawings already in the store is in progress: their current shapes, at most
     *  once per frame and only when one changed; `null` once the drag ends (released, after
     *  its `edit`/`edit-many`, or cancelled). A drag that moves copies (Ctrl/Cmd) reports
     *  nothing: its sources stay put. No store mutation — the core only re-emits it
     *  (`drawing:dragging`) so a multi-chart host can mirror the drag live. Optional. */
    | { kind: 'drag'; docs: SerializedDrawing[] | null }
    | { kind: 'create'; doc: SerializedDrawing }
    | { kind: 'edit'; doc: SerializedDrawing }
    | { kind: 'edit-many'; docs: SerializedDrawing[] } // atomic multi-drag / multi-nudge (one undo entry)
    | { kind: 'select'; ids: string[]; additive?: boolean } // additive = shift-toggle vs replace
    | { kind: 'delete'; ids: string[] }
    | { kind: 'reorder'; id: string; to: 'front' | 'back' }
    | { kind: 'settings'; id: string }
    | { kind: 'tool-finished'; type: DrawingTypeKey }
    | { kind: 'favorite'; type: DrawingTypeKey; on: boolean } // flyout star toggled
    /** The settings panel saved the drawing's look as a named style for its tool. */
    | { kind: 'template-save'; type: DrawingTypeKey; name: string; settings: DrawingToolDefaults }
    /** The settings panel deleted one of a tool's saved styles. */
    | { kind: 'template-remove'; type: DrawingTypeKey; name: string }
    // The renderer-local magnet / mode state changed (in-chart toolbar click, or a
    // mutual-exclusion side effect — arming a tool exits measure/eraser). The core
    // mirrors the value and re-emits it as a chart event; an equal value is a no-op,
    // which is what keeps the command↔intent loop convergent.
    | { kind: 'snap-mode'; mode: SnapMode }
    /** Stay-in-drawing-mode toggled in-chart — when on, finishing a drawing leaves the
     *  tool armed instead of reverting to the pointer. */
    | { kind: 'stay-mode'; on: boolean }
    | { kind: 'mode'; mode: DrawingMode }
    | { kind: 'undo' }
    | { kind: 'redo' }
    | { kind: 'duplicate'; ids: string[] } // clone in place + select the clones
    /** Commit COPIES carrying the geometry given (the end of a drag-to-duplicate: the
     *  sources never moved, the docs are their serialized twins already translated).
     *  Ids are reassigned; the copies keep their sources' depth and become the selection.
     *  One undo step. */
    | { kind: 'clone'; docs: SerializedDrawing[] }
    | { kind: 'copy'; ids: string[] }
    | { kind: 'paste' }
    /** The pointer moved onto a drawing, onto another part of it, or off the drawings
     *  (`id` null). `part` is the named part under it, null over the plain body. */
    | { kind: 'hover'; id: string | null; part: string | null }
    /** A click (press and release, no drag) on a drawing, at a data point. */
    | { kind: 'click'; id: string; part: string | null; time: number; price: number };

/** A host's extra magnet targets: asked for the points and levels near a pointer position
 *  while a drawing is placed or reshaped. */
export type DrawingSnapSource = (query: { paneId: string; time: number; price: number }) => readonly SnapTarget[];

/**
 * The interactive user-drawings surface a renderer optionally implements. Present
 * iff `capabilities.userDrawings`. Commands flow down; one intent channel flows up.
 * Only plain {@link SerializedDrawing}/{@link ToolbarDefinition} data crosses — no
 * backend types, mirroring the rest of {@link IChartRenderer}.
 */
export interface IDrawingsRendererPort {
    /** Hand the renderer the inert toolbar definition to RENDER (groups/tools/icons). */
    setToolbar(def: ToolbarDefinition): void;
    /** Show or hide the on-chart drawing toolbar. */
    showToolbar(visible: boolean): void;
    /** Push the authoritative snapshot down; the renderer re-projects + repaints. */
    syncDrawings(docs: readonly SerializedDrawing[]): void;
    /** Arm/disarm a tool (`null` = selection/idle, pan resumes). `lastStyle` is the
     *  tool's last-used style (if any) so the placement preview matches what will be
     *  committed, rather than falling back to the type default; `defaults` carries the
     *  tool's whole remembered settings (style, text styling, per-type settings) for a
     *  renderer that previews more than the style. */
    setActiveTool(type: DrawingTypeKey | null, lastStyle?: SerializedDrawing['style'], defaults?: DrawingToolDefaults): void;
    /** Reflect which drawings are selected (drives handle painting); `[]` = none. */
    setSelection(ids: readonly string[]): void;
    /** Push the FAVORITE tool set (flyout stars + any favorites-driven UI). Optional —
     *  favorites still work headless without a renderer reflection. */
    setFavorites?(types: readonly DrawingTypeKey[]): void;
    /** Push every tool's saved looks (the settings panel's style menu). Optional — the
     *  styles still round-trip through the core without a renderer reflection. */
    setToolTemplates?(map: Readonly<Partial<Record<DrawingTypeKey, DrawingToolTemplate[]>>>): void;
    /** Push per-tool shortcut hints — PRE-FORMATTED display strings (e.g. `'Alt+T'`)
     *  shown beside the tools in the toolbar flyouts. The host owns the keymap and the
     *  platform formatting; the renderer only displays. Optional. */
    setToolShortcuts?(map: Readonly<Partial<Record<DrawingTypeKey, string>>>): void;
    /** Set the sticky magnet snap mode (off/weak/strong). Optional — a renderer without
     *  a magnet omits it; the in-chart toolbar reflects the pushed value. */
    setSnapMode?(mode: SnapMode): void;
    /** Set stay-in-drawing-mode (tools remain armed after each placement). Optional —
     *  the in-chart toolbar reflects the pushed value. */
    setStayMode?(on: boolean): void;
    /** Enter/exit a renderer-local mode (measure ruler / eraser; `null` exits). The
     *  renderer keeps owning the mutual exclusion (with armed tools too) and reports
     *  every actual change back through the `mode` intent. Optional. */
    setMode?(mode: DrawingMode): void;
    /** Hand the renderer the core's series gateway so data-driven drawings can read bars
     *  of a finer timeframe (exposed to them as `Projector.seriesInRange`). Optional — a
     *  renderer without it simply never resolves lower-timeframe series. */
    setSeriesGateway?(gateway: DrawingSeriesGateway): void;
    /** Open a drawing's settings popup (selecting it too) — the programmatic twin of a click on it. */
    openSettings(id: string): void;
    /** Display another chart's in-progress placement as a GHOST at reduced opacity
     *  (`null` clears it) — the drawings-sync twin of `setExternalCrosshair`. Never a
     *  store drawing: no selection, no hit-testing, no persistence. Optional — a
     *  renderer without it simply never previews remote placements. */
    setExternalGhost?(doc: SerializedDrawing | null): void;
    /** Display store drawings in another chart's drag shapes: each doc replaces, on screen
     *  only, the drawing with its `id` (an id this chart does not hold is ignored); `null`
     *  or `[]` puts every one back. The next `syncDrawings` wins over all of them. Never a
     *  store change: nothing reaches the history or the intents. Optional — a renderer
     *  without it simply never previews remote drags. */
    setExternalDrag?(docs: readonly SerializedDrawing[] | null): void;
    /**
     * The pane's SERIES stack in z terms, for renderers whose drawings share one draw-order
     * space with the series (`drawingDepth`): the extremes ("bring to front" beats `front`,
     * "send to back" undercuts `back`) and the candles' own key (`price`, absent on a study
     * pane) — a new drawing starts just under it. Optional — without it drawings order only
     * among themselves, on a layer of their own.
     */
    stackRange?(paneId: string): { front: number; back: number; price?: number };
    /** Push the host's extra magnet targets (every source is asked on each snap). Optional —
     *  a renderer without a magnet omits it. */
    setSnapSources?(sources: readonly DrawingSnapSource[]): void;
    /** The drawing under a plot pixel and the part of it there, or null. Optional. */
    drawingAt?(x: number, y: number): { id: string; part: string | null } | null;
    /** The drawing the pointer is over right now and the part of it there, or null. Optional. */
    hoveredDrawing?(): { id: string; part: string | null } | null;
    /** A drawing's price at a time, read from the instance the renderer paints (it holds the
     *  results computed from the chart's bars). Optional — the core answers from the model
     *  without it. */
    drawingValueAt?(id: string, time: number): number | null;
    /** The values a drawing reports, from the instance the renderer paints. Optional. */
    drawingReadout?(id: string): DrawingReadoutRow[];
    /** The one channel up — create/edit/select/delete/settings/tool-finished. */
    onDrawingIntent(cb: (intent: DrawingIntent) => void): Unsubscribe;
}
