// VelaWorkspace — the multi-chart shell: a CSS-Grid of ChartCells behind ONE shared
// data feed, wrapped in ONE shared chrome (topbar + layout dropdown, pickers, object
// tree, bottombar, keymap, alerts) that PROJECTS the ACTIVE cell and acts on it.
//
// The projection rule has exactly two triggers, and the chrome holds no state of its
// own: ① on `cell:active` the chrome rebinds wholesale (`projectActiveCell`); ② a
// cell's own events re-project only while that cell IS the active one (alerts are the
// exception — always aggregated, tagged by cell). Statusline/watermark/context-menu/
// undo-history are per-cell; everything else is shared.
import type { DataProvider } from '../core/ports/DataProvider';
import type { ScriptingEngine } from '../core/ports/ScriptingEngine';
import { normalizeMaxDevicePixelRatio, type VelaTheme, type NativeBackend, type VelaOptions } from '../core/options';
import type { VelaShellOptions } from '../widget/shell-options';
import { resolveTheme } from '../core/theme';
import { TypedEventBus } from '../core/events/EventBus';
import { MultiProviderFeed } from '../data/MultiProviderFeed';
import { sharedBarStore } from '../data/BarStore';
import { ensureUIHost, registerIcon, svg16 } from '../ui';
import { isEditableTarget, KeymapManager } from '../ui/keymap';
import { DropdownMenu } from '@luxalgo/vela-ui/dropdown-menu';
import { createToaster, toast, type ToasterHandle } from '@luxalgo/vela-ui/toast';
import { SURFACE_CLOSE_EVENT, SURFACE_OPEN_EVENT, type SurfaceEventDetail } from '@luxalgo/vela-ui/surface-events';
import type { Vela } from '../Vela';
import { LocaleState, pickLocalization } from '../core/i18n/translator';
import type { LocaleChangedEvent, LocalizationOptions, MessageArgs, MessageLike, Translator } from '../core/i18n/types';
import { msg } from '../core/i18n/message';
import { eventTimeText, sliceGraphemes, textOf } from '../core/i18n/text';
import { Topbar, priceStyleLabel, priceStyleIcon } from '../widget/topbar';
import { Bottombar, RANGE_PRESETS } from '../widget/bottombar';
import { SecondClock } from '../core/util/wall-clock';
import { ObjectTree, OBJECT_TREE_TITLE } from '../widget/object-tree';
import { DataWindow, DATA_WINDOW_TITLE } from '../widget/data-window';
import type { ScriptRun } from '../core/script-run';
import { PanelDock } from '../widget/panel-dock';
import { SymbolPicker } from '../widget/symbol-picker';
import { ComparePicker } from '../widget/compare-picker';
import { IndicatorPicker } from '../widget/indicator-picker';
import { TimeframeQuick } from '../widget/timeframe-quick';
import { ShortcutsHelp } from '../widget/shortcuts-help';
import { Toast } from '../widget/toast';
import { Glider, ZOOM_IN, ZOOM_OUT, PAN_FAST } from '../widget/glide';
import { toolShortcutHints } from '../widget/tool-shortcuts';
import { drawingActionsProviderFor, toolbarWithActions, legendActionsProviderFor, legendCalloutsProviderFor, mobilePlacement, statePersistenceHandlers, topbarActionOverride, widgetActions, widgetAttachments, type DockedStrip, type DockStripOptions, type FullscreenControl, type PanelDockView, type TopbarItems, type WidgetActionDescriptor } from '../widget/contributions';
import { resolveTopbarComposition, topbarHas, TOPBAR_BUILTIN_IDS, type ResolvedTopbarComposition } from '../widget/topbar-composition';
import { LayoutModeController, type LayoutMode } from '../widget/layout-mode';
import { Sidebar, sidebarActions, sidebarControl } from '../widget/sidebar';
import { shellDefaults } from '../widget/shell-defaults';
import { MobileBar } from '../widget/mobile-bar';
import { TimeframeDrawer } from '../widget/timeframe-drawer';
import { DrawingsDrawer } from '../widget/drawings-drawer';
import { MoreDrawer } from '../widget/more-drawer';
import { TimezoneDrawer } from '../widget/timezone-drawer';
import { PriceScaleDrawer } from '../widget/price-scale-drawer';
import { DrawingPill } from '../widget/drawing-pill';
import { priceStyleIds } from '../renderers/native/core/chartConfig';
import { resolveIndicators, type IndicatorManifest, type ResolvedIndicator } from '../widget/indicators';
import { DrawingToolbar } from '../renderers/native/drawings/DrawingToolbar';
import { applyAttributionMarkTheme, createAttributionMark, createCustomMark, relabelAttributionMark } from '../renderers/native/chrome/AttributionMark';
import { rendererDefaults } from '../core/renderer-defaults';
import { buildToolbar, getDrawingType, type DrawingTypeKey, type SerializedDrawing, type SnapMode, type ToolbarDefinition } from '../core/drawings';
import { timeframeToMs } from '../data/timeframe';
import { timeframeLabel } from '../widget/timeframe';
import { registerBuiltinChartTypes } from '../chart-types/builtins';
import { PRICE_STYLE_UNAVAILABLE } from '../chart-types/labels';
import { parseSymbol } from '../data/ProviderRegistry';
import { syncTargets, syncGroups, pairIdenticalDrawings, drawingLinkContent, linkedDrawingEdit, rangesWithin, styleConfigPatch, SYNC_KINDS, type SyncKind, type SyncOptions, type SyncSetting } from './sync';
import { encodeState, decodeState, sanitizeState, type DrawingToolsState, type WorkspaceState, type WorkspaceStorage } from './persist';
import type { IndicatorPresetsState } from '../core/indicator-presets';
import { localStorageAdapter } from '../widget/persist';
import { ChartCell, seedDefaults, cellChartDefaults, type CellSeed, type CellBoot, type PooledCellState } from './ChartCell';
import { buildContext, type WorkspaceWidgetContext } from './context';
import { WorkspaceReplay } from './WorkspaceReplay';
import {
    registerBuiltinLayouts,
    layouts,
    gridStyles,
    activeAfterLayout,
    orderAfterLayout,
    ensureLayout,
    layoutForGrid,
    layoutShape,
    layoutGlyph,
    occupancyGrid,
    type LayoutDefinition,
    type TrackSizes,
} from './layouts';
import { SplitterLayer, evenTracks } from './splitters';
import { compositeLayoutScreenshot, tilesFromCellRects, triggerPngDownload, type LayoutShotTile } from './screenshot';
import { layerHost } from '@luxalgo/vela-ui/page-layer';
import { BarOutposts, type WorkspaceBar } from './bar-outposts';
import { injectChromeStyles } from '../ui/chromeStyles';
import { css } from '@luxalgo/vela-ui/css';
import { t } from '@luxalgo/vela-ui/t';

/**
 * The workspace options: the widget's chart vocabulary + the shared shell surface + the
 * grid's own options. Every chart option given TOP-LEVEL (symbol, timeframe, priceStyle,
 * upColor, glow, defaultLanguage, …) is the DEFAULT of each cell — `cells` overrides it
 * per cell with the same words. `height` is the one chart option a grid cannot honor
 * (the layout sizes cells), so it is omitted from the type.
 */
export interface VelaWorkspaceOptions extends Omit<VelaOptions, 'height'>, VelaShellOptions {
    /** Initial layout — a registered id (`'1'`, `'2h'`, `'2v'`, `'4'`, `'8'`, or a
     *  plugin-registered one) or an inline definition. Default `'4'`.
     *
     *  `false` = SINGLE-CHART mode: the grid is pinned to the one-cell layout, the
     *  layout picker disappears from the topbar and the mobile drawer (the sync
     *  switches with it — meaningless with one cell), `setLayout` becomes a no-op,
     *  and a restored document keeps only its first chart live (the rest stays
     *  dormant in the pool). No `cells` entry is needed — the top-level chart
     *  options seed the single chart. */
    layout?: string | LayoutDefinition | false;
    /** Per-cell overrides of the top-level chart defaults, keyed by a FREE-FORM cell
     *  name — the name is the cell's durable IDENTITY (persistence, `sync` groups,
     *  `ws.cell(name)`), never its position: DECLARATION ORDER fills the layout's
     *  slots (first declared → first slot). Fewer entries than slots ⇒ the remaining
     *  slots boot on the defaults (auto identity); more ⇒ the extras wait in the pool
     *  and appear when a larger layout reveals them. Purely-numeric names are rejected
     *  (JS object keys would reorder them). Same vocabulary as the widget, reduced to
     *  the per-cell seeds ({@link CellSeed}). */
    cells?: Record<string, CellSeed>;
    /** The ONE shared drawing toolbar, docked left of the grid and acting on the active
     *  cell (per-cell in-chart bars stay hidden either way; a `drawings` object still
     *  configures tools/persistence per cell). Default true. */
    drawingToolbar?: boolean;
    /** Mount a bar in an element of the page instead of in the shell: `topbar`,
     *  `drawingToolbar` or `bottombar`, each an element or a selector. The bar keeps acting on
     *  this workspace, in its theme and language, and the charts take the room it left. Change
     *  it at runtime with `ws.setBarHost(bar, host)`. */
    barHosts?: Partial<Record<WorkspaceBar, HTMLElement | string>>;
    /** Sync links between cells: per kind, `true` = all cells, or a `{cellId: group}`
     *  record (only same-group cells follow each other). `crosshair` mirrors the
     *  pointer time as ghost crosshairs on the followers (also toggleable from the
     *  layout dropdown); `style` mirrors Canvas, Scales-and-lines, and Status line
     *  settings (same dropdown); `drawings` copies each newly created drawing onto
     *  the followers and keeps the set linked — edits and removals follow (also
     *  toggleable from the shared drawing toolbar). Default: everything off.
     *  Change at runtime via `ws.sync.set(kind, setting)`. */
    sync?: SyncOptions;
    /** Above this many cells, EVERY cell uses the canvas2d backend (uniform look inside
     *  the browser's WebGL-context budget; glow is unavailable there). Default 8; an
     *  explicit `nativeBackend` other than `'auto'` wins over this policy. */
    maxWebglCells?: number;
    /** How many alerts the topbar bell keeps (the oldest drop beyond it). Default 50. */
    alertCap?: number;
}

/** A cell's {@link ScriptRun}, tagged with the cell it ran in. */
export type WorkspaceScriptRun = ScriptRun & { cell: string };

export interface WorkspaceEventMap extends Record<string, unknown> {
    /** The active cell changed (click/focus in a cell, or `setActiveCell`). */
    'cell:active': { id: string; prev: string | null };
    /**
     * A script computed in ANY cell — the per-chart `script:run` relayed up with its cell
     * identity, so one subscription covers the whole grid, cells added by a later layout
     * change included.
     */
    'script:run': WorkspaceScriptRun;
    /**
     * One cell's price style is switching `from` → `to` — the per-chart
     * `priceStyle:change` relayed up with the cell's identity, so one subscription
     * covers the whole grid, cells added by a later layout change included. Only the
     * cell whose style changes emits. Same timing as the chart event: synchronous,
     * before that cell repaints, so `ws.cell(id).priceStyle` and the cell's canvas
     * still show `from` while the listener runs.
     */
    'cell:priceStyle': { id: string; from: string; to: string };
    /** The grid switched layouts (cells created/destroyed/restored around it). */
    'layout:changed': { layout: string };
    /** A cell was maximized over the whole grid, or the grid restored (`id: null`). */
    'cell:maximized': { id: string | null };
    /** The shell entered (`on: true`) or left full screen, by any path: the key, the topbar
     *  button, Esc, `setFullscreen`, or a switch to the mobile layout. */
    'fullscreen:changed': { on: boolean };
    'cell:created': { id: string };
    'cell:destroyed': { id: string };
    /** The persistable state changed (debounced ~500ms) — re-pull `getState()` if you
     *  consume it. The signal custom persistence flows build on. */
    'state:changed': undefined;
    /** The workspace's localization changed (`setLocale`), after every cell and the shared
     *  chrome have re-rendered. */
    'locale:changed': LocaleChangedEvent;
}

const DEFAULT_TIMEFRAMES = ['1', '5', '15', '30', '60', '240', 'D', 'W', 'M'];
const GAP_PX = 2; // grid gap — the visible seam between cells (splitter strips center on it)
const POOL_CAP = 16; // dormant slot states kept across layout shrinks
const TIME_AXIS_H = 22; // px the renderer reserves for a time axis (mirrors NativeRenderer's)
const ALERT_CAP = 50;

const STYLE_ID = 'vela-workspace';
const CSS = css`@layer vela.chrome {

.vela-workspace { position: relative; width: 100%; height: 100%; display: flex; flex-direction: column; background: ${t.bg}; }
.vela-ws-main { position: relative; display: flex; flex-direction: row; flex: 1 1 auto; min-height: 0; }
.vela-ws-toolbar { position: relative; flex: none; }
.vela-ws-strips { position: relative; flex: none; display: flex; flex-direction: column; min-width: 0; }
.vela-ws-strips:empty { display: none; }
/* REGIONS: once a plugin uses a layout region (a full-height column panel, the right edge,
   a docked strip), the shell lays out as a grid — the drawing toolbar's column, the chart
   column (topbar, main row, strips, bottom bar, lower strips), the column-panel region, the
   edge — with the mobile bar across the foot. The side toolbars run the shell's full height:
   the drawing toolbar from under the topbar to the foot, the edge from top to foot. Every
   known child is placed explicitly, so one hidden by CSS (the topbar on mobile) never
   shifts the others. */
.vela-workspace[data-vela-regions] { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; grid-template-rows: auto minmax(0, 1fr) auto auto auto auto; }
[data-vela-regions] > .vela-widget-topbar { grid-area: 1 / 1 / 2 / 3; }
[data-vela-regions] > .vela-ws-toolbar { grid-area: 2 / 1 / 6 / 2; display: flex; min-height: 0; }
[data-vela-regions] > .vela-ws-main { grid-area: 2 / 2; }
[data-vela-regions] > .vela-ws-strips { grid-area: 3 / 2; }
[data-vela-regions] > .vela-widget-bottombar { grid-area: 4 / 2; }
[data-vela-regions] > .vela-ws-strips-below { grid-area: 5 / 2; }
[data-vela-regions] > .vela-mobilebar { grid-area: 6 / 1 / 7 / -1; }
[data-vela-regions] > .vela-ws-column { grid-area: 1 / 3 / 6 / 4; position: relative; display: flex; min-height: 0; }
[data-vela-regions] > .vela-ws-edge { grid-area: 1 / 4 / 6 / 5; position: relative; display: flex; min-height: 0; }
/* The sidebar hosts the panel toggles on the desktop layout; the topbar's group steps aside. */
:is(.vela-workspace, .vela-ws-outpost)[data-vela-sidebar]:not([data-layout='mobile']) .vela-widget-panels { display: none; }
/* Covering, the strip takes the area (the chart column and the drawing toolbar) whatever
   height it set itself while docked. */
[data-vela-regions] > [data-vela-cover] { grid-area: 1 / 1 / 5 / 3; z-index: 30; min-height: 0; min-width: 0; height: auto !important; max-height: none !important; align-self: stretch; }
/* Maximized, a column panel covers the chart column with it. */
[data-vela-regions] > .vela-ws-column:has(> .vela-panel[data-maximized]) { grid-column: 1 / 4; z-index: 26; }
/* Mobile: a column panel covers the chart area like any panel, above the bottom bar; the
   region lets the pointer through while it holds no open panel. */
[data-layout='mobile'][data-vela-regions] > .vela-ws-column { grid-area: 1 / 1 / 6 / -1; z-index: 25; pointer-events: none; }
[data-layout='mobile'][data-vela-regions] > .vela-ws-column > .vela-panel { pointer-events: auto; }
.vela-ws-grid { position: relative; flex: 1 1 auto; min-width: 0; display: grid; gap: ${GAP_PX}px; background: ${t.border.soft}; }
.vela-cell { background: ${t.bg}; position: relative; }
/* Active-cell highlight: an overlay ring ABOVE the chart's own canvas stack (a plain
   outline on the cell is painted under them) — inert to the pointer. Scoped to
   multi-cell grids ([data-multi]): a single-cell layout always has an active cell,
   and ringing the only chart would just be noise. */
.vela-ws-grid[data-multi='1'] .vela-cell[data-active='1']::after {
    content: '';
    position: absolute;
    inset: 0;
    border: 2px solid ${t.fg.bright};
    pointer-events: none;
    z-index: 10;
}
/* Splitter hover mirrors the in-chart pane separator hover (CrosshairRenderer):
   a soft band over the whole grab target + a solid 2px line on the seam center. */
.vela-ws-splitter:hover { background: ${t.separatorHover.band}; }
.vela-ws-splitter:hover::after { content: ''; position: absolute; background: ${t.separatorHover.line}; }
.vela-ws-splitter[data-axis='cols']:hover::after { inset-inline-start: calc(50% - 1px); top: 0; width: 2px; height: 100%; }
.vela-ws-splitter[data-axis='rows']:hover::after { top: calc(50% - 1px); inset-inline-start: 0; height: 2px; width: 100%; }
/* Mobile: the docked drawing-toolbar column would eat a phone-width grid — the shell's
   drawings drawer + on-chart pill replace it (same policy as the widget's in-chart bar). */
[data-layout='mobile'] .vela-ws-toolbar { display: none; }
/* A maximized cell owns the whole grid: the splitter strips have no seams to grab and
   the active ring would just outline the only visible chart — both are noise here. */
.vela-ws-grid[data-maximized='1'] .vela-ws-splitter { display: none; }
.vela-ws-grid[data-maximized='1'] .vela-cell[data-active='1']::after { display: none; }
/* Full screen: the charts take the whole shell. The bars are hidden rather than removed, so
   leaving shows them exactly as they were. */
.vela-workspace[data-fullscreen] > .vela-widget-topbar,
.vela-workspace[data-fullscreen] > .vela-widget-bottombar,
.vela-workspace[data-fullscreen] .vela-ws-toolbar,
.vela-workspace[data-fullscreen] > .vela-ws-edge { display: none; }
/* Drop-target preview while a cell's drag handle is held: a dashed ring + the same
   soft wash the splitter hover uses, over the chart, inert to the pointer. */
.vela-cell[data-drop-target='1']::before {
    content: '';
    position: absolute;
    inset: 0;
    border: 2px dashed ${t.fg.bright};
    background: ${t.separatorHover.band};
    pointer-events: none;
    z-index: 11;
}

}`;

/** Grid glyph for the topbar layout dropdown (stroke follows the button color). */
registerIcon('layout', svg16('<rect x="1.5" y="1.5" width="13" height="13" rx="1.5"/><path d="M8 1.5v13M1.5 8h13"/>'));

/**
 * The cell identities the `cells` option declares, in DECLARATION order — a cell's
 * NAME never encodes its position: the first declared entry fills the first layout
 * slot, and so on. Purely-numeric names are rejected with a warning (JS object
 * enumeration reorders integer-like keys ahead of everything, silently breaking the
 * declared order).
 */
export function declaredOrder(cells: Record<string, unknown> | undefined): string[] {
    const names = Object.keys(cells ?? {});
    for (const n of names) {
        if (/^\d+$/.test(n)) {
            console.warn(`[vela] workspace cell "${n}" ignored — a purely-numeric name cannot keep its declaration order (JS object key semantics); use e.g. "cell${n}"`);
        }
    }
    return names.filter((n) => !/^\d+$/.test(n));
}

const TEXT = {
    syncSymbol: msg('workspace.sync.symbol', 'Symbol'),
    syncInterval: msg('workspace.sync.interval', 'Interval'),
    syncCrosshair: msg('workspace.sync.crosshair', 'Crosshair'),
    syncStyle: msg('workspace.sync.style', 'Style'),
    alert: msg('workspace.alerts.untitled', 'Alert'),
    alertToastDescription: msg('workspace.alerts.toastUntitled', '{source} — {message}'),
    alertRow: msg('workspace.alerts.row', '{source} · {time} · {title}: {message}'),
    alertDrawerTitle: msg('workspace.alerts.drawerTitle', '{source} · {title}'),
    noAlerts: msg('workspace.alerts.none', 'No alerts yet'),
    screenshot: msg('workspace.keys.screenshot', 'Download a screenshot of the layout'),
    fullscreen: msg('workspace.keys.fullscreen', 'Toggle full screen'),
    fullscreenHint: msg('workspace.fullscreen.hint', 'Press Esc to exit full screen'),
    resetView: msg('workspace.keys.resetView', 'Reset view (all history)'),
    toggleLog: msg('workspace.keys.toggleLog', 'Toggle logarithmic scale'),
    togglePercent: msg('workspace.keys.togglePercent', 'Toggle percent scale'),
    trendline: msg('workspace.keys.trendline', 'Arm the trend line tool'),
    hlineCursor: msg('workspace.keys.hlineCursor', 'Horizontal line at the cursor price'),
    vlineCursor: msg('workspace.keys.vlineCursor', 'Vertical line at the cursor time'),
    undo: msg('workspace.keys.undo', 'Undo (active chart)'),
    redo: msg('workspace.keys.redo', 'Redo (active chart)'),
    zoomIn: msg('workspace.keys.zoomIn', 'Zoom in'),
    zoomOut: msg('workspace.keys.zoomOut', 'Zoom out'),
    panLeft: msg('workspace.keys.panLeft', 'Pan toward history'),
    panRight: msg('workspace.keys.panRight', 'Pan toward now'),
    openIndicators: msg('workspace.keys.openIndicators', 'Open the indicator picker'),
    showShortcuts: msg('workspace.keys.showShortcuts', 'Show this shortcuts panel'),
    categoryChart: msg('workspace.keys.category.chart', 'Chart'),
    categoryDrawings: msg('workspace.keys.category.drawings', 'Drawings'),
    categoryEdit: msg('workspace.keys.category.edit', 'Edit'),
    categoryIndicators: msg('workspace.keys.category.indicators', 'Indicators'),
    categoryHelp: msg('workspace.keys.category.help', 'Help'),
};

/** Characters an alert keeps in the bell's menu. */
const ALERT_ROW_MAX = 80;

/** The first `c<N>` name not already taken — identities for slots beyond the declared list. */
export function nextAutoCellId(taken: ReadonlySet<string>): string {
    for (let i = 1; ; i += 1) {
        if (!taken.has(`c${i}`)) return `c${i}`;
    }
}

/** Which dialogs are up when a bare keystroke reaches the workspace root. */
export interface TypingState {
    dialogs: number;
    symbolSearch: boolean;
    timeframeEntry: boolean;
    /** The shell's `symbolMenuFromKey`: `false` stops a bare key from OPENING symbol search. */
    symbolMenuFromKey?: boolean;
}

/**
 * What a bare keystroke on the workspace root does. Nothing open: a letter or `0` seeds
 * symbol search (no timeframe starts with 0) unless the shell turned that off, a digit
 * 1–9 the timeframe entry. An ENTRY dialog open: its field takes focus a tick after the
 * dialog reports open, so the next key of a fast typist (`NQ`, `15`) still lands on the
 * root — it is handed to that dialog as more typed text instead of dropped. Any other
 * open dialog swallows bare typing. Pure — unit-tested.
 */
export function resolveTyping(key: string, open: TypingState): { target: 'symbol' | 'timeframe'; text: string } | null {
    // One printable character (a code point: a letter outside the Basic Multilingual Plane
    // counts once), not a control key name like `Enter`.
    const printable = [...key].length === 1;
    if (open.dialogs > 0) {
        if (!printable) return null;
        if (open.symbolSearch) return { target: 'symbol', text: key.toUpperCase() };
        if (open.timeframeEntry) return { target: 'timeframe', text: key.toUpperCase() };
        return null;
    }
    // A letter of any script opens symbol search: tickers are searched by name too.
    if (printable && /^[\p{L}0]$/u.test(key)) return open.symbolMenuFromKey === false ? null : { target: 'symbol', text: key.toUpperCase() };
    if (/^[1-9]$/.test(key)) return { target: 'timeframe', text: key };
    return null;
}

export class VelaWorkspace {
    readonly root: HTMLElement;
    /** The shortcut system — one manager for the whole workspace, routed to the active cell. */
    readonly keymap: KeymapManager;
    /** Bar replay across every cell on one clock (see {@link WorkspaceReplay}). */
    readonly replay: WorkspaceReplay;

    private readonly gridEl: HTMLElement;
    private readonly stripsEl: HTMLElement;
    /** Strips docked under the bottom bar. */
    private readonly stripsBelowEl: HTMLElement;
    /** The layout regions a plugin brought into use (see {@link region}). */
    private readonly regions = new Map<'column' | 'edge', HTMLElement>();
    private readonly events = new TypedEventBus<WorkspaceEventMap>();
    private readonly feed = new MultiProviderFeed();
    private readonly cellsById = new Map<string, ChartCell>();
    /** The one second pulse behind every time display: the bottom-bar clock and each
     *  cell's countdown chip subscribe to it, so they can never read different seconds. */
    private readonly clock = new SecondClock();
    private readonly pool = new Map<string, PooledCellState>();
    private readonly trackSizes = new Map<string, TrackSizes>(); // per layout id (splitter drags)
    private readonly splitters: SplitterLayer;
    private readonly resizeObserver: ResizeObserver | null = null;
    private readonly opts: VelaWorkspaceOptions;
    /** The workspace's ONE localization — every cell's chart and the shared chrome follow it. */
    private readonly localeState: LocaleState;
    private def: LayoutDefinition;
    /** Cell identities by SLOT POSITION — `order[i]` lives in the layout's i-th slot.
     *  Names come from the `cells` declaration order (then the persisted document);
     *  slots beyond the list get auto identities. Grows, never reorders. */
    private order: string[] = [];
    private activeId: string | null = null;
    /** The cell maximized over the whole grid (null = normal grid). TRANSIENT view
     *  state — never persisted; any structural change (layout, applyState) restores. */
    private maximizedId: string | null = null;
    /** Full screen: the bars hidden so the charts take the whole shell. TRANSIENT view
     *  state like {@link maximizedId} — never persisted. */
    private fullscreenOn = false;
    /** The side panel full screen closed on the way in, reopened on the way out. */
    private fullscreenPanel: string | null = null;
    private fullscreenKeyOff: (() => void) | null = null;
    /** The menus, popovers, dialogs and drawers open inside the shell. Each takes Esc
     *  before full screen does. */
    private readonly openSurfaces = new Set<HTMLElement>();
    /** How many drawings each cell has selected: Esc clears a selection first. */
    private readonly drawingSelections = new WeakMap<ChartCell, number>();
    private cellBackend: NativeBackend = 'auto';
    /** `layout: false` — the grid is pinned to the one-cell layout, the layout picker
     *  and sync switches never render, and `setLayout` no-ops. */
    private readonly monoLayout: boolean;
    /** `drawings: false` — the whole user-drawings surface is gone: no shared bar, no
     *  mobile drawings stop, no pill (the headless `chart.drawings` API stays). */
    private readonly drawingsEnabled: boolean;
    /** The shared bar's content — `drawings: { tools | groups }` picks it. */
    /** The shared toolbar, labelled in the workspace's language (rebuilt when it changes). */
    private toolbarDef: ToolbarDefinition;
    /** The actions last handed to the shared bar, as a key (see `projectDrawToolbar`). */
    private drawToolbarActionsKey = '';
    private destroyed = false;

    // ── shared chrome ──
    private readonly topbar: Topbar;
    private readonly bottombar: Bottombar | null;
    private readonly objectTree: ObjectTree;
    private readonly dataWindow: DataWindow;
    /** The side-panel column, shared by the whole grid. */
    private readonly dock: PanelDock;
    private readonly symbolPicker: SymbolPicker;
    private readonly comparePicker: ComparePicker | null;
    /** Null when the host disabled it (`indicatorPicker: false`). */
    private readonly indicatorPicker: IndicatorPicker | null;
    private readonly tfQuick: TimeframeQuick;
    private shortcutsHelp: ShortcutsHelp | null = null;
    private readonly toastHost: Toast;
    /** The grid's toaster: alert notices, and whatever a plugin raises with the kit's `toast()`. */
    private readonly toaster: ToasterHandle;
    private readonly glider = new Glider(() => (this.activeId ? (this.cellsById.get(this.activeId)?.chart ?? null) : null));
    private readonly drawToolbar: DrawingToolbar | null;
    /** The GLOBAL armed tool/magnet/stay (workspace policy) — re-applied to whichever cell
     *  takes the focus; only the ACTIVE cell ever holds a non-null tool. Measure/eraser
     *  stay transient and per-cell: they exit when the focus leaves. */
    private globalTool: DrawingTypeKey | null = null;
    private globalSnap: SnapMode = 'off';
    private globalStay = false;
    /** Live subscription to the ACTIVE cell's unified history (rebound on every projection). */
    private historyUnsub: (() => void) | null = null;
    /** Favorite drawing tools — a WORKSPACE preference (one star set, every cell). */
    private favs: string[] = [];
    /** Every drawing tool's remembered settings — a SHARED pref, mirrored onto every cell. */
    private toolDefs: Record<string, unknown> = {};
    /** Every drawing tool's saved looks — a SHARED pref like the remembered settings. */
    private toolTemplates: Record<string, unknown> = {};
    /** Re-entrancy guard while one cell's remembered settings fan out to the others. */
    private toolDefsBusy = false;
    /** Saved indicator settings (templates, defaults), shared by every cell — the cells keep
     *  copies; editing them in any cell updates this mirror and the other cells. */
    private indicatorPresets: IndicatorPresetsState = {};
    /** Set while the mirror is pushed into the cells: their `indicator:presets` echoes are ignored. */
    private presetsBusy = false;
    /** Favorite timeframes — the shared topbar's quick-switch chips, one set for the grid. */
    private tfFavs: string[] = [];
    private timeframeSelectionRevision = 0;
    /** Live sync configuration (mutable copy of the option). */
    private readonly syncOpts: SyncOptions = {};
    // ── persistence (state surface + adapter plumbing) ──
    private readonly persistKey: string | null;
    private readonly storage: WorkspaceStorage;
    private stateTimer: ReturnType<typeof setTimeout> | null = null;
    /** Re-entrance guard for {@link flushPendingState}: a `state:changed` subscriber that
     *  calls back into the workspace (`destroy()` on save is the obvious one) must not
     *  re-enter the flush and recurse. */
    private emitting = false;
    /** False until the constructor finishes. Boot is not an edit: seeding the sync
     *  settings marks state dirty, so without this a workspace mounted and torn down
     *  inside the debounce window would flush and tell the host the user had changed
     *  something — a save of the default document over whatever was stored. */
    private booted = false;
    /** A page unload gets the same flush as a teardown — the pending edit reaches the
     *  host, the timer is cleared, and a `destroy()` that follows adds no second write. */
    private readonly onUnload = (): void => {
        this.flushPendingState();
        this.persistNow();
    };
    /** Re-entrance guard around one propagation tick: followers' synchronous echoes
     *  (their setVisibleRange re-emits viewport:changed) must not re-propagate. */
    private syncBusy = false;
    /** Same guard for the drawings link: the propagated mutations' own `drawing:*`
     *  events fire synchronously inside the propagation loop and must not fan out again. */
    private drawingSyncBusy = false;
    /** Same guard for the style link: a follower's `applyConfig` re-fires its
     *  `onConfigChanged` in the same tick, and a state restore applies per-cell
     *  configs that legitimately differ — neither must propagate. */
    private styleSyncBusy = false;
    /** LINKED drawings (the drawings sync): one map per synced set (cellId → that
     *  cell's drawing id), reachable from every member under its {@link drawingLinkKey}
     *  — any member finds its peers to push edits/removals onto. A key names the MARKET
     *  the set was drawn on: a chart whose drawings belong to its symbol holds one
     *  document per symbol, and their ids repeat from one document to the next. Survives
     *  a toggle-off (propagation freezes while the setting is off; re-enabling resumes
     *  edit/delete for these pairs). Never persisted: a reload or `applyState` rebuilds
     *  it from content ({@link relinkIdenticalDrawings}). */
    private readonly drawingLinks = new Map<string, Map<string, string>>();
    /** Linked copies whose set lost a member while their chart showed another symbol, by
     *  {@link drawingLinkKey}: the removal reaches them when the chart is back on the
     *  market ({@link alignCellDrawings}). Session-scoped, like the links. */
    private readonly drawingRemovalsOwed = new Set<string>();
    /** The symbol, as its chart writes it, each cell's drawings are the ones of: set when
     *  the chart has landed on it and its document is in place, dropped as the chart
     *  leaves it. A chart whose drawings belong to its symbol is in the link only while
     *  settled ({@link drawingsSettledOn}). */
    private readonly drawingsSettled = new Map<string, string>();
    /** The market each cell's links are keyed under ({@link drawingMarketOf}). */
    private readonly drawingLinkMarket = new Map<string, string>();
    /** Per linked set, the edit each member's copy stands at (cellId → a count the link
     *  raises with every edit it carries). Members on another symbol miss edits, each in
     *  its turn: when two meet again on a market, the copy that stands later is the one
     *  both take ({@link alignCellDrawings}). */
    private readonly drawingLinkEdits = new WeakMap<Map<string, string>, Map<string, number>>();
    /** What an undo, a redo or a loaded document on each cell is read against, since their
     *  events name no drawing: the {@link drawingLinkContent} of every drawing by id, and
     *  of the ones that left a linked set by a removal the link carried. One of those that
     *  comes back is copied onto the peers again; one that never was linked stays the
     *  cell's own. */
    private readonly drawingsBefore = new WeakMap<ChartCell, { contents: Map<string, string>; removed: Map<string, string> }>();
    private manifest: ResolvedIndicator[] = [];
    /** The shared manifest can no longer change instance sets — resolved, or no
     *  `indicators` option so nothing ever will. Gates the cells' ledger fallback. */
    private manifestSettled = false;
    private timezone: string;
    private openDialogs = 0;
    private alerts: Array<{ cellId: string; source: string; title: string; message: string; time: number }> = [];
    /** Bell retention — `alertCap` option, default {@link ALERT_CAP}. */
    private readonly alertCap: number;
    private alertsMenu: DropdownMenu | null = null;
    /** Built-in topbar items a plugin hid at runtime (`ctx.topbar`). */
    private readonly topbarHidden = new Set<string>();
    private readonly topbarItems: TopbarItems = {
        isVisible: (id) => this.topbarVisible(id),
        setVisible: (id, visible) => this.setTopbarItemVisible(id, visible),
        element: () => this.topbar.el,
    };
    private dockView: PanelDockView | null = null;
    /** The right-edge toolbar (`sidebar` option), or null when the shell has none. */
    private sidebar: Sidebar | null = null;
    /** The drawing toolbar's host: in the main row, until the shell lays out as a grid. */
    private toolbarHost: HTMLElement | null = null;
    private mainEl: HTMLElement | null = null;
    private readonly sidebarCtl = sidebarControl(() => this.sidebar);
    /** `ctx.fullscreen`: full screen as plugins read and drive it. */
    private readonly fullscreenCtl: FullscreenControl = {
        isOn: () => this.fullscreenOn,
        set: (on) => this.setFullscreen(on),
        onDidChange: (cb) => this.events.on('fullscreen:changed', ({ on }) => cb(on)),
    };
    private screenshotKeyOff: (() => void) | null = null;
    // ── mobile chrome (same components as the widget shell; CSS keys off data-layout
    // on the root, the drawers build lazily on first open and act on the ACTIVE cell) ──
    /** Writes `data-layout` on the root and pushes mode flips into every cell's renderer. */
    private layoutCtl!: LayoutModeController;
    private readonly mobileBar: MobileBar | null;
    private readonly drawingPill: DrawingPill | null;
    private tfDrawer: TimeframeDrawer | null = null;
    private drawingsDrawer: DrawingsDrawer | null = null;
    private moreDrawer: MoreDrawer | null = null;
    private timezoneDrawer: TimezoneDrawer | null = null;
    private priceScaleDrawer: PriceScaleDrawer | null = null;
    /** Plot-local y of the last price-axis long-press (targets the pane under the finger). */
    private priceScalePressY = 0;
    private readonly attachmentDisposers = new Map<string, () => void>();
    /** The resolved topbar composition — one visibility truth for topbar, mobile, keys. */
    private topbarComp!: ResolvedTopbarComposition;
    /** Built-in slots taken over by a contributed action (resolved at construction —
     *  the register-at-import-time contribution rule). The override owns the slot's
     *  WHOLE surface: desktop button, mobile counterpart, keyboard chord. */
    private indicatorsOverride?: WidgetActionDescriptor;
    private screenshotOverride?: WidgetActionDescriptor;
    private compareOverride?: WidgetActionDescriptor;
    /** The document-level third-party state bag (`state.ext`) — seeded from the restored
     *  document, refreshed by global-scope handler `serialize` calls at snapshot time.
     *  Entries with no registered handler this session ride along verbatim. */
    private extState: Record<string, unknown> = {};
    /** The single grid-wide attribution mark — re-inked on a live theme swap. */
    private attributionMark: HTMLElement | null = null;
    /** Explicit workspace-level suspend state (`ws.suspend()` / `ws.resume()`). */
    private suspendedFlag = false;
    private readonly onRootKeydown = (ev: KeyboardEvent): void => this.routeTyping(ev);
    /** The bars mounted elsewhere on the page. */
    private readonly outposts: BarOutposts;
    /** Follows the shell's surfaces as they open and close. Side panels are left out: Esc
     *  does not close them. */
    private readonly onSurface = (ev: Event): void => {
        const el = ev.target as HTMLElement | null;
        if (!el || (ev as CustomEvent<SurfaceEventDetail>).detail?.kind === 'panel') return;
        if (ev.type === SURFACE_OPEN_EVENT) this.openSurfaces.add(el);
        else this.openSurfaces.delete(el);
    };
    /** Esc leaves full screen once nothing else has a use for it. Heard at the window,
     *  ahead of every menu and chart handler, so what is open is judged as the key goes
     *  down: an Esc that closes a menu, clears a selection or cancels a drawing is spent
     *  on that alone. */
    private readonly onFullscreenEscape = (ev: KeyboardEvent): void => {
        if (!this.fullscreenOn || ev.key !== 'Escape' || ev.repeat || ev.defaultPrevented) return;
        const target = ev.target as Node | null;
        // Focus in the shell, or nowhere at all. A key typed elsewhere on the page is the page's.
        if (target !== this.root.ownerDocument.body && !this.owns(target)) return;
        if (!this.escapeIsSpent(ev)) this.setFullscreen(false);
    };
    /** The `symbolMenuFromKey` option: a bare letter opens symbol search. */
    private readonly symbolMenuFromKey: boolean;

    constructor(container: HTMLElement | string, opts: VelaWorkspaceOptions = {}) {
        registerBuiltinLayouts(); // idempotent — pickers and `layout` ids resolve from the registry
        registerBuiltinChartTypes(); // ditto — the topbar style menu resolves before the first cell builds
        const hostEl = typeof container === 'string' ? document.querySelector<HTMLElement>(container) : container;
        if (!hostEl) throw new Error(`VelaWorkspace: container not found: ${String(container)}`);
        this.opts = opts;
        this.symbolMenuFromKey = opts.symbolMenuFromKey !== false;
        this.localeState = new LocaleState(pickLocalization(opts));
        // Before any cell exists: the replay watches every cell from its creation on.
        this.replay = new WorkspaceReplay({
            cells: () => this.cells(),
            activeId: () => this.activeId,
            onCells: (handler) => {
                const offs = [
                    this.events.on('cell:created', ({ id }) => handler({ kind: 'created', id })),
                    this.events.on('cell:destroyed', ({ id }) => handler({ kind: 'destroyed', id })),
                    this.events.on('cell:active', ({ id }) => handler({ kind: 'active', id })),
                ];
                return () => {
                    for (const off of offs) off();
                };
            },
        });
        // ── persistence boot: a SYNC storage restores before the first build (no flash
        // of defaults); an async adapter resolves later and late-applies via applyState.
        this.persistKey = opts.persist === undefined || opts.persist === false ? null : opts.persist === true ? 'vela-workspace' : opts.persist;
        this.storage = opts.storage ?? localStorageAdapter();
        let boot: WorkspaceState | null = null;
        if (this.persistKey !== null) {
            const raw = this.storage.get(this.persistKey);
            if (typeof raw === 'string') boot = decodeState(raw);
            else if (raw != null && typeof raw === 'object') {
                void raw.then((r) => {
                    if (!this.destroyed && r) this.applyState(decodeState(r));
                });
            }
            if (typeof window !== 'undefined') window.addEventListener('beforeunload', this.onUnload);
        }
        this.timezone = boot?.timezone ?? opts.timezone ?? 'Etc/UTC';
        if (boot?.favorites) this.favs = [...boot.favorites];
        if (boot?.timeframeFavorites) this.tfFavs = [...boot.timeframeFavorites];
        if (boot?.drawingTools) this.adoptDrawingTools(boot.drawingTools);
        if (boot?.indicatorPresets) this.indicatorPresets = boot.indicatorPresets;
        const sync = boot?.sync ?? opts.sync;
        for (const kind of SYNC_KINDS) this.applySyncSetting(kind, sync?.[kind]);
        // Single-chart mode pins the grid to '1' — a persisted document's layout is
        // presentation the mode overrides, while its charts still restore (first one
        // live, the rest dormant in the pool).
        this.monoLayout = opts.layout === false;
        const optLayout = opts.layout === false || opts.layout === undefined ? '4' : opts.layout;
        this.def = this.resolveLayout(this.monoLayout ? '1' : (boot?.layout && ensureLayout(boot.layout) ? boot.layout : optLayout));
        this.alertCap = Math.max(1, opts.alertCap ?? ALERT_CAP);
        // The topbar composition also gates the matching MOBILE entries (bar stop,
        // drawer rows) and keyboard chords below — one visibility truth for an entry.
        this.topbarComp = resolveTopbarComposition(opts.topbar);
        this.indicatorsOverride = topbarActionOverride('indicators');
        this.screenshotOverride = topbarActionOverride('screenshot');
        this.compareOverride = topbarActionOverride('compare');
        if (boot?.trackSizes) for (const [id, ts] of Object.entries(boot.trackSizes)) this.trackSizes.set(id, ts);
        if (boot?.ext) this.extState = { ...boot.ext }; // global handlers restore at the end of construction
        if (boot?.charts) for (const { id, ...cs } of boot.charts) this.pool.set(id, cs);
        // Identity ↔ slot mapping: the persisted document's chart order wins (it IS the
        // saved arrangement); a fresh boot takes the `cells` declaration order.
        this.order = boot?.charts ? boot.charts.map((c) => c.id) : declaredOrder(opts.cells);
        const bootActive = boot?.activeCellId ?? null;

        const doc = hostEl.ownerDocument;
        injectChromeStyles(STYLE_ID, CSS, doc);
        this.root = doc.createElement('div');
        this.root.className = 'vela-workspace';
        ensureUIHost(this.root, resolveTheme(opts.theme));
        this.applyRootAttributes();
        this.outposts = new BarOutposts({
            root: this.root,
            theme: () => resolveTheme(this.opts.theme),
            onKeydown: (ev) => {
                this.keymap.handleKeydown(ev);
                this.onRootKeydown(ev);
            },
            onSurface: this.onSurface,
        });

        // ONE shared feed: providers registered once; every cell's `chart.data` operates
        // on the same registry, symbol index, and closed-bar cache.
        for (const [name, make] of Object.entries(opts.providers ?? {})) void this.feed.registerProvider(name, make());
        void this.feed.ready().then(() => {
            if (!this.destroyed) this.refreshRetention(); // re-key on canonical tickers once indexes settle
        });

        // ── shared dialogs/pickers (they act on the ACTIVE cell at call time) ──
        this.symbolPicker = new SymbolPicker({
            host: this.root,
            i18n: this.localeState,
            // Row icons come from each descriptor's OWNING provider (resolveSymbolIcon).
            iconFor: (d) => this.feed.symbolIconOf(d),
            onSelect: (ticker) => this.active.setSymbol(ticker),
            onOpenChange: (open) => {
                // In-chart dialogs (indicator inputs, chart settings) live inside a cell's
                // chart container, so opening the search from the topbar never hits their
                // outside-dismiss — close them on every cell explicitly, EXCEPT when the
                // picker was launched from inside an indicator's own symbol input.
                if (open && !this.symbolPicker.isPicking) for (const cell of this.cells()) cell.chart.renderer.closeDialogs();
                this.trackDialog(open);
            },
        });
        this.symbolPicker.setSource(() => this.feed.symbols());
        this.comparePicker =
            !this.compareOverride && topbarHas(this.topbarComp, 'compare')
                ? new ComparePicker({
                      host: this.root,
                      i18n: this.localeState,
                      iconFor: (d) => this.feed.symbolIconOf(d),
                      activeItems: () => this.active.compareItems(),
                      onAdd: (symbol, placement) => this.active.addCompare(symbol, placement),
                      onRemove: (id) => this.active.removeCompare(id),
                      onOpenChange: (open) => {
                          if (open) for (const cell of this.cells()) cell.chart.renderer.closeDialogs();
                          this.trackDialog(open);
                      },
                  })
                : null;
        this.comparePicker?.setSource(() => this.feed.symbols());
        // The picker exists only while it has an entry point left: the deprecated
        // `indicatorPicker: false`, a composition without 'indicators', or an OVERRIDE
        // of the slot all remove every one of them (topbar button, mobile-bar item,
        // `/`), so the dialog is not built. The shared manifest still resolves and
        // auto-adds either way.
        this.indicatorPicker =
            opts.indicatorPicker !== false && !this.indicatorsOverride && topbarHas(this.topbarComp, 'indicators')
                ? new IndicatorPicker({
                      host: this.root,
                      i18n: this.localeState,
                      library: () => this.active.libraryRows(),
                      onChart: () => this.active.onChartRows(),
                      onAdd: (i) => {
                          if (this.active.addFromLibrary(i)) this.indicatorPicker?.close();
                      },
                      onRemove: (i) => this.active.removeFromChart(i),
                      onOpenChange: (open) => {
                          // Same rule as the symbol search: the renderer's in-chart dialogs never see
                          // an outside-dismiss from a topbar dialog — close them on every cell.
                          if (open) for (const cell of this.cells()) cell.chart.renderer.closeDialogs();
                          this.trackDialog(open);
                      },
                  })
                : null;
        const picker = this.indicatorPicker;
        this.tfQuick = new TimeframeQuick({
            host: this.root,
            i18n: this.localeState,
            onApply: (tf) => this.setActiveTimeframe(tf),
            onOpenChange: (open) => this.trackDialog(open),
            isAvailable: this.validateTimeframeSelection,
        });

        // ── topbar (shared) — reflects the active cell; the layout dropdown reads the registry live ──
        this.topbar = new Topbar(this.root, {
            symbol: '',
            i18n: this.localeState,
            // RAW option, not the resolved lists — the bar distinguishes a host-declared
            // side (list is law) from a default one (an override's `order` may flow).
            composition: opts.topbar,
            onSymbolClick: () => this.symbolPicker.open(),
            ...(this.comparePicker ? { onCompareClick: () => this.comparePicker!.open() } : {}),
            ...(picker ? { onIndicatorsClick: () => picker.open() } : {}),
            onUndoClick: () => this.active.history.undo(),
            onRedoClick: () => this.active.history.redo(),
            onScreenshotClick: () => this.downloadScreenshot(),
            onFullscreenClick: () => this.toggleFullscreen(),
            onAlertsClick: (anchor) => this.openAlertsMenu(anchor),
            timeframe: '60',
            timeframes: this.resolvedTimeframes(),
            timeframeFavorites: this.tfFavs,
            priceStyle: 'candles',
            onTimeframe: (tf) => this.setActiveTimeframe(tf),
            onTimeframeFavorite: (tf, on) => this.setTimeframeFavorite(tf, on),
            onTimeframeChip: async (tf) => {
                if (await this.validateTimeframeSelection(tf)) this.setActiveTimeframe(tf);
            },
            onPriceStyle: (style) => this.active.setPriceStyle(style),
            // Single-chart mode: no layout block at all — the topbar renders no layout
            // button and no sync switches (see TopbarOptions.layout).
            layout: this.monoLayout ? undefined : {
                current: this.def.id,
                // The picker composes dynamic layouts on its grid canvas; registered
                // presets the canvas cannot express (bespoke plugin areas) list as rows.
                shape: () => layoutShape(this.def),
                presets: () => layouts(this.localeState).filter((l) => layoutShape(l) === null).map((l) => ({ id: l.id, label: l.label })),
                onSelectGrid: (rows, cols) => this.setLayout(layoutForGrid(rows, cols)),
                onSelectPreset: (id) => this.setLayout(id),
                // The SYNC switches reflect the simple all-cells form; flipping one
                // OVERRIDES a host-set group record with plain on/off (groups stay an
                // API-only shape).
                syncs: () => this.syncRows(),
                onToggleSync: (id) => {
                    const kind = id as SyncKind;
                    this.sync.set(kind, this.syncOpts[kind] ? false : true);
                },
                glyph: () => layoutGlyph(this.def),
            },
            getContext: () => this.context(),
        });

        // ── main row: the shared drawing toolbar + the grid + the docked side panels ──
        const main = doc.createElement('div');
        main.className = 'vela-ws-main';
        // The `drawings` option drives the SHARED drawing surface the way it drives a
        // lone chart's own bar: `false` removes the whole feature (the headless
        // `chart.drawings` API stays), `{ toolbar: false }` hides the bar,
        // `{ tools | groups }` picks its content. `drawingToolbar: false` stays the
        // workspace-level bar opt-out.
        const toolbar = buildToolbar(opts.drawings, this.localeState);
        this.drawingsEnabled = opts.drawings !== false;
        this.toolbarDef = toolbar.definition;
        let toolbarHost: HTMLElement | null = null;
        if (this.drawingsEnabled && toolbar.visible && opts.drawingToolbar !== false) {
            toolbarHost = doc.createElement('div');
            toolbarHost.className = 'vela-ws-toolbar';
            main.appendChild(toolbarHost);
        }
        this.toolbarHost = toolbarHost;
        this.mainEl = main;
        this.gridEl = doc.createElement('div');
        this.gridEl.className = 'vela-ws-grid';
        main.appendChild(this.gridEl);
        // The sidebar exists before the dock: the dock publishes the built-in panels' toggles
        // as it docks them. A host's own value wins over a plugin's default.
        const sidebar = opts.sidebar !== undefined ? opts.sidebar : shellDefaults().sidebar;
        if (sidebar) {
            this.sidebar = new Sidebar({
                composition: sidebar === true ? undefined : sidebar,
                host: this.root,
                i18n: this.localeState,
                context: () => this.context(),
            });
            this.region('edge').appendChild(this.sidebar.el);
            this.root.setAttribute('data-vela-sidebar', '');
        }
        // One dock for the WHOLE grid (the panels follow the active cell), owning the built-ins,
        // the contributed panels, the single-open rule and the toggle groups (the topbar's, and
        // the sidebar's when there is one — on the desktop layout the sidebar's replaces it).
        this.dock = new PanelDock(main, {
            chrome: {
                setPanelButtons: (buttons, onClick) => {
                    this.topbar.setPanelButtons(buttons, onClick);
                    this.sidebar?.setPanelButtons(buttons, onClick);
                },
                setPanelActive: (id, open) => {
                    this.topbar.setPanelActive(id, open);
                    this.sidebar?.setPanelActive(id, open);
                },
            },
            context: () => this.context(),
            changed: () => this.markStateDirty(),
            i18n: this.localeState,
            columnHost: () => this.region('column'),
        });
        this.objectTree = new ObjectTree(main, (sym) => this.feed.symbolIcon(sym), this.localeState);
        this.dataWindow = new DataWindow(main, this.localeState);
        this.dock.addBuiltIn({ id: 'dataWindow', title: DATA_WINDOW_TITLE, icon: 'datawindow', order: 10, panel: this.dataWindow, onChart: (c) => this.dataWindow.onChart(c) });
        this.dock.addBuiltIn({ id: 'objects', title: OBJECT_TREE_TITLE, icon: 'objects', order: 20, panel: this.objectTree, onChart: (c) => this.objectTree.onChart(c) });
        this.dock.refresh();
        // The dock's own slice of the boot document (open panel, dragged widths, pinned
        // placements) — the sync-storage twin of what `applyState` does for a late document.
        // Panels that are not registered yet keep their entry until they dock.
        if (boot?.panels) this.dock.applyState(boot.panels);
        this.root.appendChild(main);
        this.placeToolbar();
        // Docked strips (`ctx.dockStrip`) — before the bottom bar, which appends itself next.
        this.stripsEl = doc.createElement('div');
        this.stripsEl.className = 'vela-ws-strips';
        this.root.appendChild(this.stripsEl);
        this.toastHost = new Toast(this.gridEl);
        this.toaster = createToaster({ host: this.gridEl, contained: true, i18n: this.localeState });

        // ONE attribution mark for the whole grid (bottom-left, floating above the
        // bottom-left cell's time axis) — the cells disable their per-chart marks, and
        // this single mark is the NOTICE-required equivalent visible attribution. It
        // follows the app-wide default a plugin may have set for the attribution corner
        // (`registerRendererDefaults({ attribution })`): the cells read it through their
        // renderer, and the grid reads it here, so one setting covers every surface
        // instead of leaving this mark behind as the one a host cannot reach. It LIVES
        // inside the bottom-left cell (mountAttributionMark): the offsets ride that
        // cell's renderer-published gutters, so the mark climbs above collapsed pane
        // strips exactly like a lone chart's own mark instead of sitting on a strip's
        // legend row.
        const attribution = rendererDefaults().attribution;
        if (attribution !== false) {
            const background = resolveTheme(opts.theme).background;
            const mark =
                typeof attribution === 'string' && attribution.trim()
                    ? createCustomMark(doc, attribution, background)
                    : createAttributionMark(doc, background, this.localeState);
            Object.assign(mark.style, {
                left: 'calc(var(--vela-toolbar-gutter, 0px) + 12px)',
                bottom: `calc(var(--vela-bottom-gutter, ${TIME_AXIS_H}px) + 10px)`,
                zIndex: '11',
            });
            mark.dataset.velaScreenshot = '1';
            this.gridEl.appendChild(mark); // pre-cells fallback host; re-parented by mountAttributionMark
            this.attributionMark = mark; // kept so a live theme swap re-inks it
        }

        // ONE drawing toolbar for the whole grid: commands go to the ACTIVE cell's
        // `chart.drawings` facade; the cell's own in-chart bar stays hidden (the cells
        // are built with `drawings: { toolbar: false }`). Focus returns to the active
        // chart after every press so drawing/chart shortcuts keep working.
        this.drawToolbar = toolbarHost
            ? new DrawingToolbar(
                  toolbarHost,
                  resolveTheme(opts.theme),
                  (type) => {
                      this.active.chart.drawings.setTool(type);
                      this.refocusActive();
                  },
                  (mode) => {
                      this.active.chart.drawings.setSnapMode(mode);
                      this.refocusActive();
                  },
                  () => {
                      const d = this.active.chart.drawings;
                      d.setMode(d.getMode() === 'measure' ? null : 'measure');
                      this.refocusActive();
                  },
                  () => {
                      const d = this.active.chart.drawings;
                      d.setMode(d.getMode() === 'eraser' ? null : 'eraser');
                      this.refocusActive();
                  },
                  // No refocus on a star: the flyout stays open for more browsing.
                  (type, on) => this.active.chart.drawings.setFavorite(type, on),
                  (on) => {
                      this.active.chart.drawings.setStayMode(on);
                      this.refocusActive();
                  },
                  {
                      dock: 'static',
                      i18n: () => this.localeState,
                      // Drawings sync is a WORKSPACE link (same model as the layout
                      // dropdown's switches) — the bar only hosts its toggle.
                      onDrawingsSync: (on) => {
                          this.sync.set('drawings', on);
                          this.refocusActive();
                      },
                  },
              )
            : null;
        this.drawToolbar?.setDefinition(this.toolbarDef);
        this.drawToolbar?.setVisible(true);
        // Sync settings applied before the bar existed (boot/persisted) — reflect now.
        this.drawToolbar?.setDrawingsSyncMode(!!this.syncOpts.drawings);

        this.bottombar =
            opts.bottombar !== false
                ? new Bottombar(this.root, {
                      i18n: this.localeState,
                      timezone: this.timezone,
                      clock: this.clock,
                      onRange: (preset) => {
                          this.active.applyRange(preset);
                          this.bottombar?.setActiveRange(preset.id);
                      },
                      onTimezone: (zone) => this.setTimezone(zone),
                      // RTH/ETH/ALL acts on the ACTIVE cell (like the range chips): sessions
                      // are a per-chart market dimension, not a shell preference.
                      onSession: (session) => this.active.setSession(session),
                      onSettingsClick: () => this.active.chart.renderer.openSettings(),
                  })
                : null;
        // Strips docked under the bottom bar (`dockStrip(el, { position: 'below-bottombar' })`).
        this.stripsBelowEl = doc.createElement('div');
        this.stripsBelowEl.className = 'vela-ws-strips vela-ws-strips-below';
        this.root.appendChild(this.stripsBelowEl);

        // The mobile bar is the bottom bar of the mobile size class — the same chrome
        // toggle governs both; CSS (data-layout) decides which one is visible. Every
        // route acts on the ACTIVE cell, exactly like the topbar it replaces.
        this.mobileBar =
            opts.bottombar !== false
                ? new MobileBar(this.root, {
                      i18n: this.localeState,
                      symbol: '',
                      timeframe: '60',
                      onSymbolClick: () => this.symbolPicker.open(),
                      onTimeframeClick: () => this.openTimeframeDrawer(),
                      // Same visibility truth as the desktop bar: composition-hidden
                      // indicators lose their mobile stop too; an override takes it over.
                      ...(topbarHas(this.topbarComp, 'indicators') && (picker || this.indicatorsOverride)
                          ? { onIndicatorsClick: this.indicatorsOverride ? () => this.runOverride(this.indicatorsOverride!) : () => picker!.open() }
                          : {}),
                      getContext: () => this.context(),
                      ...(this.drawingsEnabled ? { onDrawingsClick: () => this.openDrawingsDrawer() } : {}),
                      // Multi-chart only: the stop that isolates the ACTIVE chart (the
                      // per-cell hover cluster has no cursor to reveal it on mobile).
                      ...(this.monoLayout ? {} : { onMaximizeClick: () => this.toggleMobileMaximize() }),
                      onMoreClick: () => this.openMoreDrawer(),
                      onSettingsClick: () => this.active.chart.renderer.openSettings(),
                  })
                : null;
        // One pill for the whole grid — rebound to the active cell on every projection.
        this.drawingPill = this.drawingsEnabled ? new DrawingPill(this.gridEl) : null;

        hostEl.appendChild(this.root);

        // Measured AFTER the root is in the DOM so the first evaluation sees a real width.
        this.layoutCtl = new LayoutModeController(this.root, opts.layoutMode ?? 'auto');
        this.layoutCtl.onChange((mode) => this.onLayoutModeChange(mode));

        this.splitters = new SplitterLayer(this.gridEl, {
            tracks: () => this.currentTracks(),
            grid: () => occupancyGrid(this.def),
            apply: (axis, weights) => this.applyTracks(axis, weights),
            reset: (axis) => this.applyTracks(axis, evenTracks(this.currentTracks()[axis].length)),
            gapPx: () => GAP_PX,
        });
        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() => this.splitters.layout());
            this.resizeObserver.observe(this.gridEl);
        }

        // ── one keymap at the workspace root, every binding routed to the ACTIVE cell ──
        this.keymap = new KeymapManager();
        this.keymap.attach(this.root);
        this.registerDefaultKeys();
        // Shortcut hints beside the bound tools in the shared toolbar's flyouts.
        this.drawToolbar?.setShortcuts(toolShortcutHints(this.keymap, this.localeState));
        this.root.addEventListener('keydown', this.onRootKeydown);
        this.root.addEventListener(SURFACE_OPEN_EVENT, this.onSurface);
        this.root.addEventListener(SURFACE_CLOSE_EVENT, this.onSurface);
        this.root.tabIndex = -1; // focusable host so bare keystrokes land here

        this.cellBackend = this.backendFor(this.def);
        this.applyGrid();
        this.buildCells();
        this.relinkIdenticalDrawings(); // a persisted document's copies link again
        this.syncCellPresentation();
        this.setActiveCell(bootActive != null && this.cellsById.has(bootActive) ? bootActive : (this.order[0] ?? null));
        // Shortcuts only fire while focus is INSIDE the workspace (the keymap listens
        // on the root) — autofocus makes them work before the first click.
        if (opts.autofocus) this.refocusActive();

        // The shared manifest resolves once; every FRESH cell seeds its enabled entries.
        if (opts.indicators !== undefined) {
            void resolveIndicators(opts.indicators).then((list) => {
                if (this.destroyed) return;
                this.manifest = list;
                this.manifestSettled = true; // from here each cell's live instance set is the truth, empty included
                for (const cell of this.cellsById.values()) cell.setManifest(list, true);
                this.projectActiveCell();
            });
        } else {
            this.manifestSettled = true; // nothing will ever resolve — settled empty from the start
        }
        for (const [bar, host] of Object.entries(opts.barHosts ?? {})) if (host) this.setBarHost(bar as WorkspaceBar, host);
        this.mountAttachments();
        this.projectDrawToolbar(); // the context the actions' gates read exists from here
        this.sidebar?.activate();
        // A sync-storage boot restores third-party document-level state here — the shell
        // is fully built (cells live, attachments mounted). The async-adapter boot and
        // host `applyState` calls reach the same handlers through applyState.
        this.restoreGlobalExt();
        // Built. From here a dirty mark means the USER changed something, and a teardown
        // is allowed to flush it; everything above was setup (see {@link booted}).
        this.booted = true;
    }

    // ── access ──────────────────────────────────────────────────
    /** The cell with identity `id` (its declared name, or `c<N>` when undeclared), or
     *  undefined when no live cell holds it. */
    cell(id: string): ChartCell | undefined {
        return this.cellsById.get(id);
    }

    /** Every live cell, in slot order. Enumerated over `order` — the IDENTITY space —
     *  never the layout's positional slot ids, which only coincide with it for a
     *  workspace whose cells are undeclared. Identities past the current layout size are
     *  pooled, not live, so they drop out here. */
    cells(): ChartCell[] {
        return this.order.map((id) => this.cellsById.get(id)).filter((c): c is ChartCell => c != null);
    }

    /** The ACTIVE cell — the one the shared chrome reflects and acts on. */
    get active(): ChartCell {
        const cell = this.activeId ? this.cellsById.get(this.activeId) : undefined;
        if (!cell) throw new Error('VelaWorkspace has no active cell (destroyed?)');
        return cell;
    }

    /** Shortcut for `active.chart` — the same habit as `widget.chart`. LIVE: read it at
     *  the point of use; the durable identity to hold is the cell (or its id). */
    get chart(): Vela {
        return this.active.chart;
    }

    /**
     * PNG data URL of the visible layout: every live cell in its grid slot, or the
     * maximized cell alone. Same pixels the screenshot button downloads. A single
     * visible cell returns that cell's own chart export (the one-chart case).
     */
    screenshot(): string | null {
        const cells = this.shotCells();
        if (cells.length === 0) return null;
        if (cells.length === 1) return cells[0]!.chart.renderer.screenshot();
        return this.compositeLayoutShot(cells);
    }

    /** Download {@link screenshot} as a PNG. A multi-cell layout is named
     *  `vela-layout.png`; one visible cell keeps `${symbol}-${timeframe}.png`. */
    downloadScreenshot(): void {
        const cells = this.shotCells();
        if (cells.length <= 1) {
            (cells[0] ?? this.active).downloadScreenshot();
            return;
        }
        const url = this.compositeLayoutShot(cells);
        if (!url) return;
        triggerPngDownload(this.root.ownerDocument, url, 'vela-layout.png');
    }

    /** Live cells the screenshot should include — a maximize takes its siblings out. */
    private shotCells(): ChartCell[] {
        return this.cells().filter((c) => !this.hiddenByMaximize(c.id));
    }

    /** Place every cell's raster onto one canvas the size of the grid. */
    private compositeLayoutShot(cells: ChartCell[]): string | null {
        const gridEl = this.gridEl;
        const grid = gridEl.getBoundingClientRect();
        const win = gridEl.ownerDocument.defaultView;
        const rawDpr = win?.devicePixelRatio ?? 1;
        const cap = normalizeMaxDevicePixelRatio(this.opts.maxDevicePixelRatio);
        const dpr = cap !== null ? Math.min(rawDpr, cap) : rawDpr;
        const gapColor = win ? win.getComputedStyle(gridEl).backgroundColor : '';
        const tiles: LayoutShotTile[] = [];
        for (const cell of cells) {
            const source = cell.screenshotCanvas();
            if (!source) continue;
            const r = cell.host.getBoundingClientRect();
            const place = tilesFromCellRects(grid, [{ left: r.left, top: r.top, width: r.width, height: r.height }])[0];
            if (!place) continue;
            tiles.push({ source, ...place });
        }
        return compositeLayoutScreenshot(gridEl.ownerDocument, {
            width: grid.width,
            height: grid.height,
            dpr,
            gapColor: gapColor || '#000000',
        }, tiles);
    }

    setActiveCell(id: string | null): void {
        if (id === this.activeId || this.destroyed) return;
        ++this.timeframeSelectionRevision;
        const prev = this.activeId;
        if (prev) {
            const el = this.cellsById.get(prev)?.host;
            if (el) delete el.dataset.active;
        }
        this.activeId = id; // switch FIRST — the departing cell's drawing:* events must not re-enter the mirrors
        const prevCell = prev ? this.cellsById.get(prev) : undefined;
        if (prevCell) {
            // Only the ACTIVE cell ever holds an armed tool or a transient mode: the
            // global tool re-arms on the next activation; measure/eraser don't follow.
            prevCell.chart.drawings.setTool(null);
            prevCell.chart.drawings.setMode(null);
        }
        if (id) {
            const el = this.cellsById.get(id)?.host;
            if (el) el.dataset.active = '1';
        }
        if (id) {
            this.projectActiveCell(); // trigger ① — the chrome rebinds to the new active cell
            this.events.emit('cell:active', { id, prev });
            this.markStateDirty();
        }
    }

    on<K extends keyof WorkspaceEventMap>(event: K, handler: (payload: WorkspaceEventMap[K]) => void): () => void {
        return this.events.on(event, handler);
    }

    /**
     * The workspace's translator: its resolved locale and direction, `t()` for messages and
     * `format` for numbers and dates. Every cell's chart carries the same settings
     * (`cell.chart.i18n`), and contributed actions read it as `ctx.i18n`. The same object
     * for the workspace's lifetime; it reads the new settings after {@link setLocale}.
     */
    get i18n(): Translator {
        return this.localeState;
    }

    /**
     * Change the language, direction or formatting of the whole workspace at runtime — a
     * locale tag (`ws.setLocale('de')`) or any {@link LocalizationOptions} fields. Fields
     * you pass replace their current value (an explicit `undefined` restores the default);
     * the others are kept. Every cell re-renders in place, the shared chrome follows, and
     * `locale:changed` fires. Register the locale's pack (`registerLocale`) first for
     * translated text.
     */
    setLocale(next: string | LocalizationOptions): void {
        if (this.destroyed) return;
        const patch = typeof next === 'string' ? { locale: next } : pickLocalization(next);
        this.localeState.update(patch);
        this.applyRootAttributes();
        this.outposts.sync();
        for (const cell of this.cellsById.values()) {
            cell.chart.setLocale(patch);
            cell.relocalize();
        }
        this.relocalizeChrome();
        this.events.emit('locale:changed', { locale: this.localeState.locale, direction: this.localeState.direction });
    }

    /** Re-read the shared chrome in the current language. Dialogs, menus and drawers read
     *  it on their next open; what stays on screen is relabeled here. */
    private relocalizeChrome(): void {
        this.symbolPicker.relabel();
        this.comparePicker?.relabel();
        this.indicatorPicker?.relabel();
        this.tfQuick.relabel();
        this.topbar.relocalize();
        this.bottombar?.relocalize();
        this.mobileBar?.relocalize();
        this.dock.relocalize();
        this.sidebar?.relocalize();
        this.toolbarDef = buildToolbar(this.opts.drawings, this.localeState).definition;
        this.projectDrawToolbar(true);
        this.drawToolbar?.relabel();
        this.drawToolbar?.setShortcuts(toolShortcutHints(this.keymap, this.localeState));
        this.drawingPill?.relocalize();
        this.toaster.relabel();
        if (this.attributionMark) relabelAttributionMark(this.attributionMark, this.localeState);
    }

    /** `lang` once the host set a locale, `dir` once it set a direction; otherwise the
     *  attributes stay off and the host page decides. */
    private applyRootAttributes(): void {
        const s = this.localeState;
        if (s.localeExplicit) this.root.setAttribute('lang', s.locale);
        else this.root.removeAttribute('lang');
        if (s.directionExplicit) this.root.setAttribute('dir', s.direction);
        else this.root.removeAttribute('dir');
    }

    /** The context handed to contributed actions/attachments (rebuilt per invocation). */
    context(): WorkspaceWidgetContext {
        return buildContext({
            // Null during early construction (the topbar projects actions before cells exist).
            active: () => (this.activeId ? (this.cellsById.get(this.activeId) ?? null) : null),
            cells: () => this.cells(),
            setActiveCell: (id) => this.setActiveCell(id),
            openSymbolSearch: (query) => this.symbolPicker.open(query ?? ''),
            togglePanel: (id, open) => this.dock.toggle(id, open),
            dockStrip: (el, opts) => this.dockStrip(el, opts),
            dockEdge: (el) => {
                const edge = this.region('edge');
                edge.appendChild(el);
                return () => {
                    if (el.parentElement === edge) el.remove();
                };
            },
            root: this.root,
            i18n: this.localeState,
            toast: (message, kind) => this.toastHost.show(message, kind),
            stateDirty: () => this.markStateDirty(),
            replay: this.replay,
            topbar: this.topbarItems,
            panels: () => (this.dockView ??= this.dock.view()),
            sidebar: this.sidebarCtl,
            fullscreen: this.fullscreenCtl,
        });
    }

    /** A layout region, created on first use — from then on the shell lays out as a grid. */
    private region(kind: 'column' | 'edge'): HTMLElement {
        let el = this.regions.get(kind);
        if (!el) {
            el = this.root.ownerDocument.createElement('div');
            el.className = kind === 'column' ? 'vela-ws-column' : 'vela-ws-edge';
            this.root.appendChild(el);
            this.regions.set(kind, el);
            this.useRegions();
        }
        return el;
    }

    /**
     * Lay the shell out as a grid, for the rest of its life. The drawing toolbar leaves the main
     * row for its own column, so it runs from under the topbar to the foot of the shell, beside
     * the docked strips and the bottom bar.
     */
    private useRegions(): void {
        if (this.root.hasAttribute('data-vela-regions')) return;
        this.root.setAttribute('data-vela-regions', '');
        this.placeToolbar();
    }

    /** In the grid, the drawing toolbar sits in its own column, just ahead of the main row. */
    private placeToolbar(): void {
        if (!this.root.hasAttribute('data-vela-regions') || !this.toolbarHost || !this.mainEl) return;
        if (this.mainEl.parentElement === this.root && this.toolbarHost.parentElement === this.mainEl) this.root.insertBefore(this.toolbarHost, this.mainEl);
    }

    /** `ctx.dockStrip`: a strip above or under the bottom bar, which can cover the chart column. */
    private dockStrip(el: HTMLElement, opts?: DockStripOptions): DockedStrip {
        const home = opts?.position === 'below-bottombar' ? this.stripsBelowEl : this.stripsEl;
        home.appendChild(el);
        // A strip sits beside the drawing toolbar, not under it.
        if (this.toolbarHost) this.useRegions();
        // Covering, the strip is a grid item of the root; the placeholder keeps its spot in the column.
        let placeholder: Comment | null = null;
        const uncover = (): void => {
            if (!placeholder) return;
            el.removeAttribute('data-vela-cover');
            if (el.parentElement === this.root) placeholder.replaceWith(el);
            else placeholder.remove();
            placeholder = null;
        };
        const strip = (() => {
            uncover();
            if (el.parentElement === home) el.remove();
        }) as DockedStrip;
        strip.cover = (on) => {
            if (!on) return uncover();
            if (placeholder || el.parentElement !== home) return;
            placeholder = this.root.ownerDocument.createComment('vela-strip');
            el.replaceWith(placeholder);
            el.setAttribute('data-vela-cover', '');
            this.useRegions();
            this.root.appendChild(el);
        };
        return strip;
    }

    /** The shared bar's definition with the actions contributed to its groups' menus. */
    private projectedToolbar(): ToolbarDefinition {
        return toolbarWithActions(this.toolbarDef, this.localeState, () => this.context());
    }

    /** Hand the shared bar its definition. The bar rebuilds its cells on every definition, so
     *  a `refreshActions()` that changed none of its actions leaves it alone (`force`: the
     *  tools themselves changed). */
    private projectDrawToolbar(force = false): void {
        if (!this.drawToolbar) return;
        const def = this.projectedToolbar();
        const key = def.groups.map((g) => `${g.id}:${(g.actions ?? []).map((a) => `${a.id}|${a.label}|${a.icon ?? ''}`).join(',')}`).join(';');
        if (!force && key === this.drawToolbarActionsKey) return;
        this.drawToolbarActionsKey = key;
        this.drawToolbar.setDefinition(def);
    }

    /** Re-project contributed topbar actions + side panels, and mount late-registered attachments. */
    refreshActions(): void {
        this.mountAttachments();
        this.topbar.renderActions();
        this.mobileBar?.renderActions();
        this.dock.refresh(); // rebuilt panels bind to the active cell's chart on their own
        this.sidebar?.render();
        this.projectDrawToolbar();
        // Re-project every cell's legend rows so a late registerLegendAction /
        // registerLegendCallout / registerDrawingAction (or a callout's own state change)
        // appears there too.
        for (const cell of this.cells()) {
            cell.chart.renderer.setLegendActions(legendActionsProviderFor(cell.chart, () => this.context()));
            cell.chart.renderer.setLegendCallouts(legendCalloutsProviderFor(cell.chart, () => this.context()));
            cell.chart.renderer.setDrawingActions(drawingActionsProviderFor(cell.chart, () => this.context()));
        }
    }

    /** The sync-link control surface: `set(kind, true | {cellId: group} | false)`,
     *  `get(kind)`, `state()`. Enabling a market/viewport link aligns the followers to
     *  the ACTIVE cell once, so the grid starts coherent; `crosshair` mirrors the
     *  pointer time as ghost crosshairs on the followers (also a toggle in the layout
     *  dropdown). */
    readonly sync = {
        set: (kind: SyncKind, setting: SyncSetting | false | undefined): void => this.applySyncSetting(kind, setting === false ? undefined : setting, true),
        get: (kind: SyncKind): SyncSetting | undefined => this.syncOpts[kind],
        state: (): SyncOptions => ({ ...this.syncOpts }),
    };

    // ── state surface (the SDK's read/restore of the whole grid's config + content) ──
    /**
     * Snapshot the COMPLETE workspace state as a versioned, serializable document:
     * layout + splitter sizes, active cell, sync links, timezone, and — per slot, live
     * AND dormant — the market, the renderer's cosmetic config, the user-drawings
     * document, and the indicator ledger. This is what `persist` writes; hosts build
     * custom flows on it (server snapshots, share links, templates).
     */
    getState(): WorkspaceState {
        const byId = new Map<string, PooledCellState>();
        for (const [id, cs] of this.pool) byId.set(id, cs); // dormant slots
        for (const [id, cell] of this.cellsById) byId.set(id, cell.dehydrate()); // live slots win
        // The charts array is ORDERED — position i of the document is slot i on restore.
        const charts: WorkspaceState['charts'] = [];
        for (const id of this.order) {
            const cs = byId.get(id);
            if (cs) {
                charts.push({ id, ...cs });
                byId.delete(id);
            }
        }
        for (const [id, cs] of byId) charts.push({ id, ...cs }); // pooled strays keep restoring
        const state: WorkspaceState = { version: 1, layout: this.def.id, timezone: this.timezone, sync: { ...this.syncOpts }, charts };
        if (this.activeId) state.activeCellId = this.activeId;
        if (this.favs.length > 0) state.favorites = [...this.favs];
        if (this.tfFavs.length > 0) state.timeframeFavorites = [...this.tfFavs];
        const tools = this.drawingToolsState();
        if (tools) state.drawingTools = tools;
        if (Object.keys(this.indicatorPresets).length > 0) state.indicatorPresets = structuredClone(this.indicatorPresets);
        if (this.trackSizes.size > 0) state.trackSizes = Object.fromEntries([...this.trackSizes].map(([k, v]) => [k, { ...v }]));
        const panels = this.dock.getState();
        if (panels) state.panels = panels;
        // Document-level third-party state: fresh global-handler snapshots merged OVER
        // the preserved entries (a key with no handler this session rides along; a
        // handler returning `undefined` withdraws its entry). Per-cell `ext` was
        // assembled by each cell's dehydrate above.
        const ext = { ...this.extState };
        for (const h of statePersistenceHandlers('global')) {
            try {
                const value = h.serialize(this.context());
                if (value === undefined) delete ext[h.key];
                else ext[h.key] = value;
            } catch (err) {
                console.warn(`[vela] state persistence "${h.key}" serialize failed:`, err);
            }
        }
        this.extState = ext;
        if (Object.keys(ext).length > 0) state.ext = ext;
        return state;
    }

    /**
     * Restore a state document produced by {@link getState} (untrusted-safe: malformed
     * fields are dropped). When the document matches the live grid one-to-one — same
     * layout, same ordered slot identities — it is applied IN PLACE: every chart
     * instance survives (markets switch via `setMarket`), so chart references,
     * indicator handles, and event subscriptions stay valid. Any structural difference
     * (layout, slot count, renamed ids) falls back to the full rebuild: prefs, sync
     * links, layout, and every slot are replaced, current cells rebuilt from the
     * document. A layout id that is not registered keeps the current grid (register
     * custom layouts first).
     */
    applyState(state: unknown): void {
        if (this.destroyed) return;
        const st = sanitizeState(state);
        if (!st) return;
        if (st.favorites) this.favs = [...st.favorites]; // newborn cells inherit below (buildCells)
        if (st.drawingTools) this.adoptDrawingTools(st.drawingTools); // ditto; the active cell takes the magnet/stay mirrors
        if (st.indicatorPresets) this.indicatorPresets = st.indicatorPresets; // ditto
        if (st.timeframeFavorites) {
            this.tfFavs = [...st.timeframeFavorites];
            this.topbar.setTimeframeFavorites(this.tfFavs);
        }
        // Absent in documents written before the dock existed — those leave the column closed.
        this.dock.applyState(st.panels);
        for (const kind of SYNC_KINDS) this.applySyncSetting(kind, st.sync?.[kind]);
        this.trackSizes.clear();
        if (st.trackSizes) for (const [id, ts] of Object.entries(st.trackSizes)) this.trackSizes.set(id, ts);

        // ── IN PLACE: same layout, and the document's leading charts map one-to-one
        // onto the live slots. Live cells rehydrate (chart survives); the document's
        // extra charts refresh the dormant pool. No cell:* / layout:changed events —
        // structurally, nothing happened.
        const targetDef = this.monoLayout ? this.def : (ensureLayout(st.layout) ?? this.def);
        const liveCount = this.def.cells.length;
        const inPlace =
            targetDef.id === this.def.id
            && st.charts.length >= liveCount
            && this.order.length >= liveCount
            && this.def.cells.every((_, i) => st.charts[i]!.id === this.order[i] && this.cellsById.has(this.order[i]!));
        if (inPlace) {
            if (st.favorites) {
                for (const cell of this.cellsById.values()) cell.chart.drawings.setFavorites(this.favs as never[]);
            }
            if (st.drawingTools) this.pushToolDefaults(null);
            if (st.indicatorPresets) this.pushIndicatorPresets(null);
            this.drawingLinks.clear(); // the document decides what is linked — rebuilt below
            this.drawingRemovalsOwed.clear();
            // Restored slots differ legitimately — with the style link on, an unguarded
            // rehydrate would smear each cell's restored config over its peers.
            // Each cell's drawings are the document's too: none is copied onto a peer.
            this.styleSyncBusy = true;
            this.drawingSyncBusy = true;
            try {
                for (const [i] of this.def.cells.entries()) {
                    const { id, ...cs } = st.charts[i]!;
                    const cell = this.cellsById.get(id);
                    if (!cell) continue;
                    cell.rehydrate(cs);
                    if (st.timeframeFavorites) void cell.refreshTimeframeChoices();
                    // The document's drawings are the ones of the market it names, in
                    // place as its switch starts: nothing to wait for, and no arrival to
                    // bring in line with the peers. A document that names no drawings
                    // leaves the chart to its host, like any other symbol switch.
                    if (cs.drawings != null) this.drawingsSettled.set(id, this.chartSymbolOf(cell));
                }
            } finally {
                this.styleSyncBusy = false;
                this.drawingSyncBusy = false;
            }
            this.relinkIdenticalDrawings();
            // AFTER the cells: each restored rendererConfig carries its own zone and the
            // cell mirror adopts it — the document's shell-level field must have the
            // last word when the two disagree (a host editing just `timezone`).
            if (st.timezone) this.setTimezone(st.timezone);
            this.pool.clear();
            for (const { id, ...cs } of st.charts.slice(liveCount)) this.pool.set(id, cs);
            this.order = st.charts.map((c) => c.id);
            this.clearMaximized(); // documents describe the full grid — restore before re-applying
            this.applyGrid(); // re-assert the restored track sizes on the unchanged grid
            this.refreshCellControls();
            const nextActive = st.activeCellId && this.cellsById.has(st.activeCellId) ? st.activeCellId : (this.order[0] ?? null);
            if (nextActive === this.activeId) this.projectActiveCell();
            else this.setActiveCell(nextActive);
            this.refreshRetention();
            // Document-level third-party state converges to the document (absent = none);
            // per-cell `ext` was handled by each cell's rehydrate above.
            this.extState = { ...(st.ext ?? {}) };
            this.restoreGlobalExt();
            this.markStateDirty();
            return;
        }

        if (st.timezone) {
            this.timezone = st.timezone;
            this.bottombar?.setTimezone(st.timezone);
        }
        // Full rebuild from the document — every current slot is replaced by the restored one.
        for (const [id, cell] of [...this.cellsById]) {
            cell.destroy();
            this.cellsById.delete(id);
            this.events.emit('cell:destroyed', { id });
        }
        this.pool.clear();
        this.drawingLinks.clear(); // the document decides what is linked — rebuilt after the cells
        this.drawingRemovalsOwed.clear();
        for (const { id, ...cs } of st.charts) this.pool.set(id, cs);
        this.order = st.charts.map((c) => c.id); // the document's arrangement IS the order
        const def = this.monoLayout ? null : ensureLayout(st.layout); // mono: grid stays pinned to '1'
        if (def) this.def = def;
        this.cellBackend = this.backendFor(this.def);
        this.clearMaximized(); // ditto — the rebuilt grid starts unmaximized
        this.applyGrid();
        this.buildCells();
        this.relinkIdenticalDrawings();
        this.syncCellPresentation();
        this.topbar.setLayout(this.def.id);
        const nextActive = st.activeCellId && this.cellsById.has(st.activeCellId) ? st.activeCellId : (this.order[0] ?? null);
        if (nextActive === this.activeId) this.projectActiveCell();
        else this.setActiveCell(nextActive);
        this.refreshRetention();
        this.events.emit('layout:changed', { layout: this.def.id });
        // Same convergence as the in-place branch; the rebuilt cells already ran their
        // own cell-scope restores (buildCells → restorePersistedExt).
        this.extState = { ...(st.ext ?? {}) };
        this.restoreGlobalExt();
        this.markStateDirty();
    }

    /** Run the registered global-scope `restore` handlers against the document-level
     *  `ext` bag — keys present in the document only; a failing handler is contained.
     *  Handlers whose restore touches chart content should be `scope: 'cell'` instead
     *  (those run inside the cell's history-mute). */
    private restoreGlobalExt(): void {
        for (const h of statePersistenceHandlers('global')) {
            if (!(h.key in this.extState)) continue;
            try {
                h.restore(this.extState[h.key], this.context());
            } catch (err) {
                console.warn(`[vela] state persistence "${h.key}" restore failed:`, err);
            }
        }
    }

    /**
     * Set the workspace-global display timezone — applied to EVERY cell. An IANA zone,
     * or `'exchange'` (the exchange rule): each cell then renders in its OWN market's
     * zone (Chicago for a CME future, New York for a US equity, UTC for crypto), and the
     * bottom bar follows the active cell's.
     */
    setTimezone(zone: string): void {
        this.timezone = zone;
        this.projectTimezone();
        for (const cell of this.cellsById.values()) cell.applyTimezone();
        this.markStateDirty();
    }

    /** Bottom bar ⇐ the stored choice + the ACTIVE cell's market zone (labels the exchange row). */
    private projectTimezone(): void {
        const active = this.activeId ? this.cellsById.get(this.activeId) : undefined;
        this.bottombar?.setTimezone(this.timezone, active?.exchangeTimezone);
    }

    /**
     * Swap the workspace theme at runtime — `'dark'`, `'light'`, or a full custom theme,
     * applied to the shared chrome (topbar, panels, drawing toolbar) and EVERY cell.
     * Also reached from any cell's chart settings → Canvas → Theme. The choice sticks:
     * cells rebuilt by later layout switches reconstruct with it.
     */
    setTheme(theme: NonNullable<VelaWorkspaceOptions['theme']>): void {
        if (this.destroyed) return;
        const t = resolveTheme(theme);
        this.opts.theme = theme;
        ensureUIHost(this.root, t); // token re-write re-skins all token-driven chrome in place
        this.outposts.sync();
        this.drawToolbar?.setTheme(t);
        if (this.attributionMark) applyAttributionMarkTheme(this.attributionMark, t.background);
        // Each cell's own `setTheme` no-ops once the theme already matches, so the
        // per-cell `theme:changed` echoes (see wireCell) terminate immediately.
        for (const cell of this.cellsById.values()) cell.chart.setTheme(t);
    }

    // ── layout ──────────────────────────────────────────────────
    get layout(): LayoutDefinition {
        return this.def;
    }

    /**
     * Switch the grid. Cells are diffed BY IDENTITY (`order` head of the next size):
     * surviving cells keep their live charts untouched; cells past the new size
     * dehydrate into the pool; (re)appearing positions hydrate their identity from
     * the pool (or its seed). Crossing the WebGL budget rebuilds every cell through
     * the pool so the backend stays uniform.
     */
    setLayout(layout: string | LayoutDefinition): void {
        if (this.destroyed) return;
        if (this.monoLayout) return; // single-chart mode — the grid is pinned to '1'
        this.clearMaximized(); // a maximized cell is presentation — a layout switch restores first
        const next = this.resolveLayout(layout);
        const nextBackend = this.backendFor(next);
        const rebuildAll = nextBackend !== this.cellBackend;
        // The ACTIVE chart always survives a shrink — it moves into the last kept
        // slot instead of pooling, so changing the grid never hides the chart the
        // user is working in.
        this.order = orderAfterLayout(this.order, next.cells.length, this.activeId);
        const keep = new Set(this.order.slice(0, next.cells.length));
        // Identities live BEFORE the switch — cells that survive or round-trip through
        // the pool carry their own (already converged) state; only genuinely NEW slots
        // need the style and drawings alignment below.
        const preexisting = new Set(this.cellsById.keys());
        for (const [id, cell] of [...this.cellsById]) {
            if (!keep.has(id) || rebuildAll) {
                this.poolSet(id, cell.dehydrate());
                cell.destroy();
                this.cellsById.delete(id);
                this.events.emit('cell:destroyed', { id });
            }
        }
        this.def = next;
        this.cellBackend = nextBackend;
        this.applyGrid();
        this.buildCells();
        this.alignNewCellStyles(preexisting);
        this.alignNewCellDrawings(preexisting);
        this.syncCellPresentation();
        this.refreshCellControls(); // the maximize gate follows the cell count
        this.topbar.setLayout(next.id);
        const nextActive = activeAfterLayout(this.activeId, this.order.slice(0, next.cells.length));
        if (nextActive === this.activeId) this.projectActiveCell(); // same slot, maybe a rebuilt cell
        else this.setActiveCell(nextActive);
        this.refreshRetention();
        this.events.emit('layout:changed', { layout: next.id });
        this.markStateDirty();
    }

    /** The identity of the cell maximized over the whole grid, or null. */
    get maximizedCell(): string | null {
        return this.maximizedId;
    }

    /**
     * Maximize one cell over the whole grid, or restore the layout with `null`. Pure
     * presentation: the other cells stay alive underneath — charts, subscriptions and
     * state untouched — so restoring is instant. The maximized cell becomes the active
     * one. Transient view state (also reachable from each cell's bottom-center view
     * cluster): switching layouts or applying a state document restores the grid.
     */
    maximizeCell(id: string | null): void {
        if (this.destroyed) return;
        if (id != null && (!this.cellsById.has(id) || this.def.cells.length <= 1)) return;
        if (id === this.maximizedId) return;
        this.maximizedId = id;
        if (id) this.setActiveCell(id);
        this.applyGrid(); // re-derives the slot geometry, then overlays the maximize presentation
        this.refreshCellControls();
        this.syncMobileMaximize();
        this.events.emit('cell:maximized', { id });
    }

    /** Whether the shell is in full screen (see {@link setFullscreen}). */
    get fullscreen(): boolean {
        return this.fullscreenOn;
    }

    /**
     * Enter or leave full screen: the charts take the whole shell. The topbar, the drawing
     * toolbar, the bottom bar and the sidebar hide, and the open side panel closes; leaving
     * brings all of it back as it was. The shell keeps the size of its container: a host
     * that shows its own interface around the shell hides it on `fullscreen:changed`.
     * Transient view state, never persisted. Desktop layout only: on the mobile layout the
     * one bar is how the chart is driven, so entering is ignored there, and a shell that
     * turns mobile leaves full screen.
     */
    setFullscreen(on: boolean): void {
        if (this.destroyed || on === this.fullscreenOn) return;
        if (on && this.layoutCtl.current === 'mobile') return;
        this.fullscreenOn = on;
        const doc = this.root.ownerDocument;
        if (on) {
            // Focus inside the shell may sit on a button about to hide with its bar, and keys
            // only reach the keymap from inside the shell. Focus elsewhere on the page stays.
            const focusInside = this.owns(doc.activeElement);
            this.root.dataset.fullscreen = '1';
            this.fullscreenPanel = this.dock.openId;
            if (this.fullscreenPanel) this.dock.toggle(this.fullscreenPanel, false);
            doc.defaultView?.addEventListener('keydown', this.onFullscreenEscape, true);
            if (focusInside) this.refocusActive();
        } else {
            delete this.root.dataset.fullscreen;
            doc.defaultView?.removeEventListener('keydown', this.onFullscreenEscape, true);
            this.toastHost.hideIf(this.t(TEXT.fullscreenHint));
            const panel = this.fullscreenPanel;
            this.fullscreenPanel = null;
            // A panel opened during full screen stays the open one.
            if (panel && this.dock.openId === null) this.dock.toggle(panel, true);
        }
        this.events.emit('fullscreen:changed', { on });
    }

    /** Whether `node` is part of this shell, in its root or in a bar mounted elsewhere. */
    private owns(node: Node | null): boolean {
        return node !== null && (this.root.contains(node) || this.outposts.contains(node));
    }

    /**
     * Mount a bar in `host`, an element or a selector anywhere on the page, or bring it back to
     * its place in the shell with `null`. The bar moves as it is: what a plugin added to it,
     * its state and its menus go along, and it can move again at any time. Its theme, language
     * and layout mode stay the shell's, so on the mobile layout a bar the mobile chrome replaces
     * is hidden there too. Does nothing for a bar this workspace was built without.
     */
    setBarHost(bar: WorkspaceBar, host: HTMLElement | string | null): void {
        if (this.destroyed) return;
        const el = { topbar: this.topbar.el, drawingToolbar: this.toolbarHost, bottombar: this.bottombar?.el ?? null }[bar];
        if (!el) return;
        if (host === null) {
            this.outposts.recall(bar);
            this.placeToolbar(); // the shell may have changed its layout meanwhile
            return;
        }
        const target = typeof host === 'string' ? this.root.ownerDocument.querySelector<HTMLElement>(host) : host;
        if (target) this.outposts.send(bar, el, target);
        else console.warn(`[vela] setBarHost: no element matches "${String(host)}", the ${bar} stays where it is`);
    }

    /** The key and the topbar button. Entering says how to leave: the button hides with its bar. */
    private toggleFullscreen(): void {
        const on = !this.fullscreenOn;
        this.setFullscreen(on);
        if (on && this.fullscreenOn) this.toastHost.show(this.t(TEXT.fullscreenHint), 'info');
    }

    /** Whether this Esc belongs to something other than full screen. */
    private escapeIsSpent(ev: KeyboardEvent): boolean {
        if (this.openDialogs > 0 || isEditableTarget(ev)) return true;
        // Focus inside a dialog or a menu the shell does not track (a plugin's own): the key is
        // its. One AROUND the shell is the page showing the charts in it, and takes nothing.
        const target = ev.target as Partial<Element> | null;
        const holder = typeof target?.closest === 'function' ? target.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]') : null;
        if (holder && holder !== this.root && this.owns(holder)) return true;
        // A surface destroyed while open never announced its close.
        for (const el of this.openSurfaces) if (!el.isConnected) this.openSurfaces.delete(el);
        if (this.openSurfaces.size > 0) return true;
        const cell = this.activeId ? this.cellsById.get(this.activeId) : undefined;
        if (!cell) return false;
        const drawings = cell.chart.drawings;
        const selected = (this.drawingSelections.get(cell) ?? 0) > 0;
        const tool = drawings.getTool();
        const mode = drawings.getMode();
        if (!selected && tool === null && mode === null) return false;
        // Done here rather than left to the chart, which hears the key only while it holds
        // the focus (a menu that closes leaves it on the page), and whose own Esc keeps a
        // tool armed: the toolbar that would disarm it is hidden. This press returns the
        // chart to rest, the next one leaves.
        if (selected) drawings.select(null);
        if (tool !== null) drawings.setTool(null);
        if (mode !== null) drawings.setMode(null);
        return true;
    }

    /** The mobile bar's maximize stop: one press isolates the ACTIVE chart over the
     *  grid; while something is already isolated — the chart, or a pane inside it
     *  (mobile's double-tap) — the press restores that instead. Every branch re-syncs
     *  the stop on its own (`maximizeCell` directly, `panes.maximize` via its
     *  synchronous `pane:changed`). */
    private toggleMobileMaximize(): void {
        const cell = this.activeId ? this.cellsById.get(this.activeId) : undefined;
        if (!cell) return;
        if (this.maximizedId) this.maximizeCell(null);
        else if (cell.chart.panes.list().some((p) => p.maximized)) cell.chart.panes.maximize(null);
        else this.maximizeCell(cell.id);
    }

    /** Keep the mobile bar's maximize stop truthful: lit (inverse chip, restore
     *  glyph) while the active chart covers the grid OR one of its panes is
     *  maximized — the state a double-tap toggles is otherwise invisible on mobile. */
    private syncMobileMaximize(): void {
        if (!this.mobileBar) return;
        const cell = this.activeId ? this.cellsById.get(this.activeId) : undefined;
        const paneMax = cell ? cell.chart.panes.list().some((p) => p.maximized) : false;
        this.mobileBar.setMaximizeActive(this.maximizedId != null || paneMax);
        // Same gate as the per-cell controls: a one-chart layout has nothing to isolate.
        this.mobileBar.setMaximizeVisible(this.def.cells.length > 1);
    }

    /**
     * Trade the SLOTS of two live cells — the grid arrangement changes, the cells
     * themselves (charts, indicators, drawings, the active flag) stay untouched.
     * What each cell's drag handle commits; also callable directly by hosts.
     */
    swapCells(a: string, b: string): void {
        if (this.destroyed || a === b) return;
        const i = this.order.indexOf(a);
        const j = this.order.indexOf(b);
        if (i < 0 || j < 0 || !this.cellsById.has(a) || !this.cellsById.has(b)) return;
        [this.order[i], this.order[j]] = [this.order[j]!, this.order[i]!];
        // Auto-flow layouts place row-major by CHILD order — re-append the hosts in
        // the new slot order (area layouts re-key their gridArea in applyGrid).
        for (const [k] of this.def.cells.entries()) {
            const host = this.cellsById.get(this.order[k] ?? '')?.host;
            if (host) this.gridEl.appendChild(host);
        }
        this.applyGrid();
        this.markStateDirty();
    }

    resize(): void {
        this.splitters.layout(); // each cell's renderer follows its own ResizeObserver
    }

    /** Whether the workspace is currently suspended via {@link suspend}. */
    get suspended(): boolean {
        return this.suspendedFlag;
    }

    /**
     * Suspend every live cell's chart (stops live sessions and shrinks canvas backing stores)
     * until {@link resume}. Safe to call repeatedly.
     */
    suspend(): this {
        if (this.suspendedFlag || this.destroyed) return this;
        this.suspendedFlag = true;
        for (const cell of this.cellsById.values()) cell.chart.suspend();
        return this;
    }

    /**
     * Resume the workspace: restarts live sessions, heals missed bars, and restores canvases
     * on visible cells while keeping cells hidden behind a maximized cell renderer-suspended.
     */
    resume(): this {
        if (!this.suspendedFlag || this.destroyed) return this;
        this.suspendedFlag = false;
        for (const [id, cell] of this.cellsById) {
            cell.chart.resume();
            if (this.hiddenByMaximize(id)) cell.chart.renderer.setSuspended(true);
        }
        return this;
    }

    /** Show a toast over the grid — the same surface the shell's own notices use
     *  (alerts, script errors) and the one contributions reach via `ctx.toast`. */
    toast(message: string, kind: 'info' | 'success' | 'error' = 'info', durationMs = 3000): void {
        if (this.destroyed) return;
        this.toastHost.show(message, kind, durationMs);
    }

    destroy(): void {
        if (this.destroyed) return;
        this.flushPendingState(); // the user's last edit, before anything is torn down
        this.destroyed = true;
        this.replay.destroy();
        if (this.persistKey !== null && typeof window !== 'undefined') window.removeEventListener('beforeunload', this.onUnload);
        this.resizeObserver?.disconnect();
        this.splitters.destroy();
        for (const [id, cell] of [...this.cellsById]) {
            // Dehydrate into the pool before tearing the cell down, exactly as a layout
            // rebuild does. Without it `getState()` after `destroy()` rebuilds `charts`
            // from the pool alone and reports the last APPLIED document rather than what
            // was on screen — so a host reading state during its own teardown gets a
            // stale document back and cannot tell that anything changed.
            //
            // Guarded like the attachment disposers below: `dehydrate()` reaches renderer
            // and drawing state, and a snapshot for the host's benefit must never be able
            // to abandon the teardown midway, leaking the remaining cells and their
            // listeners. A cell that cannot be snapshotted keeps whatever the pool holds.
            try {
                this.poolSet(id, cell.dehydrate());
            } catch (err) {
                console.warn(`[vela] could not snapshot cell "${id}" while destroying:`, err);
            }
            cell.destroy();
            this.cellsById.delete(id);
        }
        for (const dispose of this.attachmentDisposers.values()) {
            try {
                dispose();
            } catch {
                /* attachment cleanup must never block destroy */
            }
        }
        this.attachmentDisposers.clear();
        this.root.removeEventListener('keydown', this.onRootKeydown);
        this.root.removeEventListener(SURFACE_OPEN_EVENT, this.onSurface);
        this.root.removeEventListener(SURFACE_CLOSE_EVENT, this.onSurface);
        this.root.ownerDocument.defaultView?.removeEventListener('keydown', this.onFullscreenEscape, true);
        this.openSurfaces.clear();
        this.keymap.destroy();
        this.drawToolbar?.destroy();
        this.topbar.destroy();
        this.bottombar?.destroy();
        this.mobileBar?.destroy();
        this.drawingPill?.destroy();
        this.tfDrawer?.destroy();
        this.drawingsDrawer?.destroy();
        this.moreDrawer?.destroy();
        this.timezoneDrawer?.destroy();
        this.priceScaleDrawer?.destroy();
        this.layoutCtl.destroy();
        this.dock.destroy(); // contributed panels; the two built-ins are ours to drop
        this.sidebar?.destroy();
        this.objectTree.destroy();
        this.dataWindow.destroy();
        this.symbolPicker.destroy();
        this.comparePicker?.destroy();
        this.indicatorPicker?.destroy();
        this.tfQuick.destroy();
        this.shortcutsHelp?.destroy();
        this.toastHost.destroy();
        this.toaster.destroy();
        this.outposts.destroy();
        this.alertsMenu?.destroy();
        this.glider.stop();
        sharedBarStore.retain(new Set(), this); // release OUR declaration only — other shells on the page keep theirs
        this.root.remove();
        this.events.clear();
    }

    // ── the projection rule (trigger ① — full rebind on activation) ──
    /** Re-project the shared chrome from the ACTIVE cell. The chrome holds no state of
     *  its own — this is a pure read of the cell, safe to call redundantly. */
    private projectActiveCell(): void {
        const cell = this.activeId ? this.cellsById.get(this.activeId) : undefined;
        if (!cell) return;
        this.topbar.setSymbol(cell.symbol);
        this.topbar.setTimeframe(cell.timeframe);
        this.topbar.setUnavailableTimeframes(cell.unavailableTimeframes());
        this.topbar.setPriceStyle(cell.priceStyle, cell.unavailablePriceStyles());
        this.topbar.setIndicatorCount(cell.indicatorCount);
        this.topbar.renderActions(); // contributed `when()` gates may depend on the active cell
        this.mobileBar?.renderActions();
        this.mobileBar?.setSymbol(cell.symbol);
        this.mobileBar?.setTimeframe(cell.timeframe);
        this.syncMobileMaximize(); // the new active cell may hold a maximized pane
        this.drawingPill?.onChart(cell.chart); // the pill mirrors the ACTIVE cell's tool state
        const pushHistory = (): void => this.topbar.setHistoryState(cell.history.canUndo, cell.history.canRedo);
        this.historyUnsub?.();
        this.historyUnsub = cell.history.onChange(pushHistory);
        pushHistory();
        this.objectTree.setSymbol(cell.symbol);
        this.dock.onChart(cell.chart); // every docked panel follows the active cell
        this.bottombar?.setActiveRange(cell.activeRangeId);
        this.bottombar?.setSession({ session: cell.shownSession, enabled: cell.sessionAvailable, all: cell.sessionAllAvailable });
        this.projectTimezone(); // under the exchange rule the bar's zone is the active cell's
        this.indicatorPicker?.sync(); // the dialog may be open while the active cell changes
        this.glider.stop(); // a mid-glide switch must not steer the next cell's viewport
        // Shared drawing toolbar ⇄ the active cell: re-apply the GLOBAL tool + magnet + stay
        // to the cell taking focus, and reflect its (fresh) state on the bar.
        const d = cell.chart.drawings;
        if (d.getTool() !== this.globalTool) d.setTool(this.globalTool);
        if (d.getSnapMode() !== this.globalSnap) d.setSnapMode(this.globalSnap);
        if (d.getStayMode() !== this.globalStay) d.setStayMode(this.globalStay);
        if (this.drawToolbar) {
            this.drawToolbar.setActiveTool(this.globalTool);
            this.drawToolbar.setMagnetMode(this.globalSnap);
            this.drawToolbar.setStayMode(this.globalStay);
            const mode = d.getMode();
            this.drawToolbar.setMeasureActive(mode === 'measure');
            this.drawToolbar.setEraserActive(mode === 'eraser');
            this.drawToolbar.setFavorites(d.favorites());
        }
    }

    /** Put keyboard focus back on the active cell's chart surface (after a toolbar press
     *  stole it) so chart/drawing shortcuts keep working. */
    private refocusActive(): void {
        if (this.activeId) this.cellsById.get(this.activeId)?.chart.renderer.focus();
    }

    /** Take a document's drawing-tool prefs as the shared mirrors (cells pick them up as they
     *  are built, or from {@link pushToolDefaults} / the active-cell projection). */
    private adoptDrawingTools(tools: DrawingToolsState): void {
        if (tools.defaults) this.toolDefs = { ...tools.defaults };
        if (tools.templates) this.toolTemplates = { ...tools.templates };
        if (tools.magnet) this.globalSnap = tools.magnet;
        if (tools.stay !== undefined) this.globalStay = tools.stay;
    }

    /** Mirror the shared remembered settings onto every cell but `from` (the cell they came from).
     *  Receiving them is not an edit: the cells' `drawing:defaults` echoes are ignored. */
    private pushToolDefaults(from: ChartCell | null, cells: Iterable<ChartCell> = this.cellsById.values()): void {
        this.toolDefsBusy = true;
        try {
            for (const other of cells) {
                if (other === from) continue;
                other.chart.drawings.setToolDefaults(this.toolDefs);
                other.chart.drawings.setToolTemplates(this.toolTemplates);
            }
        } finally {
            this.toolDefsBusy = false;
        }
    }

    /** Mirror the shared indicator settings onto every cell but `from` (the cell they came from).
     *  Receiving them is not an edit: the cells' `indicator:presets` echoes are ignored. */
    private pushIndicatorPresets(from: ChartCell | null, cells: Iterable<ChartCell> = this.cellsById.values()): void {
        this.presetsBusy = true;
        try {
            for (const other of cells) if (other !== from) other.chart.indicatorPresets.set(this.indicatorPresets);
        } finally {
            this.presetsBusy = false;
        }
    }

    /** The drawing-tool prefs worth saving; null when every one is at its default. */
    private drawingToolsState(): DrawingToolsState | null {
        const out: DrawingToolsState = {};
        if (Object.keys(this.toolDefs).length > 0) out.defaults = { ...this.toolDefs };
        if (Object.keys(this.toolTemplates).length > 0) out.templates = { ...this.toolTemplates } as Record<string, unknown[]>;
        if (this.globalSnap !== 'off') out.magnet = this.globalSnap;
        if (this.globalStay) out.stay = true;
        return Object.keys(out).length > 0 ? out : null;
    }

    /** Debounced dirty mark: one `state:changed` (+ one storage write in persist mode)
     *  per burst of edits, flushed hard on unload/destroy. */
    private markStateDirty(): void {
        if (this.destroyed || !this.booted) return;
        if (this.stateTimer != null) clearTimeout(this.stateTimer);
        this.stateTimer = setTimeout(() => {
            this.stateTimer = null;
            this.events.emit('state:changed', undefined);
            this.persistNow();
        }, 500);
    }

    /**
     * Push a pending debounced change out NOW, for a teardown or a page unload — the
     * two moments the 500ms timer would otherwise never reach.
     *
     * Dropping it was a silent data loss: the timer carries BOTH halves of the dirty
     * signal — the `state:changed` event and the storage write — so a host that saves
     * from that event (a server-backed host, where `persistNow` is a no-op for want of
     * a `persistKey`) simply never heard about the user's last edit.
     *
     * Idempotent and re-entrancy safe, which the ordering here buys:
     *  - a no-op unless a timer is actually pending, so a teardown with nothing
     *    outstanding stays silent and never invents an edit;
     *  - the timer is cleared FIRST, so nothing survives this call and a second call
     *    does nothing — `destroy()` after an unload flush adds no second write;
     *  - the state is snapshotted BEFORE the handlers run, and that snapshot is what
     *    gets persisted, so storage and the host are told the same thing even if a
     *    handler mutates state while it runs;
     *  - `emitting` is held across the emit, so a handler calling back in (a host that
     *    tears down on save is the obvious one) cannot re-enter this and recurse.
     */
    private flushPendingState(): void {
        if (this.stateTimer == null || this.emitting) return;
        clearTimeout(this.stateTimer);
        this.stateTimer = null;
        const snapshot = this.persistKey !== null ? encodeState(this.getState()) : null;
        this.emitting = true;
        try {
            this.events.emit('state:changed', undefined);
        } finally {
            this.emitting = false;
        }
        if (snapshot !== null && this.persistKey !== null) {
            try {
                void this.storage.set(this.persistKey, snapshot);
            } catch {
                /* best-effort — a failing adapter must never break the workspace */
            }
        }
    }

    /** Write the current state through the storage adapter now (fire-and-forget). */
    private persistNow(): void {
        if (this.persistKey === null || this.destroyed || !this.booted) return;
        try {
            void this.storage.set(this.persistKey, encodeState(this.getState()));
        } catch {
            /* best-effort — a failing adapter must never break the workspace */
        }
    }

    // ── internals ───────────────────────────────────────────────
    private resolveLayout(layout: string | LayoutDefinition): LayoutDefinition {
        if (typeof layout !== 'string') return layout;
        // Registered ids first, then the picker's self-describing dynamic ids
        // (`g3x2`) — those synthesize without touching the registry.
        const def = ensureLayout(layout);
        if (!def) throw new Error(`[vela] unknown workspace layout "${layout}" — register it with registerLayout().`);
        return def;
    }

    private backendFor(def: LayoutDefinition): NativeBackend {
        // An explicit backend is the host's word — the WebGL budget policy only decides 'auto'.
        const explicit = this.opts.nativeBackend;
        if (explicit && explicit !== 'auto') return explicit;
        return def.cells.length > (this.opts.maxWebglCells ?? 8) ? 'canvas2d' : 'auto';
    }

    private currentTracks(): { cols: number[]; rows: number[] } {
        const sizes = this.trackSizes.get(this.def.id);
        return {
            cols: sizes?.cols?.length === this.def.cols.length ? [...sizes.cols] : [...this.def.cols],
            rows: sizes?.rows?.length === this.def.rows.length ? [...sizes.rows] : [...this.def.rows],
        };
    }

    private applyTracks(axis: 'cols' | 'rows', weights: number[]): void {
        const sizes = this.trackSizes.get(this.def.id) ?? {};
        sizes[axis] = weights;
        this.trackSizes.set(this.def.id, sizes);
        this.applyGrid();
        this.markStateDirty();
    }

    /** Apply the grid template (+ per-cell areas) and reposition the splitter strips.
     *  Geometry is keyed by SLOT (`perCell[slot.id]`); the cell living there is
     *  `order[i]` — the identity/position decoupling in one line. */
    private applyGrid(): void {
        const { container, perCell } = gridStyles(this.def, this.trackSizes.get(this.def.id));
        // The active-cell ring only exists on multi-cell grids (see the stylesheet).
        if (this.def.cells.length > 1) this.gridEl.dataset.multi = '1';
        else delete this.gridEl.dataset.multi;
        this.gridEl.style.gridTemplateColumns = container.gridTemplateColumns ?? '';
        this.gridEl.style.gridTemplateRows = container.gridTemplateRows ?? '';
        this.gridEl.style.gridTemplateAreas = container.gridTemplateAreas ?? '';
        for (const [i, slot] of this.def.cells.entries()) {
            const host = this.cellsById.get(this.order[i] ?? '')?.host;
            if (host) host.style.gridArea = perCell[slot.id]?.gridArea ?? '';
        }
        this.applyMaximizePresentation();
        this.mountAttributionMark(); // the bottom-left host may have changed (layout/maximize)
        this.splitters.layout();
    }

    /** Overlay the maximize presentation on the freshly applied grid: the maximized cell
     *  spans the full track grid and its siblings leave the layout (`display: none`) with
     *  their renderers suspended (canvases shrunk and scheduler paused to reclaim memory).
     *  Restoring un-suspends them and repaints synchronously. They must not span the grid
     *  beneath the maximized cell: every one of them would resize its canvases to the full
     *  grid, multiplying the canvas memory by the cell count. Out of the layout, they also
     *  leave no implicit rows behind to steal height from the maximized cell.
     *  The splitter strips and the active ring hide via the `data-maximized` rules. */
    private applyMaximizePresentation(): void {
        const maxId = this.maximizedId;
        if (maxId) this.gridEl.dataset.maximized = '1';
        else delete this.gridEl.dataset.maximized;
        for (const [id, cell] of this.cellsById) {
            const style = cell.host.style;
            const hidden = this.hiddenByMaximize(id);
            // applyGrid just re-derived each slot's own gridArea — only override while maximized.
            if (maxId === id) style.gridArea = '1 / 1 / -1 / -1';
            style.zIndex = maxId === id ? '5' : '';
            style.display = hidden ? 'none' : '';
            if (!this.suspendedFlag) cell.chart.renderer.setSuspended(hidden);
        }
    }

    /** Whether a maximize has taken this cell out of the layout. */
    private hiddenByMaximize(id: string): boolean {
        return this.maximizedId != null && id !== this.maximizedId;
    }

    /** Rebuild every cell's view cluster (the maximize gate or state changed). */
    private refreshCellControls(): void {
        for (const cell of this.cellsById.values()) cell.refreshControls();
    }

    /** Drop the transient maximize on a structural change (layout switch, state
     *  document) — WITH the event, so hosts tracking `cell:maximized` never drift
     *  from `maximizedCell`. The caller's own grid re-apply paints the restore. */
    private clearMaximized(): void {
        if (this.maximizedId == null) return;
        this.maximizedId = null;
        this.events.emit('cell:maximized', { id: null });
    }

    /** The live cell under a viewport point, excluding `excludeId` and any host a
     *  maximize has hidden — the drag handle's hit-test. */
    private cellAtPoint(x: number, y: number, excludeId: string): string | null {
        for (const [id, cell] of this.cellsById) {
            if (id === excludeId || this.hiddenByMaximize(id)) continue;
            const r = cell.host.getBoundingClientRect();
            if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return id;
        }
        return null;
    }

    /** Mark one cell as the live drop target of a grip drag (null clears all) —
     *  the `data-drop-target` stylesheet rule paints the dashed preview ring. */
    private setDropTarget(id: string | null): void {
        for (const [cid, cell] of this.cellsById) {
            if (cid === id) cell.host.dataset.dropTarget = '1';
            else delete cell.host.dataset.dropTarget;
        }
    }

    /** The cell whose bottom-left corner the grid's attribution mark floats in — the
     *  maximized cell while one covers the grid, else the bottom-left slot's cell. */
    private bottomLeftCell(): ChartCell | undefined {
        if (this.maximizedId) return this.cellsById.get(this.maximizedId);
        const grid = occupancyGrid(this.def);
        const slot = grid[grid.length - 1]?.[0];
        const idx = this.def.cells.findIndex((c) => (c.area ?? c.id) === slot);
        return this.cellsById.get(this.order[idx >= 0 ? idx : 0] ?? '');
    }

    /** Keep the shared attribution mark inside the BOTTOM-LEFT visible cell: its
     *  offsets ride that cell's renderer-published `--vela-bottom-gutter` /
     *  `--vela-toolbar-gutter`, so collapsed pane strips push the mark up without any
     *  bookkeeping here. Re-run after anything that changes which host that is
     *  (layout switch, maximize, cell rebuild); a destroyed host drops the mark from
     *  the DOM, and this re-mount brings it back. */
    private mountAttributionMark(): void {
        const mark = this.attributionMark;
        if (!mark) return;
        const host = this.bottomLeftCell()?.host ?? this.gridEl;
        if (mark.parentElement !== host) host.appendChild(mark);
    }

    /** Create the cells the current layout wants but don't exist yet (pool-first).
     *  A slot's CELL IDENTITY is `order[i]` (declaration order — never the slot's own
     *  positional id); slots past the declared list mint an auto identity once. */
    private buildCells(): void {
        const theme = resolveTheme(this.opts.theme);
        const { perCell } = gridStyles(this.def, this.trackSizes.get(this.def.id));
        for (const [i, slot] of this.def.cells.entries()) {
            let id = this.order[i];
            if (!id) {
                id = nextAutoCellId(new Set([...this.order, ...this.pool.keys(), ...this.cellsById.keys()]));
                this.order[i] = id;
            }
            if (this.cellsById.has(id)) continue;
            const pooled = this.pool.get(id);
            const seed: CellBoot = pooled ?? { ...seedDefaults(this.opts), ...(this.opts.cells?.[id] ?? {}) };
            this.pool.delete(id); // the slot is live again — its pooled state is consumed
            const cell = new ChartCell(id, this.gridEl, seed, {
                feed: this.feed,
                engines: this.opts.engines ?? {},
                chartDefaults: cellChartDefaults(this.opts),
                localization: () => this.localeState.options,
                theme,
                live: this.opts.live ?? false,
                volume: this.opts.volume ?? true,
                statusline: this.opts.statusline !== false,
                watermark: this.opts.watermark !== false,
                nativeBackend: this.cellBackend,
                dialogHost: this.root,
                symbolPicker: (current, onPick) => this.symbolPicker.open(current.replace(/^[^:]*:/, ''), { onSelect: onPick }),
                timezone: () => this.timezone,
                setTimezone: (zone) => this.setTimezone(zone),
                context: () => this.context(),
                activate: (id) => this.setActiveCell(id),
                multiCell: () => !this.monoLayout && this.def.cells.length > 1,
                isMaximized: (id) => this.maximizedId === id,
                toggleMaximize: (id) => this.maximizeCell(this.maximizedId === id ? null : id),
                cellDragTarget: (id, x, y) => this.cellAtPoint(x, y, id),
                previewDropTarget: (target) => this.setDropTarget(target),
                dropCell: (id, target) => this.swapCells(id, target),
                onMarketChanged: (id) => this.onCellMarketChanged(id),
                onPriceStyleChanged: (id) => this.onCellPriceStyleChanged(id),
                onPriceStyleShown: (id) => this.projectCellPriceStyle(id),
                timeframes: () => [...new Set([...this.resolvedTimeframes(), ...this.tfFavs])],
                onTimeframesShown: (id) => this.projectCellTimeframes(id),
                onIndicatorsChanged: (id) => this.onCellIndicatorsChanged(id),
                onStatusPrefsChanged: (id) => this.propagateStylePrefs(id),
                onStateDirty: () => this.markStateDirty(),
                manifestSettled: () => this.manifestSettled,
                toast: (message, kind, durationMs) => this.toastHost.show(message, kind, durationMs),
            });
            cell.host.style.gridArea = perCell[slot.id]?.gridArea ?? '';
            this.cellsById.set(id, cell);
            // A REBUILT active cell (backend flip, pool round-trip) gets a fresh host —
            // re-assert the highlight attribute setActiveCell put on the old one.
            if (id === this.activeId) cell.host.dataset.active = '1';
            this.wireCell(cell);
            // A fresh renderer starts desktop — push the live mode so touch gestures,
            // fullscreen dialogs and the scroll-button sizing apply from the first frame.
            cell.chart.renderer.setLayoutMode(this.layoutCtl.current);
            // The bottom-bar clock is authoritative: the cell's countdown chip ticks on the
            // same pulse, never on a renderer-private timer that could read another second.
            cell.chart.renderer.setWallClock(this.clock);
            cell.setControlsSuspended(this.layoutCtl.current === 'mobile');
            // The shared star set is a workspace pref — every newborn cell inherits it
            // silently (equal-set idempotence keeps the favorites event from echoing).
            if (this.favs.length > 0) cell.chart.drawings.setFavorites(this.favs as never[]);
            // Same for the tools' remembered settings: a new chart's first trend line looks
            // like the last one drawn anywhere in the workspace.
            if (Object.keys(this.toolDefs).length > 0 || Object.keys(this.toolTemplates).length > 0) this.pushToolDefaults(null, [cell]);
            if (Object.keys(this.indicatorPresets).length > 0) this.pushIndicatorPresets(null, [cell]);
            // The indicator ledger: a restored cell re-adds ITS recorded set (held until
            // the manifest resolves); a fresh cell seeds the manifest's enabled entries.
            cell.setManifest(this.manifest, pooled?.indicators == null);
            // Third-party state last — the cell is wired and its core state is in
            // place, so a handler's restore (e.g. re-adding external indicators) lands
            // on a cell the workspace fully knows. Runs muted (no undo entries).
            cell.restorePersistedExt();
            if (this.suspendedFlag) cell.chart.suspend();
            this.events.emit('cell:created', { id });
        }
        // DOM order = slot order (auto-flow layouts place row-major by child order).
        for (const [i] of this.def.cells.entries()) {
            const host = this.cellsById.get(this.order[i] ?? '')?.host;
            if (host) this.gridEl.appendChild(host);
        }
        this.mountAttributionMark(); // fresh hosts exist now — (re)claim the bottom-left one
    }

    /** Per-cell chart subscriptions (trigger ② — the chart instance is stable for the
     *  cell's whole life, so these live and die with the cell). */
    private wireCell(cell: ChartCell): void {
        const chart = cell.chart;
        chart.on('indicator:error', ({ error }) => this.toastHost.show(`[${cell.id}] ${error.message}`, 'error', 5000));
        // Script runs relay up with the cell they came from, so ONE subscription on the
        // workspace covers a grid whose cells come and go. Each cell runs its own engine
        // session, so the `cell` field is what tells two identical scripts apart.
        chart.on('script:run', (run) => this.events.emit('script:run', { ...run, cell: cell.id }));
        chart.on('priceStyle:change', ({ from, to }) => this.events.emit('cell:priceStyle', { id: cell.id, from, to }));
        chart.on('alert', (alert) => {
            // Provenance the way a user reads it — symbol, timeframe, and the indicator
            // that fired — captured at fire time (the cell may switch markets later).
            // Written in the language of the moment it fired, like the toast it raises.
            const source = [parseSymbol(cell.symbol).ticker || cell.symbol, timeframeLabel(cell.timeframe, this.localeState), alert.indicator]
                .filter(Boolean)
                .join(' ');
            this.alerts.unshift({ cellId: cell.id, source, title: alert.title ?? this.t(TEXT.alert), message: alert.message, time: alert.time });
            if (this.alerts.length > this.alertCap) this.alerts.pop();
            toast(alert.title ?? this.t(TEXT.alert), { description: this.t(TEXT.alertToastDescription, { source, message: alert.message }), icon: 'bell' });
            this.topbar.setAlertCount(this.alerts.length);
        });
        // Favorites are a WORKSPACE preference: one shared toolbar, one star set — a star
        // toggled in any cell re-applies to every other cell (and the shared bar), and
        // the mirror is what `getState()` persists.
        chart.on('drawing:favorites', ({ favorites }) => {
            // A chart reports the stars of the tools it knows. One whose tool is not
            // registered yet (a plugin that loads after the saved state) stays in the set
            // the workspace saves and hands the other cells, so it is starred everywhere
            // once the tool exists, and a save made meanwhile does not drop it.
            const waiting = this.favs.filter((type) => !favorites.includes(type) && getDrawingType(type) == null);
            const all = waiting.length > 0 ? [...favorites, ...waiting] : favorites;
            this.favs = all;
            for (const other of this.cellsById.values()) {
                if (other !== cell) other.chart.drawings.setFavorites(all as never[]);
            }
            this.drawToolbar?.setFavorites(favorites as never[]);
            this.markStateDirty();
        });
        // The tools' remembered settings are a WORKSPACE preference too: styling a drawing in
        // any cell becomes the default for that tool on every cell, and `getState()` keeps it.
        chart.on('drawing:defaults', () => {
            if (this.toolDefsBusy) return;
            this.toolDefs = chart.drawings.toolDefaults() as Record<string, unknown>;
            this.pushToolDefaults(cell);
            this.markStateDirty();
        });
        chart.on('drawing:templates', () => {
            if (this.toolDefsBusy) return;
            this.toolTemplates = chart.drawings.toolTemplates() as Record<string, unknown>;
            this.pushToolDefaults(cell);
            this.markStateDirty();
        });
        // Saved indicator settings are a WORKSPACE preference too: a template saved, or a
        // default set, in any cell is there on every cell, and `getState()` keeps it.
        chart.on('indicator:presets', () => {
            if (this.presetsBusy) return;
            this.indicatorPresets = chart.indicatorPresets.get();
            this.pushIndicatorPresets(cell);
            this.markStateDirty();
        });
        // Crosshair sync: mirror THIS cell's pointer time onto its same-group followers
        // as ghost markers. Leave already emits `time: null` — the clear rides along.
        // The horizontal level travels only when the cursor is on the PRICE pane — a
        // study pane's `price` is that pane's indicator value, not a chart price.
        chart.renderer.onCrosshairMove((e) => this.propagateCrosshair(cell.id, e.time, e.paneKind === 'price' ? e.price : null));
        // Drawing edits are cell state (the per-slot drawings document) — persistable.
        // When the drawings link is on, a CREATED drawing copies onto the same-group
        // cells and the set stays LINKED: edits and removals of any member follow
        // (the guard stops the propagated mutations from fanning out again).
        chart.on('drawing:created', ({ id }) => {
            // A drawing made on a chart whose saved document is not back yet starts that
            // document's ids over. What the link knows of the chart on this market (its
            // linked copies, the removals owed to them) is of ids that now name other
            // drawings: none of them must be taken for a copy.
            const market = this.drawingMarketOf(cell);
            if (!this.drawingsSettledOn(cell)) this.forgetDrawingLinks(market, cell.id);
            this.noteDrawing(cell, id);
            this.propagateDrawing(cell.id, id);
            this.markStateDirty();
        });
        // Placement progress mirrors LIVE as ghosts on the same-group cells; the end of
        // the placement carries `null`, which clears them (the created copy takes over).
        chart.on('drawing:draft', ({ doc }) => this.propagateDraft(cell.id, doc));
        // A drag of linked drawings moves their copies LIVE too; the release's edit then
        // lands on the copies, and the closing `null` puts back the ones a cancel left.
        chart.on('drawing:dragging', ({ docs }) => this.propagateDrag(cell.id, docs));
        chart.on('drawing:edited', ({ id }) => {
            this.noteDrawing(cell, id);
            this.propagateDrawingEdit(cell.id, id);
            this.markStateDirty();
        });
        chart.on('drawing:removed', ({ id }) => {
            this.propagateDrawingRemoval(cell.id, id);
            this.drawingsBefore.get(cell)?.contents.delete(id);
            this.markStateDirty();
        });
        // An undo, a redo and a document put in place change the cell's drawings without any
        // of the three above: unreported, the saved state keeps the drawings as they were.
        this.drawingsBefore.set(cell, { contents: this.drawingContentsOf(cell), removed: new Map() });
        chart.on('drawing:history', () => {
            this.propagateDrawingHistory(cell);
            this.markStateDirty();
        });
        chart.on('drawing:replaced', ({ cause }) => {
            this.propagateDrawingReload(cell, cause);
            this.markStateDirty();
        });
        // Groups ride the drawings document: a new grouping is a new saved state.
        chart.on('drawing:groups', () => this.markStateDirty());
        // A chart that lands on another symbol joins the charts already on it, and is out
        // of the link from the start of the switch until then.
        this.drawingsSettled.set(cell.id, this.chartSymbolOf(cell));
        chart.on('load:start', () => {
            if (this.chartSymbolOf(cell) !== this.drawingsSettled.get(cell.id)) this.drawingsSettled.delete(cell.id);
        });
        chart.on('market:changed', () => this.onCellMarketLanded(cell));
        // Tool/magnet/mode reflection (trigger ②): the ACTIVE cell's drawing state drives
        // the shared bar and the global mirrors — whatever the source (bar press, keymap,
        // API, a one-shot tool disarming itself after placement).
        // A drawing tool was registered, replaced or removed: the shared bar lists the tools
        // of the registry, like each chart's own bar does.
        chart.on('drawing:types', () => {
            if (cell.id !== this.activeId) return; // once per change, not once per cell
            this.toolbarDef = buildToolbar(this.opts.drawings, this.localeState).definition;
            this.projectDrawToolbar(true);
            this.drawToolbar?.setShortcuts(toolShortcutHints(this.keymap, this.localeState));
        });
        chart.on('drawing:tool', ({ type }) => {
            if (cell.id !== this.activeId) return;
            this.globalTool = type;
            this.drawToolbar?.setActiveTool(type);
        });
        chart.on('drawing:snap', ({ mode }) => {
            if (cell.id !== this.activeId) return;
            const changed = mode !== this.globalSnap;
            this.globalSnap = mode;
            this.drawToolbar?.setMagnetMode(mode);
            if (changed) this.markStateDirty();
        });
        chart.on('drawing:stay', ({ on }) => {
            if (cell.id !== this.activeId) return;
            const changed = on !== this.globalStay;
            this.globalStay = on;
            this.drawToolbar?.setStayMode(on);
            if (changed) this.markStateDirty();
        });
        chart.on('drawing:mode', ({ mode }) => {
            if (cell.id !== this.activeId) return;
            this.drawToolbar?.setMeasureActive(mode === 'measure');
            this.drawToolbar?.setEraserActive(mode === 'eraser');
        });
        chart.on('drawing:selected', ({ ids }) => this.drawingSelections.set(cell, ids.length));
        // Viewport sync: every applied pan/zoom/fit propagates to the same-group cells.
        chart.on('viewport:changed', (range) => this.propagateViewport(cell.id, range));
        // An axis or settings edit can be the only change to the saved chart.
        chart.renderer.onConfigChanged(() => {
            this.propagateStylePrefs(cell.id);
            this.markStateDirty();
        });
        // A theme picked in ONE cell (its settings dialog's Canvas → Theme) re-skins the
        // WHOLE workspace — shared chrome plus every other cell.
        chart.on('theme:changed', (t) => this.setTheme(t));
        // Pane collapse/maximize in the ACTIVE cell (double-tap on mobile, API) —
        // keep the mobile bar's maximize stop truthful.
        chart.on('pane:changed', () => {
            if (cell.id === this.activeId) this.syncMobileMaximize();
        });
        // Mobile: long-press an axis strip → timezone / price-scale sheet (desktop keeps
        // the right-click menu). The press's own pointerdown already activated the cell.
        chart.renderer.onAxisLongPress((e) => {
            if (this.layoutCtl.current !== 'mobile') return;
            if (e.axis === 'time') this.openTimezoneDrawer();
            else this.openPriceScaleDrawer(e.y);
        });
    }

    // ── sync links ──────────────────────────────────────────────
    private applySyncSetting(kind: SyncKind, setting: SyncSetting | undefined, align = false): void {
        if (setting == null || setting === false) delete this.syncOpts[kind];
        else this.syncOpts[kind] = setting;
        if (kind === 'drawings') {
            // Placement ghosts are stale under the new setting. Link pairs stay —
            // turning off freezes propagation; turning on resumes edit/delete for
            // drawings paired earlier and links identical copies the way a reload
            // does (never copies unpaired ones onto peers).
            for (const cell of this.cellsById.values()) cell.chart.drawings.setExternalGhost(null).setExternalDrag(null);
            // A removal made while the link is off reaches no peer, on screen or away.
            if (!this.syncOpts.drawings) this.drawingRemovalsOwed.clear();
            this.relinkIdenticalDrawings();
            // The toggle lives on the shared drawing toolbar; keep it truthful.
            this.drawToolbar?.setDrawingsSyncMode(!!setting);
            this.markStateDirty();
            return;
        }
        if (kind === 'crosshair') {
            // Any setting change invalidates current ghosts — they rebuild on the next
            // pointer move under the NEW grouping (and vanish entirely when disabled).
            for (const cell of this.cellsById.values()) cell.chart.renderer.setExternalCrosshair(null);
            // A renderer without the seam silently never shows ghosts — warn only when
            // enabling while NO cell can display one (e.g. minimal custom renderers).
            if (setting && ![...this.cellsById.values()].some((c) => c.chart.renderer.supportsExternalCrosshair)) {
                console.warn('[vela] crosshair sync: no cell renderer supports an external crosshair — nothing will show.');
            }
            // Refresh the layout dropdown's switch state (absent during constructor boot).
            if (this.topbar && this.def) this.topbar.setLayout(this.def.id);
            this.markStateDirty();
            return; // no market/viewport alignment applies to a pointer link
        }
        // Symbol/interval switches live in the layout dropdown too — keep an open
        // panel truthful when the setting flips through the API.
        if (this.topbar && this.def) this.topbar.setLayout(this.def.id);
        this.markStateDirty();
        if (align && setting && this.activeId) {
            if (kind === 'viewport') {
                const range = this.cellsById.get(this.activeId)?.chart.getVisibleRange();
                if (range) this.propagateViewport(this.activeId, range);
            } else if (kind === 'style') {
                this.propagateStylePrefs(this.activeId);
            } else {
                this.propagateMarket(this.activeId);
            }
        }
    }

    /**
     * Align cells minted by a layout change to their style group: with the link on, a
     * NEW cell (fresh slot or one returning from the pool, which missed edits while
     * dormant) inherits the presentation of a pre-existing group peer — the active
     * cell when it is one — instead of sitting on its own state beside a styled
     * group. Propagation runs FROM the peer, so a newborn's defaults never overwrite
     * the group, and the equality short-circuits keep converged peers untouched.
     */
    private alignNewCellStyles(preexisting: ReadonlySet<string>): void {
        const setting = this.syncOpts.style;
        if (!setting) return;
        const ids = [...this.cellsById.keys()];
        const propagated = new Set<string>();
        for (const id of ids) {
            if (preexisting.has(id)) continue;
            const peers = syncTargets(id, setting, ids).filter((p) => preexisting.has(p));
            if (peers.length === 0) continue; // an unlinked or all-new group has no source to inherit
            const source = this.activeId && peers.includes(this.activeId) ? this.activeId : peers[0]!;
            if (propagated.has(source)) continue; // one propagation already covered this group
            propagated.add(source);
            this.propagateStylePrefs(source);
        }
    }

    /**
     * Bring cells minted by a layout change into their drawings group: with the link
     * on, a NEW cell (fresh slot, or one returning from the pool that missed edits
     * while dormant) receives the drawings of a pre-existing group peer — the active
     * cell when it is one. A drawing the arriving cell already holds a linked copy of
     * is refreshed in place; any other is copied and linked like a freshly synced
     * drawing, so later edits and removals follow both ways. The arrival is the cell's
     * starting state, not an edit: it stays out of the cell's undo timeline, and the
     * busy guard keeps the copies' own events from fanning back out.
     */
    private alignNewCellDrawings(preexisting: ReadonlySet<string>): void {
        const setting = this.syncOpts.drawings;
        if (!setting) return;
        for (const id of [...this.cellsById.keys()]) {
            if (preexisting.has(id)) continue;
            // Only a peer on the arriving chart's market has drawings that belong on it.
            this.alignCellDrawings(
                id,
                this.drawingSyncTargets(id, setting).filter((p) => preexisting.has(p)),
            );
        }
    }

    /**
     * A chart finished a switch to another symbol. Where a chart's drawings belong to its
     * symbol (`clearOnSymbolChange`), the switch swapped the document it holds, and that
     * document missed whatever the link did while the chart showed something else: with
     * the link on, it is brought in line with the charts already on the market
     * ({@link alignCellDrawings}). A chart that carries its drawings from one symbol to
     * the next holds no document of the market to bring in line, and is left as it is.
     *
     * Runs once the event's listeners are done: a host that keeps drawings per symbol
     * puts the symbol's saved document back from one of them, and what the chart is
     * brought in line with must be that document, not the empty chart before it. The
     * chart joins the link at that point, not before ({@link drawingsSettled}). A
     * timeframe or session change, and the switch a restored document makes, land on the
     * symbol the chart's drawings are already settled on and bring nothing in line.
     */
    private onCellMarketLanded(cell: ChartCell): void {
        if (this.destroyed || this.cellsById.get(cell.id) !== cell) return;
        const symbol = this.chartSymbolOf(cell);
        if (this.drawingsSettled.get(cell.id) === symbol) return;
        if (!cell.chart.drawings.getClearOnSymbolChange()) {
            this.drawingsSettled.set(cell.id, symbol);
            return;
        }
        queueMicrotask(() => {
            if (this.destroyed || this.cellsById.get(cell.id) !== cell) return;
            if (this.chartSymbolOf(cell) !== symbol) return; // already on its way elsewhere
            this.drawingsSettled.set(cell.id, symbol);
            const setting = this.syncOpts.drawings;
            if (!setting) return;
            this.alignCellDrawings(cell.id, this.drawingSyncTargets(cell.id, setting));
        });
    }

    /**
     * Whether a cell's drawings are the ones of the symbol its chart is on. Always, for a
     * chart that carries its drawings across symbols. A chart whose drawings belong to the
     * symbol is empty from the start of a switch until the switch has landed and its host
     * has put the symbol's saved document back: the link leaves it alone meanwhile, and
     * {@link onCellMarketLanded} brings it in line with what it missed. A copy sent to it
     * sooner would land on the empty chart, where the host takes it for the symbol's
     * whole document and its ids for those of the saved one.
     */
    private drawingsSettledOn(cell: ChartCell): boolean {
        try {
            if (!cell.chart.drawings.getClearOnSymbolChange()) return true;
        } catch {
            return false; // destroyed
        }
        return this.drawingsSettled.get(cell.id) === this.chartSymbolOf(cell);
    }

    /** The symbol a cell's chart is on, as written: it changes as a switch starts. */
    private chartSymbolOf(cell: ChartCell): string {
        try {
            return cell.chart.market.symbol ?? cell.symbol;
        } catch {
            return cell.symbol; // a destroyed cell names the symbol it last showed
        }
    }

    /**
     * Bring one chart's drawings in line with its link on the market it shows. A linked
     * copy whose set lost a member while this chart was away goes ({@link
     * drawingRemovalsOwed}). Then, from a peer among `peers` (the active cell when it is
     * one): a drawing this chart already holds a linked copy of is refreshed in place, an
     * identical unlinked one is adopted, any other is copied and linked. The arrival is
     * the chart's starting state, not an edit: it stays out of the undo timeline, and the
     * busy guard keeps the changes' own events from fanning back out.
     */
    private alignCellDrawings(id: string, peers: readonly string[]): void {
        const cell = this.cellsById.get(id);
        if (!cell?.chart.drawings.supported) return;
        const market = this.drawingMarketOf(cell);
        const drawings = cell.chart.drawings;
        const owed = drawings.all().filter((d) => this.drawingRemovalsOwed.has(this.drawingLinkKey(market, id, d.id)));
        this.forgetDrawingRemovalsOwed(market, id); // a copy the document did not bring back is gone already
        const sourceId = peers.length === 0 ? null : this.activeId && peers.includes(this.activeId) ? this.activeId : peers[0]!;
        const source = sourceId == null ? undefined : this.cellsById.get(sourceId);
        if (owed.length === 0 && (sourceId == null || !source)) return; // nothing owed, and no peer to inherit from
        this.drawingSyncBusy = true;
        try {
            cell.history.silently(() => {
                for (const d of owed) drawings.remove(d.id);
                if (sourceId == null || !source) return;
                const own = drawings.all();
                const held = new Set(own.map((d) => d.id));
                // Unlinked drawings this chart already holds, by content: a chart back
                // from a document saved in an earlier session carries identical copies
                // that only lost their link — adopt those instead of duplicating them.
                const unlinked = new Map<string, string[]>();
                for (const d of own) {
                    if (this.drawingLinks.has(this.drawingLinkKey(market, id, d.id))) continue;
                    const content = drawingLinkContent(d);
                    const queue = unlinked.get(content);
                    if (queue) queue.push(d.id);
                    else unlinked.set(content, [d.id]);
                }
                for (const doc of source.chart.drawings.all()) {
                    const sourceKey = this.drawingLinkKey(market, sourceId, doc.id);
                    const group = this.drawingLinks.get(sourceKey) ?? new Map([[sourceId, doc.id]]);
                    // Both ends are on `market`; the set's other members keep the keys they have.
                    const link = (drawingId: string): void => {
                        group.set(id, drawingId);
                        this.drawingLinks.set(sourceKey, group);
                        this.drawingLinks.set(this.drawingLinkKey(market, id, drawingId), group);
                        this.markDrawingEdit(group, [id], this.drawingEditOf(group, sourceId));
                    };
                    const peerId = group.get(id);
                    if (peerId != null && held.has(peerId)) {
                        const mine = this.drawingEditOf(group, id);
                        const later = mine > this.drawingEditOf(group, sourceId) ? own.find((d) => d.id === peerId) : undefined;
                        if (later) {
                            // This chart edited its copy after the charts here last followed
                            // the set (they were away in turn): they take its edit.
                            const followers = peers.filter((p) => group.has(p));
                            for (const p of followers) {
                                this.cellsById.get(p)?.chart.drawings.update(group.get(p)!, linkedDrawingEdit(later));
                            }
                            this.markDrawingEdit(group, followers, mine);
                        } else {
                            drawings.update(peerId, linkedDrawingEdit(doc));
                            this.markDrawingEdit(group, [id], this.drawingEditOf(group, sourceId));
                        }
                        continue;
                    }
                    const match = unlinked.get(drawingLinkContent(doc))?.shift();
                    if (match != null) {
                        if (peerId != null) this.drawingLinks.delete(this.drawingLinkKey(market, id, peerId));
                        link(match);
                        continue;
                    }
                    const copy = drawings.add(doc.type, {
                        paneId: doc.paneId,
                        ...linkedDrawingEdit(doc),
                        zIndex: doc.zIndex,
                    });
                    if (!copy) continue;
                    if (peerId != null) this.drawingLinks.delete(this.drawingLinkKey(market, id, peerId));
                    link(copy.id);
                }
            });
        } finally {
            this.drawingSyncBusy = false;
        }
    }

    /**
     * Rebuild the drawings link from content. Which drawings are linked copies lives only
     * in memory, so a reload or `applyState` restores every chart's drawings unlinked:
     * here, drawings with identical content ({@link pairIdenticalDrawings}) on charts of
     * the same link group become one linked set again, so documents saved by any earlier
     * session relink without a stored pairing. A copy edited while the link was off no
     * longer matches and stays independent. Charts on different markets never relink: a
     * copy the link once put on another symbol stays that chart's own. Drawings already
     * linked keep their links; runs whenever the link is established — a restore with it
     * on, and turning it on.
     */
    private relinkIdenticalDrawings(): void {
        const setting = this.syncOpts.drawings;
        if (!setting) return;
        const byMarket: Array<{ market: string; members: string[] }> = [];
        for (const group of syncGroups(setting, this.cells().map((c) => c.id))) {
            const split = new Map<string, string[]>();
            for (const cellId of group) {
                const cell = this.cellsById.get(cellId);
                if (!cell) continue;
                const market = this.drawingMarketOf(cell);
                const members = split.get(market);
                if (members) members.push(cellId);
                else split.set(market, [cellId]);
            }
            for (const [market, members] of split) if (members.length > 1) byMarket.push({ market, members });
        }
        for (const { market, members } of byMarket) {
            const cells = members.map((cellId) => ({
                cellId,
                drawings: (this.cellsById.get(cellId)?.chart.drawings.all() ?? []).filter((d) => !this.drawingLinks.has(this.drawingLinkKey(market, cellId, d.id))),
            }));
            for (const link of pairIdenticalDrawings(cells)) {
                for (const [cellId, dId] of link) this.drawingLinks.set(this.drawingLinkKey(market, cellId, dId), link);
            }
        }
    }

    /**
     * Mirror an origin cell's presentation — the style-link slice of its renderer
     * config ({@link styleConfigPatch}) plus its Status line and watermark prefs —
     * onto its same-group followers (the style link). Loop-safe two ways: the busy
     * guard eats the followers' SYNCHRONOUS echoes (their `applyConfig` re-fires
     * `onConfigChanged` in the same tick), and the equality short-circuits leave
     * already-converged followers untouched, so nothing re-emits once the group agrees.
     */
    private propagateStylePrefs(originId: string): void {
        if (this.styleSyncBusy || this.destroyed) return;
        const targets = syncTargets(originId, this.syncOpts.style, [...this.cellsById.keys()]);
        if (targets.length === 0) return;
        const origin = this.cellsById.get(originId);
        if (!origin) return;
        // A renderer without the config port yields no patch — the cell prefs still mirror.
        const config = origin.chart.renderer.getConfig();
        const prefs = origin.statusPrefs();
        this.styleSyncBusy = true;
        try {
            for (const id of targets) {
                const cell = this.cellsById.get(id);
                if (!cell) continue;
                const patch = styleConfigPatch(config, cell.chart.renderer.getConfig());
                if (patch) cell.chart.renderer.applyConfig(patch);
                cell.applyStatusPrefs(prefs);
            }
        } finally {
            this.styleSyncBusy = false;
        }
    }

    /**
     * Mirror an origin cell's pointer time onto its same-group followers as GHOST
     * crosshairs (`renderer.setExternalCrosshair`). The horizontal price level rides
     * along ONLY to followers showing the same ticker — price scales are comparable
     * there, while an origin's price painted on another market's pane would be noise.
     * Leaving the origin propagates `null` (the event already carries it) and clears
     * every ghost. No busy guard needed: an external crosshair never re-emits
     * `onCrosshairMove` — the flow is one-way by port contract, so no echo loop can
     * exist.
     */
    private propagateCrosshair(originId: string, time: number | null, price: number | null = null): void {
        if (this.destroyed) return;
        const setting = this.syncOpts.crosshair;
        if (!setting) return;
        const originTicker = parseSymbol(this.cellsById.get(originId)?.symbol ?? '').ticker;
        for (const id of syncTargets(originId, setting, [...this.cellsById.keys()])) {
            const follower = this.cellsById.get(id);
            if (!follower) continue;
            const comparable = originTicker !== '' && parseSymbol(follower.symbol).ticker === originTicker;
            follower.chart.renderer.setExternalCrosshair(time, comparable ? price : null);
        }
    }

    /**
     * Push an origin cell's visible range onto its same-group followers. Loop-safe two
     * ways: the busy guard eats the followers' SYNCHRONOUS echoes (their setVisibleRange
     * re-emits `viewport:changed` in the same tick), and the half-bar epsilon
     * short-circuits any async residue — a follower already within half of ITS OWN bar
     * interval is left alone, so cross-timeframe groups settle instead of oscillating.
     */
    private propagateViewport(originId: string, range: { from: number; to: number }): void {
        if (this.syncBusy || this.destroyed) return;
        const targets = syncTargets(originId, this.syncOpts.viewport, [...this.cellsById.keys()]);
        if (targets.length === 0) return;
        this.syncBusy = true;
        try {
            for (const id of targets) {
                const cell = this.cellsById.get(id);
                if (!cell) continue;
                const current = cell.chart.getVisibleRange();
                const tfMs = timeframeToMs(cell.timeframe);
                const eps = Number.isFinite(tfMs) ? tfMs / 2 : 0;
                if (current && rangesWithin(current, range, eps)) continue;
                cell.chart.setVisibleRange(range);
            }
        } finally {
            this.syncBusy = false;
        }
    }

    /**
     * The market a cell shows, as the drawings link compares it: its symbol's ticker,
     * without the venue in front, so `BTCUSDT` and `binance:BTCUSDT` are one market. Read
     * off the symbol as written, never off what resolves it: which venue serves a bare
     * symbol is known only once its index has loaded and can differ from one page load to
     * the next, and two charts must not link on one load and stay apart on the other. The
     * cost: the same ticker on two venues is one market here.
     *
     * Read off the CHART: its symbol changes as a switch starts, in the same step that
     * takes a symbol's drawings off it, while the cell follows only once the switch has
     * landed when a host switched the chart itself. A drawing made in between must not
     * be taken for one of the market the cell still names.
     *
     * Every link operation reads its cells' markets here, so this is also where a cell's
     * link keys catch up with a market it moved to ({@link drawingLinkMarket}), and where
     * a cell seen off the symbol its drawings were settled on stops being settled
     * ({@link drawingsSettled}): it stays out of the link until it lands, also when the
     * switch it is on brings it back to that symbol without landing anywhere else.
     */
    private drawingMarketOf(cell: ChartCell): string {
        const symbol = this.chartSymbolOf(cell);
        let carries = false;
        try {
            carries = !cell.chart.drawings.getClearOnSymbolChange();
        } catch {
            // A destroyed cell carries nothing anywhere.
        }
        if (this.drawingsSettled.get(cell.id) !== symbol) this.drawingsSettled.delete(cell.id);
        const market = parseSymbol(symbol).ticker;
        const keyed = this.drawingLinkMarket.get(cell.id);
        if (keyed !== market) {
            this.drawingLinkMarket.set(cell.id, market);
            // A chart that keeps its drawings across symbols took its linked copies with
            // it: their keys follow, so copies that travel together stay linked. A chart
            // whose drawings belong to the symbol left them in the market's document.
            if (keyed !== undefined && carries) this.moveDrawingLinks(cell.id, keyed, market);
        }
        return market;
    }

    /** A drawing's key in {@link drawingLinks}: the market its document is of, its cell, its id. */
    private drawingLinkKey(market: string, cellId: string, drawingId: string): string {
        return `${market}\u0000${cellId}\u0000${drawingId}`;
    }

    /** The edit of its set a cell's linked copy stands at ({@link drawingLinkEdits}). */
    private drawingEditOf(group: Map<string, string>, cellId: string): number {
        return this.drawingLinkEdits.get(group)?.get(cellId) ?? 0;
    }

    /** Record that `cellIds` hold their set's copy as of edit `at` (default: a new edit). */
    private markDrawingEdit(group: Map<string, string>, cellIds: readonly string[], at?: number): void {
        let edits = this.drawingLinkEdits.get(group);
        if (!edits) this.drawingLinkEdits.set(group, (edits = new Map()));
        const edit = at ?? Math.max(0, ...edits.values()) + 1;
        for (const cellId of cellIds) edits.set(cellId, edit);
    }

    /** Drop the removals owed to one cell on one market ({@link drawingRemovalsOwed}). */
    private forgetDrawingRemovalsOwed(market: string, cellId: string): void {
        const prefix = this.drawingLinkKey(market, cellId, '');
        for (const key of [...this.drawingRemovalsOwed]) if (key.startsWith(prefix)) this.drawingRemovalsOwed.delete(key);
    }

    /** Take one cell out of every linked set on one market, with the removals owed to it there. */
    private forgetDrawingLinks(market: string, cellId: string): void {
        const prefix = this.drawingLinkKey(market, cellId, '');
        for (const [key, group] of [...this.drawingLinks]) {
            if (!key.startsWith(prefix)) continue;
            this.drawingLinks.delete(key);
            group.delete(cellId);
        }
        this.forgetDrawingRemovalsOwed(market, cellId);
    }

    /** Re-key one cell's linked drawings from one market to another. */
    private moveDrawingLinks(cellId: string, from: string, to: string): void {
        const prefix = this.drawingLinkKey(from, cellId, '');
        for (const [key, group] of [...this.drawingLinks]) {
            if (!key.startsWith(prefix)) continue;
            this.drawingLinks.delete(key);
            this.drawingLinks.set(this.drawingLinkKey(to, cellId, key.slice(prefix.length)), group);
        }
    }

    /**
     * The origin's drawings-link followers that show the origin's market. A drawing's
     * anchors are a time and a price on ONE instrument, so the link never carries a
     * drawing, its placement ghost, an edit or a removal to a chart on another symbol,
     * whatever its link group says.
     */
    private drawingSyncTargets(originId: string, setting: SyncSetting): string[] {
        const origin = this.cellsById.get(originId);
        if (!origin) return [];
        const market = this.drawingMarketOf(origin);
        return syncTargets(originId, setting, [...this.cellsById.keys()]).filter((id) => {
            const cell = this.cellsById.get(id);
            return cell != null && this.drawingMarketOf(cell) === market && this.drawingsSettledOn(cell);
        });
    }

    /**
     * Copy a freshly created drawing onto the origin's same-group followers on the same
     * market ({@link drawingSyncTargets}; fresh ids through `drawings.add`) and register
     * the whole set as LINKED: edits and removals of any member follow while the link is
     * on ({@link drawingLinks}). The busy guard stops the copies' own `drawing:created`
     * events from fanning out.
     */
    private propagateDrawing(originId: string, drawingId: string): void {
        if (this.drawingSyncBusy || this.destroyed) return;
        const setting = this.syncOpts.drawings;
        if (!setting) return;
        const origin = this.cellsById.get(originId);
        const doc = origin?.chart.drawings.all().find((d) => d.id === drawingId);
        if (!origin || !doc) return;
        const market = this.drawingMarketOf(origin);
        this.drawingSyncBusy = true;
        try {
            const group = new Map([[originId, drawingId]]);
            for (const id of this.drawingSyncTargets(originId, setting)) {
                const copy = this.cellsById.get(id)?.chart.drawings.add(doc.type, {
                    paneId: doc.paneId,
                    ...linkedDrawingEdit(doc),
                });
                if (copy) group.set(id, copy.id);
            }
            if (group.size > 1) {
                for (const [cellId, dId] of group) this.drawingLinks.set(this.drawingLinkKey(market, cellId, dId), group);
            }
        } finally {
            this.drawingSyncBusy = false;
        }
    }

    /** Mirror an in-progress placement (its current ghost, `null` = placement ended)
     *  onto the origin's same-group followers on the same market — the live half of the
     *  drawings link; the created copy replaces the ghosts when the placement completes.
     *  One-way by contract (an external ghost never re-emits drafts), so no busy guard. */
    private propagateDraft(originId: string, doc: SerializedDrawing | null): void {
        if (this.destroyed) return;
        const setting = this.syncOpts.drawings;
        if (!setting) return;
        for (const id of this.drawingSyncTargets(originId, setting)) {
            this.cellsById.get(id)?.chart.drawings.setExternalGhost(doc);
        }
    }

    /** Mirror a drag of linked drawings in progress (their current shapes, `null` = the drag
     *  ended) onto their copies on the origin's same-group followers on the same market —
     *  shown, not edited: the release's `drawing:edited` carries the result to the copies
     *  ({@link propagateDrawingEdit}), and a cancelled drag's `null` puts them back. Each copy
     *  keeps its own record but for what an edit would carry (anchors, style, text, props).
     *  One-way like the ghosts (a mirrored drag never re-emits), so no busy guard. */
    private propagateDrag(originId: string, docs: SerializedDrawing[] | null): void {
        if (this.destroyed) return;
        const setting = this.syncOpts.drawings;
        if (!setting) return;
        const origin = this.cellsById.get(originId);
        if (!origin) return;
        const market = this.drawingMarketOf(origin);
        for (const id of this.drawingSyncTargets(originId, setting)) {
            const peer = this.cellsById.get(id)?.chart.drawings;
            if (!peer) continue;
            if (!docs) {
                peer.setExternalDrag(null);
                continue;
            }
            const copyIds = new Map<string, SerializedDrawing>();
            for (const doc of docs) {
                const copyId = this.drawingLinks.get(this.drawingLinkKey(market, originId, doc.id))?.get(id);
                if (copyId != null) copyIds.set(copyId, doc);
            }
            if (copyIds.size === 0) {
                peer.setExternalDrag(null);
                continue;
            }
            const shapes = peer
                .all()
                .filter((d) => copyIds.has(d.id))
                .map((d) => {
                    const doc = copyIds.get(d.id)!;
                    return { ...d, anchors: doc.anchors, style: doc.style, text: doc.text, props: doc.props };
                });
            peer.setExternalDrag(shapes);
        }
    }

    /** Push a linked drawing's edited CONTENT (anchors, style, text, per-type props)
     *  onto its same-group peers on the same market — any member propagates, not just
     *  the original. A peer whose chart moved to another symbol keeps its copy as it is;
     *  where drawings belong to the symbol, it takes the edit once back on the market
     *  ({@link onCellMarketLanded}). */
    private propagateDrawingEdit(originId: string, drawingId: string): void {
        if (this.drawingSyncBusy || this.destroyed) return;
        const setting = this.syncOpts.drawings;
        if (!setting) return;
        const origin = this.cellsById.get(originId);
        if (!origin) return;
        const group = this.drawingLinks.get(this.drawingLinkKey(this.drawingMarketOf(origin), originId, drawingId));
        if (!group) return;
        const doc = origin.chart.drawings.all().find((d) => d.id === drawingId);
        if (!doc) return;
        const followed = [originId];
        this.drawingSyncBusy = true;
        try {
            for (const id of this.drawingSyncTargets(originId, setting)) {
                const peerId = group.get(id);
                if (peerId == null) continue;
                this.cellsById.get(id)?.chart.drawings.update(peerId, linkedDrawingEdit(doc));
                followed.push(id);
            }
        } finally {
            this.drawingSyncBusy = false;
        }
        this.markDrawingEdit(group, followed);
    }

    /** Remove a linked drawing's peers with it. The removed member always leaves its
     *  link group (whatever the setting); peers are only deleted while the link is on,
     *  and only on charts that show the same market. A linked chart on another symbol
     *  keeps its copy as it is; where its drawings belong to the symbol, that copy is
     *  out of sight in the market's document, and the removal is owed to it for when the
     *  chart is back ({@link drawingRemovalsOwed}). A propagated peer removal re-enters
     *  here under the busy guard and just cleans its own link key. */
    private propagateDrawingRemoval(originId: string, drawingId: string): void {
        if (this.destroyed) return;
        const origin = this.cellsById.get(originId);
        if (!origin) return;
        const market = this.drawingMarketOf(origin);
        const key = this.drawingLinkKey(market, originId, drawingId);
        this.drawingRemovalsOwed.delete(key);
        const group = this.drawingLinks.get(key);
        if (!group) return;
        this.drawingLinks.delete(key);
        group.delete(originId);
        const setting = this.syncOpts.drawings;
        if (!setting) return;
        const before = this.drawingsBefore.get(origin);
        before?.removed.set(drawingId, before.contents.get(drawingId) ?? '');
        if (this.drawingSyncBusy) return;
        const present = new Set(this.drawingSyncTargets(originId, setting));
        this.drawingSyncBusy = true;
        try {
            for (const id of syncTargets(originId, setting, [...this.cellsById.keys()])) {
                const peerId = group.get(id);
                if (peerId == null) continue;
                const peer = this.cellsById.get(id);
                if (present.has(id)) peer?.chart.drawings.remove(peerId);
                else if (peer?.chart.drawings.getClearOnSymbolChange()) this.drawingRemovalsOwed.add(this.drawingLinkKey(market, id, peerId));
            }
        } finally {
            this.drawingSyncBusy = false;
        }
    }

    /** The content of every drawing of a cell, by id. */
    private drawingContentsOf(cell: ChartCell): Map<string, string> {
        return new Map(cell.chart.drawings.all().map((d) => [d.id, drawingLinkContent(d)]));
    }

    /** Take note of one drawing of a cell, just created or edited ({@link drawingsBefore}). */
    private noteDrawing(cell: ChartCell, drawingId: string): void {
        const before = this.drawingsBefore.get(cell);
        const doc = cell.chart.drawings.all().find((d) => d.id === drawingId);
        if (before && doc) before.contents.set(drawingId, drawingLinkContent(doc));
    }

    /** Carry an undo or a redo to the cell's peers as the removals, edits and creations it
     *  amounts to: the linked drawings it took away or changed, and the ones it brought
     *  back that a linked removal had taken away ({@link drawingsBefore}). */
    private propagateDrawingHistory(cell: ChartCell): void {
        const before = this.drawingsBefore.get(cell);
        if (!before) return;
        const old = before.contents;
        const contents = this.drawingContentsOf(cell);
        for (const id of old.keys()) if (!contents.has(id)) this.propagateDrawingRemoval(cell.id, id);
        before.contents = contents;
        for (const [id, content] of contents) {
            const was = old.get(id);
            if (was === undefined) {
                if (before.removed.delete(id)) this.propagateDrawing(cell.id, id);
            } else if (was !== content) {
                this.propagateDrawingEdit(cell.id, id);
            }
        }
    }

    /** A loaded document holds the cell's own drawings, so the link carries none of them but
     *  the ones that put a removal it carried back as it was (`clear()`, then `fromJSON`). */
    private propagateDrawingReload(cell: ChartCell, cause: 'load' | 'symbol'): void {
        const removed = this.drawingsBefore.get(cell)?.removed;
        const contents = this.drawingContentsOf(cell);
        this.drawingsBefore.set(cell, { contents, removed: new Map() });
        if (cause !== 'load' || !removed) return;
        for (const [id, content] of removed) if (contents.get(id) === content) this.propagateDrawing(cell.id, id);
    }

    /**
     * Push an origin cell's symbol/timeframe onto its same-group followers (fired from
     * `market:changed`). Convergence comes from IDEMPOTENCE, not the guard: a follower's
     * own (async) `market:changed` propagates back, but every peer already carries the
     * value, so the cell setters no-op and the wave dies.
     */
    private propagateMarket(originId: string): void {
        if (this.syncBusy || this.destroyed) return;
        const origin = this.cellsById.get(originId);
        if (!origin) return;
        const ids = [...this.cellsById.keys()];
        this.syncBusy = true;
        try {
            if (origin.symbol) {
                for (const id of syncTargets(originId, this.syncOpts.symbol, ids)) this.cellsById.get(id)?.setSymbol(origin.symbol);
            }
            // The REQUESTED timeframe links, never a fallback a symbol's source forced; a
            // follower that already requests it keeps whatever fallback its own symbol needs.
            for (const id of syncTargets(originId, this.syncOpts.timeframe, ids)) {
                const follower = this.cellsById.get(id);
                if (follower && follower.requestedTimeframe !== origin.requestedTimeframe) follower.setTimeframe(origin.requestedTimeframe);
            }
        } finally {
            this.syncBusy = false;
        }
    }

    /** Trigger ② — a cell's market changed: retention + sync always; chrome only if active. */
    private onCellMarketChanged(id: string): void {
        this.refreshRetention();
        this.propagateMarket(id);
        this.markStateDirty();
        if (id !== this.activeId) return;
        const cell = this.cellsById.get(id);
        if (!cell) return;
        this.topbar.setSymbol(cell.symbol);
        this.topbar.setTimeframe(cell.timeframe);
        this.topbar.setUnavailableTimeframes(cell.unavailableTimeframes());
        this.topbar.renderActions(); // contributed `when()` gates may depend on the active timeframe/symbol
        this.mobileBar?.renderActions();
        this.mobileBar?.setSymbol(cell.symbol);
        this.mobileBar?.setTimeframe(cell.timeframe);
        this.objectTree.setSymbol(cell.symbol);
        this.bottombar?.setSession({ session: cell.shownSession, enabled: cell.sessionAvailable, all: cell.sessionAllAvailable });
        this.projectTimezone(); // the new symbol's market zone, once its metadata lands
        // The chip highlight must track the cell through EVERY market path: a timeframe
        // change (cell API, contribution context, sync link) leaves range mode and a
        // direct `applyRange` enters it — the bar follows the cell's own record.
        this.bottombar?.setActiveRange(cell.activeRangeId);
    }

    /** Trigger ② — a cell's price style changed: the topbar button/menu only if active.
     *  Reads the cell back (not the requested style) so the button reflects what the
     *  renderer actually applied. */
    private onCellPriceStyleChanged(id: string): void {
        this.markStateDirty();
        this.projectCellPriceStyle(id);
    }

    /** The topbar style button/menu from the cell, if active: the style it draws and the
     *  styles its symbol's data cannot draw (greyed). */
    private projectCellPriceStyle(id: string): void {
        if (id !== this.activeId) return;
        const cell = this.cellsById.get(id);
        if (!cell) return;
        this.topbar.setPriceStyle(cell.priceStyle, cell.unavailablePriceStyles());
    }

    /** Project the active cell's unavailable timeframes onto the menu and favorite chips. */
    private projectCellTimeframes(id: string): void {
        if (id !== this.activeId) return;
        const cell = this.cellsById.get(id);
        if (!cell) return;
        this.topbar.setUnavailableTimeframes(cell.unavailableTimeframes());
    }

    /** Configured timeframe presets: explicit host option wins, else plugin shell defaults, else built-in. */
    private resolvedTimeframes(): readonly string[] {
        return this.opts.timeframes ?? shellDefaults().timeframes ?? DEFAULT_TIMEFRAMES;
    }

    /** Trigger ② — a cell's indicator ledger changed: count + picker only if active. */
    private onCellIndicatorsChanged(id: string): void {
        this.markStateDirty();
        if (id !== this.activeId) return;
        const cell = this.cellsById.get(id);
        if (!cell) return;
        this.topbar.setIndicatorCount(cell.indicatorCount);
        this.indicatorPicker?.sync();
    }

    /** Check the active market before submitting a desktop shortcut. */
    private readonly validateTimeframeSelection = async (tf: string): Promise<boolean | undefined> => {
        const revision = ++this.timeframeSelectionRevision;
        const id = this.activeId;
        if (!id) return undefined;
        const cell = this.cellsById.get(id);
        const available = await cell?.isTimeframeAvailable(tf);
        if (revision !== this.timeframeSelectionRevision || id !== this.activeId || cell !== this.cellsById.get(id)) return undefined;
        return available;
    };

    /** Timeframe changes routed from the pickers and shortcuts (chip state follows). */
    private setActiveTimeframe(tf: string): void {
        ++this.timeframeSelectionRevision;
        this.bottombar?.setActiveRange(null);
        this.active.setTimeframe(tf);
    }

    /** Star/unstar a timeframe — a WORKSPACE preference (one chip row, whatever the
     *  active cell); the topbar follows and the set persists with the document. */
    private setTimeframeFavorite(tf: string, on: boolean): void {
        if (on === this.tfFavs.includes(tf)) return;
        this.tfFavs = on ? [tf, ...this.tfFavs] : this.tfFavs.filter((f) => f !== tf);
        this.topbar.setTimeframeFavorites(this.tfFavs);
        this.markStateDirty();
    }

    /** The mode flipped (container resized across the breakpoint, or a coarse-pointer
     *  change). Close the open surfaces — a desktop card must not linger over the
     *  mobile chrome (and vice versa) — and re-present every cell's own chrome. */
    private onLayoutModeChange(mode: LayoutMode): void {
        this.outposts.sync();
        if (mode === 'mobile') this.setFullscreen(false); // a touch layout has no key to leave with
        this.symbolPicker.close();
        this.comparePicker?.close();
        this.indicatorPicker?.close();
        this.tfDrawer?.close();
        this.drawingsDrawer?.close();
        this.moreDrawer?.close();
        this.timezoneDrawer?.close();
        this.priceScaleDrawer?.close();
        this.alertsMenu?.destroy();
        this.alertsMenu = null;
        for (const cell of this.cellsById.values()) {
            cell.chart.renderer.closeDialogs();
            cell.chart.renderer.setLayoutMode(mode);
            cell.setControlsSuspended(mode === 'mobile'); // the mobile bar's maximize stop replaces the cluster
        }
        this.syncCellPresentation(); // the legend's overview override is mode-scoped
        // A contributed action's `when` may read the layout: its bar stop is decided again.
        this.mobileBar?.renderActions();
    }

    /** Whether a built-in topbar item shows: in the host's composition, and not hidden by a plugin. */
    private topbarVisible(id: string): boolean {
        return topbarHas(this.topbarComp, id) && !this.topbarHidden.has(id);
    }

    /** `ctx.topbar.setVisible` — the item and every other entry point of it (drawer row, bar stop, chord). */
    private setTopbarItemVisible(id: string, visible: boolean): void {
        if (id === 'actions' || !(TOPBAR_BUILTIN_IDS as readonly string[]).includes(id)) return;
        if (visible === !this.topbarHidden.has(id)) return;
        if (visible) this.topbarHidden.delete(id);
        else this.topbarHidden.add(id);
        this.topbar.setItemVisible(id, visible);
        // The drawer reads the composition when it is built: the next open rebuilds it.
        this.moreDrawer?.destroy();
        this.moreDrawer = null;
        if (id === 'indicators') this.mobileBar?.setIndicatorsVisible(visible);
        if (id === 'alerts' && !visible) {
            this.alertsMenu?.destroy();
            this.alertsMenu = null;
        }
        if (id === 'screenshot') {
            if (visible) this.registerScreenshotKey();
            else {
                // The binding's own disposer: a user's rebinding of the chord survives the hide.
                this.screenshotKeyOff?.();
                this.screenshotKeyOff = null;
            }
        }
        if (id === 'fullscreen') {
            if (visible) this.registerFullscreenKey();
            else {
                this.fullscreenKeyOff?.();
                this.fullscreenKeyOff = null;
            }
        }
    }

    /** Push the layout-shape-dependent chrome onto every cell: multi-cell grids keep
     *  the status line on one row (segments that don't fit hide), and on MOBILE their
     *  legends' fold chip routes to the object tree instead of unfolding in place —
     *  per-indicator controls live there (the legend rows have no room in a grid cell). */
    private syncCellPresentation(): void {
        const multi = this.def.cells.length > 1;
        const overview = multi && this.layoutCtl.current === 'mobile' ? (): void => this.dock.toggle('objects', true) : null;
        for (const cell of this.cellsById.values()) {
            cell.setStatuslineFit(multi);
            cell.chart.renderer.setLegendOverviewAction(overview);
        }
    }

    // ── mobile drawers (built on first open; every read is live and hits the ACTIVE cell) ──

    private openTimeframeDrawer(): void {
        this.tfDrawer ??= new TimeframeDrawer({
            host: this.root,
            timeframes: this.resolvedTimeframes(),
            ranges: RANGE_PRESETS,
            currentTimeframe: () => this.active.timeframe,
            activeRange: () => this.active.activeRangeId,
            unavailableTimeframes: () => this.active.unavailableTimeframes(),
            onTimeframe: (tf) => this.setActiveTimeframe(tf),
            onRange: (preset) => {
                this.active.applyRange(preset);
                this.bottombar?.setActiveRange(preset.id); // the desktop bar stays truthful across a mode flip
            },
            onOpenChange: (open) => this.trackDialog(open),
            i18n: this.localeState,
        });
        this.tfDrawer.open();
    }

    private openDrawingsDrawer(): void {
        this.drawingsDrawer ??= new DrawingsDrawer({
            host: this.root,
            toolbar: () => this.projectedToolbar(), // the shared static toolbar's definition (see constructor)
            currentTool: () => this.active.chart.drawings.getTool(),
            isFavorite: (type) => this.active.chart.drawings.isFavorite(type),
            onFavorite: (type, on) => this.active.chart.drawings.setFavorite(type, on),
            onSelect: (type) => this.active.chart.drawings.setTool(type),
            onOpenChange: (open) => this.trackDialog(open),
            i18n: () => this.localeState,
        });
        this.drawingsDrawer.open();
    }

    private openMoreDrawer(): void {
        // The drawer is the mobile counterpart of the topbar's tools — hidden entries (by
        // the composition or a plugin) lose their drawer rows too (handlers omitted ⇒ rows omitted).
        const has = (id: string): boolean => this.topbarVisible(id);
        this.moreDrawer ??= new MoreDrawer({
            host: this.root,
            i18n: this.localeState,
            ...(has('undo-redo') ? { onUndo: () => this.active.history.undo(), onRedo: () => this.active.history.redo() } : {}),
            ...(has('screenshot')
                ? { onScreenshot: this.screenshotOverride ? () => this.runOverride(this.screenshotOverride!) : () => this.downloadScreenshot() }
                : {}),
            ...(has('compare') && (this.comparePicker || this.compareOverride)
                ? { onCompare: this.compareOverride ? () => this.runOverride(this.compareOverride!) : () => this.comparePicker!.open() }
                : {}),
            canUndo: () => this.active.history.canUndo,
            canRedo: () => this.active.history.canRedo,
            priceStyles: () => {
                const unavailable = new Set(this.active.unavailablePriceStyles());
                const why = textOf(this.localeState, PRICE_STYLE_UNAVAILABLE);
                return priceStyleIds().map((id) => ({ id, label: priceStyleLabel(id, this.localeState), icon: priceStyleIcon(id), ...(unavailable.has(id) ? { unavailable: true, title: why } : {}) }));
            },
            priceStyle: () => this.active.priceStyle,
            onPriceStyle: (id) => this.active.setPriceStyle(id),
            panels: () => (has('panels') ? [...this.dock.list()] : []),
            onTogglePanel: (id) => this.dock.toggle(id),
            ...(has('alerts') ? { alerts: () => this.alerts.map((a) => ({ title: this.t(TEXT.alertDrawerTitle, { source: a.source, title: a.title }), message: a.message, time: a.time })) } : {}),
            // Actions placed on the bottom bar (left-aligned by default) have their stop
            // there — only the menu-placed ones land in the drawer, or they would appear
            // twice: left (primary) ones with the primary rows, right ones at the end.
            // Built-in-id actions are slot OVERRIDES: they reach the drawer through the
            // slot's own routed button (screenshot) or stop (indicators), never as a row.
            primaryActions: () => this.drawerActions('left'),
            actions: () => this.drawerActions('right'),
            // The desktop layout dropdown's whole surface — the grid canvas, the
            // non-canvas presets and the sync switches — relocated into the kebab
            // drawer (the topbar is hidden on mobile). Same reads as the topbar block;
            // single-chart mode and a composition without 'layout' omit it here too.
            layout: this.monoLayout || !has('layout') ? undefined : {
                shape: () => layoutShape(this.def),
                presets: () =>
                    layouts(this.localeState)
                        .filter((l) => layoutShape(l) === null)
                        .map((l) => ({ id: l.id, label: l.label, checked: l.id === this.def.id })),
                onSelectGrid: (rows, cols) => this.setLayout(layoutForGrid(rows, cols)),
                onSelectPreset: (id) => this.setLayout(id),
                syncs: () => this.syncRows(),
                onToggleSync: (id) => {
                    const kind = id as SyncKind;
                    this.sync.set(kind, this.syncOpts[kind] ? false : true);
                },
                glyph: () => layoutGlyph(this.def),
            },
            onOpenChange: (open) => this.trackDialog(open),
        });
        this.moreDrawer.open();
    }

    /** The contributed actions the mobile menu lists, from one cluster — the sidebar's (hidden
     *  on the mobile layout) close the right one. */
    private drawerActions(cluster: 'left' | 'right'): Array<{ label: string; icon?: string; run: () => void }> {
        const builtin = new Set<string>(TOPBAR_BUILTIN_IDS);
        const ctx = this.context();
        const topbar = widgetActions('topbar', ctx).filter((a) => mobilePlacement(a) === 'menu' && (a.align === 'left') === (cluster === 'left') && !builtin.has(a.id));
        // Only the sidebar actions that show there: the host's composition and runtime hiding decide.
        const sidebar = this.sidebar && cluster === 'right' ? sidebarActions(ctx).filter((a) => this.sidebar!.isVisible(a.id)) : [];
        return [...topbar, ...sidebar].map((a) => ({ label: this.t(a.label), icon: a.icon, run: () => a.run(this.context()) }));
    }

    /** Display text in the workspace's language. */
    private t(text: MessageLike, values?: MessageArgs): string {
        return textOf(this.localeState, text, values);
    }

    /** The layout SYNC switches (the topbar dropdown and the mobile drawer list the same). */
    private syncRows(): Array<{ id: string; label: string; checked: boolean }> {
        return [
            { id: 'symbol', label: this.t(TEXT.syncSymbol), checked: this.syncOpts.symbol === true },
            { id: 'timeframe', label: this.t(TEXT.syncInterval), checked: this.syncOpts.timeframe === true },
            { id: 'crosshair', label: this.t(TEXT.syncCrosshair), checked: this.syncOpts.crosshair === true },
            { id: 'style', label: this.t(TEXT.syncStyle), checked: this.syncOpts.style === true },
        ];
    }

    private openTimezoneDrawer(): void {
        this.timezoneDrawer ??= new TimezoneDrawer({
            host: this.root,
            timezone: () => this.timezone,
            onTimezone: (zone) => this.setTimezone(zone),
            onOpenChange: (open) => this.trackDialog(open),
            i18n: this.localeState,
        });
        this.timezoneDrawer.open();
    }

    private openPriceScaleDrawer(y: number): void {
        this.priceScalePressY = y;
        this.priceScaleDrawer ??= new PriceScaleDrawer({
            host: this.root,
            chart: () => (this.activeId ? (this.cellsById.get(this.activeId)?.chart ?? null) : null),
            pressY: () => this.priceScalePressY,
            onOpenChange: (open) => this.trackDialog(open),
        });
        this.priceScaleDrawer.open();
    }

    /** The aggregated alerts bell — entries carry their cell; selecting one activates it. */
    private openAlertsMenu(anchor: HTMLElement): void {
        this.alertsMenu?.destroy();
        const items = this.alerts.length
            ? this.alerts.map((a, i) => ({
                  id: String(i),
                  label: sliceGraphemes(this.t(TEXT.alertRow, { source: a.source, time: eventTimeText(a.time, this.localeState), title: a.title, message: a.message }), ALERT_ROW_MAX),
              }))
            : [{ id: 'none', label: this.t(TEXT.noAlerts), disabled: true }];
        this.alertsMenu = new DropdownMenu({
            host: layerHost(anchor, this.root),
            items,
            onSelect: (id) => {
                const alert = this.alerts[Number(id)];
                if (alert && this.cellsById.has(alert.cellId)) this.setActiveCell(alert.cellId);
            },
        });
        const r = anchor.getBoundingClientRect();
        this.alertsMenu.openAt(r.left, r.bottom + 4);
    }

    /** Mount registered attachments not yet mounted on this workspace (idempotent per id). */
    private mountAttachments(): void {
        for (const att of widgetAttachments()) {
            if (this.attachmentDisposers.has(att.id)) continue;
            try {
                this.attachmentDisposers.set(att.id, att.mount(this.context()));
            } catch (err) {
                console.warn(`[vela] workspace attachment "${att.id}" failed to mount:`, err);
            }
        }
    }

    /** Invoke a slot override the way its button would: fresh context, `when` respected. */
    private runOverride(action: WidgetActionDescriptor): void {
        const ctx = this.context();
        if (!action.when || action.when(ctx)) action.run(ctx);
    }

    /** The screenshot chord, while the screenshot slot shows. */
    private registerScreenshotKey(): void {
        if (!this.topbarVisible('screenshot')) return;
        const ov = this.screenshotOverride;
        this.screenshotKeyOff = this.keymap.register({
            id: 'chart.screenshot',
            keys: 'mod+alt+s',
            label: ov ? ov.label : TEXT.screenshot,
            category: TEXT.categoryChart,
            run: ov ? () => this.runOverride(ov) : () => this.downloadScreenshot(),
        });
    }

    /** The full screen chord, while the full screen slot shows. `setFullscreen` works either way. */
    private registerFullscreenKey(): void {
        if (!this.topbarVisible('fullscreen')) return;
        this.fullscreenKeyOff = this.keymap.register({
            id: 'chart.fullscreen',
            keys: 'alt+enter',
            label: TEXT.fullscreen,
            category: TEXT.categoryChart,
            run: (ev) => {
                if (!ev.repeat) this.toggleFullscreen();
            },
        });
    }

    /** The default shortcut set — every binding acts on the ACTIVE cell. */
    private registerDefaultKeys(): void {
        // The screenshot chord belongs to the screenshot SLOT — a composition that
        // removes the slot removes its shortcut too, and an OVERRIDE of the slot takes
        // the chord over (a host replacing the surface must not keep the old behavior
        // reachable). Ctrl+Z/Y below are editing primitives and stay regardless of the
        // 'undo-redo' buttons.
        this.registerScreenshotKey();
        this.registerFullscreenKey(); // same rule: the chord goes with its slot
        this.keymap.register({ id: 'chart.reset-view', keys: 'alt+r', label: TEXT.resetView, category: TEXT.categoryChart, run: () => this.active.resetView() });
        this.keymap.register({
            id: 'chart.toggle-log',
            keys: 'alt+l',
            label: TEXT.toggleLog,
            category: TEXT.categoryChart,
            run: () => {
                const next = !this.active.chart.renderer.get('logScale');
                if (next && this.active.chart.renderer.get('scaleMode') !== 'price') this.active.chart.renderer.set('scaleMode', 'price');
                this.active.chart.renderer.set('logScale', next);
            },
        });
        this.keymap.register({
            id: 'chart.toggle-percent',
            keys: 'alt+p',
            label: TEXT.togglePercent,
            category: TEXT.categoryChart,
            run: () => {
                const nextPct = this.active.chart.renderer.get('scaleMode') !== 'percent';
                if (nextPct && this.active.chart.renderer.get('logScale')) this.active.chart.renderer.set('logScale', false);
                this.active.chart.renderer.set('scaleMode', nextPct ? 'percent' : 'price');
            },
        });
        this.keymap.register({ id: 'drawings.trendline', keys: 'alt+t', label: TEXT.trendline, category: TEXT.categoryDrawings, run: () => this.active.chart.drawings.setTool('trendline') });
        this.keymap.register({
            id: 'drawings.hline-cursor',
            keys: 'alt+h',
            label: TEXT.hlineCursor,
            category: TEXT.categoryDrawings,
            run: () => {
                const c = this.active;
                if (c.lastCrossTime != null && c.lastCrossPrice != null) c.chart.drawings.add('hline', { anchors: [{ time: c.lastCrossTime, price: c.lastCrossPrice }] });
            },
        });
        this.keymap.register({
            id: 'drawings.vline-cursor',
            keys: 'alt+v',
            label: TEXT.vlineCursor,
            category: TEXT.categoryDrawings,
            run: () => {
                const c = this.active;
                if (c.lastCrossTime != null && c.lastCrossPrice != null) c.chart.drawings.add('vline', { anchors: [{ time: c.lastCrossTime, price: c.lastCrossPrice }] });
            },
        });
        this.keymap.register({ id: 'history.undo', keys: ['mod+z'], label: TEXT.undo, category: TEXT.categoryEdit, run: () => this.active.history.undo() });
        this.keymap.register({ id: 'history.redo', keys: ['mod+y', 'mod+shift+z'], label: TEXT.redo, category: TEXT.categoryEdit, run: () => this.active.history.redo() });
        this.keymap.register({ id: 'view.zoom-in', keys: 'mod+arrowup', label: TEXT.zoomIn, category: TEXT.categoryChart, run: () => this.glider.zoom(ZOOM_IN) });
        this.keymap.register({ id: 'view.zoom-out', keys: 'mod+arrowdown', label: TEXT.zoomOut, category: TEXT.categoryChart, run: () => this.glider.zoom(ZOOM_OUT) });
        // Pan keys mirror a drag exactly (same clamp, same easing) — see Vela.panBy.
        this.keymap.register({ id: 'view.pan-left', keys: 'mod+arrowleft', label: TEXT.panLeft, category: TEXT.categoryChart, run: () => this.active.chart.panBy(-PAN_FAST) });
        this.keymap.register({ id: 'view.pan-right', keys: 'mod+arrowright', label: TEXT.panRight, category: TEXT.categoryChart, run: () => this.active.chart.panBy(PAN_FAST) });
        // `/` belongs to the indicators SLOT: it opens the built-in picker, or routes
        // to the slot's override — a replaced Indicators surface keeps its shortcut.
        const indOv = this.indicatorsOverride;
        if (indOv && topbarHas(this.topbarComp, 'indicators')) {
            this.keymap.register({ id: 'indicators.open', keys: '/', label: indOv.label, category: TEXT.categoryIndicators, run: () => this.runOverride(indOv) });
        } else if (this.indicatorPicker) {
            this.keymap.register({ id: 'indicators.open', keys: '/', label: TEXT.openIndicators, category: TEXT.categoryIndicators, run: () => this.indicatorPicker?.open() });
        }
        this.keymap.register({
            id: 'help.shortcuts',
            keys: '?',
            label: TEXT.showShortcuts,
            category: TEXT.categoryHelp,
            run: () => {
                this.shortcutsHelp ??= new ShortcutsHelp(this.keymap, this.root, (open) => this.trackDialog(open), () => this.localeState, { symbolMenuFromKey: this.symbolMenuFromKey });
                this.shortcutsHelp.open();
            },
        });
    }

    /** Bare-typing router: letters and `0` → symbol search (seeded), digits 1–9 → timeframe entry. */
    private routeTyping(ev: KeyboardEvent): void {
        if (this.destroyed) return;
        if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
        // An input method composing a character (kana, hangul, pinyin) owns its keystrokes.
        if (ev.isComposing || ev.key === 'Process') return;
        if (isEditableTarget(ev)) return; // never hijack a keystroke someone is TYPING
        const hit = resolveTyping(ev.key, { dialogs: this.openDialogs, symbolSearch: this.symbolPicker.isOpen, timeframeEntry: this.tfQuick.isOpen, symbolMenuFromKey: this.symbolMenuFromKey });
        if (!hit) return;
        ev.preventDefault();
        if (hit.target === 'symbol') this.symbolPicker.type(hit.text);
        else this.tfQuick.type(hit.text);
    }

    private trackDialog(open: boolean): void {
        this.openDialogs = Math.max(0, this.openDialogs + (open ? 1 : -1));
        if (open) this.keymap.pushScope('dialog');
        else this.keymap.popScope('dialog');
    }

    /** Pool a dehydrated slot state (bounded — oldest entries drop past the cap). */
    private poolSet(id: string, state: PooledCellState): void {
        this.pool.delete(id);
        this.pool.set(id, state);
        if (this.pool.size > POOL_CAP) {
            const oldest = this.pool.keys().next().value;
            if (oldest != null) this.pool.delete(oldest);
        }
    }

    /**
     * Declare every live cell's symbol to the shared bar cache so one cell's load never
     * evicts the others' history (multi-symbol retention). Keys are CANONICAL tickers —
     * resolved through the registry when its indexes are ready, raw until then (refreshed
     * again on `feed.ready()`).
     */
    private refreshRetention(): void {
        const symbols = new Set<string>();
        for (const cell of this.cellsById.values()) {
            const raw = cell.symbol;
            if (!raw) continue;
            symbols.add(this.feed.resolveSymbol(raw)?.ticker ?? raw);
        }
        sharedBarStore.retain(symbols, this);
    }
}
