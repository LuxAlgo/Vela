import type {
    IChartRenderer,
    RendererCapabilities,
    IndicatorRenderHandle,
    CrosshairEvent,
    CrosshairOHLC,
    ClickEvent,
    AxisLongPressEvent,
    InputChangeEvent,
    VisibleRange,
    VisibleRangeOptions,
    IndicatorStatus,
    DrawingActionView,
    LegendActionView,
    LegendCalloutView,
    PaneAction,
    DataWindowRow,
    DataWindowOHLC,
    DataWindowGroup,
    DataWindowReadout,
    RendererRootAttributes,
} from '../../core/ports/IChartRenderer';
import type { VelaTheme } from '../../core/options';
import type { Translator } from '../../core/i18n/types';
import type { IndicatorPresetsUi } from '../../core/indicator-presets';
import { englishTranslator } from '../../core/i18n/translator';
import { msg } from '../../core/i18n/message';
import { textOf } from '../../core/i18n/text';
import type { MessageLike } from '../../core/i18n/types';
import { ENGLISH_FORMAT } from '../../core/format/formatters';
import type { FormatSurface } from '../../core/format/types';
import { barTiming, closedBarIndex, isSameBar, isNewerBar, type OHLCV } from '../../core/model/ohlcv';
import type { Millis } from '../../core/model/time';
import { cleanQuote } from '../../core/model/quote';
import type { VolumeLayerData, VpvrLayerData } from '../../core/model/volume-layers';
import type { Pane } from '../../core/model/scene';
import type { IndicatorModel, PaneAxisBand } from '../../core/model/indicator';
import type { ScenePatch } from '../../core/model/patch';
import type { InputValue, SymbolPickerFn } from '../../core/model/inputs';
import type { RendererDisplayOptions, NativeBackend, PriceStyle, MoveTarget, ThemeId, IntroAnimation, IntroStyle, PriceAxisTicksFn, FreePanTrigger, WebGLAntialias } from '../../core/options';
import type { SymbolFacts } from '../../core/ports/MarketDataFeed';
import { priceStyleApplies, shownPriceStyle } from '../../chart-types/applicability';
import { chartType } from '../../chart-types/registry';
import { nativeIndicatorEntry } from '../../core/native-indicators/NativeIndicator';
import {
    normalizeMaxDevicePixelRatio,
    resolveWebGLAntialias,
    resolveEaseMs,
    resolveLiveBarEaseMs,
    resolveIntro,
    ZOOM_EASE_DEFAULT_MS,
    PAN_INERTIA_DEFAULT_MS,
    SCROLL_EASE_DEFAULT_MS,
    AUTOSCALE_EASE_DEFAULT_MS,
    LIVE_BAR_EASE_DEFAULT_MS,
    INTRO_DURATION_DEFAULT_MS,
} from '../../core/options';
import type { Unsubscribe } from '../../core/util/types';
import { SecondClock, clockCorrection, type WallClock } from '../../core/util/wall-clock';
import { isLineLikeSeries, seriesShownOn, type SeriesSpec, type SeriesSurface } from '../../core/model/series';
import { InputsUI, type LegendPlotValue } from '../shared/InputsUI';
import { stopAnimations } from '../shared/stop-animations';
import { PaneControls } from './chrome/PaneControls';
import { AxisScaleButtons, type AxisScaleView } from './chrome/AxisScaleButtons';
import { NATIVE_CAPABILITIES, supportsWebGL2 } from './capabilities';
import { WebGL2Backend } from './backend/WebGL2Backend';
import { CoordinateSystem, type PaneBounds, type PriceScale } from './core/CoordinateSystem';
import { beginPlotFrame, pinPlotCanvas } from './core/plotDirection';
import { Scheduler, InvalidateLevel, repaintsData, repaintsChrome } from './core/Scheduler';
import { Animator, EaseSetting, easeToward } from './core/Animator';
import { InputController } from './core/InputController';
import { KeyboardController } from './core/KeyboardController';
import { SceneGraph, paneLogScale, paneScaleMode, paneInvert, percentScaleFor, percentScaleForModel, type PaneNode, type HighlightArea, type SessionZones, type ScaleMode } from './core/SceneGraph';
import { clampBarSpacing, defaultViewport, MIN_BAR_SPACING, MAX_BAR_SPACING, type ViewportState } from './core/ViewportState';
import { Canvas2dBackend } from './backend/Canvas2dBackend';
import type { IRenderBackend } from './backend/IRenderBackend';
import { ChromeRenderer } from './chrome/ChromeRenderer';
import { PriceAxisTickSource } from './chrome/priceAxisTicks';
import { LabelTooltip } from './chrome/LabelTooltip';
import { AXIS_MASTER_W, AXIS_MERGED_W } from './chrome/axisLayout';
import { CrosshairRenderer } from './chrome/CrosshairRenderer';
import { SettingsDialog } from './chrome/SettingsDialog';
import { UserDrawingController } from './drawings/UserDrawingController';
import { IndicatorDrawingSlices, mergeSlices } from './drawings/IndicatorDrawingSlices';
import { createProjector } from './drawings/Projector';
import type { Projector, SnapMode } from '../../core/drawings';
import type { IDrawingsRendererPort } from '../../core/drawings';
import { formatAxisValue, formatPriceLabel } from './chrome/ticks';
import { tickDecimals } from '../../core/format/numbers';
import { displayZone, zonedDate } from './chrome/tz';
import { computePaneScale, expandScaleByPixels, overlaySeriesRange } from './core/autoscale';
import { mergeTradeMarkersState, tradesPriceHints, type TradeMarkerHints } from '../shared/trade-markers';
import { markGroupOwnVisible, markGroupVisible, mergeMarksState } from '../shared/marks-state';
import { effectiveMarkGroups } from './chrome/marks/layout';
import { MarkPopover } from './chrome/marks/MarkPopover';
import { MARK_PULSE_MS } from './chrome/marks/paint';
import type { MarkClickEvent, MarkGroup, TimelineMark } from '../../core/marks/types';
import { rescaleAround, shiftScale } from './core/manualScale';
import { resizeSplit, type PaneSplit } from './core/paneResize';
import { type ChartConfig, CHART_CONFIG_VERSION, factoryResetConfig, followThemeColors, themeColorFollower, columnsColorFollower, columnsDefaultColors, mergeConfig, BASELINE_TOP_LINE, BASELINE_BOTTOM_LINE, BASELINE_FILL_ALPHA, BASELINE_FILL_ALPHA_FAR, withAlpha, priceStyleIds, basePaintingOf, candleOverrideFor, effectiveCandlePaint, sanitizeCrosshairOverride } from './core/chartConfig';
import { BackdropRenderer } from './backdrop/BackdropRenderer';
import { VolumeRenderer, VOLUME_PANE_FILL_FRAC } from './volume/VolumeRenderer';
import { rendererLayers, foldBaseModulation, type RendererLayerArgs, type RendererLayerDefinition, type RendererLayerInstance, type BasePaintingModulation } from './layers';
import { allotSideStrips, sideStripEdgeX, sideStripsWidth, widestColumn, type SideStripEdge, type SideStripRequest, type SideStripSlot } from './sideStrips';
import { stackLayers } from './core/layerStacking';
import { layerAbove, layerBelow, loweredZ, priceStack, raisedZ, untie, type StackEntry } from './core/overlayStack';
import { applyAttributionMarkTheme, attributionMarkColor, createAttributionMark, createCustomMark } from './chrome/AttributionMark';
import { rasterizeOverlay } from '../shared/dom-raster';
import type { HostSettingsSection } from './chrome/SettingsDialog';
import { settingsIdCatalog } from './chrome/settings-visibility';
import { VpvrRenderer } from './vpvr/VpvrRenderer';
import { DARK_THEME, LIGHT_THEME, registeredThemeIdOf } from '../../core/theme';
import { isDarkColor } from '../../core/color';
import { iconAt } from '../../core/icons';
import { BEARISH, BULLISH } from '../../core/palette';
import { applyChromeTokens } from '../shared/theme-tokens';

/** A vertically-scalable window: a pane's master scale or a merged indicator's own scale.
 *  Both expose the same four fields, so axis-drag / reset work uniformly on either. */
type ScaleHolder = { scale: PriceScale; scaleTarget: PriceScale; manualScale: PriceScale | null; initialized: boolean };

/** One mounted SDK layer (see `NativeRenderer.extLayers`). */
interface ExtLayer {
    def: RendererLayerDefinition;
    instance: RendererLayerInstance;
    canvas: HTMLCanvasElement;
    /** The native-data channel this entry paints (`def.id` for the base entry). */
    channel: string;
    /** The indicator instance this entry is dedicated to (null = the base entry). */
    owner: string | null;
    /** True after the entry rendered an active frame — drives one deactivation frame when a gated layer turns off. */
    wasActive?: boolean;
}

const PRICE_PANE_ID = 'price';
const WEAK_SNAP_PX = 8; // 'weak' magnet only snaps when a candle point is within this many px of the cursor
const TRANSPARENT = 'rgba(0,0,0,0)'; // default area/baseline fill edge (fades out)
const RIGHT_AXIS_W = AXIS_MASTER_W; // px reserved on the right for one price-axis column (the pane master scale)
const AXIS_COL_W = AXIS_MERGED_W; // px width of each EXTRA merged-indicator scale column, added right of the master
const COLLAPSED_PANE_H = 26; // px height of a collapsed pane's strip (legend + expand affordance)
const TIME_AXIS_H = 22; // px reserved at the bottom for the time axis
// ── "scroll to most recent bar" affordance (bottom-right, shown only when the latest bar is off-screen and the cursor is nearby) ──
// Size/border match the playground drawing-toolbar collapse toggle (`.toolbar-toggle`).
const SCROLL_BTN_SIZE = 26; // px — width & height (`.toolbar-toggle`)
const SCROLL_BTN_SIZE_TOUCH = 24; // px — the mobile variant; a hair under the desktop affordance
const SCROLL_BTN_RADIUS = 5; // px — border-radius (`.toolbar-toggle`)
const SCROLL_BTN_SHADOW = '0 2px 8px rgba(0,0,0,0.4)'; // box-shadow (`.toolbar-toggle`)
const SCROLL_BTN_ICON_PX = 12; // px — icon box (`.toolbar-toggle` font-size / FA glyph size)
const SCROLL_BTN_RIGHT_INSET = 12; // px the button sits left of the price-axis gutter's inner edge
const SCROLL_BTN_RIGHT = RIGHT_AXIS_W + SCROLL_BTN_RIGHT_INSET; // initial offset (single-column scale); widened at runtime for merged scales
const SCROLL_BTN_BOTTOM = TIME_AXIS_H + 14; // px from the plot's bottom edge — the corner slot also used by the opt-in `settings` gear (off by default)
const SCROLL_BTN_PROXIMITY_PX = 120; // the button reveals only while the cursor is within this radius of its center
const MIN_VISIBLE_BARS = 2; // never zoom/pan so far that fewer than this many candles stay on screen (the only pan limit)
// (The animation time-constants — zoom, fling, scroll, autoscale, live-bar glides — are
// host-configurable through `VelaOptions.animations`; their defaults live in core/options.)
// After the candle reveal the indicator models fade in over this long (capped at the reveal's own duration).
const INTRO_MODEL_FADE_MS = 350;
// Fling ends when on-screen motion drops below this (PIXELS/ms). Kept in pixel units
// so the stop point is zoom-invariant + agrees with InputController's FLING_MIN_SPEED.
const FLING_STOP_PX = 0.02;
const MARK_FLASH_MS = 220; // a content-less mark click's filled flash — the acknowledgement when no popup opens

/** The frame clock (ms) the mark lane's hover pulse and click flash run on. */
function frameNow(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
// Price-axis drag sensitivity: the visible price SPAN scales by e^(Δpx·k) — drag down
// (Δpx>0) expands the span (zoom out), drag up compresses it (zoom in). Kept low so a
// rescale takes a deliberate, sizeable drag (~2× over ~170px) rather than a twitch.
const PRICE_SCALE_K = 0.004;
// Keyboard zoom step: barSpacing scales by e^(±k) per +/- press (a clear, single notch).
const KEY_ZOOM_STEP = 0.2;
// Pixel half-thickness of a pane separator's hover/drag hit zone (the visible line is 1px;
// this widens it to a comfortable ~8px grab target on either side).
const SEPARATOR_HIT_PX = 4;
/** The same for the edge of a side strip, which stands upright beside the price scale: a finger
 *  gets more, as it cannot be shown the line first. */
const STRIP_EDGE_HIT_PX = 4;
const STRIP_EDGE_TOUCH_PX = 12;

/**
 * The from-scratch "native" renderer (canvas2d backend in P0/P1/P2; hand-rolled
 * WebGL2 added in P3 behind the same backend seam). P0 implements the full
 * `IChartRenderer` surface but only the foundation is live: layered DOM, the
 * shared CoordinateSystem, the invalidation scheduler, pane layout, and
 * pointer/wheel pan-zoom over a placeholder grid. Series/fills/drawings/axes/
 * crosshair/inputs land in P1–P2.
 */
const TEXT = {
    chartSettings: msg('chart.settingsButton', 'Chart settings'),
    scrollToLatest: msg('chart.scrollToLatest.label', 'Scroll to most recent bar'),
    scrollToLatestTitle: msg('chart.scrollToLatest.title', 'Scroll to most recent bar (Alt+Shift+→)'),
    mainChart: msg('chart.pane.mainChart', 'Main chart'),
    pane: msg('chart.pane.numbered', 'Panel {n}'),
    keyboardHelp: msg(
        'chart.a11y.keyboardHelp',
        'Interactive price chart. Use Left/Right arrows to move between bars, Shift+Arrow to pan, plus/minus to zoom, Home/End to jump, 0 to reset.',
    ),
    barSummary: msg('chart.a11y.barSummary', 'Open {open}, High {high}, Low {low}, Close {close}'),
    valueSummary: msg('chart.a11y.valueSummary', '{name} {value}'),
};

export class NativeRenderer implements IChartRenderer {
    readonly capabilities: RendererCapabilities = NATIVE_CAPABILITIES;

    private theme!: VelaTheme;
    // The app "chrome" surface (drawing toolbar + in-chart dialogs): background + text.
    // Owned by the app theme alone (mount/setTheme) — config-level background/text edits
    // (settings dialog, persisted configs) recolor the plot AND the axis scales (see
    // axisSurface), but never the toolbar/dialog chrome.
    /** The app theme as given, before the config's candle colors: what the settings
     *  dialog's theme choice identifies. */
    private appTheme: VelaTheme = DARK_THEME;
    /** The plot background someone chose (settings dialog, `applyConfig`, a restored config);
     *  `null` follows the app theme. Kept through theme switches (see {@link plotTheme}). */
    private chosenBackground: string | null = null;
    /** The text color someone chose, with the background it was chosen on; `null` follows
     *  the theme. Shown while it reads on the background (see {@link plotTheme}). */
    private chosenText: { color: string; on: string } | null = null;
    /** The font someone chose; `null` follows the app theme. */
    private chosenFontFamily: string | null = null;
    private surfaceBackground = DARK_THEME.background;
    private surfaceTextColor = DARK_THEME.textColor;
    private wrapper!: HTMLDivElement; // outer root: holds the left toolbar gutter + the plot sub-container
    /** The chart's translator (null until the chart hands it over: English then). */
    private i18n: Translator | null = null;
    /** `lang`/`dir` the wrapper carries — null leaves the attribute to the host page. */
    private rootAttrs: RendererRootAttributes = { lang: null, dir: null };
    private plot!: HTMLDivElement; // the plot area (canvases + DOM overlays), inset to the right of the toolbar gutter
    private toolbarGutter = 0; // px reserved on the left for the docked drawings toolbar (0 when hidden)
    private mountContainer: HTMLElement | null = null; // the host-owned element mount() renders into
    private backdropCanvas!: HTMLCanvasElement; // session highlights + gridlines, the pile's very bottom
    private dataCanvas!: HTMLCanvasElement;
    private volumeCanvas!: HTMLCanvasElement; // bottom-anchored volume columns above grid/candles
    private vpvrCanvas!: HTMLCanvasElement; // visible-range volume profile (above candles, right edge)
    private chromeCanvas!: HTMLCanvasElement;
    private drawingsCanvas!: HTMLCanvasElement;
    private cursorCanvas!: HTMLCanvasElement;
    private overlayRoot!: HTMLDivElement;
    /** The host-styleable twin of the `shadeRight` veil (`.vela-shade-right`), directly under
     *  the cursor canvas; hidden whenever the crosshair layer paints no veil. */
    private shadeRightEl: HTMLDivElement | null = null;
    /** The veil geometry last written to {@link shadeRightEl} ('' = hidden) — the DOM is
     *  touched only when it changes, never on a plain pointer move. */
    private shadeRightSig = '';
    private userDrawings: UserDrawingController | null = null;
    /** One price-axis tick source for the gridlines (backdrop) and the labels (chrome). */
    private readonly priceAxisTicks = new PriceAxisTickSource();
    private readonly backdropRenderer = new BackdropRenderer(this.priceAxisTicks);
    private readonly volumeRenderer = new VolumeRenderer();
    /** SDK renderer layers instantiated at mount ({@link registerRendererLayer}). */
    /**
     * The mounted SDK layers. One BASE entry per registered definition that can receive base
     * traffic (pure `multiInstance` native indicators skip the idle base entry and mount a
     * dedicated entry per indicator instance), plus one DEDICATED entry per mounted native
     * indicator whose model names its own channel (`native.channel`): same definition, its
     * own canvas, reading that instance's channel and following that instance's pane and z
     * key. `channel` is unique across the array.
     */
    private extLayers: ExtLayer[] = [];
    /** Registered layer definitions captured at mount (used to look up defs for `multiInstance` types without keeping an idle base entry). */
    private layerDefs = new Map<string, RendererLayerDefinition>();
    /** Last applied layer-canvas order (ids below + above the data canvas) — re-slotted only on change. */
    private layerOrderSig = '';
    // The attribution mark (see chrome/AttributionMark + the NOTICE file): default-on;
    // disabling requires an equivalent visible attribution elsewhere in the host UI.
    private attributionEl: HTMLElement | null = null;
    private attributionEnabled = true;
    /** Host-supplied mark shown INSTEAD of the built-in one (`attribution: '<html>'`). */
    private attributionHtml: string | null = null;
    private readonly vpvrRenderer = new VpvrRenderer();
    private resizeObserver: ResizeObserver | null = null;
    private dprMedia: MediaQueryList | null = null;
    /** Plot size in INTEGER device px, as last reported by the resize observer's
     *  device-pixel-content-box — the browser's own statement of how many device pixels
     *  it paints the plot into. `null` until the first report or where the box type is
     *  unsupported (WebKit); syncSize then falls back to rounding the client rect. */
    private plotDeviceSize: { width: number; height: number } | null = null;
    /** Current plot backing-store and CSS dimensions from `syncSize()`, reused when lazily backing an inactive canvas. */
    private plotBackingWidth = 0;
    private plotBackingHeight = 0;
    private plotCssWidth = 0;
    private plotCssHeight = 0;
    /** Effective device pixel ratio cap (`null` = uncapped). */
    private maxDpr: number | null = null;
    /** WebGL2 hardware MSAA policy (`false` default, `'auto'` disables MSAA at DPR ≥ 2, `true` enables). */
    private webglAntialiasMode: WebGLAntialias = false;
    /** True while canvases are shrunk and frame scheduling is paused via {@link setSuspended}. */
    private suspended = false;
    /** 2D canvases listening for `contextrestored` so Chrome 2D context recovery repaints automatically. */
    private readonly restored2dCanvases = new Set<HTMLCanvasElement>();
    private readonly on2dContextRestored = (): void => {
        this.scheduler?.invalidate(InvalidateLevel.Full);
    };

    private readonly coords = new CoordinateSystem();
    private readonly scene = new SceneGraph();
    private backend!: IRenderBackend; // chosen at mount (WebGL2 if available, else canvas2d)
    private backendMode: NativeBackend = 'auto';
    private glowAmount = 0; // WebGL2 neon-glow intensity (canvas2d ignores it)
    private readonly chrome = new ChromeRenderer(this.priceAxisTicks);
    /** Prepaints each indicator's Pine drawings into interleave slices at the model's z. */
    private readonly indicatorSlices = new IndicatorDrawingSlices();
    /** Hover tooltips for Pine labels (canvas hit-rects collected by the chrome layer). */
    private labelTooltip: LabelTooltip | null = null;
    /** The timeline-mark popup (a kit Popover anchored on a lane glyph); null before mount. */
    private markPopover: MarkPopover | null = null;
    /** How the fanned mark stack was opened: a hover folds when the pointer leaves, a tap only on a tap elsewhere. */
    private marksExpandedBy: 'hover' | 'tap' = 'hover';
    /** The rAF loop keeping the chrome repainting while a lane glyph pulses (hover) or flashes (click); null when idle. */
    private markPulseRaf: number | null = null;
    private readonly markClickCbs = new Set<(e: MarkClickEvent) => void>();
    private readonly crosshairLayer = new CrosshairRenderer();
    private scheduler!: Scheduler;
    /** The second pulse the countdown-to-bar-close chip ticks on: the host's (`setWallClock`)
     *  when one is wired, else the renderer's own second-aligned clock. */
    private hostClock: WallClock | null = null;
    private ownClock: SecondClock | null = null;
    /** Live subscription to the pulse while the countdown is on; null when off. */
    private countdownUnsub: Unsubscribe | null = null;
    private animator!: Animator;
    private input!: InputController;
    private inputsUI!: InputsUI;
    private symbolPicker: SymbolPickerFn | null = null;
    /** Indicator titles (the legend rows) shown — held here so a remount re-applies it. */
    private indicatorTitlesOn = true;
    /** Plot values beside the legend titles shown — held here so a remount re-applies it. */
    private indicatorValuesOn = true;
    /** Host-contributed legend actions — held here so a rebuild of the legend re-wires them. */
    private legendActionsProvider: ((indicatorId: string) => LegendActionView[]) | null = null;
    private drawingActionsProvider: ((drawingId: string) => DrawingActionView[]) | null = null;
    /** Host-contributed legend callouts — held here so a rebuild of the legend re-wires them. */
    private legendCalloutsProvider: ((indicatorId: string) => LegendCalloutView[]) | null = null;
    /** Host override of the legend's fold toggle — held here so a remount re-applies it. */
    private legendOverviewAction: (() => void) | null = null;
    /** Host opener of indicator settings — held here so a rebuild of the legend re-wires it. */
    private indicatorSettingsOpener: ((indicatorId: string) => boolean) | null = null;
    /** The chart's saved indicator settings (the settings dialog's Templates menu). */
    private indicatorPresets: IndicatorPresetsUi | null = null;
    // ── keyboard navigation / accessibility (item 11) ──
    private keyboard: KeyboardController | null = null;
    private keyboardEnabled = true;
    /** Drawings layer self-serves Ctrl+Z/Y (see the `historyChords` feature). */
    private historyChordsEnabled = true;
    private liveRegion: HTMLDivElement | null = null;

    // ── animation state: one ease time-constant per motion (0 = off), each remembering the
    // host's duration so the config's on/off switches restore it (see EaseSetting) ──
    private readonly animZoom = new EaseSetting(ZOOM_EASE_DEFAULT_MS); // wheel-zoom glide
    private readonly animPan = new EaseSetting(PAN_INERTIA_DEFAULT_MS); // inertial-pan velocity decay
    private readonly animScroll = new EaseSetting(SCROLL_EASE_DEFAULT_MS); // scroll-to-latest / panBy glide
    private readonly animAutoscale = new EaseSetting(AUTOSCALE_EASE_DEFAULT_MS); // autoscale glide during zoom/fling
    private readonly animLiveBar = new EaseSetting(LIVE_BAR_EASE_DEFAULT_MS, 0); // forming-bar OHLC glide; ships off
    // Brand default candles.
    private candleUp = BULLISH;
    private candleDown = BEARISH;
    // ── intro reveal (plays once when candles first appear) ──
    private intro: IntroAnimation = { style: 'settle', duration: INTRO_DURATION_DEFAULT_MS };
    private introOnStyle: IntroStyle = 'settle'; // the style the config's on/off switch restores
    private introPlayed = false;
    private introRaf: number | null = null;
    /** The load affordance (three pulsing dots) — up while the host reports a bar load in
     *  flight with nothing painted (first load, market switch). Rebuilt per show, so it
     *  picks up the current theme without a setTheme hook. */
    private loadingEl: HTMLElement | null = null;
    private modelAlpha = 1; // indicator-model opacity: 0 during the candle reveal, fades to 1 after
    private targetBarSpacing = 0; // eased zoom target
    private zoomAnchorLogical = 0; // logical kept pinned under the cursor while zooming
    private zoomAnchorX = 0; // pixel the anchor logical is pinned to
    private zoomAnchorMode: 'cursor' | 'right' = 'right'; // wheel-zoom anchor (right edge by default, the common idiom)
    private panVelocity = 0; // inertial rightOffset velocity (logical units / ms)
    private snapScalesOnce = false; // snap pane/indicator scales on the next computeScales pass (hard re-frame, symbol switch)
    private easeAutoscaleOnce = false; // ease pane/indicator scales only on user pan gestures (never on TF switch, setVisibleRange, or ticks)

    private bars: OHLCV[] = [];
    private didInitialFit = false;
    /** A data-tier paint has happened (scales + drawing resolvers are real) — gates the
     *  cheap chrome-only repaint so it never draws over placeholder state. */
    private paintedData = false;

    private skeletonClockMs = 0; // monotonic clock for the loading-skeleton pulse (advanced per animator frame)
    private candleBodyAlpha = 1; // candle body-fill opacity (constant; style layers may modulate later)
    private candleStructureAlpha = 1; // candle wick+border opacity (fades only partway, keeping a skeleton)
    private lastPointer: { x: number; y: number } | null = null; // last plot-relative pointer (re-tests the hovered row after a pan/zoom)

    // ── volume layers (bottom-anchored columns + visible-range profile; driven by their native indicators) ──
    private volumeActive = false; // a volume native indicator is mounted
    private volumeHidden = false; // …but hidden via its legend eye (config kept)
    private vpvrActive = false; // a VPVR native indicator is mounted
    private vpvrHidden = false; // …but hidden via its legend eye (config kept)

    // ── live (forming) bar easing: the last bar's high/low/close glide toward each tick instead of snapping ──
    private liveEaseTime = 0; // open-time of the bar currently being eased (0 = none)
    private liveEaseHigh = 0;
    private liveEaseLow = 0;
    private liveEaseClose = 0;

    // ── axis-drag / manual-scale (price-axis rescale + vertical price pan) ──
    private axisDragEnabled = true;
    // The preference survives series replacements. The frozen bounds belong to one series only.
    private priceAuto = true;
    private freePanOn = false;
    private freePanTrigger: Exclude<FreePanTrigger, boolean> = 'drag';
    private scaleDragHolder: ScaleHolder | null = null; // pane master OR merged-indicator scale being dragged
    private scaleDragHeight = 0; // the grabbed pane's pixel height (for vertical-pan math)
    private scaleDragStart: PriceScale | null = null; // its price window when the gesture began

    // ── pane resize (drag the separator between stacked panes) ──
    private paneResizeEnabled = true;
    private resizeAbove: PaneNode | null = null; // pane just above the dragged separator
    private resizeBelow: PaneNode | null = null; // pane just below it
    private resizeSplitStart: PaneSplit | null = null; // the two panes' shared span when the drag began
    private resizeStartAboveWeight = 0; // the upper pane's weight when the drag began
    /** The user drawings take part in pointer input (the runtime `drawingsInteractive` feature). */
    private drawingsInteractive = true;
    private hoverSeparatorY: number | null = null; // pixel y of the separator under the cursor (drives its hover highlight)

    // ── pane management (merge / reorder / collapse / maximize) ──
    private maximizedPaneId: string | null = null; // pane filling the plot (others hidden), or null
    private rightAxisW = RIGHT_AXIS_W; // total right-gutter width (the price scales, then the layers' side strips)
    private scalesW = RIGHT_AXIS_W; // the price scales' part of it (master column + merged-scale columns)
    /** The strips SDK layers keep right of the price scales, as last laid out. */
    private sideStrips: SideStripSlot<ExtLayer>[] = [];
    private sideStripsW = 0;
    /** The strips changed the data area this frame: the new visible range is told once it is painted. */
    private stripsMoved = false;
    /** One canvas for every strip, exactly as large as the room they take. */
    private stripCanvas: HTMLCanvasElement | null = null;
    /** The pointer over the strips: `x` from the first strip's left edge. */
    private stripPointer: { x: number; y: number } | null = null;
    /** The strip edge under the pointer, and the one being dragged. */
    private stripEdgeHover: SideStripEdge<ExtLayer> | null = null;
    private stripDrag: { edge: SideStripEdge<ExtLayer>; from: number; width: number | null } | null = null;
    private paneControls: PaneControls | null = null; // per-pane hover button cluster (top-right)
    private axisScaleButtons: AxisScaleButtons | null = null; // A/L hover buttons at the bottom of each pane's price scale
    private readonly paneActionCbs = new Set<(a: PaneAction) => void>();

    // ── data window (crosshair OHLC + per-series readout, pulled by host panels) ──
    private hoverLogical: number | null = null; // bar under the crosshair; null when off a bar

    // ── settings dialog (rich, serializable config — item 15) ──
    private settingsDialog: SettingsDialog | null = null;
    /** The host's visibility policy (setting ids hidden from the dialog) — instance
     *  state, never part of the persisted config. */
    private hiddenSettings: readonly string[] = [];
    /** Where modal dialogs mount — a HOST override (multi-chart shells pass their root
     *  so dialogs center globally instead of clipping inside one cell). Null = the plot. */
    private dialogHost: HTMLElement | null = null;
    private settingsButton: HTMLButtonElement | null = null;
    private settingsEnabled = false;

    // ── "scroll to most recent bar" button (bottom-right; shown only when the latest bar is scrolled off and the cursor is near) ──
    private scrollButton: HTMLButtonElement | null = null;
    private pointerNearScrollBtn = false; // cursor is within the reveal radius of the button
    private scrollTargetRO: number | null = null; // eased rightOffset target while gliding back to the latest bars
    // Distance (px) from the plot's bottom edge to the button — tracks the bottom-most EXPANDED
    // pane: when the lower sub-panes collapse it rides up into the open pane.
    private scrollBtnBottomPx = SCROLL_BTN_BOTTOM;
    // Distance (px) from the plot's right edge — clears the FULL scale gutter, which widens when a
    // pane carries merged (own-scale) columns; the constant only clears a single-column scale.
    private scrollBtnRightPx = SCROLL_BTN_RIGHT;

    // ── chrome size class (pushed by the host shell; see IChartRenderer.setLayoutMode) ──
    private layoutMode: 'mobile' | 'desktop' = 'desktop';

    private readonly viewportCbs = new Set<(r: VisibleRange) => void>();
    private readonly crosshairCbs = new Set<(e: CrosshairEvent) => void>();
    private readonly chartTypeSettingsCbs = new Set<(typeId: string, values: Record<string, unknown>) => void>();
    private readonly configChangedCbs = new Set<() => void>();
    /** The settings dialog's Canvas → Theme row raises the pick here; the host applies it. */
    private readonly themeSelectCbs = new Set<(theme: ThemeId) => void>();
    /** First-run config snapshot — what "Reset defaults" restores. */
    private factoryConfig: ChartConfig | null = null;
    /** The app theme {@link factoryConfig} was taken under: its candle colors are the snapshot's defaults. */
    private factoryTheme: VelaTheme = DARK_THEME;
    private hostSettingsSections: HostSettingsSection[] = [];
    private readonly clickCbs = new Set<(e: ClickEvent) => void>();
    private readonly axisLongPressCbs = new Set<(e: AxisLongPressEvent) => void>();
    private readonly inputChangeCbs = new Set<(e: InputChangeEvent) => void>();
    private readonly removeIndicatorCbs = new Set<(id: string) => void>();
    private readonly toggleVisibleCbs = new Set<(id: string, visible: boolean) => void>();
    private readonly legendValuesCbs = new Set<(change: { id: string; visible: boolean } | null) => void>();
    private readonly moveIndicatorCbs = new Set<(id: string, target: MoveTarget) => void>();
    private readonly priceStyleCbs = new Set<(style: PriceStyle) => void>();
    private readonly priceStyleWillChangeCbs = new Set<(from: PriceStyle, to: PriceStyle) => void>();
    /** The CHOSEN price style — the `priceStyle` feature, the config's `series.style`, what a
     *  save keeps. `scene.priceStyle` is the one DRAWN: this, or its fallback while the
     *  symbol's facts rule it out (see {@link setSymbolFacts}). */
    private chosenStyle: PriceStyle = 'candles';
    /** The active symbol's style-deciding facts; null while unknown (every style applies). */
    private symbolFacts: SymbolFacts | null = null;

    constructor(opts?: RendererDisplayOptions) {
        if (opts) {
            this.scene.showPriceLine = opts.currentPriceLine;
            this.scene.logScale = opts.logScale;
            this.backendMode = opts.nativeBackend;
            this.animZoom.set(opts.animZoom);
            this.animPan.set(opts.animPan);
            this.animScroll.set(opts.animScroll);
            this.animAutoscale.set(opts.animAutoscale);
            this.animLiveBar.set(opts.animLiveBar);
            this.setIntro(opts.animIntro);
            this.glowAmount = opts.glow;
            this.candleUp = opts.upColor;
            this.candleDown = opts.downColor;
            this.chosenStyle = opts.priceStyle;
            this.scene.priceStyle = opts.priceStyle;
            this.scene.basePainting = basePaintingOf(opts.priceStyle);
            this.scene.candleOverride = candleOverrideFor(opts.priceStyle, this.scene.style.chartTypes);
            if (typeof opts.priceAxisTicks === 'function') this.priceAxisTicks.setHook(opts.priceAxisTicks);
            if (opts.freePan !== undefined) this.applyFreePan(opts.freePan);
            if (opts.maxDevicePixelRatio !== undefined) this.maxDpr = normalizeMaxDevicePixelRatio(opts.maxDevicePixelRatio);
            if (opts.webglAntialias !== undefined) this.webglAntialiasMode = opts.webglAntialias === 'auto' ? 'auto' : Boolean(opts.webglAntialias);
        }
        // Seed a theme so getConfig()/applyConfig() work before mount (mount overwrites
        // it with the real, Vela-resolved theme). Candle colors follow opts.
        this.theme = this.deriveTheme(DARK_THEME);
    }

    readonly name = 'native';
    readonly features: readonly string[] = ['logScale', 'currentPriceLine', 'priceLabel', 'countdown', 'indicatorValueLabels', 'indicatorNameLabels', 'bidAskLabels', 'bidAskLines', 'quote', 'upColor', 'downColor', 'glow', 'animZoom', 'animPan', 'animScroll', 'animAutoscale', 'animLiveBar', 'intro', 'zoomAnchor', 'axisDrag', 'paneResize', 'freePan', 'candleZOrder', 'candleVisible', 'seriesOrder', 'highlights', 'sessionZones', 'gridlines', 'axisLabels', 'scaleMode', 'invertScale', 'scalePriceOnly', 'paneScales', 'autoScale', 'timezone', 'keyboard', 'historyChords', 'priceStyle', 'shownPriceStyle', 'priceBaseline', 'baselinePrice', 'previousClose', 'settings', 'attribution', 'dialogHost', 'tradeMarkers', 'marks', 'indicatorTitles', 'indicatorValues', 'crosshairOverride', 'drawingsInteractive', 'priceAxisTicks', 'maxDevicePixelRatio', 'webglAntialias'];

    /** Apply a render feature live — mutate the field + invalidate, no engine re-run. */
    applyFeature(key: string, value: unknown): void {
        switch (key) {
            case 'logScale':
                // `{ pane, value }` targets one pane; a bare boolean is the price pane (back-compat).
                if (value && typeof value === 'object') {
                    const v = value as { pane?: string; value?: unknown };
                    this.setPaneLog(v.pane ?? PRICE_PANE_ID, Boolean(v.value));
                    return; // setPaneLog invalidates
                }
                return this.setPaneLog(PRICE_PANE_ID, Boolean(value));
            case 'currentPriceLine':
                return this.setPriceFlag('showPriceLine', Boolean(value));
            case 'priceLabel':
                return this.setPriceFlag('showPriceLabel', Boolean(value));
            case 'countdown':
                return this.setPriceFlag('showCountdown', Boolean(value));
            case 'indicatorValueLabels':
                return this.setPriceFlag('showIndicatorValueLabels', Boolean(value));
            case 'indicatorNameLabels':
                return this.setPriceFlag('showIndicatorNameLabels', Boolean(value));
            case 'bidAskLabels':
            case 'bidAskLines': {
                const on = Boolean(value);
                const field = key === 'bidAskLabels' ? 'showBidAskLabels' : 'showBidAskLines';
                if (this.scene[field] === on) return;
                this.scene[field] = on;
                this.scheduler?.invalidate(InvalidateLevel.Chrome);
                // The host feeds the `quote` only while either shows: tell it the choice moved.
                this.emitConfigChanged();
                return;
            }
            case 'quote': {
                // A live feed: many changes a second, each only moving chips and lines on the
                // chrome canvas. Nothing to repaint while neither shows, or when it didn't move.
                const next = cleanQuote(value);
                const prev = this.scene.quote;
                this.scene.quote = next;
                if (next?.bid === prev?.bid && next?.ask === prev?.ask) return;
                if (this.scene.showBidAskLabels || this.scene.showBidAskLines) this.scheduler?.invalidate(InvalidateLevel.Chrome);
                return;
            }
            case 'upColor':
                this.candleUp = String(value);
                if (this.theme) this.theme = this.deriveTheme(this.theme);
                break;
            case 'downColor':
                this.candleDown = String(value);
                if (this.theme) this.theme = this.deriveTheme(this.theme);
                break;
            case 'glow':
                this.glowAmount = Number(value) || 0;
                if (this.backend && 'glow' in this.backend) (this.backend as unknown as { glow: number }).glow = this.glowAmount;
                break;
            case 'animZoom':
                this.animZoom.set(resolveEaseMs(value, ZOOM_EASE_DEFAULT_MS));
                return; // affects the next interaction only — nothing to repaint
            case 'animPan': {
                // `animPan` is the umbrella for pan motion: it also switches the programmatic
                // scroll glide on/off (at its own duration); `animScroll` tunes that one alone.
                const ms = resolveEaseMs(value, PAN_INERTIA_DEFAULT_MS);
                this.animPan.set(ms);
                this.animScroll.toggle(ms > 0);
                return;
            }
            case 'animScroll':
                this.animScroll.set(resolveEaseMs(value, SCROLL_EASE_DEFAULT_MS));
                return;
            case 'animAutoscale':
                this.animAutoscale.set(resolveEaseMs(value, AUTOSCALE_EASE_DEFAULT_MS));
                return; // a glide in flight finishes at the new rate (or snaps at 0)
            case 'animLiveBar': {
                const wasOn = this.animLiveBar.on;
                this.animLiveBar.set(resolveLiveBarEaseMs(value));
                if (this.animLiveBar.on !== wasOn) this.emitConfigChanged();
                return;
            }
            case 'intro': {
                this.setIntro(resolveIntro(value));
                if (this.intro.style) this.playIntro(); // setting it replays — used to compare styles from the console
                return;
            }
            case 'zoomAnchor':
                this.zoomAnchorMode = value === 'right' ? 'right' : 'cursor';
                if (this.input) this.input.rightEdgeZoom = this.zoomAnchorMode === 'right';
                return; // affects the next wheel-zoom only — nothing to repaint
            case 'axisDrag':
                this.axisDragEnabled = Boolean(value);
                if (this.input) this.input.axisDrag = this.axisDragEnabled;
                return; // affects the next gesture only — nothing to repaint
            case 'paneResize':
                this.paneResizeEnabled = Boolean(value);
                if (this.input) this.input.paneResize = this.paneResizeEnabled;
                return; // affects the next gesture only — nothing to repaint
            case 'freePan': {
                const wasOn = this.freePanOn;
                this.applyFreePan(value);
                if (this.freePanOn !== wasOn) this.emitConfigChanged();
                return;
            }
            case 'candleZOrder':
                this.scene.candleZ = Number(value) || 0;
                break;
            case 'candleVisible':
                this.scene.candlesHidden = value === false;
                break;
            case 'seriesOrder':
                this.applySeriesOrder(value);
                break;
            case 'highlights':
                this.scene.highlights = sanitizeHighlights(value);
                break;
            case 'sessionZones':
                // Session bands from the host's market calendar (pre/post or the single
                // extended phase); painted with the config's session colors. Null ⇒ the
                // market has no session structure.
                this.scene.sessionZones = sanitizeSessionZones(value);
                break;
            case 'gridlines':
                this.scene.showGrid = Boolean(value);
                break;
            case 'axisLabels':
                return this.setPriceFlag('showAxisLabels', Boolean(value));
            case 'scaleMode':
                // `{ pane, mode }` targets one pane; a bare string is the price pane (back-compat).
                if (value && typeof value === 'object') {
                    const v = value as { pane?: string; mode?: unknown };
                    this.setPaneScaleMode(v.pane ?? PRICE_PANE_ID, asScaleMode(v.mode));
                    return; // setPaneScaleMode invalidates
                }
                return this.setPaneScaleMode(PRICE_PANE_ID, asScaleMode(value));
            case 'invertScale':
                // `{ pane, value }` targets one pane; a bare boolean is the price pane.
                if (value && typeof value === 'object') {
                    const v = value as { pane?: string; value?: unknown };
                    this.setPaneInvert(v.pane ?? PRICE_PANE_ID, Boolean(v.value));
                    return; // setPaneInvert invalidates
                }
                return this.setPaneInvert(PRICE_PANE_ID, Boolean(value));
            case 'scalePriceOnly':
                return this.setPriceFlag('scalePriceOnly', Boolean(value));
            case 'autoScale':
                // Auto on ⇒ drop every pane's frozen window so autoscale resumes (same as
                // double-clicking the price axis). Auto off ⇒ freeze each pane's current
                // window into manual mode, unlocking vertical price pan/drag.
                for (const pane of this.scene.panes.values()) {
                    if (pane.kind !== 'price') pane.manualScale = value ? null : { ...pane.scale };
                }
                this.setPriceAuto(Boolean(value));
                break;
            case 'timezone':
                this.scene.timezone = typeof value === 'string' && value ? value : 'UTC';
                break;
            case 'priceStyle':
                this.setPriceStyle(isPriceStyle(value) ? value : 'candles');
                break;
            case 'priceBaseline':
                this.scene.baselineValue = value == null ? null : Number(value);
                break;
            case 'tradeMarkers':
                // Partial state merge ({ visible?, labels?, qty?, colors? }) — malformed fields drop.
                this.scene.tradeMarkers = mergeTradeMarkersState(this.scene.tradeMarkers, value);
                break;
            case 'marks':
                // `false`/`true` toggles the lane; `{ visible?, groups? }` merges partially (groups additive).
                this.scene.marks = mergeMarksState(this.scene.marks, value);
                this.markPopover?.close(); // the open cluster may just have been hidden
                break;
            case 'crosshairOverride':
                // Runtime-only (never in getConfig): a pick interaction restyles the cursor
                // and a reload can never leave it stuck. `null` restores the configured crosshair.
                this.scene.crosshairOverride = sanitizeCrosshairOverride(value);
                break;
            case 'drawingsInteractive':
                // Runtime-only (never in getConfig), like `crosshairOverride`: a pick takes the
                // plot's presses for itself, and a reload can never leave the drawings inert.
                this.drawingsInteractive = value !== false;
                if (this.input) this.input.drawings = this.drawingsInteractive;
                if (!this.drawingsInteractive) this.userDrawings?.clearHover();
                return; // affects the next gesture only — clearHover repaints what it drops
            case 'priceAxisTicks':
                // Runtime-only (a function never serializes into getConfig). Setting it again —
                // even the same function — drops the memoized ticks, so a host can refresh them.
                this.priceAxisTicks.setHook(typeof value === 'function' ? (value as PriceAxisTicksFn) : null);
                break;
            case 'keyboard':
                this.setKeyboardEnabled(Boolean(value));
                return; // owns its own DOM (focus/listeners/live region)
            case 'historyChords':
                // Off = the host keymap owns Ctrl+Z/Y (a unified app+drawings history);
                // the drawings layer stops consuming the chords so they bubble up.
                this.historyChordsEnabled = Boolean(value);
                if (this.userDrawings) this.userDrawings.historyChords = this.historyChordsEnabled;
                return; // keyboard-path only — nothing to repaint
            case 'settings':
                this.setSettingsEnabled(Boolean(value));
                return; // owns its own DOM (gear button + dialog)
            case 'indicatorTitles':
                // Show/hide the indicator legend rows chart-wide (the settings dialog's
                // Indicators toggle drives it through the host section).
                this.indicatorTitlesOn = value !== false;
                this.inputsUI?.setTitlesVisible(this.indicatorTitlesOn);
                return; // own DOM, no repaint needed
            case 'indicatorValues':
                // Show/hide the plot values beside every legend title (the settings dialog's
                // Indicators → Values toggle); clears any per-row context-menu overrides.
                this.indicatorValuesOn = value !== false;
                this.inputsUI?.setValuesVisible(this.indicatorValuesOn);
                for (const cb of this.legendValuesCbs) cb(null);
                return; // own DOM, no repaint needed
            case 'attribution':
                // `false` hides it, `true` restores the built-in mark, a non-empty STRING
                // puts the host's own mark in that corner (see the NOTICE).
                this.attributionHtml = typeof value === 'string' && value.trim() ? value : null;
                this.attributionEnabled = this.attributionHtml !== null || Boolean(value);
                this.rebuildAttribution();
                return; // own DOM, no repaint needed
            case 'dialogHost':
                // The element the dialogs mount in (chart, indicator and drawing settings);
                // they show over the page from there. A multi-chart shell passes its root:
                // in a cell they would stack under the cells beside it. Runtime-only, never
                // part of the cosmetic config template.
                this.dialogHost = value instanceof HTMLElement ? value : null;
                this.settingsDialog?.close();
                this.settingsDialog = null; // recreated lazily against the new host
                this.inputsUI?.setDialogHost(this.dialogHost);
                return; // own DOM, no repaint needed
            case 'maxDevicePixelRatio': {
                const next = normalizeMaxDevicePixelRatio(value);
                if (next === this.maxDpr) return;
                this.maxDpr = next;
                if (!this.suspended && this.wrapper) {
                    this.maybeReconcileWebglAntialias();
                    this.syncSize();
                }
                return;
            }
            case 'webglAntialias': {
                const next: WebGLAntialias = value === 'auto' ? 'auto' : Boolean(value);
                if (next === this.webglAntialiasMode) return;
                this.webglAntialiasMode = next;
                if (!this.suspended && this.wrapper) this.maybeReconcileWebglAntialias();
                return;
            }
            default:
                return;
        }
        this.scheduler?.invalidate(InvalidateLevel.Full);
    }

    readFeature(key: string): unknown {
        switch (key) {
            case 'logScale': return this.scene.logScale;
            case 'currentPriceLine': return this.scene.showPriceLine;
            case 'priceLabel': return this.scene.showPriceLabel;
            case 'countdown': return this.scene.showCountdown;
            case 'indicatorValueLabels': return this.scene.showIndicatorValueLabels;
            case 'indicatorNameLabels': return this.scene.showIndicatorNameLabels;
            case 'bidAskLabels': return this.scene.showBidAskLabels;
            case 'bidAskLines': return this.scene.showBidAskLines;
            case 'quote': return this.scene.quote ? { ...this.scene.quote } : null;
            case 'upColor': return this.candleUp;
            case 'downColor': return this.candleDown;
            case 'glow': return this.glowAmount;
            case 'animZoom': return this.animZoom.tau;
            case 'animPan': return this.animPan.tau;
            case 'animScroll': return this.animScroll.tau;
            case 'animAutoscale': return this.animAutoscale.tau;
            case 'animLiveBar': return this.animLiveBar.tau;
            case 'intro': return this.intro.style;
            case 'zoomAnchor': return this.zoomAnchorMode;
            case 'axisDrag': return this.input ? this.input.axisDrag : this.axisDragEnabled;
            case 'paneResize': return this.input ? this.input.paneResize : this.paneResizeEnabled;
            case 'freePan': return this.freePanOn ? (this.freePanTrigger === 'drag' ? true : this.freePanTrigger) : false;
            case 'candleZOrder': return this.scene.candleZ;
            case 'candleVisible': return !this.scene.candlesHidden;
            case 'seriesOrder': return this.scene.indicatorZOrder();
            case 'highlights': return this.scene.highlights;
            case 'sessionZones': return this.scene.sessionZones;
            case 'gridlines': return this.scene.showGrid;
            case 'axisLabels': return this.scene.showAxisLabels;
            case 'scaleMode': return this.scene.scaleMode;
            case 'invertScale': return this.scene.invertScale;
            case 'scalePriceOnly': return this.scene.scalePriceOnly;
            case 'paneScales': return this.paneScaleInfos();
            case 'autoScale': return this.priceAuto;
            case 'timezone': return this.scene.timezone;
            case 'priceStyle': return this.chosenStyle;
            // READ-ONLY: the style the chart DRAWS — `priceStyle`, or the close-based
            // fallback while the symbol's facts rule it out. Writes are ignored.
            case 'shownPriceStyle': return this.scene.priceStyle;
            case 'priceBaseline': return this.scene.baselineValue;
            case 'baselinePrice': {
                // READ-ONLY: the RESOLVED baseline reference price the paint splits on —
                // the explicit `priceBaseline` when set, else the configured level% of the
                // price pane's current range. Host chrome coloring by baseline position
                // (a status line's value ink) compares against this.
                const price = this.scene.panes.get(PRICE_PANE_ID);
                return price ? this.scene.baselinePriceFor(price.scale) : this.scene.baselineValue;
            }
            case 'previousClose': {
                // READ-ONLY: the close of the bar before the one the readouts show — the bar
                // under the crosshair, else the latest; null on the first bar. Host chrome
                // coloring by change (the columns style's status line ink) compares against it.
                const idx = this.hoverLogical ?? this.bars.length - 1;
                const prev = this.bars[idx - 1];
                return prev && Number.isFinite(prev.close) ? prev.close : null;
            }
            case 'tradeMarkers': return { ...this.scene.tradeMarkers, colors: { ...this.scene.tradeMarkers.colors } };
            case 'marks': return { visible: this.scene.marks.visible, groups: { ...this.scene.marks.groups } };
            case 'crosshairOverride': return this.scene.crosshairOverride ? { ...this.scene.crosshairOverride } : null;
            case 'drawingsInteractive': return this.drawingsInteractive;
            case 'priceAxisTicks': return this.priceAxisTicks.hook;
            case 'keyboard': return this.keyboardEnabled;
            case 'historyChords': return this.historyChordsEnabled;
            case 'settings': return this.settingsEnabled;
            case 'indicatorTitles': return this.indicatorTitlesOn;
            case 'indicatorValues': return this.indicatorValuesOn;
            case 'attribution': return this.attributionHtml ?? this.attributionEnabled;
            case 'dialogHost': return this.dialogHost ?? undefined;
            case 'maxDevicePixelRatio': return this.maxDpr;
            case 'webglAntialias': return this.webglAntialiasMode;
            default: return undefined;
        }
    }

    /**
     * Native-layer data push (see `setNativeData` on the port), keyed by native type. A chart-type
     * indicator pushes its per-bar order-flow (revealed under the candles on zoom); the volume + VPVR
     * indicators push their layer CONFIG only — both layers read the chart's bars each frame.
     */
    setNativeData(type: string, data: unknown): void {
        if (type === 'volume') {
            this.scene.volumeLayer = (data as VolumeLayerData | undefined) ?? null;
            this.scheduler?.invalidate(InvalidateLevel.Light);
        } else if (type === 'vpvr') {
            this.scene.vpvrLayer = (data as VpvrLayerData | undefined) ?? null;
            this.scheduler?.invalidate(InvalidateLevel.Light);
        } else if (type.endsWith('-pending')) {
            // The loading protocol of an SDK layer channel: `<id>-pending` = ranges still on their way.
            this.scene.nativePending.set(type.slice(0, -'-pending'.length), (data as ReadonlyArray<readonly [number, number]> | undefined) ?? []);
            this.scheduler?.invalidate(InvalidateLevel.Light);
        } else {
            // A generic SDK layer channel (chart-type data engines push here via host.pushData).
            this.scene.nativeData.set(type, data);
            this.scheduler?.invalidate(InvalidateLevel.Light);
        }
    }

    /** Reflect an indicator's live status (loading / live / idle) in its legend row. */
    setIndicatorStatus(handle: IndicatorRenderHandle, status: IndicatorStatus): void {
        this.inputsUI.setStatus(handle.id, status);
    }

    /**
     * The host reports a bar load in flight with nothing painted (first load, market switch —
     * see the port): three small dots pulse at the center of the plot. Web-Animations-driven,
     * so no stylesheet crosses the renderer boundary; pointer-transparent, and removed (not
     * hidden) on clear so a re-show picks up the current theme.
     */
    setLoading(loading: boolean): void {
        // Tables need no special handling here: they paint through the interleave slices,
        // and the backend paints nothing on an emptied (bar-less) chart.
        if (!loading || !this.wrapper) {
            this.removeLoading();
            return;
        }
        if (this.loadingEl) return;
        const doc = this.wrapper.ownerDocument;
        const el = doc.createElement('div');
        el.className = 'vela-loading'; // stable hook for probes and host styling
        Object.assign(el.style, {
            position: 'absolute',
            inset: '0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '7px',
            pointerEvents: 'none',
        });
        for (let i = 0; i < 3; i += 1) {
            const dot = doc.createElement('span');
            Object.assign(dot.style, { width: '7px', height: '7px', borderRadius: '50%', background: this.chromeTheme().textColor, opacity: '0.15' });
            // Staggered phases via negative delays — every dot animates from the first frame.
            dot.animate([{ opacity: 0.12 }, { opacity: 0.55 }], { duration: 800, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out', delay: -i * 260 });
            el.appendChild(dot);
        }
        this.wrapper.appendChild(el); // appended last ⇒ above the canvases, still under dialogs
        this.loadingEl = el;
    }

    /** Take the loading dots down, their animations (and any a host drew into them) first. */
    private removeLoading(): void {
        const el = this.loadingEl;
        if (!el) return;
        stopAnimations(el);
        el.remove();
        this.loadingEl = null;
    }

    /**
     * Set the active symbol's tick size so the price axis shows the instrument's true
     * precision (see the port). Undefined / non-positive ⇒ fall back to the zoom formula.
     */
    setPricePrecision(mintick: number | undefined): void {
        const m = typeof mintick === 'number' && mintick > 0 ? mintick : undefined;
        if (m === this.scene.priceMintick) return;
        this.scene.priceMintick = m;
        this.scheduler?.invalidate(InvalidateLevel.Full);
    }

    /** Port surface: the active symbol's style-deciding facts. A chosen style they rule out
     *  draws as its fallback, and an open settings dialog re-greys its style list. */
    setSymbolFacts(facts: SymbolFacts | null): void {
        const pipChanged = this.symbolFacts?.pipsize !== facts?.pipsize; // measure labels count in pips
        this.symbolFacts = facts ? { ...facts } : null;
        const before = this.scene.priceStyle;
        this.showPriceStyle();
        if (this.scene.priceStyle !== before || pipChanged) this.scheduler?.invalidate(InvalidateLevel.Full);
        if (this.settingsDialog?.isOpen()) this.settingsDialog.refresh(this.getConfig());
    }

    /** Port surface: the active symbol's short display name (bare ticker) for axis badges. */
    setSymbolName(name: string | undefined): void {
        if (this.scene.symbolName === name) return;
        this.scene.symbolName = name;
        // Another market: the last one's bid and ask no longer apply.
        this.scene.quote = null;
        this.scheduler?.invalidate(InvalidateLevel.Chrome);
    }

    /** The registered style ids the active symbol's facts rule out (none while unknown). */
    private unavailablePriceStyles(): string[] {
        return priceStyleIds().filter((id) => !priceStyleApplies(id, this.symbolFacts));
    }

    // ── rich serializable config (templates / persisted user settings — item 15) ──
    /**
     * Snapshot the full chart cosmetics as one serializable, versioned document.
     * Every inherited value is resolved to a concrete one so an exported template
     * stands on its own. Stable shape — safe to persist (localStorage) or share.
     */
    getConfig(): ChartConfig {
        const s = this.scene.style;
        const chartTypesBag = Object.fromEntries(Object.entries(s.chartTypes).map(([k, v]) => [k, { ...v }]));
        const t = this.theme;
        return {
            version: CHART_CONFIG_VERSION,
            chartTypes: chartTypesBag,
            layout: {
                background: t.background,
                textColor: t.textColor,
                fontFamily: t.fontFamily,
                fontSize: s.fontSize,
            },
            grid: {
                vertLines: { visible: s.gridVert.visible, color: s.gridVert.color ?? t.gridColor },
                horzLines: { visible: s.gridHorz.visible, color: s.gridHorz.color ?? t.gridColor },
            },
            crosshair: {
                color: s.crosshair.color ?? t.textColor,
                width: s.crosshair.width,
                style: s.crosshair.style,
                opacity: s.crosshair.opacity,
                labelBackground: s.crosshair.labelBackground ?? t.textColor,
            },
            priceScale: {
                auto: this.priceAuto,
                mode: this.scene.scaleMode,
                log: this.scene.logScale,
                invert: this.scene.invertScale,
                priceOnly: this.scene.scalePriceOnly,
                freePan: this.freePanOn,
                borderColor: s.borderColor ?? t.borderColor,
                labelsVisible: this.scene.showAxisLabels,
                currentPriceLine: this.scene.showPriceLine,
                priceLabel: this.scene.showPriceLabel,
                countdown: this.scene.showCountdown,
                indicatorValueLabels: this.scene.showIndicatorValueLabels,
                indicatorNameLabels: this.scene.showIndicatorNameLabels,
                bidAskLabels: this.scene.showBidAskLabels,
                bidAskLines: this.scene.showBidAskLines,
                animateLastPrice: this.animLiveBar.on,
            },
            animations: {
                zoom: this.animZoom.on,
                pan: this.animPan.on,
                autoscale: this.animAutoscale.on,
                intro: this.intro.style !== false,
            },
            panes: { separatorColor: s.separatorColor ?? t.borderColor },
            margins: { ...s.margins },
            trades: {
                visible: this.scene.tradeMarkers.visible,
                labels: this.scene.tradeMarkers.labels,
                qty: this.scene.tradeMarkers.qty,
                longColor: this.scene.tradeMarkers.colors.long,
                shortColor: this.scene.tradeMarkers.colors.short,
                exitColor: this.scene.tradeMarkers.colors.exit,
            },
            timeScale: { timezone: this.scene.timezone },
            marks: { visible: this.scene.marks.visible, groups: { ...this.scene.marks.groups } },
            candles: {
                upColor: this.candleUp,
                downColor: this.candleDown,
                bodyVisible: s.candle.bodyVisible,
                borderVisible: s.candle.borderVisible,
                borderUpColor: s.candle.borderUpColor ?? this.candleUp,
                borderDownColor: s.candle.borderDownColor ?? this.candleDown,
                wickVisible: s.candle.wickVisible,
                wickUpColor: s.candle.wickUpColor ?? this.candleUp,
                wickDownColor: s.candle.wickDownColor ?? this.candleDown,
            },
            bars: {
                upColor: s.bars.upColor ?? this.candleUp,
                downColor: s.bars.downColor ?? this.candleDown,
            },
            line: {
                color: s.line.color ?? this.candleUp,
                width: s.line.width,
            },
            stacking: {
                candles: this.scene.candleZ,
                series: Object.fromEntries(this.scene.indicatorZOrder().map(({ id, z }) => [id, z])),
            },
            area: (() => {
                const lineColor = s.area.lineColor ?? this.candleUp;
                return {
                    lineColor,
                    width: s.area.width,
                    topColor: s.area.topColor ?? lineColor,
                    bottomColor: s.area.bottomColor ?? TRANSPARENT,
                };
            })(),
            baseline: (() => {
                const topLineColor = s.baseline.topLineColor ?? BASELINE_TOP_LINE;
                const bottomLineColor = s.baseline.bottomLineColor ?? BASELINE_BOTTOM_LINE;
                return {
                    topLineColor,
                    bottomLineColor,
                    topFillColor: s.baseline.topFillColor ?? withAlpha(topLineColor, BASELINE_FILL_ALPHA),
                    topFillColor2: s.baseline.topFillColor2 ?? withAlpha(topLineColor, BASELINE_FILL_ALPHA_FAR),
                    bottomFillColor: s.baseline.bottomFillColor ?? withAlpha(bottomLineColor, BASELINE_FILL_ALPHA),
                    bottomFillColor2: s.baseline.bottomFillColor2 ?? withAlpha(bottomLineColor, BASELINE_FILL_ALPHA_FAR),
                    width: s.baseline.width,
                    baselineLevel: s.baseline.baselineLevel,
                };
            })(),
            columns: (() => {
                const wash = columnsDefaultColors({ upColor: this.candleUp, downColor: this.candleDown });
                return { upColor: s.columns.upColor ?? wash.upColor, downColor: s.columns.downColor ?? wash.downColor };
            })(),
            series: { style: this.chosenStyle, baseline: this.scene.baselineValue, spacing: this.coords.spacingScale },
            sessions: { premarketColor: s.sessions.premarketColor, postmarketColor: s.sessions.postmarketColor, extendedColor: s.sessions.extendedColor, overnightColor: s.sessions.overnightColor },
        };
    }

    /**
     * Apply a (possibly partial) config document — the inverse of `getConfig()`.
     * Untrusted JSON is validated + merged onto the current config (`mergeConfig`),
     * so malformed fields are dropped and a partial patch only changes what it names.
     * Repaints with NO indicator re-run; safe to call live or before mount.
     */
    applyConfig(config: unknown): void {
        const next = mergeConfig(this.getConfig(), config);
        const s = this.scene.style;
        // Chart-type SDK settings: on change, store + push the type's `<id>-settings`
        // channel (its renderer layer reads it) + notify the core (its data engine).
        for (const [typeId, vals] of Object.entries(next.chartTypes)) {
            if (JSON.stringify(s.chartTypes[typeId]) === JSON.stringify(vals)) continue;
            this.scene.nativeData.set(`${typeId}-settings`, { ...vals });
            for (const cb of this.chartTypeSettingsCbs) cb(typeId, { ...vals });
        }
        s.chartTypes = Object.fromEntries(Object.entries(next.chartTypes).map(([k, v]) => [k, { ...v }]));
        // The chrome surface (toolbar/scales) deliberately does NOT follow the config: it is
        // owned by the app theme (mount/setTheme) alone, so background edits — whether typed
        // live in the settings dialog or replayed from a persisted config — recolor only the
        // plot and never bleed into the chrome.
        // layout → the plot theme. A background, text color or font the patch names becomes a
        // choice that outlives theme switches — unless it is just the theme's own value, which
        // keeps following the theme (see plotTheme). The derived inks (text/grid/border) are
        // re-based from the background: a background edit that lands the plot in the OTHER
        // luminance class (a dark theme with a white background typed into the settings
        // dialog) takes the built-in theme's inks of the new class, never light-gray legends
        // and axis text on white. An explicit `layout.textColor` in the same patch always wins
        // (this also keeps full persisted configs, which serialize every value, byte-exact on
        // restore).
        const layoutPatch = config && typeof config === 'object' ? (config as { layout?: unknown }).layout : undefined;
        const named = (key: 'background' | 'textColor' | 'fontFamily'): boolean => {
            const v = layoutPatch && typeof layoutPatch === 'object' ? (layoutPatch as Record<string, unknown>)[key] : undefined;
            return typeof v === 'string' && v.trim().length > 0;
        };
        const prevTheme = this.theme;
        const app = this.appTheme;
        if (named('background')) this.chosenBackground = next.layout.background === app.background ? null : next.layout.background;
        if (named('fontFamily')) this.chosenFontFamily = next.layout.fontFamily === app.fontFamily ? null : next.layout.fontFamily;
        if (named('textColor')) {
            const background = this.chosenBackground ?? app.background;
            const ink = NativeRenderer.inksFor(background, app).textColor;
            this.chosenText = next.layout.textColor === ink ? null : { color: next.layout.textColor, on: background };
        }
        this.theme = this.plotTheme(app);
        s.fontSize = next.layout.fontSize;
        // getConfig resolves inherited colors. Keep unchanged overrides explicit even
        // when they happen to match a later theme, and let a reset resume inheritance.
        const keepInherit = (cur: string | null, merged: string, key: 'gridColor' | 'borderColor'): string | null => {
            if (merged === (cur ?? prevTheme[key])) return cur;
            return merged === this.theme[key] ? null : merged;
        };
        // grid
        s.gridVert = { visible: next.grid.vertLines.visible, color: keepInherit(s.gridVert.color, next.grid.vertLines.color, 'gridColor') };
        s.gridHorz = { visible: next.grid.horzLines.visible, color: keepInherit(s.gridHorz.color, next.grid.horzLines.color, 'gridColor') };
        // crosshair
        s.crosshair = {
            color: next.crosshair.color,
            width: next.crosshair.width,
            style: next.crosshair.style,
            opacity: next.crosshair.opacity,
            labelBackground: next.crosshair.labelBackground,
        };
        // price scale
        this.scene.scaleMode = next.priceScale.mode;
        this.scene.logScale = next.priceScale.log;
        this.setPriceAuto(next.priceScale.auto ?? this.priceAuto, false);
        const price = this.scene.panes.get(PRICE_PANE_ID);
        if (price?.manualScale) price.manualScale.log = next.priceScale.log;
        this.scene.invertScale = next.priceScale.invert;
        this.scene.scalePriceOnly = next.priceScale.priceOnly;
        this.freePanOn = next.priceScale.freePan;
        if (this.input) this.input.freePan = this.freePanOn ? this.freePanTrigger : false;
        s.borderColor = keepInherit(s.borderColor, next.priceScale.borderColor, 'borderColor');
        this.scene.showAxisLabels = next.priceScale.labelsVisible;
        this.scene.showPriceLine = next.priceScale.currentPriceLine;
        this.scene.showPriceLabel = next.priceScale.priceLabel;
        this.scene.showCountdown = next.priceScale.countdown;
        this.scene.showIndicatorValueLabels = next.priceScale.indicatorValueLabels;
        this.scene.showIndicatorNameLabels = next.priceScale.indicatorNameLabels;
        this.scene.showBidAskLabels = next.priceScale.bidAskLabels ?? false;
        this.scene.showBidAskLines = next.priceScale.bidAskLines ?? false;
        this.syncCountdownTimer();
        // animations: on/off only — the durations are the host's (EaseSetting remembers them)
        this.animLiveBar.toggle(next.priceScale.animateLastPrice);
        this.animZoom.toggle(next.animations.zoom);
        this.animPan.toggle(next.animations.pan);
        this.animScroll.toggle(next.animations.pan); // the scroll glide is pan motion too
        this.animAutoscale.toggle(next.animations.autoscale);
        this.intro = { style: next.animations.intro ? this.introOnStyle : false, duration: this.intro.duration || INTRO_DURATION_DEFAULT_MS };
        // panes
        s.separatorColor = keepInherit(s.separatorColor, next.panes.separatorColor, 'borderColor');
        // margins — top/bottom flow into the next autoscale pass; a right-margin edit
        // re-lands the newest bar on the new whitespace at the current zoom, so it shows
        // immediately instead of on the next fit.
        if (next.margins.right !== s.margins.right && this.coords.barCount > 0) {
            this.applyViewport({ barSpacing: this.coords.getViewport().barSpacing, rightOffset: next.margins.right });
        }
        s.margins = { ...next.margins };
        // trade markers
        this.scene.tradeMarkers = {
            visible: next.trades.visible,
            labels: next.trades.labels,
            qty: next.trades.qty,
            colors: { long: next.trades.longColor, short: next.trades.shortColor, exit: next.trades.exitColor },
        };
        // time scale
        this.scene.timezone = next.timeScale.timezone;
        // timeline marks (lane toggle + per-group visibility)
        this.scene.marks = { visible: next.marks.visible, groups: { ...next.marks.groups } };
        // candles
        this.candleUp = next.candles.upColor;
        this.candleDown = next.candles.downColor;
        s.candle = {
            bodyVisible: next.candles.bodyVisible,
            borderVisible: next.candles.borderVisible,
            borderUpColor: next.candles.borderUpColor,
            borderDownColor: next.candles.borderDownColor,
            wickVisible: next.candles.wickVisible,
            wickUpColor: next.candles.wickUpColor,
            wickDownColor: next.candles.wickDownColor,
        };
        // stacking — the candles' draw-order key plus each indicator's. Seeding an id BEFORE its
        // indicator mounts also works: assignIndicatorZ keeps an existing key, so a restored
        // stack survives the (async) indicator restore that follows a config restore.
        this.scene.candleZ = next.stacking.candles;
        for (const [id, z] of Object.entries(next.stacking.series)) this.scene.setIndicatorZ(id, z);
        this.syncLegendOrder();
        // per-price-style cosmetics (independent of the candle palette)
        s.bars = { upColor: next.bars.upColor, downColor: next.bars.downColor };
        s.line = { color: next.line.color, width: next.line.width };
        s.area = { lineColor: next.area.lineColor, width: next.area.width, topColor: next.area.topColor, bottomColor: next.area.bottomColor };
        s.baseline = {
            topLineColor: next.baseline.topLineColor,
            bottomLineColor: next.baseline.bottomLineColor,
            topFillColor: next.baseline.topFillColor,
            topFillColor2: next.baseline.topFillColor2,
            bottomFillColor: next.baseline.bottomFillColor,
            bottomFillColor2: next.baseline.bottomFillColor2,
            width: next.baseline.width,
            baselineLevel: next.baseline.baselineLevel,
        };
        s.columns = { upColor: next.columns.upColor, downColor: next.columns.downColor };
        // session shading
        s.sessions = { premarketColor: next.sessions.premarketColor, postmarketColor: next.sessions.postmarketColor, extendedColor: next.sessions.extendedColor, overnightColor: next.sessions.overnightColor };
        // series
        this.setPriceStyle(next.series.style);
        // Re-read the active style's candle override: setPriceStyle no-ops when the style
        // did not change, but the per-type bag (candle* keys) may have — this is the live
        // path behind the Symbol tab's Candles group for plugin styles.
        this.scene.candleOverride = candleOverrideFor(this.scene.priceStyle, s.chartTypes);
        this.scene.baselineValue = next.series.baseline;
        // Spacing multiplier: widens the center-to-center pitch (and crosshair step) without
        // touching body width. Re-clamp because it changes how many bars fit → the zoom/pan limits.
        this.coords.setPitchScale(next.series.spacing);
        this.coords.setViewport(this.clampViewport(this.coords.getViewport().barSpacing, this.coords.getViewport().rightOffset));
        this.targetBarSpacing = this.coords.getViewport().barSpacing;

        // Re-derive the candle-colored theme + repaint the DOM chrome that mirrors it.
        this.theme = this.deriveTheme(this.theme);
        if (this.wrapper) {
            applyChromeTokens(this.wrapper, this.chromeTheme());
            this.applyBackground();
        }
        this.inputsUI?.setTheme(this.theme);
        this.axisScaleButtons?.setTheme(this.theme);
        // Re-theme the docked drawing toolbar on the STABLE chrome surface, so editing the
        // plot background (layout.background) never bleeds into the toolbar.
        this.userDrawings?.setTheme(this.chromeTheme());
        // The open settings dialog is NOT rebuilt here — re-seeding mid-edit would
        // steal focus from the control being dragged/typed. It re-themes on next open.
        this.refreshScrollButtonTheme();
        this.refreshAttributionColor();
        this.scheduler?.invalidate(InvalidateLevel.Full);
        // The settings dialog commits through applyConfig — this is how host chrome
        // that mirrors a config value (bottom-bar timezone) learns about in-chart edits.
        this.emitConfigChanged();
    }

    /**
     * Reorder one indicator's series layer. Accepts `{ id, to: 'front' | 'back' }`
     * (relative to every layer incl. the candles) or `{ id, z }` (an explicit key).
     */
    private applySeriesOrder(value: unknown): void {
        if (!value || typeof value !== 'object') return;
        const v = value as { id?: unknown; to?: unknown; z?: unknown };
        if (typeof v.id !== 'string') return;
        if (typeof v.z === 'number') this.scene.setIndicatorZ(v.id, v.z);
        else if (v.to === 'front') this.scene.bringIndicatorToFront(v.id);
        else if (v.to === 'back') this.scene.sendIndicatorToBack(v.id);
        this.syncLegendOrder();
    }

    /** Toggle the in-chart settings gear + dialog (the `settings` feature). The gear
     *  sits above the time axis, clear of the right price-axis strip. */
    private setSettingsEnabled(enabled: boolean): void {
        this.settingsEnabled = enabled;
        if (enabled) {
            if (this.plot && !this.settingsButton) {
                this.settingsButton = this.makeSettingsButton();
                this.plot.appendChild(this.settingsButton);
            }
            if (this.settingsButton) this.settingsButton.style.display = 'flex';
            if (this.plot && !this.settingsDialog) this.settingsDialog = new SettingsDialog(this.dialogHost ?? this.plot, this.theme, () => this.i18n ?? englishTranslator());
        } else {
            this.settingsButton?.style.setProperty('display', 'none');
            this.settingsDialog?.close();
        }
    }

    private makeSettingsButton(): HTMLButtonElement {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.title = this.t(TEXT.chartSettings);
        btn.innerHTML = iconAt('gear', 14);
        Object.assign(btn.style, {
            position: 'absolute',
            bottom: `${TIME_AXIS_H + 10}px`,
            right: `${this.rightAxisW + 10}px`,
            zIndex: '6',
            width: '26px',
            height: '26px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            borderRadius: '50%',
            border: `1px solid ${this.theme.borderColor}`,
            background: this.theme.background,
            color: this.theme.textColor,
            fontSize: '14px',
            lineHeight: '1',
            opacity: '0.75',
            pointerEvents: 'auto',
            padding: '0',
        });
        btn.addEventListener('mouseenter', () => (btn.style.opacity = '1'));
        btn.addEventListener('mouseleave', () => (btn.style.opacity = '0.75'));
        btn.addEventListener('click', () => this.toggleSettingsDialog());
        return btn;
    }

    /** Port surface: hosts (bottom-bar / chrome buttons) open the same dialog as the
     *  in-chart gear — created on demand, independent of the gear feature being enabled. */
    openSettingsDialog(section?: string): void {
        if (!this.settingsDialog && this.plot) {
            this.settingsDialog = new SettingsDialog(this.dialogHost ?? this.plot, this.theme, () => this.i18n ?? englishTranslator());
            this.settingsDialog.setLayoutMode(this.layoutMode);
        }
        this.toggleSettingsDialog(section);
    }

    /** (Re)aim the dialog's Canvas → Theme row: the current selection reflects the STABLE
     *  app-theme surface (not the plot background, which the config recolors
     *  independently); a pick is raised to the host (`onThemeSelect`), which owns the
     *  canonical theme. */
    private syncThemeControl(): void {
        const current = registeredThemeIdOf(this.appTheme) ?? (isDarkColor(this.surfaceBackground) ? 'dark' : 'light');
        this.settingsDialog?.setThemeControl(current, (name) => {
            for (const cb of this.themeSelectCbs) cb(name);
        });
    }

    private toggleSettingsDialog(section?: string): void {
        if (!this.settingsDialog) return;
        // A caller asking for a section wants to SEE it: an open dialog switches tabs
        // instead of closing, so the same menu item never reads as a toggle.
        if (section !== undefined && this.settingsDialog.isOpen()) {
            this.settingsDialog.showSection(section);
            return;
        }
        this.settingsDialog.setTheme(this.theme);
        this.settingsDialog.setHostSections(this.hostSettingsSections);
        this.settingsDialog.setMarkGroups(
            this.markGroupsForEventsTab(),
            (id) => markGroupVisible(this.scene.marks, id, this.scene.markGroups),
            (id) => markGroupOwnVisible(this.scene.marks.groups, id, this.scene.markGroups),
        );
        this.settingsDialog.setHiddenSettings(this.hiddenSettings);
        this.settingsDialog.setPriceStyleState(() => ({ shown: this.scene.priceStyle, unavailable: this.unavailablePriceStyles() }));
        this.syncThemeControl();
        this.settingsDialog.toggle(
            this.getConfig(),
            (patch) => this.applyConfig(patch),
            (json) => this.applyConfig(json),
            () => {
                if (this.factoryConfig) this.applyConfig(this.factoryResetDocument(this.factoryConfig));
                // Re-seed the open dialog in place so every control shows the restored
                // values — the shell stays put, no close/open transition.
                this.settingsDialog?.refresh(this.getConfig());
            },
            section,
        );
    }

    /**
     * The document "Reset defaults" applies: every setting back to its first-run value,
     * with two things that are NOT settings held or resolved here — the price style
     * stays the one the user is looking at, and the timeline-mark groups (an additive
     * merge, like the type bags) are named back to their host-declared visibility.
     */
    private factoryResetDocument(factory: ChartConfig): ChartConfig {
        // The snapshot's candle colors were its theme's; the reset gives the current theme's.
        const doc = this.followThemeSurface(followThemeColors(factoryResetConfig(factory, this.chosenStyle), this.factoryTheme, this.appTheme), this.factoryTheme, this.appTheme);
        const groups = { ...doc.marks.groups };
        for (const g of this.markGroupsInUse()) groups[g.id] = g.visible !== false;
        return { ...doc, marks: { ...doc.marks, groups } };
    }

    /** Close the in-chart dialogs (indicator settings + chart-settings gear). No-op when none are open. */
    closeDialogs(): void {
        this.inputsUI?.closeOpenDialog();
        this.settingsDialog?.close();
    }

    /** Jump-back-to-latest button — same size/border chrome as the drawing-toolbar collapse toggle. */
    private makeScrollToRealtimeButton(): HTMLButtonElement {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.title = this.t(TEXT.scrollToLatestTitle);
        btn.setAttribute('aria-label', this.t(TEXT.scrollToLatest));
        btn.innerHTML = this.scrollButtonIcon();
        Object.assign(btn.style, {
            position: 'absolute',
            bottom: `${SCROLL_BTN_BOTTOM}px`,
            right: `${SCROLL_BTN_RIGHT}px`,
            zIndex: '6',
            width: `${SCROLL_BTN_SIZE}px`,
            height: `${SCROLL_BTN_SIZE}px`,
            boxSizing: 'border-box',
            display: 'none', // revealed by updateScrollToRealtimeButton() when the latest bar is off-screen + the cursor is near
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            borderRadius: `${SCROLL_BTN_RADIUS}px`,
            border: `1px solid ${this.theme.borderColor}`,
            boxShadow: SCROLL_BTN_SHADOW,
            background: this.scrollButtonSurface(),
            color: this.theme.textColor,
            lineHeight: '0',
            opacity: '0.85',
            pointerEvents: 'auto',
            padding: '0',
        });
        btn.addEventListener('mouseenter', () => (btn.style.opacity = '1'));
        btn.addEventListener('mouseleave', () => (btn.style.opacity = '0.85'));
        btn.addEventListener('click', () => this.scrollToRealtime());
        return btn;
    }

    /** Double-chevron icon — the "jump back to the latest bar" affordance. */
    private scrollButtonIcon(): string {
        return iconAt('chevrons-right', SCROLL_BTN_ICON_PX);
    }

    /** The button's fill — the chart background at 50% so it blends with the plot beneath. */
    private scrollButtonSurface(): string {
        return withAlpha(this.theme.background, 0.5);
    }

    /** Re-sync the scroll button's colors when `layout.background` changes — called from both
     *  `applyConfig` (playground path) and `setTheme` (app-theme swap). */
    private refreshScrollButtonTheme(): void {
        if (!this.scrollButton) return;
        this.scrollButton.style.background = this.scrollButtonSurface();
        this.scrollButton.style.color = this.theme.textColor;
        this.scrollButton.style.borderColor = this.theme.borderColor;
    }

    /** Track cursor proximity to the scroll button on the plot (bubbles from the button too,
     *  so moving onto the button doesn't count as leaving). */
    private readonly onScrollProximityMove = (e: PointerEvent): void => {
        if (!this.scrollButton || !this.plot) return;
        const rect = this.plot.getBoundingClientRect();
        const cx = rect.width - this.scrollBtnRightPx - SCROLL_BTN_SIZE / 2;
        const cy = rect.height - this.scrollBtnBottomPx - SCROLL_BTN_SIZE / 2;
        const near = Math.hypot(e.clientX - rect.left - cx, e.clientY - rect.top - cy) <= SCROLL_BTN_PROXIMITY_PX;
        if (near !== this.pointerNearScrollBtn) {
            this.pointerNearScrollBtn = near;
            this.updateScrollToRealtimeButton();
        }
    };

    private readonly onScrollProximityLeave = (): void => {
        if (!this.pointerNearScrollBtn) return;
        this.pointerNearScrollBtn = false;
        this.updateScrollToRealtimeButton();
    };

    /** Show the button only when the latest bar is scrolled off the right edge. On desktop the
     *  cursor must also be nearby (hover reveal); on mobile — no hovering cursor — the button
     *  appears whenever the latest bars are off-screen and hides again once the view is back
     *  at the right edge. */
    private updateScrollToRealtimeButton(): void {
        const btn = this.scrollButton;
        if (!btn) return;
        const latestOffScreen = this.coords.barCount > 0 && this.coords.getViewport().rightOffset < 0;
        if (this.layoutMode === 'mobile') {
            btn.style.display = latestOffScreen ? 'flex' : 'none';
            return;
        }
        btn.style.display = latestOffScreen && this.pointerNearScrollBtn ? 'flex' : 'none';
    }

    /** Glide the view back to the most recent bars, keeping the current zoom (barSpacing). */
    private scrollToRealtime(): void {
        if (this.coords.barCount === 0) return;
        this.glideRightOffset(this.scene.style.margins.right);
    }

    /** Ease rightOffset to `target` at constant zoom (see animTick's scroll glide);
     *  instant when the scroll glide is off. Shared by scroll-to-latest and panBy. */
    private glideRightOffset(target: number): void {
        const vp = this.coords.getViewport();
        if (!this.animScroll.on) {
            this.applyViewport({ barSpacing: vp.barSpacing, rightOffset: target });
            return;
        }
        this.panVelocity = 0;
        this.targetBarSpacing = vp.barSpacing; // keep zoom fixed so animTick doesn't re-anchor
        this.scrollTargetRO = target;
        this.animator.start();
    }

    /**
     * Export the current chart as a PNG data URL by compositing EVERY plot canvas onto
     * an offscreen canvas, in the same stacking order the DOM shows: plugin layers
     * below the data, geometry (L0), volume columns (L0.25), the visible-range volume
     * profile (L0.6), plugin layers above the data, chrome (L1), and user drawings
     * (L1.5). The background is filled first (the canvas2d data layer is transparent —
     * its bg lives on the wrapper), and a fresh synchronous paint runs first so the
     * WebGL2 backend's (non-preserved) drawing buffer is populated before it's read
     * back this tick — the same paint also repaints the drawings layers, so they're
     * current. DOM chrome joins as a best-effort text/chip raster (see
     * `rasterizeOverlay`): the per-pane indicator legends, plus any host overlay that
     * opts in with a `data-vela-screenshot` attribute on the mount container's
     * subtree (the widget marks its status line, and its symbol watermark with
     * `"under"` — drawn beneath the canvases, where it sits on screen). Only the
     * crosshair (L2) is intentionally excluded. {@link screenshot} is this canvas
     * as a PNG data URL.
     */
    screenshotCanvas(): HTMLCanvasElement | null {
        if (!this.dataCanvas || this.suspended) return null;
        this.computeScales();
        this.paintData();
        const out = document.createElement('canvas');
        out.width = this.dataCanvas.width;
        out.height = this.dataCanvas.height;
        const ctx = out.getContext('2d');
        if (!ctx) return null;
        ctx.fillStyle = this.theme.background;
        ctx.fillRect(0, 0, out.width, out.height);
        // DOM replicas share the plot's coordinate space (the canvases fill it).
        const plotRect = this.plot?.getBoundingClientRect();
        const frame = plotRect && plotRect.width > 0 ? { left: plotRect.left, top: plotRect.top, dpr: out.width / plotRect.width } : null;
        const hostMarked = [...(this.mountContainer?.querySelectorAll('[data-vela-screenshot]') ?? [])];
        if (frame) {
            for (const el of hostMarked) {
                if (el.getAttribute('data-vela-screenshot') === 'under') rasterizeOverlay(ctx, el, frame);
            }
        }
        for (const canvas of [...this.canvasPile(), this.chromeCanvas, this.drawingsCanvas]) {
            if (canvas && canvas.width > 0 && canvas.height > 0) ctx.drawImage(canvas, 0, 0);
        }
        const strips = this.stripCanvas;
        if (strips && strips.width > 0 && strips.height > 0) ctx.drawImage(strips, out.width - strips.width, 0);
        if (frame) {
            for (const lg of this.plot?.querySelectorAll('[data-vela-pane]') ?? []) rasterizeOverlay(ctx, lg, frame);
            for (const el of hostMarked) {
                if (el.getAttribute('data-vela-screenshot') !== 'under') rasterizeOverlay(ctx, el, frame);
            }
        }
        return out;
    }

    screenshot(): string | null {
        return this.screenshotCanvas()?.toDataURL('image/png') ?? null;
    }

    /**
     * The candles-first-appear reveal — animates the **candles themselves** (no extra
     * element). Each candle's OHLC is interpolated from a flat tick at its open up to
     * full size, eased, with a left→right stagger so the chart draws itself; `settle`
     * adds an ease-out-back overshoot. Autoscale stays on the real bars so the frame
     * never moves. Re-callable, so styles can be compared live from the console.
     * Style and sweep duration come from the resolved `intro` setting.
     */
    private playIntro(): void {
        if (this.suspended) return;
        if (this.introRaf != null) cancelAnimationFrame(this.introRaf);
        this.introRaf = null;
        const { style, duration } = this.intro;
        const real = this.bars;
        const n = real.length;
        if (n === 0 || !style) return;
        // Pin the price scale to the real-data autoscale for the whole reveal.
        this.computeScales();
        for (const pane of this.scene.panes.values()) pane.scale = { ...pane.scaleTarget };
        this.modelAlpha = 0; // indicators stay hidden until the candles finish
        const start = performance.now();
        const step = (now: number): void => {
            const p = Math.min(1, (now - start) / duration);
            this.scene.bars = p >= 1 ? real : real.map((b, i) => this.revealCandle(b, i, p, n, style));
            this.paintData();
            if (p < 1) {
                this.introRaf = requestAnimationFrame(step);
            } else {
                this.scene.bars = real;
                this.fadeInModels(); // candles done → fade the indicators in
            }
        };
        this.introRaf = requestAnimationFrame(step);
    }

    /** After the candle reveal, fade the indicator models (series/fills/…) from hidden to full. */
    private fadeInModels(): void {
        const fade = Math.min(INTRO_MODEL_FADE_MS, this.intro.duration || INTRO_MODEL_FADE_MS);
        const start = performance.now();
        const step = (now: number): void => {
            this.modelAlpha = Math.min(1, (now - start) / fade);
            this.paintData();
            if (this.modelAlpha < 1) {
                this.introRaf = requestAnimationFrame(step);
            } else {
                this.modelAlpha = 1;
                this.introRaf = null;
            }
        };
        this.introRaf = requestAnimationFrame(step);
    }

    /**
     * One candle of the reveal: interpolate its body + wick from a flat tick at the open
     * up to full size, staggered left→right. `settle` overshoots past full then eases back.
     */
    private revealCandle(b: OHLCV, i: number, p: number, n: number, style: IntroStyle): OHLCV {
        const SPAN = 0.55; // fraction of the timeline the wave takes to cross left→right
        const local = Math.max(0, Math.min(1, (p - (i / Math.max(1, n - 1)) * SPAN) / (1 - SPAN)));
        let t: number;
        if (style === 'settle') {
            const c1 = 1.70158;
            const u = local - 1;
            t = 1 + (c1 + 1) * u * u * u + c1 * u * u; // ease-out-back (overshoot)
        } else {
            const u = 1 - local;
            t = 1 - u * u * u; // ease-out cubic (grow)
        }
        const o = b.open;
        return { ...b, high: o + (b.high - o) * t, low: o + (b.low - o) * t, close: o + (b.close - o) * t };
    }

    /** A theme's up and down colors are the series' defaults: on a theme switch, every series
     *  color still on the previous theme's moves to the next theme's, and a color a host or
     *  user chose stays. Colors left to inherit (`null`) keep inheriting. */
    private followThemeCandles(prev: VelaTheme, next: VelaTheme): void {
        if (prev.upColor === next.upColor && prev.downColor === next.downColor) return;
        const follow = themeColorFollower(prev, next);
        const s = this.scene.style;
        this.candleUp = follow(this.candleUp);
        this.candleDown = follow(this.candleDown);
        s.candle = {
            ...s.candle,
            borderUpColor: follow(s.candle.borderUpColor),
            borderDownColor: follow(s.candle.borderDownColor),
            wickUpColor: follow(s.candle.wickUpColor),
            wickDownColor: follow(s.candle.wickDownColor),
        };
        s.bars = { upColor: follow(s.bars.upColor), downColor: follow(s.bars.downColor) };
        s.line = { ...s.line, color: follow(s.line.color) };
        s.area = { ...s.area, lineColor: follow(s.area.lineColor), topColor: follow(s.area.topColor) };
        const followColumns = columnsColorFollower(prev, next);
        s.columns = { upColor: followColumns(s.columns.upColor), downColor: followColumns(s.columns.downColor) };
    }

    /** Theme with the configured candle up/down colors applied (candles, wicks,
     *  plotcandle defaults, and the current-price line direction all follow them). */
    private deriveTheme(theme: VelaTheme): VelaTheme {
        return { ...theme, upColor: this.candleUp, downColor: this.candleDown };
    }

    /** The inks (text, grid, border) that read on `background` under the app theme `app`: the
     *  app theme's own when the background is in its luminance class, else the built-in
     *  theme's of the background's class — so a dark background on the light theme gets the
     *  dark theme's light text instead of the light theme's dark text. */
    private static inksFor(background: string, app: VelaTheme): VelaTheme {
        if (isDarkColor(background) === isDarkColor(app.background)) return app;
        return isDarkColor(background) ? DARK_THEME : LIGHT_THEME;
    }

    /** The plot theme for the app theme `app`: its colors, except a background, text color or
     *  font someone chose, which stay through theme switches. The text, grid and border inks
     *  follow the background (see {@link inksFor}). A chosen text color shows while it reads
     *  on the background, or on the background it was chosen on; otherwise the readable ink
     *  stands in, and the chosen color returns with a background it reads on. */
    private plotTheme(app: VelaTheme): VelaTheme {
        const background = this.chosenBackground ?? app.background;
        const inks = NativeRenderer.inksFor(background, app);
        const chosen = this.chosenText;
        const textColor = chosen && (chosen.on === background || isDarkColor(chosen.color) !== isDarkColor(background)) ? chosen.color : inks.textColor;
        return this.deriveTheme({
            ...app,
            background,
            textColor,
            gridColor: inks.gridColor,
            borderColor: inks.borderColor,
            fontFamily: this.chosenFontFamily ?? app.fontFamily,
        });
    }

    /** `config` with its surface colors (background, text, grid, border, divider, font) that
     *  are the app theme `prev`'s moved to `next`'s; a color someone chose stays. */
    private followThemeSurface(config: ChartConfig, prev: VelaTheme, next: VelaTheme): ChartConfig {
        const { layout, grid, priceScale, panes } = config;
        const background = layout.background === prev.background ? next.background : layout.background;
        const was = NativeRenderer.inksFor(layout.background, prev);
        const now = NativeRenderer.inksFor(background, next);
        const text = (c: string) => (c === was.textColor ? now.textColor : c);
        const gridInk = (c: string) => (c === was.gridColor ? now.gridColor : c);
        const borderInk = (c: string) => (c === was.borderColor ? now.borderColor : c);
        return {
            ...config,
            layout: { ...layout, background, textColor: text(layout.textColor), fontFamily: layout.fontFamily === prev.fontFamily ? next.fontFamily : layout.fontFamily },
            grid: { vertLines: { ...grid.vertLines, color: gridInk(grid.vertLines.color) }, horzLines: { ...grid.horzLines, color: gridInk(grid.horzLines.color) } },
            priceScale: { ...priceScale, borderColor: borderInk(priceScale.borderColor) },
            panes: { ...panes, separatorColor: borderInk(panes.separatorColor) },
        };
    }

    /** The theme the chrome (drawing toolbar / settings popups) paints with: the live theme
     *  but pinned to the stable surface background, text, and border, so custom plot cosmetics
     *  never recolor the toolbar, gutters, or drawing UI chrome. */
    private chromeTheme(): VelaTheme {
        return {
            ...this.theme,
            background: this.surfaceBackground,
            textColor: this.surfaceTextColor,
            // The divider follows the stable surface, not the live plot background, so a
            // light app theme gets light dividers without plot cosmetics bleeding in.
            borderColor: isDarkColor(this.surfaceBackground) ? DARK_THEME.borderColor : LIGHT_THEME.borderColor,
        };
    }

    /** The colors the axis-scale gutters (price + time) paint with: the LIVE chart background
     *  (`layout.background`) and its contrast-corrected text, so the scales read as part of the
     *  plot. Only the toolbar/dialog chrome stays on the stable app-theme surface. */
    private axisSurface(): { background: string; textColor: string } {
        return { background: this.theme.background, textColor: this.theme.textColor };
    }

    // ── lifecycle ──
    mount(container: HTMLElement, theme: VelaTheme): void {
        this.mountContainer = container;
        this.publishGutters();
        this.appTheme = theme;
        this.theme = this.plotTheme(theme);
        // provisional chrome surface (refined by the first applyConfig)
        this.surfaceBackground = theme.background;
        this.surfaceTextColor = theme.textColor;

        this.wrapper = document.createElement('div');
        // user-select none: in-chart chrome text (legend, dialogs, axis buttons) is UI,
        // never selectable — the kit's text-entry controls opt back in in their own CSS.
        Object.assign(this.wrapper.style, { position: 'relative', width: '100%', height: '100%', overflow: 'hidden', cursor: 'crosshair', userSelect: 'none', webkitUserSelect: 'none' });
        // Every DOM overlay below is a descendant, so the chrome tokens land once here.
        applyChromeTokens(this.wrapper, this.chromeTheme());

        // L-2 backdrop: session highlights + gridlines, the very BOTTOM of the pile — even
        // an SDK layer canvas slotted below the data canvas stays above the grid.
        this.backdropCanvas = this.createPlotCanvas();

        // L0.25 volume columns: bottom-anchored per-bar volume, ABOVE the geometry canvas so
        // grid lines and candles cannot paint over them. Transparent + pointer-transparent.
        // Keeps a 1×1 minimum backing while inactive so external drawImage snapshots never hit
        // a 0×0 InvalidStateError.
        this.volumeCanvas = this.createPlotCanvas({ minSize: 1 });

        // L0 geometry — the swappable backend (WebGL2 if available, else canvas2d)
        // owns the data canvas + gets its rendering context.
        this.dataCanvas = this.createGeometryBackend();

        // L0.6 VPVR: the visible-range volume profile against the right edge, painted ABOVE
        // the candles (it reads over them, translucent) but below the chrome/axes.
        this.vpvrCanvas = this.createPlotCanvas({ minSize: 0 });

        // L1 chrome (canvas2d): Pine drawings + axes + current-price line. Transparent,
        // above the geometry layer (so the GL backend never has to rasterize text).
        this.chromeCanvas = this.createPlotCanvas();

        // L1.5 user drawings: trend lines/boxes/labels + selection handles + the live
        // placing ghost. Above Pine drawings (chrome), below the crosshair. Transparent +
        // pointer-transparent — pointer events reach the data canvas (InputController),
        // which hands gestures to the drawings layer via the region-claim seam.
        this.drawingsCanvas = this.createPlotCanvas({ minSize: 0 });

        // The layers' side strips, right of the price scales: over the gutter background the
        // chrome paints. Unbacked until a layer asks for one (see `syncSideStrips`).
        this.stripCanvas = this.createPlotCanvas({ minSize: 0 });

        // L2 cursor: the crosshair, repainted alone on the cheap Cursor tier.
        this.cursorCanvas = this.createPlotCanvas();

        // The `shadeRight` veil's styleable twin, just under the cursor canvas: host CSS on
        // `.vela-shade-right` (a `backdrop-filter`) reaches the candles beneath it but never the
        // crosshair line or the veil paint above it. Transparent unless the host styles it.
        this.shadeRightEl = document.createElement('div');
        this.shadeRightEl.className = 'vela-shade-right';
        this.shadeRightEl.setAttribute('aria-hidden', 'true');
        this.shadeRightEl.hidden = true;
        Object.assign(this.shadeRightEl.style, { position: 'absolute', top: '0', left: '0', width: '0', height: '0', pointerEvents: 'none', display: 'none' });
        this.shadeRightSig = '';

        this.overlayRoot = document.createElement('div');
        Object.assign(this.overlayRoot.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });

        // The plot sub-container holds the canvases + all plot-relative DOM overlays. It is inset to
        // the right of the toolbar gutter (left = toolbarGutter), so everything inside stays 0-based
        // at the plot's left edge — pointer coords, the coordinate system, grid, and the projector
        // are unchanged. The toolbar docks in the wrapper's left strip (the gutter).
        this.plot = document.createElement('div');
        Object.assign(this.plot.style, { position: 'absolute', top: '0', right: '0', bottom: '0', left: '0' });
        // SDK renderer layers: one transparent canvas each, stacked by placement —
        // 'below-data' behind the candles, 'above-data' over them (under the chrome/axes).
        // Pure multiInstance native indicator types never receive data on the bare channel
        // (each mounted instance gets its own channel and dedicated layer), so skip their
        // idle base entry here and keep the definition map for on-demand instantiation.
        const defs = rendererLayers();
        this.layerDefs = new Map(defs.map((d) => [d.id, d]));
        const baseDefs = defs.filter((d) => !(nativeIndicatorEntry(d.id)?.multiInstance && !chartType(d.id)));
        this.extLayers = baseDefs.map((def) => ({
            def,
            instance: def.create(),
            canvas: this.createPlotCanvas({ minSize: 0 }),
            channel: def.id,
            owner: null,
            wasActive: false,
        }));
        const below = this.extLayers.filter((l) => l.def.placement === 'below-data').map((l) => l.canvas);
        const above = this.extLayers.filter((l) => l.def.placement !== 'below-data').map((l) => l.canvas);
        this.plot.append(this.backdropCanvas, ...below, this.dataCanvas, this.volumeCanvas, this.vpvrCanvas, ...above, this.chromeCanvas, this.drawingsCanvas, this.stripCanvas, this.shadeRightEl, this.cursorCanvas, this.overlayRoot);
        this.layerOrderSig = ''; // recomputed on the first data frame (owned layers follow their indicator's z)
        this.wrapper.appendChild(this.plot);
        this.factoryConfig = this.getConfig();
        this.factoryTheme = theme;
        this.attributionEl = this.buildAttributionEl();
        if (!this.attributionEnabled) this.attributionEl.style.display = 'none';
        this.positionAttribution();
        this.wrapper.appendChild(this.attributionEl);
        container.appendChild(this.wrapper);
        this.applyRootAttributes();
        this.applyBackground();

        this.backdropRenderer.mount(this.backdropCanvas);
        this.volumeRenderer.mount(this.volumeCanvas);
        this.vpvrRenderer.mount(this.vpvrCanvas);
        for (const l of this.extLayers) l.instance.mount(l.canvas);
        // Indicators mounted before the renderer (a re-mount) bring their dedicated layers back.
        for (const m of this.scene.indicators.values()) this.ensureInstanceLayer(m);
        this.chrome.mount(this.chromeCanvas);
        this.crosshairLayer.mount(this.cursorCanvas);
        this.coords.setViewport(defaultViewport());
        this.scene.ensurePane(PRICE_PANE_ID, 'price', 0);

        this.scheduler = new Scheduler((level) => this.renderFrame(level));
        this.animator = new Animator((dt) => this.animTick(dt));
        this.targetBarSpacing = this.coords.getViewport().barSpacing;
        this.input = new InputController({
            getCoords: () => this.coords,
            apply: (vp) => this.applyViewport(vp, true),
            zoomTo: (target, anchorLogical, anchorX) => this.zoomTo(target, anchorLogical, anchorX),
            fling: (v) => this.fling(v),
            onPointerMove: (x, y) => this.handlePointerMove(x, y),
            onClick: (x, y) => {
                if (this.handleMarkClick(x, y)) return; // a lane glyph takes the click whole
                this.userDrawings?.deselect(); // a click on the empty plot ends a (multi-)selection
                this.handleClick(x, y);
            },
            onAxisLongPress: (axis, x, y) => {
                for (const cb of this.axisLongPressCbs) cb({ axis, x, y });
            },
            beginPriceScale: (x, y) => this.beginPriceScale(x, y),
            priceScaleBy: (dy) => this.priceScaleBy(dy),
            beginPricePan: (y, unlock) => this.beginPricePan(y, unlock),
            pricePanBy: (dy) => this.pricePanBy(dy),
            resetPriceScale: (x, y) => this.resetPriceScale(x, y),
            dataDblClick: (x, y) => this.dataDblClick(x, y),
            paneSeparatorAt: (y) => this.paneSeparatorAt(y),
            beginPaneResize: (y) => this.beginPaneResize(y),
            paneResizeBy: (dy) => this.paneResizeBy(dy),
            endPaneResize: () => this.endPaneResize(),
            resetPaneSize: (y) => this.resetPaneSize(y),
            stripEdgeAt: (x, y, touch) => this.stripEdgeAt(x, y, touch) !== null,
            beginStripResize: (x, y, touch) => this.beginStripResize(x, y, touch),
            stripResizeBy: (dx) => this.stripResizeBy(dx),
            endStripResize: () => this.endStripResize(),
            resetStripWidth: (x, y, touch) => this.resetStripWidth(x, y, touch),
            resetView: () => this.resetView(),
            // User drawings claim a gesture before pan when armed / over a drawing.
            drawingsClaim: (x, y) => this.userDrawings?.claim(x, y) ?? false,
            drawingsMeasureStart: (x, y, snap) => this.userDrawings?.beginMeasureAt(x, y, snap) ?? false,
            drawingsMarqueeStart: (x, y) => this.userDrawings?.beginMarqueeAt(x, y) ?? false,
            drawingsDeleteAt: (x, y) => this.userDrawings?.deleteAt(x, y, true) ?? false, // middle-click: a selected hit takes the whole selection
            drawingsCancelPlacement: () => this.userDrawings?.cancelPlacement() ?? false,
            drawingsSnapMode: () => this.snapMode,
            drawingsPointerDown: (x, y, snap, shift, mod) => this.userDrawings?.pointerDown(x, y, snap, shift, mod),
            drawingsPointerMove: (x, y, snap, shift, mod) => this.userDrawings?.pointerMove(x, y, snap, shift, mod),
            drawingsPointerUp: (x, y, snap) => this.userDrawings?.pointerUp(x, y, snap),
            drawingsCursor: (x, y) => (this.drawingsInteractive ? this.userDrawings?.cursorAt(x, y) : null) ?? (this.chrome.markGlyphAt(x, y) ? 'pointer' : null),
            drawingsDblClick: (x, y) => this.userDrawings?.dblClick(x, y) ?? false,
            drawingsClearTransient: () => this.userDrawings?.clearTransient(),
        });
        this.input.rightEdgeZoom = this.zoomAnchorMode === 'right'; // honor a pre-mount feature set
        this.input.axisDrag = this.axisDragEnabled;
        this.input.paneResize = this.paneResizeEnabled;
        this.input.drawings = this.drawingsInteractive;
        this.input.freePan = this.freePanOn ? this.freePanTrigger : false;
        // Attach to the data canvas so legend/gear/dialog clicks (above it) don't pan.
        this.input.attach(this.dataCanvas);
        if (this.settingsEnabled) this.setSettingsEnabled(true); // honor a pre-mount feature set
        this.syncCountdownTimer(); // start the countdown pump if the feature is on

        // "Scroll to most recent bar" button: created up front (hidden), revealed on cursor proximity
        // when the latest bar is scrolled off the right. Proximity is tracked on the plot so moving onto
        // the button (a plot child) keeps it revealed.
        this.scrollButton = this.makeScrollToRealtimeButton();
        this.plot.appendChild(this.scrollButton);
        this.plot.addEventListener('pointermove', this.onScrollProximityMove);
        this.plot.addEventListener('pointerleave', this.onScrollProximityLeave);

        // Pine label tooltips: hover a label that carries one and a themed tip opens.
        // The hit-rects are collected by the slice prepainter (drawings paint there now).
        this.labelTooltip = new LabelTooltip(this.plot, {
            theme: () => this.chromeTheme(),
            lookup: (x, y) => this.indicatorSlices.labelTooltipAt(x, y) ?? this.chrome.markTooltipAt(x, y, this.markGroupsInUse(), this.i18n),
        });
        // Timeline-mark popup, plus the chrome repaint a lane icon asks for once it has rasterized.
        this.markPopover = new MarkPopover({
            i18n: () => this.i18n ?? englishTranslator(),
            plot: this.plot,
            host: () => this.dialogHost ?? this.plot,
            theme: () => this.chromeTheme(),
            onOpenChange: (key) => {
                this.scene.marksActiveKey = key; // the glyph paints filled while its popup shows
                this.scheduler?.invalidate(InvalidateLevel.Chrome);
            },
        });
        this.chrome.setMarkIconReady(() => this.scheduler?.invalidate(InvalidateLevel.Chrome));

        // User-drawings layer (paints L1.5 plus the interleave layers the geometry backend
        // composites into the series stack, and owns the interaction/settings popup). It
        // implements the IDrawingsRendererPort the core DrawingController drives.
        this.userDrawings = new UserDrawingController(this.wrapper, this.plot, this.drawingsCanvas, {
            i18n: () => this.i18n ?? englishTranslator(),
            projector: () => this.drawingProjector(),
            dpr: () => this.coords.dpr,
            theme: () => this.theme,
            requestScaleUpdate: () => this.scheduler.invalidate(InvalidateLevel.Light),
            seriesBoundaries: (paneId) => this.scene.seriesBoundaries(paneId),
            priceZ: (paneId) => (paneId === PRICE_PANE_ID ? this.scene.candleZ : null),
            requestDataPaint: () => this.scheduler.invalidate(InvalidateLevel.Light),
            // The look the price series ACTUALLY paints with: candle colors resolved through
            // the per-style override, line/area colors through their configured styles — so
            // series-mirroring content (the magnifier inset) matches the chart exactly.
            seriesLook: () => {
                const st = this.scene.style;
                const paint = effectiveCandlePaint(st.candle, this.scene.candleOverride, this.theme.upColor, this.theme.downColor);
                const barsUp = st.bars.upColor ?? this.theme.upColor;
                const barsDown = st.bars.downColor ?? this.theme.downColor;
                const style = this.scene.priceStyle;
                return {
                    style,
                    upColor: style === 'bars' ? barsUp : paint.up,
                    downColor: style === 'bars' ? barsDown : paint.down,
                    lineColor:
                        style === 'area'
                            ? (st.area.lineColor ?? this.theme.upColor)
                            : style === 'columns'
                              ? withAlpha(st.columns.upColor ?? this.theme.upColor, 1)
                              : (st.line.color ?? this.theme.upColor),
                };
            },
            chartBarMs: () => this.coords.barInterval,
            timeZone: () => this.scene.timezone,
            priceDecimals: () => (this.scene.priceMintick ? tickDecimals(this.scene.priceMintick) : null),
            dialogHost: () => this.dialogHost,
            snap: (pt, paneId, mode, cursorPx) => this.snapToCandle(pt, paneId, mode, cursorPx),
            setSnapMode: (mode) => this.setSnapMode(mode),
            setToolbarGutter: (px) => this.setToolbarGutter(px),
            ensureCanvas: () => this.ensureCanvasBacked(this.drawingsCanvas),
            releaseCanvas: () => this.releaseCanvas(this.drawingsCanvas),
            scaleChips: (paneId) => this.chrome.axisChips(paneId),
            scaleText: (price, paneId) => {
                const pane = this.scene.panes.get(paneId);
                if (!pane) return '';
                const mintick = paneId === PRICE_PANE_ID ? this.scene.priceMintick : undefined;
                return formatAxisValue(pane.scale, pane.bounds.height, price, percentScaleFor(this.scene, pane), mintick, pane.axisFormat, this.scene.format, 'priceAxis');
            },
        });
        this.userDrawings.historyChords = this.historyChordsEnabled; // may be set before init()
        this.userDrawings.setDrawingActions(this.drawingActionsProvider); // may be set before init()
        // Honor a layout mode pushed before mount (the shell may set it ahead of the chart build).
        if (this.layoutMode === 'mobile') {
            this.mountContainer?.setAttribute('data-vela-layout', this.layoutMode);
            this.userDrawings.setLayoutMode(this.layoutMode);
            if (this.scrollButton) {
                this.scrollButton.style.width = `${SCROLL_BTN_SIZE_TOUCH}px`;
                this.scrollButton.style.height = `${SCROLL_BTN_SIZE_TOUCH}px`;
            }
        }

        this.keyboard = new KeyboardController({
            panByBars: (bars) => this.panByBars(bars),
            zoomByStep: (dir) => this.zoomByStep(dir),
            stepCrosshair: (delta) => this.stepCrosshair(delta),
            jumpToEdge: (edge) => this.focusBar(edge === 'first' ? 0 : this.coords.barCount - 1),
            resetView: () => this.resetView(),
            scrollToRealtime: () => this.scrollToRealtime(),
            clearCrosshair: () => this.handlePointerMove(null, null),
            preempt: (e) => this.userDrawings?.handleKey(e) ?? false,
        });
        this.setKeyboardEnabled(this.keyboardEnabled); // accessible by default; wires focus + ARIA

        this.inputsUI = new InputsUI(this.plot, theme, (paneId) => this.paneBoundsFor(paneId));
        this.inputsUI.setI18n(this.i18n);
        this.inputsUI.setLayoutMode(this.layoutMode);
        this.inputsUI.setTitlesVisible(this.indicatorTitlesOn); // a remount keeps the toggle state
        this.inputsUI.setValuesVisible(this.indicatorValuesOn);
        this.inputsUI.setDialogHost(this.dialogHost);
        this.inputsUI.setSymbolPicker(this.symbolPicker);
        this.inputsUI.setLegendActions(this.legendActionsProvider);
        this.inputsUI.setLegendCallouts(this.legendCalloutsProvider);
        this.inputsUI.setLegendOverviewAction(this.legendOverviewAction);
        this.inputsUI.setSettingsOpener(this.indicatorSettingsOpener);
        this.inputsUI.setPresets(this.indicatorPresets);
        this.inputsUI.setOnChange((c) => {
            for (const cb of this.inputChangeCbs) cb({ indicatorId: c.indicatorId, key: c.key, value: c.value, ...(c.kind ? { kind: c.kind } : {}) });
        });
        this.inputsUI.setOnRemove((id) => {
            for (const cb of this.removeIndicatorCbs) cb(id);
        });
        this.inputsUI.setOnToggleVisible((id, visible) => {
            for (const cb of this.toggleVisibleCbs) cb(id, visible);
        });
        this.inputsUI.setOnToggleValues((id, visible) => {
            for (const cb of this.legendValuesCbs) cb({ id, visible });
        });
        this.inputsUI.setMoveApi({
            panes: () =>
                this.scene.orderedPanes().map((p, i) => ({
                    id: p.id,
                    kind: p.kind,
                    // A study pane is named after its master indicator ("Move to RSI"), not a
                    // positional "Pane N" (which shifts as panes reorder and means little).
                    label: p.kind === 'price' ? this.t(TEXT.mainChart) : (this.paneMasterTitle(p.id) ?? this.t(TEXT.pane, { n: i })),
                    top: p.bounds.top,
                    height: p.bounds.height,
                })),
            move: (id, target) => {
                for (const cb of this.moveIndicatorCbs) cb(id, target);
            },
        });
        this.inputsUI.setStackApi({
            above: (id) => layerAbove(this.overlayStack(), id),
            below: (id) => layerBelow(this.overlayStack(), id),
            raise: (id) => this.restackOverlay(id, raisedZ),
            lower: (id) => this.restackOverlay(id, loweredZ),
        });

        this.paneControls = new PaneControls(this.plot, {
            i18n: () => this.i18n ?? englishTranslator(),
            panes: () => this.paneControlViews(),
            rightAxis: () => this.rightAxisW,
            onMove: (paneId, dir) => this.movePaneLocal(paneId, dir),
            onToggleCollapse: (paneId) => this.togglePaneCollapsedByUser(paneId),
            onToggleMaximize: (paneId) => this.togglePaneMaximizedByUser(paneId),
        });
        // Honor a layout mode pushed before mount — mobile keeps the hover clusters away.
        this.paneControls.setSuspended(this.layoutMode === 'mobile');

        this.axisScaleButtons = new AxisScaleButtons(this.plot, theme, {
            i18n: () => this.i18n ?? englishTranslator(),
            panes: () => this.axisScaleViews(),
            rightAxis: () => this.rightAxisW,
            onToggleAuto: (paneId) => this.togglePaneAuto(paneId),
            onToggleLog: (paneId) => {
                const pane = this.scene.panes.get(paneId);
                if (!pane) return;
                const nextLog = !paneLogScale(this.scene, pane);
                if (nextLog && paneScaleMode(this.scene, pane) !== 'price') this.setPaneScaleMode(paneId, 'price');
                this.setPaneLog(paneId, nextLog);
            },
            onTogglePercent: (paneId) => {
                const pane = this.scene.panes.get(paneId);
                if (!pane) return;
                const nextPct = paneScaleMode(this.scene, pane) !== 'percent';
                if (nextPct && paneLogScale(this.scene, pane)) this.setPaneLog(paneId, false);
                this.setPaneScaleMode(paneId, nextPct ? 'percent' : 'price');
            },
        });

        this.resizeObserver = new ResizeObserver((entries) => {
            for (const e of entries) {
                if (e.target !== this.plot) continue;
                const s = e.devicePixelContentBoxSize?.[0];
                if (s) this.plotDeviceSize = { width: s.inlineSize, height: s.blockSize };
            }
            this.resize();
        });
        this.resizeObserver.observe(this.wrapper);
        // Also watch the plot's device-pixel box: it reports the EXACT integer device-pixel
        // size of the box (fractional dpr and fractional layout already snapped by the
        // browser), and it fires on zoom/dpr changes the wrapper's content-box misses.
        try {
            this.resizeObserver.observe(this.plot, { box: 'device-pixel-content-box' });
        } catch {
            // Box type unsupported (WebKit) — syncSize keeps rounding the client rect.
        }
        this.watchDpr();
        this.syncSize();
    }

    /**
     * Create + mount the L0 geometry backend and return its canvas. Picks WebGL2
     * when allowed + available (probed), else the canvas2d backend (the permanent
     * fallback). If a GL context can't be acquired the (tainted) canvas is discarded
     * and a fresh one is made for canvas2d.
     */
    private makeDataCanvas(): HTMLCanvasElement {
        return this.createPlotCanvas({ pointerEvents: true });
    }

    /** Effective device pixel ratio for canvas backing stores: real DPR capped by `maxDevicePixelRatio`. */
    private effectiveDpr(): number {
        const raw = (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1;
        return this.maxDpr !== null ? Math.min(raw, this.maxDpr) : raw;
    }

    /** Attach a `contextrestored` listener on a 2D layer canvas so Chromium 2D context recovery repaints automatically. */
    private watch2dContextRestore(canvas: HTMLCanvasElement | null | undefined): void {
        if (!canvas || typeof canvas.addEventListener !== 'function' || this.restored2dCanvases.has(canvas)) return;
        this.restored2dCanvases.add(canvas);
        canvas.addEventListener('contextrestored', this.on2dContextRestored);
    }

    private unwatch2dContextRestore(canvas: HTMLCanvasElement | null | undefined): void {
        if (!canvas || !this.restored2dCanvases.delete(canvas)) return;
        canvas.removeEventListener?.('contextrestored', this.on2dContextRestored);
    }

    private createGeometryBackend(): HTMLCanvasElement {
        if ((this.backendMode === 'auto' || this.backendMode === 'webgl2') && supportsWebGL2()) {
            const canvas = this.makeDataCanvas();
            const antialias = resolveWebGLAntialias(this.webglAntialiasMode, this.effectiveDpr());
            const gl = new WebGL2Backend({ antialias });
            gl.glow = this.glowAmount;
            gl.onNeedsRedraw = () => this.scheduler?.invalidate(InvalidateLevel.Full);
            gl.onContextFailed = () => this.swapToCanvas2dFallback();
            gl.mount(canvas);
            if (gl.ok) {
                this.backend = gl;
                return canvas;
            }
            gl.destroy(); // context acquisition failed → discard the tainted canvas
        }
        const canvas = this.makeDataCanvas();
        const c2 = new Canvas2dBackend();
        c2.mount(canvas);
        this.watch2dContextRestore(canvas);
        this.backend = c2;
        return canvas;
    }

    /**
     * When `webglAntialias` is `'auto'` (or toggled live), the desired MSAA state may differ
     * from the live WebGL2 context's immutable `antialias` attribute (e.g. moving a window
     * across the 2× DPR boundary). Rebuild the geometry canvas with the new attribute.
     */
    private maybeReconcileWebglAntialias(): void {
        if (!(this.backend instanceof WebGL2Backend)) return;
        const want = resolveWebGLAntialias(this.webglAntialiasMode, this.effectiveDpr());
        if (this.backend.antialias === want) return;
        const old = this.dataCanvas;
        if (!old || typeof old.replaceWith !== 'function') return;
        this.input?.detach();
        this.backend.destroy();
        const canvas = this.createGeometryBackend();
        old.replaceWith(canvas);
        this.dataCanvas = canvas;
        this.input?.attach(canvas);
        if (this.keyboardEnabled) {
            this.keyboard?.detach();
            this.setKeyboardEnabled(true);
        }
        this.syncSize();
    }

    /**
     * The WebGL2 context became permanently unusable (a restore couldn't rebuild
     * the program) → replace the L0 backend with the canvas2d fallback on a fresh
     * data canvas. The chrome/cursor layers + viewport state are untouched.
     */
    private swapToCanvas2dFallback(): void {
        if (this.backend.kind === 'canvas2d') return;
        const old = this.dataCanvas;
        this.input?.detach();
        this.backend.destroy();
        const canvas = this.makeDataCanvas();
        const c2 = new Canvas2dBackend();
        c2.mount(canvas);
        this.watch2dContextRestore(canvas);
        this.backend = c2;
        old.replaceWith(canvas); // keep the same z-position under the chrome canvas
        this.dataCanvas = canvas;
        this.input?.attach(canvas);
        this.syncSize(); // size the new canvas + flushNow(Full) to repaint
    }

    /**
     * Re-sync both canvases when devicePixelRatio changes WITHOUT a CSS resize —
     * e.g. dragging the window to a monitor with different scaling, or an OS/
     * browser zoom change (the ResizeObserver doesn't fire for those). A
     * `(resolution: Xdppx)` query only tracks one dpr boundary, so it's re-armed
     * for the new real dpr each time it fires (even when `maxDevicePixelRatio` caps
     * the backing store, so transitions across the cap boundary are never missed).
     */
    private watchDpr(): void {
        if (typeof window.matchMedia !== 'function') return;
        this.dprMedia?.removeEventListener('change', this.onDprChange);
        this.dprMedia = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
        this.dprMedia.addEventListener('change', this.onDprChange, { once: true });
    }

    private readonly onDprChange = (): void => {
        this.watchDpr(); // re-arm for the new real dpr
        if (this.suspended) return;
        this.maybeReconcileWebglAntialias();
        this.resize(); // syncSize re-reads effectiveDpr and re-sizes canvases together
    };

    setTheme(theme: VelaTheme): void {
        // The plot colors left to the theme move to the new theme's; the ones someone chose
        // (background, text, grid, border, candles) stay — see plotTheme.
        this.followThemeCandles(this.appTheme, theme);
        this.appTheme = theme;
        this.theme = this.plotTheme(theme);
        // a full app-theme swap re-bases the chrome surface
        this.surfaceBackground = theme.background;
        this.surfaceTextColor = theme.textColor;
        if (this.wrapper) applyChromeTokens(this.wrapper, this.chromeTheme());
        this.applyBackground();
        this.inputsUI.setTheme(theme);
        this.axisScaleButtons?.setTheme(this.theme);
        // An open dialog rebuilds on setTheme — hand it the re-based config + the new
        // current of its Theme row first, so the rebuilt controls show live values.
        this.settingsDialog?.refreshConfig(this.getConfig());
        this.syncThemeControl();
        this.settingsDialog?.setTheme(this.theme);
        if (this.settingsButton) {
            this.settingsButton.style.background = this.theme.background;
            this.settingsButton.style.color = this.theme.textColor;
            this.settingsButton.style.borderColor = this.theme.borderColor;
        }
        this.refreshScrollButtonTheme();
        this.userDrawings?.setTheme(this.chromeTheme());
        this.refreshAttributionColor();
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    /** Adopt the chart's localization (see `IChartRenderer.setLocalization`): the formatters
     *  feed the axes, chips and readouts, the root carries `lang`/`dir`, and everything
     *  repaints. */
    setLocalization(i18n: Translator, root: RendererRootAttributes): void {
        this.i18n = i18n;
        this.chrome.i18n = i18n;
        this.rootAttrs = { lang: root.lang, dir: root.dir };
        this.scene.format = i18n.format;
        this.inputsUI?.setI18n(i18n);
        this.applyRootAttributes();
        this.relabel();
        this.userDrawings?.relocalize();
        this.settingsDialog?.relocalize();
        if (this.scheduler) this.scheduler.invalidate(InvalidateLevel.Full);
    }

    /** Display text through the chart's translator (English until the chart hands one over). */
    private t(m: MessageLike, values?: Record<string, string | number>): string {
        return textOf(this.i18n, m, values);
    }

    /** An indicator's full name as the chart shows it. */
    private modelTitle(model: IndicatorModel): string {
        return this.t(model.displayTitle ?? model.title);
    }

    /** The compact name the legend chip, the settings dialog and the object tree show. */
    private legendTitle(model: IndicatorModel): string {
        const short = model.displayShorttitle ?? model.shorttitle;
        return short !== undefined ? this.t(short) : this.modelTitle(model);
    }

    /** A series' name as the legend and the data window show it. */
    private seriesTitle(s: SeriesSpec, model: IndicatorModel): string {
        if (s.displayTitle) return this.t(s.displayTitle);
        return s.title || this.modelTitle(model);
    }

    /** Re-read the chrome text the renderer owns in the current language. */
    private relabel(): void {
        if (this.settingsButton) this.settingsButton.title = this.t(TEXT.chartSettings);
        if (this.scrollButton) {
            this.scrollButton.title = this.t(TEXT.scrollToLatestTitle);
            this.scrollButton.setAttribute('aria-label', this.t(TEXT.scrollToLatest));
        }
        if (this.keyboardEnabled && this.dataCanvas?.hasAttribute('aria-label')) this.dataCanvas.setAttribute('aria-label', this.t(TEXT.keyboardHelp));
        this.paneControls?.refresh();
        this.axisScaleButtons?.relabel();
        if (this.attributionEl && this.attributionHtml === null) this.rebuildAttribution();
        if (this.inputsUI) {
            for (const model of this.scene.indicators.values()) {
                if (model.legend !== false) this.inputsUI.setTitle(model.id, this.legendTitle(model));
            }
        }
    }

    private applyRootAttributes(): void {
        const el = this.wrapper as HTMLDivElement | undefined;
        if (!el) return;
        const { lang, dir } = this.rootAttrs;
        if (lang) el.setAttribute('lang', lang);
        else el.removeAttribute('lang');
        if (dir) el.setAttribute('dir', dir);
        else el.removeAttribute('dir');
    }

    resize(): void {
        this.syncSize();
    }

    /** Drive the countdown chip from the host's second pulse (`null` → the renderer's own). */
    setWallClock(clock: WallClock | null): void {
        if (clock === this.hostClock) return;
        this.hostClock = clock;
        if (this.countdownUnsub != null) {
            this.countdownUnsub(); // re-subscribe on the new source
            this.countdownUnsub = null;
        }
        this.syncCountdownTimer();
    }

    /** Whether rendering surfaces and frame scheduling are currently suspended. */
    isSuspended(): boolean {
        return this.suspended;
    }

    /**
     * Suspend (`true`) or resume (`false`) canvas backing stores and frame scheduling.
     * When suspended, every plot canvas shrinks to 1×1 (or 0×0 for lazy optional layers),
     * offscreen slice/glow buffers are released, animations and countdown ticks stop, and
     * the scheduler pauses. Resuming restores backing stores and repaints synchronously.
     */
    setSuspended(on: boolean): void {
        if (this.suspended === on) return;
        this.suspended = on;
        if (on) {
            if (this.introRaf != null) {
                cancelAnimationFrame(this.introRaf);
                this.introRaf = null;
                this.modelAlpha = 1;
                this.scene.bars = this.bars;
            }
            if (this.markPulseRaf !== null) {
                cancelAnimationFrame(this.markPulseRaf);
                this.markPulseRaf = null;
            }
            this.animator?.stop();
            this.panVelocity = 0;
            this.scrollTargetRO = null;
            this.scheduler?.pause();
            if (this.countdownUnsub != null) {
                this.countdownUnsub();
                this.countdownUnsub = null;
            }
            this.backend?.releaseBuffers?.();
            this.indicatorSlices.release();
            this.userDrawings?.releaseSlices();
            this.volumeRenderer.reset();
            this.vpvrRenderer.reset();
            this.crosshairLayer.reset();
            this.releaseCanvas(this.dataCanvas, 1);
            this.releaseCanvas(this.backdropCanvas, 1);
            this.releaseCanvas(this.volumeCanvas, 1);
            this.releaseCanvas(this.vpvrCanvas, 0);
            this.releaseCanvas(this.chromeCanvas, 1);
            this.releaseCanvas(this.drawingsCanvas, 0);
            this.releaseCanvas(this.stripCanvas, 0);
            this.releaseCanvas(this.cursorCanvas, 1);
            for (const l of this.extLayers) this.releaseCanvas(l.canvas, 0);
            return;
        }
        this.scheduler?.resume();
        this.syncCountdownTimer();
        this.maybeReconcileWebglAntialias();
        if (this.wrapper && this.wrapper.clientWidth > 0 && this.wrapper.clientHeight > 0) {
            this.syncSize();
        } else {
            this.scheduler?.invalidate(InvalidateLevel.Full);
        }
    }

    /** Subscribe to the second pulse while the countdown chip is on (so it ticks); unsubscribe
     *  otherwise. Chrome tier: only the chip's text moves — an idle chart must not recompute
     *  scales or repaint the geometry/volume/VPVR/SDK layers once a second (that cost
     *  multiplies by the cell count in a multi-chart workspace). */
    private syncCountdownTimer(): void {
        if (this.scene.showCountdown && !this.suspended) {
            if (this.countdownUnsub == null) {
                const clock = this.hostClock ?? (this.ownClock ??= new SecondClock());
                this.countdownUnsub = clock.onTick(() => {
                    if (this.scene.showCountdown && !this.suspended && this.scene.bars.length > 0) this.scheduler?.invalidate(InvalidateLevel.Chrome);
                });
            }
        } else if (this.countdownUnsub != null) {
            this.countdownUnsub();
            this.countdownUnsub = null;
        }
    }

    destroy(): void {
        if (this.introRaf != null) cancelAnimationFrame(this.introRaf);
        this.removeLoading();
        if (this.countdownUnsub != null) { this.countdownUnsub(); this.countdownUnsub = null; }
        this.scheduler?.destroy();
        this.animator?.stop();
        this.input?.detach();
        this.keyboard?.detach();
        this.keyboard = null;
        this.liveRegion = null;
        this.inputsUI?.destroy();
        this.paneControls?.destroy();
        this.axisScaleButtons?.destroy();
        this.resizeObserver?.disconnect();
        this.resizeObserver = null;
        this.dprMedia?.removeEventListener('change', this.onDprChange);
        this.dprMedia = null;
        for (const c of [...this.restored2dCanvases]) this.unwatch2dContextRestore(c);
        this.restored2dCanvases.clear();
        this.userDrawings?.destroy();
        this.userDrawings = null;
        this.settingsDialog?.destroy();
        this.settingsDialog = null;
        this.settingsButton?.remove();
        this.settingsButton = null;
        this.plot?.removeEventListener('pointermove', this.onScrollProximityMove);
        this.plot?.removeEventListener('pointerleave', this.onScrollProximityLeave);
        this.labelTooltip?.destroy();
        this.labelTooltip = null;
        this.markPopover?.destroy();
        this.markPopover = null;
        this.chrome.setMarkIconReady(null);
        if (this.markPulseRaf !== null) cancelAnimationFrame(this.markPulseRaf);
        this.markPulseRaf = null;
        this.scrollButton?.remove();
        this.scrollButton = null;
        for (const l of this.extLayers) {
            l.instance.destroy?.();
            this.releaseCanvas(l.canvas);
        }
        this.extLayers = [];
        this.layerDefs.clear();
        this.indicatorSlices.destroy();
        this.backdropRenderer.destroy();
        this.volumeRenderer.destroy();
        this.vpvrRenderer.destroy();
        this.backend.destroy();
        this.chrome.destroy();
        this.crosshairLayer.destroy();
        this.releaseCanvas(this.backdropCanvas);
        this.releaseCanvas(this.volumeCanvas);
        this.releaseCanvas(this.vpvrCanvas);
        this.releaseCanvas(this.chromeCanvas);
        this.releaseCanvas(this.drawingsCanvas);
        this.releaseCanvas(this.stripCanvas);
        this.stripCanvas = null;
        this.sideStrips = [];
        this.sideStripsW = 0;
        this.rightAxisW = this.scalesW;
        this.releaseCanvas(this.cursorCanvas);
        this.shadeRightEl?.remove();
        this.shadeRightEl = null;
        this.attributionEl?.remove();
        this.attributionEl = null;
        this.mountContainer?.style.removeProperty('--vela-toolbar-gutter');
        this.mountContainer?.style.removeProperty('--vela-scale-gutter');
        this.mountContainer?.style.removeProperty('--vela-bottom-gutter');
        this.mountContainer?.style.removeProperty('--vela-price-pane-top');
        this.mountContainer?.style.removeProperty('--vela-price-pane-bottom');
        this.mountContainer = null;
        this.wrapper?.remove();
    }

    // ── price data ──
    setBars(bars: OHLCV[], opts?: { preserveView?: boolean; variableDuration?: boolean }): void {
        if (this.introRaf != null) { cancelAnimationFrame(this.introRaf); this.introRaf = null; this.modelAlpha = 1; } // a re-set interrupts a running reveal
        // A series replacement invalidates the forming-bar glide: after an in-place market
        // switch the NEW market's forming bar shares the same bucket open-time, so a stale
        // eased close/high/low would paint a full-height candle (old-market prices on the
        // new scale) until the next tick re-seeds. The bars given here carry real values —
        // drop the ease; the next tick snaps fresh (liveEaseTime no longer matches).
        this.liveEaseTime = 0;
        this.barsGeneration += 1;
        const prevBars = this.bars;
        const prevHeadTime = prevBars[0]?.time;
        this.scene.variableDuration = opts?.variableDuration === true;
        this.bars = normalizeBars(bars, this.scene.variableDuration);
        this.scene.bars = this.bars;
        this.coords.setBars(this.bars.map((b) => b.time));
        if (opts?.preserveView !== true) {
            this.animator?.stop();
            this.panVelocity = 0;
            this.scrollTargetRO = null;
            this.snapScalesOnce = true;
            this.easeAutoscaleOnce = false;
        }
        // The newest candle may already prove this device's clock slow (see ClockCorrection).
        // Variable-duration bars (ticks) are not aligned to wall-clock periods, so skip it.
        const newest = this.bars[this.bars.length - 1];
        if (newest && !this.scene.variableDuration) clockCorrection.observeCandle(newest.time, this.coords.barInterval);
        // The bar array's head may have moved (a history-backfill prepend) — re-derive
        // every mounted model's anchor offset against the new indices.
        for (const model of this.scene.indicators.values()) this.refreshAnchorOffset(model);
        // Logical-space INTERACTION anchors need the same prepend shift: a wheel-zoom glide
        // recomputes rightOffset from `zoomAnchorLogical` EVERY frame — a backfill landing
        // mid-zoom would otherwise re-anchor thousands of bars into the past and teleport the
        // viewport (the "view jumps to the middle of history" bug). Same series only: on a
        // symbol/timeframe switch the head time won't match and the view re-fits anyway.
        if (opts?.preserveView === true && prevHeadTime != null && this.bars.length > 0) {
            // The head can move BOTH ways on the same series: a backfill PREPENDS older bars
            // (indices shift up), a shallower depth TRIMS from the front (indices shift down).
            // Only the prepend used to be handled, so a trim left the anchors pointing past
            // the data. The newest end is fixed either way, so the viewport itself never moves.
            const newHeadTime = this.bars[0]!.time;
            let shift = 0;
            if (newHeadTime !== prevHeadTime) {
                const prepended = this.bars.findIndex((b) => b.time === prevHeadTime);
                if (prepended > 0) shift = prepended;
                else {
                    const trimmed = prevBars.findIndex((b) => b.time === newHeadTime);
                    if (trimmed > 0) shift = -trimmed;
                }
            }
            if (shift !== 0) {
                this.zoomAnchorLogical += shift;
                if (this.hoverLogical != null) this.hoverLogical += shift;
            }
        }
        // Full bar replacement re-frames the view — a symbol/timeframe switch must not
        // keep a PAN aimed at another market's time range. The ZOOM is a user
        // preference rather than market state, so the re-frame keeps the current bar
        // spacing and only re-anchors the newest bars; the very first frame has no
        // zoom to keep and fits instead. `preserveView` keeps the whole viewport: the
        // series is right-anchored, so extending it with older bars in place leaves
        // the visible bars unchanged (used when swapping the quick preview for the
        // full history). Still fit the first time, even with preserveView, so there's
        // always an initial frame.
        const skipFit = opts?.preserveView === true && this.didInitialFit;
        if (this.coords.width > 0 && !skipFit) {
            if (this.didInitialFit) this.reframeKeepZoom();
            else this.fitContent();
            this.didInitialFit = true;
        }
        if (!this.introPlayed && this.bars.length > 0) {
            this.introPlayed = true; // play the reveal once, when candles first appear
            if (this.intro.style) {
                this.playIntro(); // the reveal owns the paint — no full-frame flash first
                return;
            }
        }
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    updateBar(bar: OHLCV): void {
        const n = this.bars.length;
        const last = this.bars[n - 1];
        if (last && isSameBar(last, bar)) {
            this.bars[n - 1] = bar; // actual forming bar — the ease target
            if (!this.animLiveBar.on || this.liveEaseTime !== bar.time) {
                this.syncLiveEase(bar); // glide off, or the first tick of this bar: snap
            } else {
                this.animator.start(); // glide the displayed high/low/close toward this tick
            }
        } else if (!last || isNewerBar(bar, last)) {
            // The newest bar is scrolled off the right edge (and no glide is bringing it
            // back): the user is reading history — hold the view on the same bars instead of
            // sliding it along with every new one.
            const vp = this.coords.getViewport();
            const holdView = n > 0 && vp.rightOffset < 0 && this.scrollTargetRO === null;
            this.bars.push(bar);
            this.syncLiveEase(bar); // a fresh bar — snap (never ease across bars)
            // Warm path: O(1) append (no full times remap / median re-sort). Cold start
            // (interval not yet established) takes the robust full-median setBars path.
            if (this.coords.barInterval > 0) this.coords.appendBar(bar.time);
            else this.coords.setBars(this.bars.map((b) => b.time));
            if (holdView) this.coords.setViewport({ ...vp, rightOffset: vp.rightOffset - 1 });
            // A candle landing before the device clock reaches its open proves the clock
            // slow — learned before this frame paints, so the countdown never reads `01:04`.
            if (!this.scene.variableDuration) clockCorrection.observeCandle(bar.time, this.coords.barInterval);
        } else {
            // A closed candle's late final values: same open time, so the time axis and the
            // forming bar's glide stay as they are.
            const i = this.scene.variableDuration ? -1 : closedBarIndex(this.bars, bar);
            if (i < 0) return;
            this.bars[i] = bar;
        }
        this.scene.bars = this.bars;
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    /** Set the reveal (style + duration). A non-off style is also remembered as what the
     *  config's on/off toggle (`animations.intro`) switches back on to. */
    private setIntro(next: IntroAnimation): void {
        this.intro = next;
        if (next.style) this.introOnStyle = next.style;
    }

    /** Snap the eased forming-bar state to `bar` — no glide (a fresh bar or the first tick of one). */
    private syncLiveEase(bar: OHLCV): void {
        this.liveEaseTime = bar.time;
        this.liveEaseHigh = bar.high;
        this.liveEaseLow = bar.low;
        this.liveEaseClose = bar.close;
    }

    /** Glide the forming bar's displayed high/low/close toward the actual latest. Returns true while easing. */
    private easeLiveBar(dtMs: number): boolean {
        const target = this.bars[this.bars.length - 1];
        if (!target || this.liveEaseTime !== target.time) return false;
        const eps = Math.max(1e-9, Math.abs(target.close) * 1e-6);
        const tau = this.animLiveBar.tau; // 0 ⇒ easeToward returns the target (a mid-glide switch-off snaps)
        const nh = easeToward(this.liveEaseHigh, target.high, dtMs, tau);
        const nl = easeToward(this.liveEaseLow, target.low, dtMs, tau);
        const nc = easeToward(this.liveEaseClose, target.close, dtMs, tau);
        const active = Math.abs(nh - target.high) > eps || Math.abs(nl - target.low) > eps || Math.abs(nc - target.close) > eps;
        this.liveEaseHigh = active ? nh : target.high;
        this.liveEaseLow = active ? nl : target.low;
        this.liveEaseClose = active ? nc : target.close;
        return active;
    }

    // ── panes ──
    ensurePane(pane: Pane): void {
        this.scene.ensurePane(pane.id, pane.kind, pane.order, pane.heightWeight);
        this.layoutPanes();
        // A new pane changes the count, so the lone price pane's maximize button appears.
        this.paneControls?.refresh();
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    removePane(id: string): void {
        if (id === PRICE_PANE_ID) return;
        this.scene.removePane(id);
        if (this.maximizedPaneId === id) this.maximizedPaneId = null;
        this.refreshAxisWidth();
        this.layoutPanes();
        this.paneControls?.refresh();
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    /** Move/merge a mounted indicator to another pane (its scale column follows via `ownScale`). */
    setIndicatorPane(handle: IndicatorRenderHandle, paneId: string, opts?: { ownScale?: boolean }): void {
        const model = this.scene.indicators.get(handle.id);
        if (!model) return;
        model.paneId = paneId;
        model.ownScale = opts?.ownScale === true;
        if (!model.ownScale) this.scene.dropIndicatorScale(handle.id);
        this.inputsUI.setPane(handle.id, paneId);
        this.syncLegendOrder();
        this.refreshAnchorOffset(model);
        this.refreshAxisWidth();
        this.layoutPanes();
        this.paneControls?.refresh();
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    orderPanes(orderedIds: string[]): void {
        this.scene.orderPanes(orderedIds);
        this.layoutPanes();
        this.paneControls?.refresh();
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    setPaneCollapsed(paneId: string, collapsed: boolean): void {
        const pane = this.scene.panes.get(paneId);
        if (!pane || pane.collapsed === collapsed) return;
        // Collapsing the maximized pane restores the split first: a pane is never collapsed
        // and maximized at once (every painter skips a collapsed pane, so it would show blank).
        if (collapsed && this.maximizedPaneId === paneId) this.maximizedPaneId = null;
        pane.collapsed = collapsed;
        this.layoutPanes();
        this.paneControls?.refresh();
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    setPaneMaximized(paneId: string | null): void {
        if (paneId !== null && !this.scene.panes.has(paneId)) paneId = null;
        // Maximizing a collapsed pane expands it first (see setPaneCollapsed). The caller
        // (core's `chart.panes`) keeps its own record, so no pane action is reported here.
        if (paneId !== null) this.scene.panes.get(paneId)!.collapsed = false;
        this.maximizedPaneId = paneId;
        this.layoutPanes();
        this.paneControls?.refresh();
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    /**
     * The user collapsed or expanded a pane (its hover button). Collapsing the maximized
     * pane restores the split first, reported as its own `maximize` action, so core's
     * record never holds a pane that is both collapsed and maximized.
     */
    private togglePaneCollapsedByUser(paneId: string): void {
        const pane = this.scene.panes.get(paneId);
        if (!pane) return;
        const collapsed = !pane.collapsed;
        const restored = collapsed && this.maximizedPaneId === paneId;
        if (restored) this.maximizedPaneId = null;
        pane.collapsed = collapsed;
        this.afterPaneLayoutChange();
        if (restored) this.emitPaneAction({ type: 'maximize', paneId, maximized: false });
        this.emitPaneAction({ type: 'collapse', paneId, collapsed });
    }

    /**
     * The user maximized a pane or restored the split (its hover button, or a double-click /
     * double-tap in the data area — a collapsed strip included). Maximizing a collapsed pane
     * expands it first, reported as its own `collapse` action; Restore leaves it expanded.
     */
    private togglePaneMaximizedByUser(paneId: string): void {
        const pane = this.scene.panes.get(paneId);
        if (!pane) return;
        const maximized = this.maximizedPaneId !== paneId;
        const expanded = maximized && pane.collapsed;
        if (expanded) pane.collapsed = false;
        this.maximizedPaneId = maximized ? paneId : null;
        this.afterPaneLayoutChange();
        if (expanded) this.emitPaneAction({ type: 'collapse', paneId, collapsed: false });
        this.emitPaneAction({ type: 'maximize', paneId, maximized });
    }

    setPaneHeightWeight(paneId: string, weight: number): void {
        const pane = this.scene.panes.get(paneId);
        if (!pane || !(weight > 0) || pane.heightWeight === weight) return;
        pane.heightWeight = weight;
        this.afterPaneLayoutChange();
    }

    paneHeightWeight(paneId: string): number | null {
        return this.scene.panes.get(paneId)?.heightWeight ?? null;
    }

    onPaneAction(cb: (a: PaneAction) => void): Unsubscribe {
        this.paneActionCbs.add(cb);
        return () => this.paneActionCbs.delete(cb);
    }

    private emitPaneAction(a: PaneAction): void {
        for (const cb of this.paneActionCbs) cb(a);
    }

    onMoveIndicator(cb: (id: string, target: MoveTarget) => void): Unsubscribe {
        this.moveIndicatorCbs.add(cb);
        return () => this.moveIndicatorCbs.delete(cb);
    }

    /** The number of merged (own-scale) scale columns needed = max across panes. */
    private maxOwnScaleColumns(): number {
        let max = 0;
        for (const pane of this.scene.panes.values()) {
            const n = this.scene.ownScaleIndicatorsForPane(pane.id).length;
            if (n > max) max = n;
        }
        return max;
    }

    /** Recompute the price scales' width (master column + one per merged scale). Re-sizes on change. */
    private refreshAxisWidth(): boolean {
        const w = RIGHT_AXIS_W + AXIS_COL_W * this.maxOwnScaleColumns();
        if (w === this.scalesW) return false;
        this.scalesW = w;
        this.rightAxisW = w + this.sideStripsW;
        this.publishGutters();
        if (this.coords.width > 0) this.syncSize();
        return true;
    }

    // ── indicators ──

    /**
     * Re-derive one model's index offset: the chart bar index of its `anchorTime` (see
     * `IndicatorModel.anchorTime`). Absent anchor, or an anchor matching the first bar,
     * means whole-chart alignment — offset 0, today's norm. An anchor that doesn't land
     * exactly on a chart bar renders unanchored (defensive; engines stamp a real bar time).
     */
    private refreshAnchorOffset(model: IndicatorModel): void {
        const anchor = model.anchorTime;
        if (anchor == null || this.bars.length === 0) {
            this.scene.setAnchorOffset(model.id, 0);
            return;
        }
        const head = this.bars[0]!.time;
        if (anchor === head) {
            this.scene.setAnchorOffset(model.id, 0);
            return;
        }
        if (anchor < head) {
            // The model starts BEFORE the chart's first bar — its own leading values fall off
            // the left edge (the head moved forward under it: a trimmed series, or a shorter
            // reload arriving before the model re-runs). A NEGATIVE offset skips exactly those
            // points; treating this as "unanchored" (offset 0) is what pinned a stale model's
            // first value onto the chart's first bar and drew the whole plot shifted.
            const skip = leadingPointsBefore(model, head);
            if (skip == null) {
                // Nothing index-aligned to measure against (a drawings-only model). Keep the
                // old, honest-but-approximate behavior rather than inventing a count.
                console.warn(`[vela] indicator "${model.id}" starts before the first bar with no series to align on — rendering unanchored`);
                this.scene.setAnchorOffset(model.id, 0);
                return;
            }
            this.scene.setAnchorOffset(model.id, -skip);
            return;
        }
        // Lower-bound binary search over the sorted bar times.
        let lo = 0;
        let hi = this.bars.length - 1;
        let at = this.bars.length;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (this.bars[mid]!.time >= anchor) { at = mid; hi = mid - 1; } else lo = mid + 1;
        }
        if (at >= this.bars.length || this.bars[at]!.time !== anchor) {
            console.warn(`[vela] indicator "${model.id}" anchorTime matches no chart bar — rendering unanchored`);
            this.scene.setAnchorOffset(model.id, 0);
            return;
        }
        this.scene.setAnchorOffset(model.id, at);
    }

    mountIndicator(model: IndicatorModel): IndicatorRenderHandle {
        this.scene.indicators.set(model.id, model);
        this.refreshAnchorOffset(model);
        // Default z = mount order (later ⇒ in front) — except a native that paints through
        // an SDK layer: its canvas stacks ABOVE the data canvas by default, so its key must
        // say so or the recorded order (object tree, seriesOrder reads) starts out a lie.
        // A layer declared 'below-data' starts behind the candles like any other mount.
        const ownedLayerDef = model.native ? this.layerDefFor(model.native.type) : undefined;
        if (ownedLayerDef && ownedLayerDef.placement !== 'below-data') this.scene.assignIndicatorZTop(model.id);
        else this.scene.assignIndicatorZ(model.id);
        this.ensureInstanceLayer(model);
        // The legend chip, the settings dialog and the object tree's rows all show the compact
        // shorttitle when declared; the full title stays on the picker and inspect(). A
        // `legend: false` native gets none of it — the scene model still mounts and paints.
        if (model.legend !== false) {
            this.inputsUI.upsert(model.id, this.legendTitle(model), model.inputs, model.inputValues, model.paneId, {
                native: !!model.native,
                ...(model.props ? { props: model.props, propValues: model.propValues ?? {} } : {}),
            });
        }
        if (model.native?.type === 'volume') {
            this.volumeActive = true; // the volume layer follows the indicator's presence
            this.volumeHidden = false;
        } else if (model.native?.type === 'vpvr') {
            this.vpvrActive = true; // the VPVR layer follows the indicator's presence
            this.vpvrHidden = false;
        }
        const hadOwnScale = this.scene.indicatorScales.has(model.id);
        if (!model.ownScale && hadOwnScale) this.scene.dropIndicatorScale(model.id);
        if (model.ownScale || hadOwnScale) this.refreshAxisWidth();
        this.syncLegendOrder();
        this.paneControls?.refresh();
        this.scheduler.invalidate(InvalidateLevel.Full);
        return { id: model.id };
    }

    updateIndicator(handle: IndicatorRenderHandle, patch: ScenePatch): void {
        const model = this.scene.indicators.get(handle.id);
        if (!model) return;
        // A value patch from a re-run over a DIFFERENT bar window carries its anchor; `null`
        // says the run spanned the whole chart and CLEARS the previous one.
        if (patch.kind === 'value' && patch.anchorTime !== undefined) {
            const next = patch.anchorTime ?? undefined;
            if (next !== model.anchorTime) {
                model.anchorTime = next;
                this.refreshAnchorOffset(model);
            }
        }
        applyPatch(model, patch);
        this.scheduler.invalidate(InvalidateLevel.Light);
    }

    removeIndicator(handle: IndicatorRenderHandle): void {
        const nativeType = this.scene.indicators.get(handle.id)?.native?.type;
        if (nativeType === 'volume') {
            this.volumeActive = false; // tear down the volume layer with the indicator
            this.volumeHidden = false;
            this.scene.volumeLayer = null;
        } else if (nativeType === 'vpvr') {
            this.vpvrActive = false; // tear down the VPVR layer with the indicator
            this.vpvrHidden = false;
            this.scene.vpvrLayer = null;
        }
        this.scene.indicators.delete(handle.id);
        this.dropInstanceLayer(handle.id);
        this.scene.forgetIndicatorZ(handle.id);
        this.scene.forgetAnchorOffset(handle.id);
        this.scene.dropIndicatorScale(handle.id);
        this.inputsUI.remove(handle.id);
        this.refreshAxisWidth();
        this.paneControls?.refresh();
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    setIndicatorInputs(handle: IndicatorRenderHandle, values: Record<string, InputValue>, props?: Record<string, InputValue>, mode?: 'replace'): void {
        this.inputsUI.setValues(handle.id, values, props, mode);
    }

    setSymbolPicker(picker: SymbolPickerFn | null): void {
        this.symbolPicker = picker;
        this.inputsUI?.setSymbolPicker(picker);
    }

    setLegendActions(provider: ((indicatorId: string) => LegendActionView[]) | null): void {
        this.legendActionsProvider = provider;
        this.inputsUI?.setLegendActions(provider);
    }

    setDrawingActions(provider: ((drawingId: string) => DrawingActionView[]) | null): void {
        this.drawingActionsProvider = provider;
        this.userDrawings?.setDrawingActions(provider);
    }

    setLegendCallouts(provider: ((indicatorId: string) => LegendCalloutView[]) | null): void {
        this.legendCalloutsProvider = provider;
        this.inputsUI?.setLegendCallouts(provider);
    }

    setLegendOverviewAction(action: (() => void) | null): void {
        this.legendOverviewAction = action;
        this.inputsUI?.setLegendOverviewAction(action);
    }

    openIndicatorSettings(indicatorId: string): void {
        this.inputsUI?.openSettingsFor(indicatorId);
    }

    setIndicatorSettingsOpener(opener: ((indicatorId: string) => boolean) | null): void {
        this.indicatorSettingsOpener = opener;
        this.inputsUI?.setSettingsOpener(opener);
    }

    setIndicatorPresets(presets: IndicatorPresetsUi | null): void {
        this.indicatorPresets = presets;
        this.inputsUI?.setPresets(presets);
    }

    /**
     * Hide/show a mounted indicator. Hiding drops its model from the scene (so every paint path —
     * series, fills, drawings, tables, glow, data window — skips it) while keeping its z key and its
     * legend row (marked hidden). The core re-mounts it on show, so this only needs to drop the
     * visuals and flag the row.
     */
    setIndicatorVisible(handle: IndicatorRenderHandle, visible: boolean): void {
        // Layer-drawn natives have no series in the scene — suppress/restore their layer instead of
        // dropping the model (kept so the layer stays identifiable + its data survives the hide).
        const nativeType = this.scene.indicators.get(handle.id)?.native?.type;
        if (nativeType === 'volume' || nativeType === 'vpvr') {
            if (nativeType === 'volume') this.volumeHidden = !visible;
            else this.vpvrHidden = !visible;
            this.inputsUI.setVisible(handle.id, visible);
            this.scheduler.invalidate(InvalidateLevel.Full);
            return;
        }
        if (!visible) {
            this.scene.indicators.delete(handle.id); // keep the z key (forgetIndicatorZ NOT called) so show preserves order
        }
        this.inputsUI.setVisible(handle.id, visible);
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    // ── events ──
    onInputChange(cb: (e: InputChangeEvent) => void): Unsubscribe {
        this.inputChangeCbs.add(cb);
        return () => this.inputChangeCbs.delete(cb);
    }

    onToggleIndicatorVisible(cb: (id: string, visible: boolean) => void): Unsubscribe {
        this.toggleVisibleCbs.add(cb);
        return () => this.toggleVisibleCbs.delete(cb);
    }

    setLegendValuesVisible(handle: IndicatorRenderHandle, visible: boolean | null): void {
        this.inputsUI.setRowValuesVisible(handle.id, visible);
    }

    onLegendValuesChange(cb: (change: { id: string; visible: boolean } | null) => void): Unsubscribe {
        this.legendValuesCbs.add(cb);
        return () => this.legendValuesCbs.delete(cb);
    }

    onPriceStyleChange(cb: (style: PriceStyle) => void): Unsubscribe {
        this.priceStyleCbs.add(cb);
        return () => this.priceStyleCbs.delete(cb);
    }

    onPriceStyleWillChange(cb: (from: PriceStyle, to: PriceStyle) => void): Unsubscribe {
        this.priceStyleWillChangeCbs.add(cb);
        return () => this.priceStyleWillChangeCbs.delete(cb);
    }

    /**
     * THE single write path for the base price style at runtime (feature set / settings dialog /
     * config template — the constructor seeds the field directly, pre-listeners). Announces the
     * switch while the scene still holds the old style (a listener may paint/capture that frame),
     * then updates the scene, eases any reveal layer toward the new style's target, and notifies
     * the core — which owns the DATA side of styles that need one (a chart type's SeriesDataEngine).
     */
    private setPriceStyle(style: PriceStyle): void {
        this.showPriceStyle(style);
    }

    /** Choose `chosen` and draw it, or its fallback while the symbol's facts rule it out —
     *  announced only when what is DRAWN changes, and while both reads still give the old
     *  style (a listener sees the chart as it was). */
    private showPriceStyle(chosen: PriceStyle = this.chosenStyle): void {
        const style = shownPriceStyle(chosen, this.symbolFacts, priceStyleIds());
        if (style === this.scene.priceStyle) {
            this.chosenStyle = chosen;
            return;
        }
        const from = this.scene.priceStyle;
        for (const cb of this.priceStyleWillChangeCbs) cb(from, style);
        this.chosenStyle = chosen;
        this.scene.priceStyle = style;
        this.scene.basePainting = basePaintingOf(style);
        this.scene.candleOverride = candleOverrideFor(style, this.scene.style.chartTypes);
        for (const cb of this.priceStyleCbs) cb(style);
    }

    onRemoveIndicator(cb: (id: string) => void): Unsubscribe {
        this.removeIndicatorCbs.add(cb);
        return () => this.removeIndicatorCbs.delete(cb);
    }

    /** Port surface: the host shell's chrome size class. Mobile switches the renderer
     *  chrome to its touch-first presentation — fullscreen dialogs, no docked drawing
     *  toolbar (the shell provides its own picker), the scroll-to-latest button shown
     *  whenever the latest bars are off-screen (touch has no cursor proximity). */
    setLayoutMode(mode: 'mobile' | 'desktop'): void {
        if (mode === this.layoutMode) return;
        this.layoutMode = mode;
        this.mountContainer?.setAttribute('data-vela-layout', mode);
        this.userDrawings?.setLayoutMode(mode);
        this.settingsDialog?.setLayoutMode(mode);
        this.inputsUI?.setLayoutMode(mode);
        // Hover clusters need a cursor — mobile suppresses them (collapsed panes keep
        // their expand chips; the shell's own chrome covers pane/chart maximize).
        this.paneControls?.setSuspended(mode === 'mobile');
        if (this.scrollButton) {
            // A finger needs a larger target than a cursor.
            const px = mode === 'mobile' ? SCROLL_BTN_SIZE_TOUCH : SCROLL_BTN_SIZE;
            this.scrollButton.style.width = `${px}px`;
            this.scrollButton.style.height = `${px}px`;
        }
        this.updateScrollToRealtimeButton();
    }

    setSettingsSections(sections: HostSettingsSection[]): void {
        this.hostSettingsSections = sections;
        this.settingsDialog?.setHostSections(sections);
    }

    setSettingsVisibility(policy: { hidden?: readonly string[] }): void {
        this.hiddenSettings = [...(policy.hidden ?? [])];
        this.settingsDialog?.setHiddenSettings(this.hiddenSettings);
    }

    listSettingsIds(): string[] {
        return settingsIdCatalog(this.hostSettingsSections, this.markGroupsInUse());
    }

    onChartTypeSettingsChange(cb: (typeId: string, values: Record<string, unknown>) => void): Unsubscribe {
        this.chartTypeSettingsCbs.add(cb);
        return () => this.chartTypeSettingsCbs.delete(cb);
    }

    private emitConfigChanged(): void {
        for (const cb of this.configChangedCbs) cb();
    }

    onConfigChanged(cb: () => void): Unsubscribe {
        this.configChangedCbs.add(cb);
        return () => this.configChangedCbs.delete(cb);
    }

    onThemeSelect(cb: (theme: ThemeId) => void): Unsubscribe {
        this.themeSelectCbs.add(cb);
        return () => this.themeSelectCbs.delete(cb);
    }

    onCrosshairMove(cb: (e: CrosshairEvent) => void): Unsubscribe {
        this.crosshairCbs.add(cb);
        return () => this.crosshairCbs.delete(cb);
    }

    onClick(cb: (e: ClickEvent) => void): Unsubscribe {
        this.clickCbs.add(cb);
        return () => this.clickCbs.delete(cb);
    }

    onAxisLongPress(cb: (e: AxisLongPressEvent) => void): Unsubscribe {
        this.axisLongPressCbs.add(cb);
        return () => this.axisLongPressCbs.delete(cb);
    }

    // ── timeline marks (the `chart.marks` model; see the port) ──
    setTimelineMarks(marks: readonly TimelineMark[], groups: readonly MarkGroup[]): void {
        this.scene.timelineMarks = marks;
        this.scene.markGroups = groups;
        this.scene.marksExpandedStack = null;
        this.markPopover?.close(); // the open cluster may no longer exist (a market switch replaced the set)
        this.scheduler?.invalidate(InvalidateLevel.Chrome);
    }

    onMarkClick(cb: (e: MarkClickEvent) => void): Unsubscribe {
        this.markClickCbs.add(cb);
        return () => this.markClickCbs.delete(cb);
    }

    /** Every group the lane knows: the defined ones, then those marks name without a definition. */
    private markGroupsInUse(): MarkGroup[] {
        return effectiveMarkGroups(this.scene.timelineMarks, this.scene.markGroups);
    }

    /**
     * The groups as the Events tab lists them: nested only under a DEFINED parent. The
     * painter's visibility chain resolves parents against the defined groups alone, so a
     * parent that marks merely name must not nest (and dim) a child the painter still shows.
     */
    private markGroupsForEventsTab(): MarkGroup[] {
        const defined = new Set(this.scene.markGroups.map((g) => g.id));
        return this.markGroupsInUse().map((g) => (g.parent !== undefined && !defined.has(g.parent) ? { ...g, parent: undefined } : g));
    }

    onViewportChange(cb: (range: VisibleRange) => void): Unsubscribe {
        this.viewportCbs.add(cb);
        return () => this.viewportCbs.delete(cb);
    }

    // ── viewport ──
    getVisibleRange(): VisibleRange | null {
        const n = this.coords.barCount;
        if (n === 0 || this.coords.width === 0) return null;
        // Data-bounded like LwC: clamp to actual bar indices so `from`/`to` are REAL
        // bar times. Visible-range scripts compare `time == chart.right_visible_bar_time`
        // exactly, so returning the extrapolated whitespace edge would never match a bar.
        const vr = this.coords.visibleLogicalRange();
        const from = Math.max(0, Math.ceil(vr.from));
        const to = Math.min(n - 1, Math.floor(vr.to));
        if (to < from) return null; // scrolled entirely into the whitespace
        return { from: this.coords.logicalToTime(from), to: this.coords.logicalToTime(to) };
    }

    setVisibleRange(range: VisibleRange, opts?: VisibleRangeOptions): void {
        const fromL = this.coords.timeToLogical(range.from);
        const toL = this.coords.timeToLogical(range.to);
        const span = Math.max(1e-6, toL - fromL);
        // A preset frame leaves the right margin's whitespace past `to`, sharing the width with the range.
        const margin = opts?.rightMargin ? this.scene.style.margins.right : 0;
        const barSpacing = clampBarSpacing(this.coords.width / ((span + margin) * this.coords.spacingScale));
        const rightOffset = toL - (this.coords.barCount - 1) + margin;
        this.applyViewport({ barSpacing, rightOffset });
    }

    /** Pan by a fraction of the visible width at constant zoom (positive ⇒ toward the
     *  latest bars). Mirrors a drag exactly: the target is clamped by the same viewport
     *  bounds (so panning forward stops at the newest candle plus the bounded right
     *  whitespace) and eases on the scroll-to-latest glide — repeated calls retarget the
     *  running glide, so a held key reads as one continuous scroll. */
    panBy(fraction: number): void {
        if (this.coords.barCount === 0 || this.coords.width === 0) return;
        const vp = this.coords.getViewport();
        const visBars = this.coords.width / this.coords.pxPerBar();
        const base = this.scrollTargetRO ?? vp.rightOffset; // stack onto an in-flight glide
        this.glideRightOffset(this.clampViewport(vp.barSpacing, base + fraction * visBars).rightOffset);
    }

    // ── internals ──
    /** Instant viewport set (drag, freeze-on-touch, setVisibleRange) — stops any animation. */
    private applyViewport(vp: ViewportState, easeScale = false): void {
        if (easeScale && this.animAutoscale.on) {
            this.easeAutoscaleOnce = true;
        } else {
            this.animator.stop();
            this.snapScalesOnce = true;
            this.easeAutoscaleOnce = false;
        }
        this.panVelocity = 0;
        this.scrollTargetRO = null;
        const clamped = this.clampViewport(vp.barSpacing, vp.rightOffset);
        this.coords.setViewport(clamped);
        this.targetBarSpacing = clamped.barSpacing;
        this.scheduler.invalidate(InvalidateLevel.Full);
        this.emitViewportChange();
    }

    /** Eased cursor-anchored zoom: glide barSpacing → target, pinning the anchor logical at its pixel. */
    private zoomTo(target: number, anchorLogical: number, anchorX: number): void {
        // Clamp the target to the dynamic zoom range so the animator settles inside the limits.
        const barSpacing = this.clampViewport(target, this.coords.getViewport().rightOffset).barSpacing;
        this.zoomAnchorLogical = anchorLogical;
        this.zoomAnchorX = anchorX;
        this.panVelocity = 0;
        this.scrollTargetRO = null;
        if (!this.animZoom.on) {
            const v = this.clampViewport(barSpacing, this.anchoredRightOffset(barSpacing));
            this.coords.setViewport(v);
            this.targetBarSpacing = v.barSpacing;
            this.scheduler.invalidate(InvalidateLevel.Full);
            this.emitViewportChange();
            return;
        }
        this.targetBarSpacing = barSpacing;
        this.animator.start();
    }

    /** Inertial pan: continue with a rightOffset velocity (logical units / ms) that decays. */
    private fling(velocity: number): void {
        if (!this.animPan.on) return; // pan animation off → drag-release stops dead
        this.scrollTargetRO = null; // a fresh flick cancels an in-flight scroll-to-latest glide
        this.panVelocity = velocity;
        this.animator.start();
    }

    private anchoredRightOffset(barSpacing: number): number {
        // Pinning a pixel while zooming is a px→bar conversion, so it uses the EFFECTIVE pitch
        // (zoom × spacing multiplier) — otherwise the anchor drifts when the multiplier ≠ 1.
        const pitch = barSpacing * this.coords.spacingScale;
        return this.zoomAnchorLogical + (this.coords.width - this.zoomAnchorX) / pitch - (this.coords.barCount - 1);
    }

    /**
     * Bound the viewport so the user can't zoom/pan into a useless state:
     *  - zoom OUT no further than {@link MIN_BAR_SPACING}, whatever the series length: a
     *    short series shrinks to a narrow band with the empty past and future around it;
     *  - zoom IN no further than keeping ≥ {@link MIN_VISIBLE_BARS} candles on screen;
     *  - pan no further than a bounded right whitespace / the same minimum visible.
     * Applied at every viewport write (drag, wheel, fling, time-axis drag, keyboard).
     */
    private clampViewport(barSpacing: number, rightOffset: number): ViewportState {
        const n = this.coords.barCount;
        const W = this.coords.width;
        if (n <= 1 || W <= 0) return { barSpacing: clampBarSpacing(barSpacing), rightOffset };
        const minVisible = Math.min(MIN_VISIBLE_BARS, n);
        // Bars-on-screen depends on the EFFECTIVE pitch (barSpacing × spacing multiplier), so fold
        // the multiplier into the bar-count limit — else a >1 multiplier would let the user zoom
        // in past minVisible.
        const scale = this.coords.spacingScale;
        // bar spacing: max keeps ≥ minVisible bars on screen; min is the fixed floor.
        const maxBs = Math.min(MAX_BAR_SPACING, W / (minVisible * scale));
        const bs = Math.max(MIN_BAR_SPACING, Math.min(maxBs, barSpacing));
        // right offset: the ONLY pan limit is keeping ≥ minVisible candles on screen. Panning left
        // can push the data far left (lots of right whitespace) until just minVisible remain; panning
        // right can scroll into the oldest bars until just minVisible remain at the right edge.
        const visBars = W / (bs * scale);
        const maxRo = visBars - (minVisible - 1); // slide left until exactly minVisible candles remain
        const minRo = minVisible - n; // slide right until exactly minVisible candles remain at the right edge
        const ro = Math.max(minRo, Math.min(maxRo, rightOffset));
        return { barSpacing: bs, rightOffset: ro };
    }

    /** One animation frame: ease zoom + integrate inertia + glide autoscale, then paint. */
    private animTick(dtMs: number): boolean {
        if (this.suspended) return false;
        const vp = this.coords.getViewport();
        let barSpacing = vp.barSpacing;
        let rightOffset = vp.rightOffset;
        let active = false;

        const tbs = this.targetBarSpacing;
        if (Math.abs(barSpacing - tbs) > tbs * 1e-3) {
            barSpacing = clampBarSpacing(easeToward(barSpacing, tbs, dtMs, this.animZoom.tau));
            rightOffset = this.anchoredRightOffset(barSpacing);
            active = true;
        } else if (barSpacing !== tbs) {
            barSpacing = tbs;
            rightOffset = this.anchoredRightOffset(barSpacing);
        }

        const stopVel = FLING_STOP_PX / Math.max(1e-6, barSpacing * this.coords.spacingScale); // zoom-invariant stop point
        if (Math.abs(this.panVelocity) > stopVel) {
            rightOffset += this.panVelocity * dtMs;
            const tau = this.animPan.tau; // 0 (switched off mid-fling) ⇒ the glide ends this frame
            this.panVelocity = tau > 0 ? this.panVelocity * Math.exp(-dtMs / tau) : 0;
            if (Math.abs(this.panVelocity) <= stopVel) this.panVelocity = 0;
            else active = true;
        }

        // Scroll-to-latest glide: ease rightOffset toward the target margin at constant zoom.
        if (this.scrollTargetRO != null) {
            const target = this.scrollTargetRO;
            const next = easeToward(rightOffset, target, dtMs, this.animScroll.tau);
            if (Math.abs(next - target) < 1e-3) {
                rightOffset = target;
                this.scrollTargetRO = null;
            } else {
                rightOffset = next;
                active = true;
            }
        }

        const clamped = this.clampViewport(barSpacing, rightOffset);
        // The clamp bounds depend on the chart WIDTH, so a resize (splitter drag, layout
        // change) can strand a target outside the reachable range mid-ease. Snap a target
        // the clamp rejected onto the bound it chose — otherwise the ease above re-arms
        // forever: a permanent rAF loop emitting a viewport change every frame and
        // jittering rightOffset through the zoom anchor until a pointerdown re-aligns it.
        if (clamped.barSpacing !== barSpacing) this.targetBarSpacing = clamped.barSpacing;
        if (this.scrollTargetRO != null && clamped.rightOffset !== rightOffset) this.scrollTargetRO = clamped.rightOffset;
        this.coords.setViewport(clamped);
        this.computeScales(); // sets pane.scaleTarget (animator active → no snap)
        if (this.easeScales(dtMs)) active = true;
        if (this.easeLiveBar(dtMs)) active = true; // glide the forming bar toward the latest tick
        this.skeletonClockMs += dtMs; // drives the loading-skeleton pulse (harmless when none show)
        this.paintData();
        this.renderCrosshairLayer();
        this.updateLegendValues(); // the animator owns the frame — renderFrame won't run
        this.emitViewportChange();
        return active;
    }

    /** Ease each pane's rendered scale toward its autoscale target (snap within epsilon).
     *  Log panes ease in LOG space so the glide is uniform on screen (the pane renders
     *  through Math.log), not a non-linear jump. */
    private easeScales(dtMs: number): boolean {
        let moving = false;
        const tau = this.animAutoscale.tau; // 0 ⇒ every window snaps to its target this frame
        for (const pane of this.scene.panes.values()) {
            const t = pane.scaleTarget;
            const s = pane.scale;
            if (t.log && s.min > 0 && t.min > 0) {
                const lt0 = Math.log(t.min);
                const lt1 = Math.log(t.max);
                const lspan = Math.max(1e-9, Math.abs(lt1 - lt0));
                const n0 = easeToward(Math.log(s.min), lt0, dtMs, tau);
                const n1 = easeToward(Math.log(s.max), lt1, dtMs, tau);
                if (Math.abs(n0 - lt0) <= lspan * 1e-3 && Math.abs(n1 - lt1) <= lspan * 1e-3) {
                    pane.scale = { min: t.min, max: t.max, log: true };
                } else {
                    moving = true;
                    pane.scale = { min: Math.exp(n0), max: Math.exp(n1), log: true };
                }
                continue;
            }
            const span = Math.max(1e-9, Math.abs(t.max - t.min));
            let nmin = easeToward(s.min, t.min, dtMs, tau);
            let nmax = easeToward(s.max, t.max, dtMs, tau);
            if (Math.abs(nmin - t.min) <= span * 1e-3 && Math.abs(nmax - t.max) <= span * 1e-3) {
                nmin = t.min;
                nmax = t.max;
            } else {
                moving = true;
            }
            pane.scale = { min: nmin, max: nmax, log: t.log };
        }
        // Merged (own-scale) indicator windows glide the same way (always linear).
        for (const sl of this.scene.indicatorScales.values()) {
            const t = sl.scaleTarget;
            const s = sl.scale;
            const span = Math.max(1e-9, Math.abs(t.max - t.min));
            let nmin = easeToward(s.min, t.min, dtMs, tau);
            let nmax = easeToward(s.max, t.max, dtMs, tau);
            if (Math.abs(nmin - t.min) <= span * 1e-3 && Math.abs(nmax - t.max) <= span * 1e-3) {
                nmin = t.min;
                nmax = t.max;
            } else {
                moving = true;
            }
            sl.scale = { min: nmin, max: nmax };
        }
        return moving;
    }

    private emitViewportChange(): void {
        this.updateScrollToRealtimeButton(); // reveal/hide as the latest bar scrolls in/out of view
        const range = this.getVisibleRange();
        if (range) for (const cb of this.viewportCbs) cb(range);
    }

    private handlePointerMove(x: number | null, y: number | null): void {
        if (x === null || y === null || this.coords.barCount === 0) {
            this.scene.crosshair = null;
            this.hoverSeparatorY = null;
            this.lastPointer = null;
            this.stripPointer = null;
            this.stripEdgeHover = null;
            // A touch release also lands here (no resting pointer): a fan a tap opened must survive it.
            if (this.marksExpandedBy === 'hover') this.setMarksExpanded(null);
            this.setMarkHover(null);
            this.scheduler.invalidate(InvalidateLevel.Cursor);
            this.hoverLogical = null; // off the plot ⇒ the readout falls back to the latest bar
            const empty: CrosshairEvent = { time: null, price: null, paneKind: null, paneId: null, values: new Map(), ohlc: null };
            for (const cb of this.crosshairCbs) cb(empty);
            return;
        }
        const inData = x >= 0 && y >= 0 && x <= this.coords.width && y <= this.coords.height;
        this.scene.crosshair = inData ? { x, y } : null;
        this.lastPointer = inData ? { x, y } : null;
        const stripX = x - this.coords.width - this.scalesW;
        this.stripPointer = this.sideStripsW > 0 && stripX >= 0 && y >= 0 && y <= this.coords.height ? { x: stripX, y } : null;
        this.stripEdgeHover = this.stripEdgeAt(x, y, false);
        // The separator spans data + gutter, so its hover highlight tracks the full width (not just
        // the data area) — the divider stays a visible, grabbable handle over the scale too.
        this.hoverSeparatorY = x >= 0 && y >= 0 && y <= this.coords.height ? this.separatorHoverY(y) : null;
        // Cursor tier: repaint only the crosshair overlay, not the data layer.
        this.scheduler.invalidate(InvalidateLevel.Cursor);
        // A multi-group mark stack fans out while the pointer is over it (or over the gaps of its fan).
        this.setMarksExpanded(inData ? this.chrome.markStackAt(x, y) : null);
        this.setMarkHover(inData ? (this.chrome.markGlyphAt(x, y)?.cluster.key ?? null) : null);

        // Only report a time/value when the cursor is over a real bar (not the
        // right-offset whitespace) — matches LWC emitting null off any data point.
        const logical = Math.round(this.coords.xToLogical(x));
        const onBar = logical >= 0 && logical < this.coords.barCount;
        const time = onBar ? this.coords.logicalToTime(logical) : null;
        const pane = this.paneNodeAtY(y); // the full node — the event also names the pane KIND
        const price = inData && pane ? this.coords.yToPrice(y, pane.scale, pane.bounds) : null;
        const values = new Map<string, number>();
        if (onBar) {
            for (const model of this.scene.indicators.values()) {
                const off = this.scene.offsetOf(model.id);
                for (const s of model.series) {
                    if (isLineLikeSeries(s)) {
                        const v = s.points[logical - off]?.value;
                        if (v != null) values.set(s.id, v);
                    }
                }
            }
        }
        const bar = onBar ? this.bars[logical] : undefined;
        const ohlc: CrosshairOHLC | null = bar
            ? { ...barTiming(bar), open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume }
            : null;
        this.hoverLogical = onBar ? logical : null;
        const onPane = inData && pane ? pane : null;
        const event: CrosshairEvent = { time, price, paneKind: onPane?.kind ?? null, paneId: onPane?.id ?? null, values, ohlc };
        for (const cb of this.crosshairCbs) cb(event);
    }

    private handleClick(x: number, y: number): void {
        if (this.coords.barCount === 0) return;
        const logical = Math.round(this.coords.xToLogical(x));
        const onBar = logical >= 0 && logical < this.coords.barCount;
        const inData = x >= 0 && y >= 0 && x <= this.coords.width && y <= this.coords.height;
        const pane = inData ? this.paneNodeAtY(y) : null;
        const event: ClickEvent = {
            time: onBar ? this.coords.logicalToTime(logical) : null,
            price: pane ? this.coords.yToPrice(y, pane.scale, pane.bounds) : null,
            paneKind: pane?.kind ?? null,
            paneId: pane?.id ?? null,
        };
        for (const cb of this.clickCbs) cb(event);
    }

    /**
     * Fan out (or collapse, with null) a multi-group mark stack; repaints the chrome tier when
     * it changes. A stack whose glyph holds the open popup stays fanned — the pointer leaving
     * the plot for the popup must not bury the glyph under the deck (which would close it).
     */
    private setMarksExpanded(stack: number | null, by: 'hover' | 'tap' = 'hover'): void {
        if (this.scene.marksExpandedStack === stack) return;
        if (stack === null && this.markPopover?.key) {
            const open = this.chrome.markGlyphByKey(this.markPopover.key);
            if (open && open.stack === this.scene.marksExpandedStack) return;
        }
        this.scene.marksExpandedStack = stack;
        this.marksExpandedBy = by;
        this.scheduler?.invalidate(InvalidateLevel.Chrome);
    }

    /**
     * A click on the mark lane: a collapsed deck fans out (the touch path — a mouse already
     * fanned it by hovering), a glyph reports its cluster (`onMarkClick`) and opens the popup
     * when any of its marks carries content. True when the click landed on the lane.
     */
    private handleMarkClick(x: number, y: number): boolean {
        const glyph = this.chrome.markGlyphAt(x, y);
        if (!glyph) {
            if (this.scene.marksExpandedStack !== null && this.chrome.markStackAt(x, y) === null) this.setMarksExpanded(null);
            return false;
        }
        if (glyph.decked) {
            this.setMarksExpanded(glyph.stack, 'tap');
            return true;
        }
        const marks = glyph.cluster.marks;
        const first = marks[0]!;
        const event: MarkClickEvent = { id: first.id, ids: marks.map((m) => m.id), time: first.time, ...(glyph.cluster.group !== undefined ? { group: glyph.cluster.group } : {}) };
        for (const cb of this.markClickCbs) cb(event);
        if (marks.some((m) => m.content !== undefined)) {
            this.markPopover?.open(glyph.cluster, { x: glyph.x, y: glyph.y, size: glyph.size });
        } else {
            // Nothing to open — a brief filled flash acknowledges the click all the same.
            this.scene.marksFlash = { key: glyph.cluster.key, until: frameNow() + MARK_FLASH_MS };
            this.syncMarkPulse();
        }
        return true;
    }

    /** After a chrome frame: keep the open mark popup on its glyph, or close it once the glyph is gone. */
    private trackMarkPopover(): void {
        const key = this.markPopover?.key;
        if (!key) return;
        const g = this.chrome.markGlyphByKey(key);
        this.markPopover!.track(g && !(g.decked && g.depth !== 0) ? { x: g.x, y: g.y, size: g.size } : null);
    }

    /** The lane glyph under the pointer — it swells once as the pointer lands (a rAF-driven chrome repaint for the pulse's duration). */
    private setMarkHover(key: string | null): void {
        if (this.scene.marksHoverKey === key) return;
        this.scene.marksHoverKey = key;
        this.scene.marksHoverSince = frameNow();
        this.scheduler?.invalidate(InvalidateLevel.Chrome);
        this.syncMarkPulse();
    }

    /** Run a chrome-tier repaint loop while a glyph's hover pulse or click flash plays; it stops itself once both are over. */
    private syncMarkPulse(): void {
        if (this.markPulseRaf !== null || typeof requestAnimationFrame !== 'function') return;
        const tick = (): void => {
            this.markPulseRaf = null;
            const now = frameNow();
            if (this.scene.marksFlash && this.scene.marksFlash.until <= now) this.scene.marksFlash = null;
            this.scheduler?.invalidate(InvalidateLevel.Chrome);
            const pulsing = this.scene.marksHoverKey !== null && now - this.scene.marksHoverSince < MARK_PULSE_MS;
            if (pulsing || this.scene.marksFlash !== null) this.markPulseRaf = requestAnimationFrame(tick);
        };
        this.markPulseRaf = requestAnimationFrame(tick);
    }

    private paneAtY(y: number): { scale: { min: number; max: number }; bounds: { top: number; height: number } } | null {
        return this.paneNodeAtY(y);
    }

    /** The pane node whose vertical bounds contain `y` (linear scan; panes don't overlap). */
    private paneNodeAtY(y: number): PaneNode | null {
        for (const pane of this.scene.panes.values()) {
            if (y >= pane.bounds.top && y <= pane.bounds.top + pane.bounds.height) return pane;
        }
        return null;
    }

    /** The pane whose bounds sit closest to `y` — the forgiving fallback for points that
     *  fall BETWEEN bounds (separator gaps, the strip under the last pane). */
    private nearestPaneToY(y: number): PaneNode | null {
        let best: PaneNode | null = null;
        let bestDist = Infinity;
        for (const pane of this.scene.panes.values()) {
            const d = y < pane.bounds.top ? pane.bounds.top - y : y - (pane.bounds.top + pane.bounds.height);
            if (d < bestDist) {
                bestDist = d;
                best = pane;
            }
        }
        return best;
    }

    // ── manual vertical scaling (price-axis drag + vertical price pan) ──
    /** The scale window a gesture targets: a pane's master scale, or a merged indicator's
     *  own scale column (resolved from the grabbed x). Both share the four scale fields. */
    private resolveScaleHolder(x: number, y: number): { holder: ScaleHolder; height: number } | null {
        const pane = this.paneNodeAtY(y);
        if (!pane) return null;
        const dataW = this.coords.width;
        const merged = this.scene.ownScaleIndicatorsForPane(pane.id);
        if (x >= dataW + AXIS_MASTER_W && merged.length > 0) {
            const k = Math.floor((x - dataW - AXIS_MASTER_W) / AXIS_MERGED_W);
            const model = merged[k];
            if (model) return { holder: this.scene.ensureIndicatorScale(model.id, pane.scaleTarget), height: pane.bounds.height };
        }
        return { holder: pane, height: pane.bounds.height };
    }

    /** Grab the price axis: snapshot the grabbed scale's window and freeze it into manual mode. */
    private beginPriceScale(x: number, y: number): void {
        const res = this.resolveScaleHolder(x, y);
        if (!res) return;
        this.scaleDragHolder = res.holder;
        this.scaleDragHeight = res.height;
        this.scaleDragStart = { ...res.holder.scale };
        this.setHolderAuto(res.holder, false);
        // The A (auto) chip must drop the moment the scale freezes — a wheel rescale
        // (or a stationary grab) changes the state with the cursor still, so the
        // hover-move re-sync never fires on its own.
        this.axisScaleButtons?.reposition();
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    /** Rescale the grabbed scale around its center by the total drag (down ⇒ zoom out). */
    private priceScaleBy(dyTotal: number): void {
        const holder = this.scaleDragHolder;
        const start = this.scaleDragStart;
        if (!holder || !start) return;
        this.setManualScale(holder, rescaleAround(start, Math.exp(dyTotal * PRICE_SCALE_K)));
    }

    private applyFreePan(value: unknown): void {
        if (value === true) {
            this.freePanTrigger = 'drag';
            this.freePanOn = true;
        } else if (value === 'drag' || value === 'alt' || value === 'shift' || value === 'mod' || typeof value === 'function') {
            this.freePanTrigger = value as Exclude<FreePanTrigger, boolean>;
            this.freePanOn = true;
        } else {
            this.freePanOn = Boolean(value);
        }
        if (this.input) this.input.freePan = this.freePanOn ? this.freePanTrigger : false;
    }

    /** Grab inside the data area: vertical price-pan is available only when the pane is
     *  already manual, or when `unlock` freezes its visible window into manual mode first. */
    private beginPricePan(y: number, unlock = false): boolean {
        const pane = this.paneNodeAtY(y);
        if (!pane) return false;
        if (!pane.manualScale) {
            if (!unlock) return false;
            this.setHolderAuto(pane, false);
            this.axisScaleButtons?.reposition();
            this.scheduler?.invalidate(InvalidateLevel.Full);
        }
        this.scaleDragHolder = pane;
        this.scaleDragHeight = pane.bounds.height;
        this.scaleDragStart = { ...pane.scale };
        return true;
    }

    /** Pan the grabbed pane's price window by the total drag (down ⇒ show lower prices). */
    private pricePanBy(dyTotal: number): void {
        const holder = this.scaleDragHolder;
        const start = this.scaleDragStart;
        if (!holder || !start) return;
        this.setManualScale(holder, shiftScale(start, dyTotal, this.scaleDragHeight));
    }

    /** Double-click the price axis → drop manual mode for that scale (autoscale resumes). */
    private resetPriceScale(x: number, y: number): void {
        const res = this.resolveScaleHolder(x, y);
        if (!res) return;
        this.setHolderAuto(res.holder, true);
        this.axisScaleButtons?.reposition(); // relight the A chip under a still cursor
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    /**
     * New double-click semantics inside the data area: the price pane toggles collapse of
     * every study pane (hide/show sub panes); a study pane toggles maximize. (Keyboard `0`
     * still fits the view.)
     */
    private dataDblClick(_x: number, y: number): void {
        // Snap to the nearest pane when the point falls between bounds (separator gap,
        // the sliver under the last pane) — a double-tap must never land in a dead zone.
        const pane = this.paneNodeAtY(y) ?? this.nearestPaneToY(y);
        if (!pane) return;
        // Double-click maximizes the clicked pane so it fills the plot and every other pane is
        // fully hidden (zero height, not a strip): the price pane hides all study indicators, a
        // study pane hides the price + other studies. A second double-click restores the split.
        this.togglePaneMaximizedByUser(pane.id);
    }

    /** Re-fit the view and drop every manual scale (keyboard `0`). */
    private resetView(): void {
        this.setPriceAuto(true);
        this.fitContent();
        this.scheduler.invalidate(InvalidateLevel.Full);
        this.emitViewportChange();
    }

    private setManualScale(holder: ScaleHolder, scale: PriceScale): void {
        holder.manualScale = scale;
        holder.scale = { ...scale };
        holder.scaleTarget = { ...scale };
        holder.initialized = true;
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    /** Relayout + repaint + refresh the hover buttons after a collapse/maximize/order change. */
    private afterPaneLayoutChange(): void {
        this.layoutPanes();
        this.paneControls?.refresh();
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    /** Thin projection of the panes for the hover-control cluster (top-to-bottom order). */
    private paneControlViews(): Array<{ id: string; kind: 'price' | 'study'; collapsed: boolean; maximized: boolean; top: number; height: number; index: number; count: number }> {
        const ordered = this.scene.orderedPanes();
        return ordered.map((p, i) => ({
            id: p.id,
            kind: p.kind,
            collapsed: p.collapsed,
            maximized: this.maximizedPaneId === p.id,
            top: p.bounds.top,
            height: p.bounds.height,
            index: i,
            count: ordered.length,
        }));
    }

    /** Reorder a study pane one slot up/down (renderer-applied, mirrored to core via onPaneAction). */
    private movePaneLocal(paneId: string, dir: 'up' | 'down'): void {
        const ordered = this.scene.orderedPanes();
        const i = ordered.findIndex((p) => p.id === paneId);
        if (i < 0) return;
        const j = dir === 'up' ? i - 1 : i + 1;
        if (j < 1 || j >= ordered.length) return; // price pane stays pinned at index 0
        const ids = ordered.map((p) => p.id);
        const tmp = ids[i]!;
        ids[i] = ids[j]!;
        ids[j] = tmp;
        this.scene.orderPanes(ids);
        this.afterPaneLayoutChange();
        this.emitPaneAction({ type: 'move', paneId, dir });
    }

    // ── pane resize (drag the separator between stacked panes) ──
    /** True when `y` is within the hit zone of a draggable sub-pane separator. */
    private paneSeparatorAt(y: number): boolean {
        return this.separatorPaneIndexAt(y) !== null;
    }

    /** Pixel y of the draggable separator under the cursor (for the hover highlight), or null. */
    private separatorHoverY(y: number): number | null {
        if (!this.paneResizeEnabled) return null;
        const i = this.separatorPaneIndexAt(y);
        return i === null ? null : this.scene.orderedPanes()[i]!.bounds.top;
    }

    /** Index (in `orderedPanes`) of the LOWER pane whose top separator is within the hit
     *  zone of `y`, or null. Separators sit between every adjacent pair, so the first
     *  candidate is index 1 (the top of the second pane). */
    private separatorPaneIndexAt(y: number): number | null {
        const panes = this.scene.orderedPanes();
        for (let i = 1; i < panes.length; i++) {
            if (Math.abs(y - panes[i]!.bounds.top) <= SEPARATOR_HIT_PX) return i;
        }
        return null;
    }

    /** Grab the separator at `y`: snapshot the adjacent panes + their shared pixel span. */
    private beginPaneResize(y: number): void {
        const i = this.separatorPaneIndexAt(y);
        if (i === null) return;
        const panes = this.scene.orderedPanes();
        const above = panes[i - 1]!;
        const below = panes[i]!;
        this.resizeAbove = above;
        this.resizeBelow = below;
        this.resizeStartAboveWeight = above.heightWeight;
        this.resizeSplitStart = {
            combinedTop: above.bounds.top,
            combinedHeight: above.bounds.height + below.bounds.height,
            combinedWeight: above.heightWeight + below.heightWeight,
            startBoundaryY: below.bounds.top,
        };
    }

    /** Resize the grabbed panes by the total drag (down ⇒ grow the upper pane), keeping the
     *  combined weight fixed so every other pane keeps its height. */
    private paneResizeBy(dyTotal: number): void {
        const above = this.resizeAbove;
        const below = this.resizeBelow;
        const split = this.resizeSplitStart;
        if (!above || !below || !split) return;
        const next = resizeSplit(split, dyTotal);
        above.heightWeight = next.above;
        below.heightWeight = next.below;
        this.layoutPanes();
        this.scheduler.invalidate(InvalidateLevel.Full);
    }

    /** Release the separator: report the resize once, at the end of the drag, if it changed anything. */
    private endPaneResize(): void {
        const above = this.resizeAbove;
        const below = this.resizeBelow;
        const startAbove = this.resizeStartAboveWeight;
        this.resizeAbove = null;
        this.resizeBelow = null;
        this.resizeSplitStart = null;
        if (above && below && above.heightWeight !== startAbove) this.emitPaneAction({ type: 'resize', paneIds: [above.id, below.id] });
    }

    /** Double-click a separator → split the two adjacent panes evenly (each gets half of
     *  their combined weight). A simple, predictable reset that leaves siblings untouched. */
    private resetPaneSize(y: number): void {
        const i = this.separatorPaneIndexAt(y);
        if (i === null) return;
        const panes = this.scene.orderedPanes();
        const above = panes[i - 1]!;
        const below = panes[i]!;
        const half = (above.heightWeight + below.heightWeight) / 2;
        above.heightWeight = half;
        below.heightWeight = half;
        this.layoutPanes();
        this.scheduler.invalidate(InvalidateLevel.Full);
        this.emitPaneAction({ type: 'resize', paneIds: [above.id, below.id] });
    }

    // ── keyboard navigation / accessibility (item 11) ──
    /** Enable/disable keyboard control: focusability + ARIA + key listeners + live region. */
    private setKeyboardEnabled(enabled: boolean): void {
        this.keyboardEnabled = enabled;
        if (!this.dataCanvas || !this.keyboard) return;
        if (enabled) {
            this.dataCanvas.tabIndex = 0;
            this.dataCanvas.setAttribute('role', 'application');
            this.dataCanvas.setAttribute('aria-label', this.t(TEXT.keyboardHelp));
            if (!this.liveRegion && this.wrapper) {
                this.liveRegion = document.createElement('div');
                this.liveRegion.setAttribute('aria-live', 'polite');
                this.liveRegion.setAttribute('role', 'status');
                // Visually hidden, but available to assistive tech.
                Object.assign(this.liveRegion.style, {
                    position: 'absolute',
                    width: '1px',
                    height: '1px',
                    margin: '-1px',
                    padding: '0',
                    overflow: 'hidden',
                    clip: 'rect(0 0 0 0)',
                    whiteSpace: 'nowrap',
                    border: '0',
                });
                this.wrapper.appendChild(this.liveRegion);
            }
            this.keyboard.attach(this.dataCanvas);
        } else {
            this.keyboard.detach();
            this.dataCanvas.removeAttribute('tabindex');
            this.dataCanvas.removeAttribute('role');
            this.dataCanvas.removeAttribute('aria-label');
        }
    }

    /** Pan the view by a whole number of bars (keyboard): +bars ⇒ toward the latest. */
    private panByBars(bars: number): void {
        const vp = this.coords.getViewport();
        this.applyViewport({ barSpacing: vp.barSpacing, rightOffset: vp.rightOffset + bars });
    }

    /** Zoom one keyboard notch, right-edge anchored (+1 in, -1 out). */
    private zoomByStep(direction: 1 | -1): void {
        const vp = this.coords.getViewport();
        const target = clampBarSpacing(vp.barSpacing * Math.exp(direction * KEY_ZOOM_STEP));
        this.zoomTo(target, this.coords.rightEdgeLogical, this.coords.width);
    }

    /** Move the focused bar by `delta` from the current crosshair bar (or the last bar). */
    private stepCrosshair(delta: number): void {
        const n = this.coords.barCount;
        if (n === 0) return;
        const cur = this.hoverLogical ?? Math.min(n - 1, Math.round(this.coords.xToLogical(this.coords.width)));
        this.focusBar(cur + delta);
    }

    /** Center-ish the given bar in view (scrolling minimally), draw the crosshair on it,
     *  and announce its OHLC + indicator values to the ARIA live region. */
    private focusBar(target: number): void {
        const n = this.coords.barCount;
        if (n === 0) return;
        const next = Math.max(0, Math.min(n - 1, target));
        // Scroll just enough to keep the focused bar a couple of bars inside the plot.
        const vp = this.coords.getViewport();
        const margin = 2;
        const leftL = this.coords.xToLogical(0);
        const rightL = this.coords.xToLogical(this.coords.width);
        let rightOffset = vp.rightOffset;
        if (next < leftL + margin) rightOffset -= leftL + margin - next;
        else if (next > rightL - margin) rightOffset += next - (rightL - margin);
        if (rightOffset !== vp.rightOffset) this.applyViewport({ barSpacing: vp.barSpacing, rightOffset });
        const pricePane = this.scene.orderedPanes().find((p) => p.kind === 'price') ?? this.scene.orderedPanes()[0] ?? null;
        const y = this.scene.crosshair?.y ?? (pricePane ? pricePane.bounds.top + pricePane.bounds.height / 2 : this.coords.height / 2);
        this.handlePointerMove(this.coords.logicalToX(next), y);
        this.announceBar(next);
    }

    /** Update the ARIA live region with a spoken summary of bar `idx` (date + OHLC + values). */
    private announceBar(idx: number): void {
        if (!this.liveRegion) return;
        const bar = this.bars[idx];
        const pricePane = this.dataWindowPricePane();
        const ohlc = this.dataWindowOHLC(bar, pricePane);
        const parts: string[] = [];
        if (bar) parts.push(formatStamp(bar.time, displayZone(this.scene.timezone, this.coords.barInterval)));
        if (ohlc) parts.push(this.t(TEXT.barSummary, { open: ohlc.o, high: ohlc.h, low: ohlc.l, close: ohlc.c }));
        for (const group of this.dataWindowGroups(idx, pricePane)) {
            for (const row of group.rows) parts.push(this.t(TEXT.valueSummary, { name: row.label, value: row.value }));
        }
        this.liveRegion.textContent = parts.join('. ');
    }

    // ── data window ──
    /** The data-window readout (port seam) — the hovered bar's date/time and OHLCV plus every
     *  indicator's value there, or the latest bar when the cursor is off the plot. Values are
     *  pre-formatted on the scale of the pane they belong to, so a host panel renders them as-is. */
    getDataWindowReadout(): DataWindowReadout {
        const n = this.bars.length;
        if (n === 0) return { date: '', time: '', ohlc: null, groups: [] };
        const idx = this.hoverLogical != null ? this.hoverLogical : n - 1;
        const bar = this.bars[idx];
        const pricePane = this.dataWindowPricePane();
        const parts = bar ? formatStampParts(bar.time, displayZone(this.scene.timezone, this.coords.barInterval)) : { date: '', time: '' };
        // The drawings that report values follow the indicators, one group each.
        const groups = [...this.dataWindowGroups(idx, pricePane), ...(this.userDrawings?.readoutGroups() ?? [])];
        return { date: parts.date, time: parts.time, ohlc: this.dataWindowOHLC(bar, pricePane), groups };
    }

    private dataWindowPricePane(): PaneNode | null {
        return this.scene.orderedPanes().find((p) => p.kind === 'price') ?? null;
    }

    private dataWindowFmt(v: number, pane: PaneNode | null, surface: FormatSurface = 'dataWindow'): string {
        return pane ? formatPriceLabel(pane.scale, pane.bounds.height, v, this.scene.priceMintick, this.scene.format, surface) : String(v);
    }

    /** A volume in the data window and the volume legend row (`1.20M`: two decimals kept). */
    private formatVolume(v: number, surface: FormatSurface): string {
        return (this.scene.format ?? ENGLISH_FORMAT).compact(v, { decimals: 2, trimZeros: false, surface });
    }

    private dataWindowOHLC(bar: OHLCV | undefined, pricePane: PaneNode | null): DataWindowOHLC | null {
        if (!bar) return null;
        return {
            o: this.dataWindowFmt(bar.open, pricePane),
            h: this.dataWindowFmt(bar.high, pricePane),
            l: this.dataWindowFmt(bar.low, pricePane),
            c: this.dataWindowFmt(bar.close, pricePane),
            vol: bar.volume != null ? this.formatVolume(bar.volume, 'dataWindow') : undefined,
            up: bar.close >= bar.open,
        };
    }

    /** One group per indicator (name = indicator title), each with a row per plot shown in the data window. */
    private dataWindowGroups(idx: number, pricePane: PaneNode | null): DataWindowGroup[] {
        const groups: DataWindowGroup[] = [];
        for (const model of this.scene.indicators.values()) {
            const rows = this.readoutRowsFor(model, idx, pricePane, 'dataWindow');
            if (rows.length) groups.push({ name: this.modelTitle(model), rows });
        }
        return groups;
    }

    /** One indicator's readout at bar `idx` for one value surface (the legend or the data window):
     *  a row per plot shown on that surface, formatted on its pane's scale. A plot's `display`
     *  decides per surface — a data-window-only plot has a row here and none in the legend. */
    private readoutRowsFor(model: IndicatorModel, idx: number, pricePane: PaneNode | null, surface: SeriesSurface): DataWindowRow[] {
        // The volume native draws through its bespoke layer and mounts a series-less model, so
        // its readout comes straight from the bar's volume instead of iterating `model.series`.
        if (model.native?.type === 'volume') return this.volumeReadoutRows(model, idx, surface === 'legend' ? 'legend' : 'dataWindow');
        const pane = (model.paneId ? this.scene.panes.get(model.paneId) : null) ?? pricePane;
        const off = this.scene.offsetOf(model.id);
        const rows: DataWindowRow[] = [];
        for (const s of model.series) {
            if (!seriesShownOn(s, surface)) continue;
            let value: number | null | undefined;
            let color: string;
            if (s.kind === 'candle' || s.kind === 'bar') {
                value = s.bars[idx - off]?.close;
                color = s.style?.up ?? this.theme.upColor;
            } else if (isLineLikeSeries(s)) {
                value = s.points[idx - off]?.value;
                color = s.points[idx - off]?.color ?? s.style.color;
            } else {
                continue; // markers carry no scalar readout
            }
            if (value == null || !Number.isFinite(value)) continue;
            const fmtSurface: FormatSurface = surface === 'legend' ? 'legend' : 'dataWindow';
            let formatted: string;
            if (pane && model.percentBaseline === 'own') {
                const sc = this.scene.scaleFor(model, pane);
                const pct = percentScaleForModel(this.scene, pane, model);
                formatted = pct
                    ? formatAxisValue(sc, pane.bounds.height, value, pct, undefined, pane.axisFormat, this.scene.format, fmtSurface)
                    : formatPriceLabel(sc, pane.bounds.height, value, undefined, this.scene.format, fmtSurface);
            } else {
                formatted = this.dataWindowFmt(value, pane, fmtSurface);
            }
            rows.push({ label: this.seriesTitle(s, model), value: formatted, color });
        }
        return rows;
    }

    /** The volume indicator's readout: the bar's volume, tinted with the layer's own direction
     *  colors. Hiding volume keeps its model in the scene (only the layer is suppressed — see
     *  `setIndicatorVisible`), so the hidden flag is checked here rather than by model absence. */
    private volumeReadoutRows(model: IndicatorModel, idx: number, surface: FormatSurface): DataWindowRow[] {
        if (this.volumeHidden) return [];
        const bar = this.bars[idx];
        const vol = bar?.volume;
        if (bar == null || vol == null || !Number.isFinite(vol)) return [];
        const cfg = this.scene.volumeLayer;
        const color = bar.close >= bar.open ? (cfg?.upColor ?? this.theme.upColor) : (cfg?.downColor ?? this.theme.downColor);
        return [{ label: this.modelTitle(model), value: this.formatVolume(vol, surface), color }];
    }

    /** Refresh the plot values beside every legend title — the same bar the data window reads
     *  (crosshair bar, else the latest bar), pushed per paint, filtered to the plots whose
     *  `display` includes the legend. A hidden indicator has no scene model, so its row is
     *  absent from the map and its readout clears. */
    private updateLegendValues(): void {
        if (!this.inputsUI) return;
        const n = this.bars.length;
        const values = new Map<string, LegendPlotValue[]>();
        if (n > 0) {
            const idx = this.hoverLogical != null ? this.hoverLogical : n - 1;
            const pricePane = this.dataWindowPricePane();
            for (const model of this.scene.indicators.values()) {
                values.set(model.id, this.readoutRowsFor(model, idx, pricePane, 'legend').map((r) => ({ value: r.value, color: r.color })));
            }
        }
        this.inputsUI.setPlotValues(values);
    }

    private renderFrame(level: InvalidateLevel): void {
        if (this.suspended) return;
        // Cursor tier: only the crosshair moved → repaint just the overlay layer,
        // leaving the geometry (L0) + chrome (L1) layers untouched. Light/Full
        // recompute the scales then repaint L0 + L1; the crosshair always follows
        // (cheap) so it stays aligned after a pan/zoom/value change.
        // While a gesture animates, the Animator's loop owns the frame (it paints L0+L1
        // + crosshair every tick and picks up live data/scale changes), so a concurrent
        // Scheduler invalidation (live tick, hover) must NOT also paint — else both run
        // each frame. The animTick will reflect the change on its next frame.
        if (this.animator.active) return;
        if (repaintsData(level)) {
            this.computeScales();
            this.paintData();
        } else if (repaintsChrome(level) && this.paintedData) {
            // A live quote can move a drawing label without changing the viewport or data.
            // Leave geometry, volume, VPVR and SDK layers untouched.
            this.chrome.prepare(this.scene, this.coords, this.theme);
            this.chrome.render(this.scene, this.coords, this.theme, this.axisSurface());
            if (this.userDrawings?.hasPriceTags) this.userDrawings.render();
            this.trackMarkPopover();
        }
        this.renderCrosshairLayer(); // L2 crosshair
        // Hover-testing SDK layers (repaintOnCursor) follow pointer moves too — each owns
        // one transparent canvas, so this stays as cheap as the crosshair tier itself.
        if (!repaintsData(level) && this.paintedData) this.repaintCursorLayers();
        // Legend values follow the same tiers (hover moves the read bar, data changes the
        // value); the push diffs per row, so an unchanged frame touches no DOM.
        this.updateLegendValues();
    }

    /** Repaint the L2 crosshair canvas and keep the `.vela-shade-right` element on the veil it painted. */
    private renderCrosshairLayer(): void {
        this.crosshairLayer.render(this.scene, this.coords, this.theme, this.hoverSeparatorY, this.externalCrossPx(), this.stripEdgeShown());
        this.syncShadeRight();
    }

    /** Position (or hide) the `.vela-shade-right` element over the veil of the last crosshair frame. */
    private syncShadeRight(): void {
        const el = this.shadeRightEl;
        if (!el) return;
        const area = this.crosshairLayer.shadeRightArea;
        const sig = area ? `${area.x},${area.width},${area.height}` : '';
        if (sig === this.shadeRightSig) return;
        this.shadeRightSig = sig;
        if (!area) {
            el.hidden = true;
            el.style.display = 'none'; // an authored `display` on the hook class must not defeat [hidden]
            return;
        }
        Object.assign(el.style, { left: `${area.x}px`, width: `${area.width}px`, height: `${area.height}px`, display: '' });
        el.hidden = false;
    }

    /** Repaint the SDK layers that opted into cursor tracking (their own canvas only). */
    private repaintCursorLayers(): void {
        const pane = this.scene.panes.get(PRICE_PANE_ID);
        if (!pane) return;
        const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        for (const l of this.extLayers) {
            if (!l.def.repaintOnCursor) continue;
            const lp = this.layerPane(l) ?? pane;
            if (lp.collapsed || this.layerHiddenWithCandles(l)) continue; // blanked by the data frame; nothing to hover
            if (this.layerGateActive(l) === false) continue;
            const args = this.extLayerArgs(l, lp.scale, lp.bounds, nowMs);
            if (l.instance.hasContent && !l.instance.hasContent(args)) {
                l.wasActive = false;
                this.releaseCanvas(l.canvas);
                continue;
            }
            this.ensureCanvasBacked(l.canvas);
            l.wasActive = true;
            l.instance.render(args);
            this.paintSideStrip(l, args);
            if (this.animZoom.on && l.instance.animating?.()) this.animator.start();
        }
    }

    // ── the layers' side strips ──

    /**
     * Ask the layers what they want beside the price scale, and narrow the data area to it.
     * Runs at the top of a data frame, before anything reads the coordinates, so every way a
     * strip can come and go (data, settings, an indicator hidden, moved or removed, a pane
     * collapsed) is covered without a call site of its own. Free while no layer has a strip.
     */
    private syncSideStrips(): void {
        const asked: SideStripRequest<ExtLayer>[] = [];
        for (const l of this.extLayers) {
            const strip = l.instance.sideStrip;
            const on = strip ? this.layerTakingPart(l) : null;
            if (strip && on) asked.push({ layer: l, width: strip.width(on.args) });
        }
        if (asked.length === 0 && this.sideStripsW === 0) return;
        this.sideStrips = allotSideStrips(asked, this.plotCssWidth - this.scalesW);
        const width = sideStripsWidth(this.sideStrips);
        if (width === this.sideStripsW) return;
        this.sideStripsW = width;
        this.rightAxisW = this.scalesW + width;
        this.publishGutters();
        this.coords.setSize(Math.max(1, this.plotCssWidth - this.rightAxisW), this.coords.height, this.coords.dpr);
        this.placeStripCanvas();
        // As in syncSize: what the pointer was over is no longer under it.
        this.scene.crosshair = null;
        this.lastPointer = null;
        this.stripPointer = null;
        this.layoutPanes();
        this.userDrawings?.onResize();
        this.computeScales(); // other bars are in view now
        this.stripsMoved = true;
    }

    /**
     * Ask the layers what rows they lay out on their panes: the price ticks follow them. After
     * the scales of the frame are settled (a layer picks its rows by how tall they come out),
     * and before the gridlines and the labels, which both read it off the pane.
     */
    private syncPriceSteps(): void {
        for (const pane of this.scene.panes.values()) pane.priceStep = undefined;
        for (const l of this.extLayers) {
            if (!l.instance.priceStep) continue;
            const on = this.layerTakingPart(l);
            const step = on ? l.instance.priceStep(on.args) : null;
            if (on && step !== null && Number.isFinite(step) && step > 0) on.pane.priceStep = Math.max(on.pane.priceStep ?? 0, step);
        }
    }

    /** The pane and the args of a layer this frame, or null for one that paints nothing on it. */
    private layerTakingPart(l: ExtLayer): { pane: PaneNode; args: RendererLayerArgs } | null {
        const pane = this.layerPane(l) ?? this.scene.panes.get(PRICE_PANE_ID);
        if (!pane || pane.collapsed || pane.bounds.height <= 0 || this.layerHiddenWithCandles(l) || this.layerGateActive(l) === false) return null;
        const args = this.extLayerArgs(l, pane.scale, pane.bounds, typeof performance !== 'undefined' ? performance.now() : Date.now());
        return l.instance.hasContent && !l.instance.hasContent(args) ? null : { pane, args };
    }

    /** Lay the strips' canvas over the room they take, on the device-pixel grid of the pile. */
    private placeStripCanvas(): void {
        const canvas = this.stripCanvas;
        if (!canvas) return;
        const dpr = this.coords.dpr;
        const width = this.sideStripsW > 0 ? Math.min(this.plotBackingWidth, Math.round(this.sideStripsW * dpr)) : 0;
        if (width <= 0) {
            this.releaseCanvas(canvas, 0);
            return;
        }
        if (canvas.width !== width || canvas.height !== this.plotBackingHeight) {
            canvas.width = width;
            canvas.height = this.plotBackingHeight;
        }
        // From the left, like the rest of the pile: the plot's right edge may fall inside a device pixel.
        Object.assign(canvas.style, {
            right: 'auto',
            left: `${(this.plotBackingWidth - width) / dpr}px`,
            width: `${width / dpr}px`,
            height: `${this.plotCssHeight}px`,
        });
    }

    /** Repaint one layer's strip, cleared first. Nothing for a layer without one. */
    private paintSideStrip(l: ExtLayer, args: RendererLayerArgs): void {
        const strip = l.instance.sideStrip;
        const slot = strip ? this.sideStrips.find((s) => s.layer === l) : undefined;
        const ctx = slot ? this.stripCanvas?.getContext('2d') : null;
        if (!strip || !slot || !ctx) return;
        beginPlotFrame(ctx, args.coords.dpr);
        ctx.save();
        ctx.translate(slot.x, 0);
        ctx.beginPath();
        ctx.rect(0, args.bounds.top, slot.width, args.bounds.height);
        ctx.clip();
        ctx.clearRect(0, args.bounds.top, slot.width, args.bounds.height);
        strip.render(ctx, { ...args, width: slot.width, columns: slot.columns });
        ctx.restore();
    }

    /** Wipe every strip: a data frame repaints them all, and a pane may have moved since the last. */
    private clearSideStrips(): void {
        const canvas = this.stripCanvas;
        if (this.sideStripsW <= 0 || !canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        beginPlotFrame(ctx, this.coords.dpr);
        ctx.clearRect(0, 0, canvas.width / this.coords.dpr, canvas.height / this.coords.dpr);
    }

    // ── resizing a strip (drag the left edge of a column) ──

    /** The bounds of the pane a layer's strip stands beside. */
    private stripBounds(layer: ExtLayer): PaneBounds | undefined {
        return (this.layerPane(layer) ?? this.scene.panes.get(PRICE_PANE_ID))?.bounds;
    }

    /** The draggable edge at (x,y), or null. The nearest one, where two are close. */
    private stripEdgeAt(x: number, y: number, touch: boolean): SideStripEdge<ExtLayer> | null {
        const reach = touch ? STRIP_EDGE_TOUCH_PX : STRIP_EDGE_HIT_PX;
        const at = x - this.coords.width - this.scalesW;
        let best: SideStripEdge<ExtLayer> | null = null;
        let nearest = Infinity;
        for (const slot of this.sideStrips) {
            const bounds = slot.layer.instance.sideStrip?.resize ? this.stripBounds(slot.layer) : undefined;
            if (!bounds || y < bounds.top || y > bounds.top + bounds.height) continue;
            slot.columns.forEach((width, column) => {
                const far = Math.abs(at - sideStripEdgeX(slot, column));
                if (width <= 0 || far > reach || far >= nearest) return;
                best = { layer: slot.layer, column };
                nearest = far;
            });
        }
        return best;
    }

    private beginStripResize(x: number, y: number, touch: boolean): void {
        const edge = this.stripEdgeAt(x, y, touch);
        const from = edge ? this.sideStrips.find((s) => s.layer === edge.layer)?.columns[edge.column] : undefined;
        this.stripDrag = edge && from !== undefined ? { edge, from, width: null } : null;
    }

    /** What is right of an edge ends at the chart's right side or at the next column, which stay
     *  put: pulling the edge left makes its column wider. */
    private stripResizeBy(dxTotal: number): void {
        const drag = this.stripDrag;
        if (!drag) return;
        const widest = widestColumn(this.sideStrips, drag.edge, this.plotCssWidth - this.scalesW);
        const width = Math.round(Math.max(0, Math.min(widest, drag.from - dxTotal)));
        if (width === drag.width) return;
        drag.width = width;
        drag.edge.layer.instance.sideStrip?.resize?.(width, false, drag.edge.column);
        this.scheduler?.invalidate(InvalidateLevel.Light);
    }

    /** Let go: the layer hears the width once more, to keep it. Nothing for a press that never moved. */
    private endStripResize(): void {
        const drag = this.stripDrag;
        this.stripDrag = null;
        if (drag?.width != null) drag.edge.layer.instance.sideStrip?.resize?.(drag.width, true, drag.edge.column);
        this.scheduler?.invalidate(InvalidateLevel.Light);
    }

    private resetStripWidth(x: number, y: number, touch: boolean): void {
        const edge = this.stripEdgeAt(x, y, touch);
        if (edge) edge.layer.instance.sideStrip?.resetWidth?.(edge.column);
        this.scheduler?.invalidate(InvalidateLevel.Light);
    }

    /** Where to show the edge being dragged, else the one under the pointer, as a handle. */
    private stripEdgeShown(): { x: number; top: number; height: number } | null {
        const edge = this.stripDrag?.edge ?? this.stripEdgeHover;
        const slot = edge ? this.sideStrips.find((s) => s.layer === edge.layer) : undefined;
        const bounds = edge && slot && edge.column < slot.columns.length ? this.stripBounds(edge.layer) : undefined;
        return edge && slot && bounds ? { x: this.coords.width + this.scalesW + sideStripEdgeX(slot, edge.column), top: bounds.top, height: bounds.height } : null;
    }

    /** The pointer as the strip of `l` sees it, or null when it is elsewhere. */
    private stripCursorOf(l: ExtLayer): { x: number; y: number } | null {
        const at = this.stripPointer;
        const slot = at ? this.sideStrips.find((s) => s.layer === l) : undefined;
        if (!at || !slot || at.x < slot.x || at.x >= slot.x + slot.width) return null;
        return { x: at.x - slot.x, y: at.y };
    }

    /** One frame's args for an SDK renderer layer (shared by the data + cursor paint paths).
     *  Data + pending come from the entry's channel (per instance for a dedicated entry);
     *  the settings bag is the TYPE's — a chart type's dialog values, one bag per type. */
    private extLayerArgs(l: ExtLayer, scale: PriceScale, bounds: PaneBounds, nowMs: number): RendererLayerArgs {
        return {
            bars: this.scene.bars,
            data: this.scene.nativeData.get(l.channel),
            settings: (this.scene.nativeData.get(`${l.def.id}-settings`) as Record<string, unknown> | undefined) ?? {},
            pending: this.scene.nativePending.get(l.channel) ?? [],
            coords: this.coords,
            scale,
            bounds,
            theme: this.theme,
            priceStyle: this.scene.priceStyle,
            nowMs,
            cursor: this.lastPointer,
            stripCursor: this.stripCursorOf(l),
            i18n: this.i18n ?? englishTranslator(),
        };
    }

    /** Paint the below-data (L-1) + geometry (L0) + chrome (L1) layers from the current scene/coords. */
    private paintData(): void {
        // Layer-canvas stacking follows the indicators' z keys — recomputed lazily here so
        // every path that can move them (a z write, a restored config, a mount/remove, a
        // pane move) is covered without its own call site. No-op when unchanged.
        this.syncLayerCanvasOrder();
        this.syncLegendOrder(); // catches any path that moved a key without its own call
        this.syncSideStrips(); // before anything reads the coordinates: a strip narrows the data area
        this.stampScaleInvert(); // flip axes (if inverted) before any layer reads pane.scale
        this.syncPriceSteps();
        this.clearSideStrips();
        this.backend.modelAlpha = this.modelAlpha;
        this.backend.candleBodyAlpha = this.candleBodyAlpha;
        this.backend.candleStructureAlpha = this.candleStructureAlpha;
        let gridAlpha = 1; // the backdrop's gridline opacity (layers may fade it via modulateBase)
        const candleBodyScale = 1;
        this.backend.candleBodyScale = candleBodyScale;
        const pane = this.scene.panes.get(PRICE_PANE_ID);
        if (pane) {
            // The volume layer follows its indicator's pane (it can be moved to its own pane);
            // a collapsed host pane shows its legend strip only, so the columns are suppressed.
            const volumePane = this.nativeLayerPane('volume') ?? pane;
            const volumeVisible =
                this.volumeActive &&
                !this.volumeHidden &&
                !volumePane.collapsed &&
                this.scene.volumeLayer !== null &&
                this.scene.bars.length > 0 &&
                volumePane.bounds.height > 0;
            if (volumeVisible) {
                this.ensureCanvasBacked(this.volumeCanvas);
                this.volumeRenderer.render({
                    bars: this.scene.bars,
                    data: this.scene.volumeLayer,
                    visible: true,
                    coords: this.coords,
                    bounds: volumePane.bounds,
                    fillPane: volumePane.kind !== 'price',
                });
            } else {
                this.volumeRenderer.reset();
                this.releaseCanvas(this.volumeCanvas, 1);
            }
            const vpvrVisible =
                this.vpvrActive &&
                !this.vpvrHidden &&
                this.scene.vpvrLayer !== null &&
                this.scene.bars.length > 0 &&
                pane.bounds.height > 0;
            if (vpvrVisible) {
                this.ensureCanvasBacked(this.vpvrCanvas);
                this.vpvrRenderer.render({
                    bars: this.scene.bars,
                    data: this.scene.vpvrLayer,
                    visible: true,
                    coords: this.coords,
                    scale: pane.scale,
                    bounds: pane.bounds,
                    theme: this.theme,
                });
            } else {
                this.vpvrRenderer.reset();
                this.releaseCanvas(this.vpvrCanvas);
            }
            // SDK renderer layers: shared paint cycle, own channel data, own canvas. Each
            // paints on its OWNING indicator's pane (the volume layer's rule, generalized) —
            // the price pane for chart-type channels and price-pane overlays alike.
            const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
            let folded: BasePaintingModulation | null = null;
            for (const l of this.extLayers) {
                const lp: PaneNode = this.layerPane(l) ?? pane;
                // A collapsed host pane shows its legend strip only, and a hidden price
                // series takes its chart type's layer with it — release the layer canvas for
                // the duration (avoids touching getContext('2d') on untouched canvases and
                // frees its backing store). Skipping modulateBase too: nothing is left to dim under it.
                if (lp.collapsed || this.layerHiddenWithCandles(l)) {
                    this.releaseCanvas(l.canvas);
                    continue;
                }
                const gate = this.layerGateActive(l);
                if (gate === false) {
                    if (l.wasActive) {
                        // One deactivation frame so layers with internal, DOM, or WebGL state clean up.
                        l.instance.render(this.extLayerArgs(l, lp.scale, lp.bounds, nowMs));
                        l.wasActive = false;
                    }
                    this.releaseCanvas(l.canvas);
                    continue;
                }
                const args = this.extLayerArgs(l, lp.scale, lp.bounds, nowMs);
                if (l.instance.hasContent && !l.instance.hasContent(args)) {
                    l.wasActive = false;
                    this.releaseCanvas(l.canvas);
                    continue;
                }
                this.ensureCanvasBacked(l.canvas);
                l.wasActive = true;
                l.instance.render(args);
                this.paintSideStrip(l, args);
                // Any mounted layer may dim/slim the base painting (chart type or overlay)
                // — folded this same frame, applied below before the backend paints. Only
                // layers ON the price pane get a say: one moved to its own pane no longer
                // sits over the candles it would be dimming.
                if (lp === pane) folded = foldBaseModulation(folded, l.instance.modulateBase?.(args) ?? null);
                // A pulsing/fading layer keeps the animator alive; it stops itself when done.
                if (this.animZoom.on && l.instance.animating?.()) this.animator.start();
            }
            if (folded) {
                if (folded.candleBodyScale != null) this.backend.candleBodyScale = clamp01(folded.candleBodyScale) || 0.01;
                if (folded.candleBodyAlpha != null) this.backend.candleBodyAlpha = clamp01(folded.candleBodyAlpha) * this.candleBodyAlpha;
                if (folded.gridAlpha != null) gridAlpha = clamp01(folded.gridAlpha);
            }
        }
        // Live-bar easing: render the eased (gliding) OHLC for the forming bar, then restore the true
        // values immediately so every reader (data window, inspect, crosshair) sees real data.
        const li = this.bars.length - 1;
        const liveActual = li >= 0 ? this.bars[li] : undefined;
        const easeLive = !!liveActual && this.liveEaseTime === liveActual.time
            && (liveActual.high !== this.liveEaseHigh || liveActual.low !== this.liveEaseLow || liveActual.close !== this.liveEaseClose);
        if (easeLive && liveActual) this.bars[li] = { ...liveActual, high: this.liveEaseHigh, low: this.liveEaseLow, close: this.liveEaseClose };

        // Interleave layers: each indicator's Pine drawings at that indicator's z slot, plus
        // the user drawings whose z sits inside a pane's series stack — prepainted so the
        // backend can composite them mid-stack (under the candles, between indicators).
        this.scene.drawingSlices = mergeSlices(
            this.indicatorSlices.prepare(this.scene, this.coords, this.theme, this.dataCanvas),
            this.userDrawings?.prepareSlices(this.scene.orderedPanes().map((p) => p.id)) ?? new Map(),
        );
        this.backdropRenderer.render(this.scene, this.coords, this.theme, gridAlpha); // L-2, under every layer canvas
        this.backend.render(this.scene, this.coords, this.theme);
        this.chrome.render(this.scene, this.coords, this.theme, this.axisSurface());
        this.trackMarkPopover();
        this.userDrawings?.render(); // L1.5 — above Pine drawings, below the crosshair

        if (easeLive && liveActual) this.bars[li] = liveActual; // restore the true forming bar
        this.paintedData = true; // scales are real from here on — the chrome-only tier may run
        if (this.stripsMoved) {
            // A strip came, went or changed width: other bars are in view.
            this.stripsMoved = false;
            this.emitViewportChange();
        }
    }

    /** Build the data→pixel projector user drawings resolve their anchors through. */
    private drawingProjector(): Projector {
        return createProjector(
            this.coords,
            (paneId) => {
                const p = this.scene.panes.get(paneId);
                return p ? { scale: p.scale, bounds: p.bounds, collapsed: p.collapsed } : null;
            },
            (y) => this.paneNodeAtY(y)?.id ?? null,
            (from, to) => this.barsInTimeRange(from, to),
            this.userDrawings?.seriesGateway
                ? (tf, from, to) => this.userDrawings!.seriesGateway!.seriesInRange(tf, from, to)
                : undefined,
            (paneId) => paneId === PRICE_PANE_ID && this.scene.priceMintick ? tickDecimals(this.scene.priceMintick) || 2 : undefined,
            (paneId) =>
                paneId === PRICE_PANE_ID && this.scene.priceMintick
                    ? { tick: this.scene.priceMintick, pip: this.symbolFacts?.pipsize }
                    : undefined,
            { barsKey: this.barsKey(), barMs: this.coords.barInterval, timeZone: this.scene.timezone },
        );
    }

    /** How many times the whole series was set (`setBars`): another series on the same time
     *  grid (a symbol switch) is then told apart from a tick of the same one. */
    private barsGeneration = 0;

    /**
     * A fingerprint of the bars drawings compute from: it changes when they do, and tells
     * a moved newest bar from added bars from another series (see `Projector.barsKey`).
     * It reads the bars as they are painted, so while the forming bar glides toward a tick
     * a drawing computes along with it and ends on the true values, like the candle does.
     */
    private barsKey(): string {
        const n = this.bars.length;
        const first = this.bars[0];
        const last = this.bars[n - 1];
        if (!first || !last) return `0|0|0|${this.barsGeneration}|`;
        return `${n}|${first.time}|${last.time}|${this.barsGeneration}|${last.open},${last.high},${last.low},${last.close},${last.volume ?? ''}`;
    }

    /** OHLC bars whose open-time falls within `[from, to]` (inclusive) — the data a regression
     *  (or other statistical) drawing fits against. `this.bars` is ascending, so a linear scan is fine. */
    private barsInTimeRange(from: number, to: number): OHLCV[] {
        const lo = Math.min(from, to);
        const hi = Math.max(from, to);
        const out: OHLCV[] = [];
        for (const b of this.bars) {
            if (b.time < lo) continue;
            if (b.time > hi) break;
            out.push(b);
        }
        return out;
    }

    /** The interactive user-drawings surface the core DrawingController drives. */
    get userDrawingsPort(): IDrawingsRendererPort | undefined {
        return this.userDrawings ?? undefined;
    }

    /** Focus the data canvas — the element chart/drawing keyboard shortcuts key off
     *  (tabIndex 0 while the `keyboard` feature is on). Host UIs call it after their
     *  own controls steal focus (e.g. a shared workspace toolbar click). */
    focus(): void {
        this.dataCanvas?.focus({ preventScroll: true });
    }

    /** EXTERNAL (synced) crosshair — a ghost marker driven by another chart. Kept in
     *  DATA space (epoch-ms + optional price) so it stays glued through pan/zoom. */
    private externalCross: { time: Millis; price: number | null } | null = null;

    /** Show/clear the external ghost crosshair (port seam — see IChartRenderer). It only
     *  repaints the cursor overlay (Cursor tier) and NEVER re-emits onCrosshairMove. */
    setExternalCrosshair(time: Millis | null, price: number | null = null): void {
        const next = time == null ? null : { time, price };
        const prev = this.externalCross;
        if (!next && !prev) return;
        if (next && prev && prev.time === next.time && prev.price === next.price) return; // idempotent — 60Hz streams stay cheap
        this.externalCross = next;
        this.scheduler.invalidate(InvalidateLevel.Cursor);
    }

    /** Resolve the ghost to pixels for THIS frame (null when off-window or dataless).
     *  Snaps by FLOOR to the bar CONTAINING the foreign time — never by rounding: a 1h
     *  pointer at 14:00 must light THIS day's daily candle, not tomorrow's (a time past
     *  a bar's midpoint still belongs to that bar). Before the first open or past the
     *  forming bar there is no containing bar — no ghost. */
    private externalCrossPx(): { x: number; y: number | null; time: Millis; price: number | null; line: boolean } | null {
        const ext = this.externalCross;
        if (!ext || this.coords.barCount === 0) return null;
        const logical = Math.floor(this.coords.timeToLogical(ext.time));
        if (!(logical < this.coords.barCount)) return null; // past the forming bar: nothing after it
        // Before the first open, or off the window: no line to draw — but a `crosshairOverride`
        // veil still covers every bar after it (all of them, when it precedes the view).
        const x = this.coords.logicalToX(Math.max(logical, -1));
        if (!Number.isFinite(x)) return null;
        const line = logical >= 0 && x >= 0 && x <= this.coords.width;
        let y: number | null = null;
        if (ext.price != null) {
            const pricePane = this.scene.orderedPanes().find((p) => p.kind === 'price');
            if (pricePane) {
                y = this.coords.priceToY(ext.price, pricePane.scale, pricePane.bounds);
                if (!Number.isFinite(y) || y < pricePane.bounds.top || y > pricePane.bounds.top + pricePane.bounds.height) y = null;
            }
        }
        // The raw price rides along for the axis chip (only meaningful with a resolved y).
        return { x, y, time: this.coords.logicalToTime(Math.max(logical, 0)), price: y != null ? ext.price : null, line };
    }

    /** Sticky magnet mode for user drawings (off/weak/strong); the drawings toolbar drives it. */
    private snapMode: SnapMode = 'off';

    /** Set the sticky magnet mode (called by the drawings toolbar's 3-state button). */
    setSnapMode(mode: SnapMode): void {
        this.snapMode = mode;
    }

    /**
     * Snap a data point to the nearest candle for the drawing magnet: time → the nearest
     * bar, price → that bar's closest OHLC value. Off the price pane (sub-panes have no
     * OHLC) only the time snaps. `weak` only snaps when the candle point is within
     * {@link WEAK_SNAP_PX} of the cursor pixel; `strong` always snaps; `off` is a no-op.
     */
    private snapToCandle(
        point: { time: number; price: number },
        paneId: string,
        mode: SnapMode = 'strong',
        cursorPx?: { x: number; y: number },
    ): { time: number; price: number } {
        if (mode === 'off') return point;
        const n = this.bars.length;
        if (n === 0) return point;
        const i = Math.max(0, Math.min(n - 1, Math.round(this.coords.timeToLogical(point.time))));
        const bar = this.bars[i];
        if (!bar) return point;
        let snapped: { time: number; price: number };
        if (paneId !== PRICE_PANE_ID) {
            snapped = { time: bar.time, price: point.price };
        } else {
            let price = bar.open;
            for (const v of [bar.high, bar.low, bar.close]) {
                if (Math.abs(v - point.price) < Math.abs(price - point.price)) price = v;
            }
            snapped = { time: bar.time, price };
        }
        if (mode === 'weak' && cursorPx) {
            const proj = this.drawingProjector();
            const sy = proj.yOf(snapped.price, paneId);
            const dist = Math.hypot(proj.xOf(snapped.time) - cursorPx.x, (sy ?? cursorPx.y) - cursorPx.y);
            if (dist > WEAK_SNAP_PX) return point; // candle is too far → place freely
        }
        return snapped;
    }

    /**
     * Per-pane autoscale — the single price-window pass both layers consume. Folds
     * the visible series (computePaneScale) with the visible Pine-drawing range
     * (own drawings per pane + force_overlay drawings on the price pane), so a box/
     * line/label outside the series range still expands the scale and never clips.
     * Runs only on Light/Full frames (the crosshair-only Cursor tier reuses the
     * retained pane.scale).
     */
    private computeScales(): void {
        const n = this.coords.barCount;
        if (n === 0) return;
        const vr = this.coords.visibleLogicalRange();
        const i0 = Math.max(0, Math.floor(vr.from));
        const i1 = Math.min(n - 1, Math.ceil(vr.to));
        if (i1 < i0) return;
        // Series points past the last bar paint in the right whitespace, so they scale there too.
        const s1 = Math.max(i1, Math.ceil(vr.to));
        const visibleTime = this.coords.visibleTimeRange();
        // Percent mode: the reference is the first visible bar's close (the common idiom).
        this.scene.percentBaseline = this.bars[i0]?.close ?? 0;
        this.scene.modelPercentBaselines.clear();
        const panes = this.scene.orderedPanes();
        const pricePane = panes.find((p) => p.kind === 'price') ?? null;
        this.chrome.prepare(this.scene, this.coords, this.theme); // wire drawing resolvers for priceRange
        const animating = this.animator.active;
        // Ease scale changes while animating OR during an eased autoscale drag-pan — unless a
        // hard re-frame / symbol switch asked for an immediate snap (never glide from an old range).
        const shouldEase = !this.snapScalesOnce && (animating || this.easeAutoscaleOnce);
        let needScaleEase = false;
        const margins = this.scene.style.margins;
        for (const pane of panes) {
            const models = this.scene.indicatorsForPane(pane.id);
            // A merged (own-scale) indicator does NOT contribute to the pane master scale.
            const masterModels = models.filter((m) => m.ownScale !== true);
            // Percent baseline for THIS pane (the first visible value it measures change from):
            // computed before autoscale so `percentBaseline: 'own'` overlays can rebase into the
            // pane's percentage window (and stays fresh during horizontal pans in manual mode).
            pane.percentBaseline = pane.kind === 'price'
                ? (this.bars[i0]?.close ?? 0)
                : this.firstVisibleValue(masterModels, i0, i1);
            for (const m of masterModels) {
                if (m.percentBaseline !== 'own') continue;
                const ownBase = this.firstVisibleValue([m], i0, i1);
                if (ownBase !== 0 && Number.isFinite(ownBase)) this.scene.modelPercentBaselines.set(m.id, ownBase);
            }
            // Manual mode (price-axis drag / vertical pan): render the user's window
            // verbatim and skip autoscale entirely for this pane.
            if (pane.manualScale) {
                pane.scaleTarget = pane.manualScale;
                pane.scale = { ...pane.manualScale };
                pane.initialized = true;
                continue;
            }
            // User drawings do not expand the scale (placing one in the empty margin must not
            // yank the window to follow the cursor) unless their type asks for it. Pine
            // drawings fold in.
            let dr = this.chrome.paneDrawingsRange(masterModels, this.scene, pane === pricePane, vr);
            const ur = this.userDrawings?.autoscaleRangeForPane(pane.id, visibleTime.from, visibleTime.to) ?? null;
            if (ur) dr = dr ? { min: Math.min(dr.min, ur.min), max: Math.max(dr.max, ur.max) } : ur;
            // force_overlay series render on the price pane whatever pane their indicator
            // owns — fold their visible range in here (their own pane excludes them).
            if (pane === pricePane) {
                const or = overlaySeriesRange(this.scene.indicators.values(), i0, s1, (id) => this.scene.offsetOf(id));
                if (or) dr = dr ? { min: Math.min(dr.min, or.min), max: Math.max(dr.max, or.max) } : or;
            }
            // Hidden candles drop out of the price pane's autoscale, so overlay indicators fill
            // the pane — unless layer content still paints at bar prices there (see below), or
            // nothing else on the pane can be measured: the bars then keep the scale, so the
            // axis stays on the price range while hidden instead of the {0,1} placeholder.
            const includeCandles = pane.kind === 'price'
                && (!this.scene.candlesHidden || this.priceLayersAnchoredToBars(masterModels) || !this.paneHasMeasurableContent(masterModels, dr));
            // Each pane logs (or not) on its OWN flag — the price pane from the scene setting,
            // study panes from their own — so a study going log never touches the price pane.
            // Scale price chart only: the bars alone set the price window, and indicator plots,
            // price lines and Pine drawings paint where they fall (off the edge when outside it).
            // With the bars out of the scale there is nothing else to fit, so it does not apply.
            const priceOnly = pane === pricePane && this.scene.scalePriceOnly && includeCandles;
            const panePct = percentScaleFor(this.scene, pane);
            const ownBaselineIds = new Set(masterModels.filter((m) => m.percentBaseline === 'own').map((m) => m.id));
            const valueScaleOf = (id: string): number => {
                if (!panePct || !ownBaselineIds.has(id)) return 1;
                const ownBase = this.scene.modelPercentBaselines.get(id);
                return ownBase != null && ownBase !== 0 ? panePct.baseline / ownBase : 0;
            };
            pane.scaleTarget = priceOnly
                ? computePaneScale([], this.bars, true, i0, s1, null, paneLogScale(this.scene, pane), (id) => this.scene.offsetOf(id), margins)
                : computePaneScale(masterModels, this.bars, includeCandles, i0, s1, dr, paneLogScale(this.scene, pane), (id) => this.scene.offsetOf(id), margins, valueScaleOf);
            // The volume layer is a bespoke renderer layer with no model series, so on its own
            // pane the master scale would be the empty {0,1} placeholder (axis reads "0.50").
            // Drive it from the visible volume instead, matching the columns' bottom-anchored
            // 0..maxVol mapping so labels line up with the bars. Only when volume is this pane's
            // sole content (any real merged/master series takes over the scale as usual).
            pane.axisFormat = undefined;
            pane.axisBands = undefined;
            if (this.volumeOwnsPane(pane, masterModels)) {
                const maxVol = this.maxVisibleVolume(i0, i1);
                if (maxVol > 0) {
                    pane.scaleTarget = { min: 0, max: maxVol / VOLUME_PANE_FILL_FRAC };
                    pane.axisFormat = 'volume';
                }
            } else if (this.layerNativesOwnPane(pane, masterModels)) {
                // An SDK-layer native moved to its own pane hits the same placeholder: its
                // model carries no series, and its layer paints at BAR PRICES (that is what
                // the price-pane overlay was showing). Scale the pane from the visible bars,
                // the way the price pane does, so the layer lands where the axis says.
                pane.scaleTarget = computePaneScale([], this.bars, true, i0, i1, dr, paneLogScale(this.scene, pane), (id) => this.scene.offsetOf(id), margins);
                pane.percentBaseline = this.bars[i0]?.close ?? 0;
                // Content declaring a paneAxis override is not value-mapped: no price
                // ticks, no horizontal gridlines, no crosshair chip — and band labels
                // (a categorical axis) draw in the price ticks' place.
                if (masterModels.every((m) => m.paneAxis != null)) {
                    pane.axisFormat = 'none';
                    const banded = masterModels.find((m) => typeof m.paneAxis === 'object');
                    pane.axisBands = banded ? (banded.paneAxis as { bands: PaneAxisBand[] }).bands : undefined;
                }
            }
            // Strategy trade markers reserve their PIXEL headroom on the price pane, so a
            // marker stack under the lows (or above the highs) never clips at the pane edge.
            // Anchor-bar extremes are folded first — they matter when the candles are hidden.
            if (pane === pricePane && this.scene.tradeMarkers.visible && pane.bounds.height > 0) {
                const th = this.tradesScaleHints(vr);
                if (th) {
                    const st = pane.scaleTarget;
                    const folded = { ...st, min: Math.min(st.min, th.min), max: Math.max(st.max, th.max) };
                    pane.scaleTarget = expandScaleByPixels(folded, pane.bounds.height, th.abovePx, th.belowPx);
                }
            }
            // A restored manual scale has no usable bounds until the first fit with real bars.
            if (pane === pricePane && !this.priceAuto) pane.manualScale = { ...pane.scaleTarget };
            // Idle → snap. While zooming/flinging (or during an eased autoscale drag-pan)
            // the animator eases pane.scale toward the target (gliding autoscale) — EXCEPT
            // an uninitialized pane (added mid-gesture) snaps once so it doesn't flash-ease
            // from the {0,1} placeholder, and a hard re-frame/symbol switch snaps outright.
            if (!shouldEase || !pane.initialized) {
                pane.scale = { ...pane.scaleTarget };
                pane.initialized = true;
            } else if (!animating) {
                const span = Math.max(1e-9, Math.abs(pane.scaleTarget.max - pane.scaleTarget.min));
                if (
                    Math.abs(pane.scale.min - pane.scaleTarget.min) > span * 1e-3 ||
                    Math.abs(pane.scale.max - pane.scaleTarget.max) > span * 1e-3
                ) {
                    needScaleEase = true;
                }
            }
            // Merged indicators: each gets its own window, rescaled with identical margins so
            // its visible extent lines up pixel-for-pixel with the pane's master extent.
            for (const model of this.scene.ownScaleIndicatorsForPane(pane.id)) {
                const sl = this.scene.ensureIndicatorScale(model.id, pane.scaleTarget);
                if (sl.manualScale) {
                    sl.scaleTarget = sl.manualScale;
                    sl.scale = { ...sl.manualScale };
                    sl.initialized = true;
                    continue;
                }
                const mdr = this.chrome.paneDrawingsRange([model], this.scene, false, vr);
                sl.scaleTarget = computePaneScale([model], this.bars, false, i0, s1, mdr, false, (id) => this.scene.offsetOf(id), margins);
                if (!shouldEase || !sl.initialized) {
                    sl.scale = { ...sl.scaleTarget };
                    sl.initialized = true;
                } else if (!animating) {
                    const span = Math.max(1e-9, Math.abs(sl.scaleTarget.max - sl.scaleTarget.min));
                    if (
                        Math.abs(sl.scale.min - sl.scaleTarget.min) > span * 1e-3 ||
                        Math.abs(sl.scale.max - sl.scaleTarget.max) > span * 1e-3
                    ) {
                        needScaleEase = true;
                    }
                }
            }
        }
        this.snapScalesOnce = false;
        this.easeAutoscaleOnce = false;
        if (needScaleEase) this.animator.start();
    }

    /** Union of the visible trade-marker autoscale hints across every mounted indicator
     *  (trade markers always target the price pane, whatever pane their model landed on). */
    private tradesScaleHints(vr: { from: number; to: number }): TradeMarkerHints | null {
        let out: TradeMarkerHints | null = null;
        const deps = {
            timeToLogical: (ms: number) => this.coords.timeToLogical(ms),
            barAt: (logical: number) => {
                const b = this.bars[Math.round(logical)];
                return b ? { high: b.high, low: b.low } : null;
            },
        };
        for (const m of this.scene.indicators.values()) {
            if (!m.trades?.length) continue;
            const h = tradesPriceHints(m.trades, this.scene.tradeMarkers, deps, vr.from, vr.to, this.scene.style.fontSize);
            if (!h) continue;
            out = out
                ? {
                      min: Math.min(out.min, h.min),
                      max: Math.max(out.max, h.max),
                      abovePx: Math.max(out.abovePx, h.abovePx),
                      belowPx: Math.max(out.belowPx, h.belowPx),
                  }
                : h;
        }
        return out;
    }

    private fitContent(): void {
        const n = this.coords.barCount;
        const w = this.coords.width;
        if (n <= 0 || w <= 0) return;
        this.animator?.stop(); // a hard re-frame cancels any in-flight gesture
        this.panVelocity = 0;
        this.snapScalesOnce = true; // snap scales this pass — never glide from the old price range
        this.easeAutoscaleOnce = false;
        for (const pane of this.scene.panes.values()) pane.manualScale = null;
        for (const sl of this.scene.indicatorScales.values()) sl.manualScale = null;
        const visibleBars = Math.min(n, 200);
        const rightOffset = this.scene.style.margins.right;
        const v = this.clampViewport(w / ((visibleBars + rightOffset) * this.coords.spacingScale), rightOffset);
        this.coords.setViewport(v);
        this.targetBarSpacing = v.barSpacing;
    }

    /** Re-frame after a series replacement (a symbol/timeframe switch): keep the user's
     *  zoom (bar spacing), re-anchor the newest bars at the configured right margin.
     *  The spacing is kept as it is, never re-derived from the new series' bar count — a
     *  progressive head may still be backfilling toward the previous depth, and fitting
     *  its temporary bar count would lose the zoom this exists to keep. */
    private reframeKeepZoom(): void {
        this.animator?.stop(); // a hard re-frame cancels any in-flight gesture
        this.panVelocity = 0;
        this.snapScalesOnce = true; // snap scales this pass — never glide from the old price range
        this.easeAutoscaleOnce = false;
        for (const pane of this.scene.panes.values()) pane.manualScale = null;
        for (const sl of this.scene.indicatorScales.values()) sl.manualScale = null;
        const v: ViewportState = { barSpacing: clampBarSpacing(this.coords.getViewport().barSpacing), rightOffset: this.scene.style.margins.right };
        this.coords.setViewport(v);
        this.targetBarSpacing = v.barSpacing;
    }

    private paneBoundsFor(paneId: string): { top: number; height: number; rightAxis: number } {
        const p = this.scene.panes.get(paneId);
        return { top: p?.bounds.top ?? 0, height: p?.bounds.height ?? 0, rightAxis: this.rightAxisW };
    }

    /** The display title of a study pane's master (pane-scale) indicator — merged own-scale
     *  indicators don't name the pane. Null when the pane holds no indicators. */
    private paneMasterTitle(paneId: string): string | null {
        const models = this.scene.orderedIndicatorsForPane(paneId);
        const master = models.find((m) => m.ownScale !== true) ?? models[0];
        return master ? this.modelTitle(master) || null : null;
    }

    /**
     * The price pane's layers back to front, as the legend restacks them: every indicator
     * with a legend row, in paint order, plus the candles. The same layers and order the
     * object tree lists (see `indicatorZOrder`).
     */
    private overlayStack(): StackEntry[] {
        const painted = this.scene
            .orderedIndicatorsForPane(PRICE_PANE_ID)
            .filter((m) => m.legend !== false)
            .map((m) => ({ id: m.id, z: this.scene.zOf(m.id) }));
        return priceStack(painted, this.scene.candleZ);
    }

    /** List the legend rows the way the indicators stack, front-most first (no-op when unchanged). */
    private syncLegendOrder(): void {
        this.inputsUI?.orderRows(this.scene.indicatorZOrder().map((e) => e.id));
    }

    /** Apply a legend restacking step: shared keys are spread apart first (the order stays),
     *  so the step lands exactly one layer over. No-op when there is nothing to step over. */
    private restackOverlay(id: string, step: (stack: StackEntry[], id: string) => number | null): void {
        for (const fix of untie(this.overlayStack())) this.scene.setIndicatorZ(fix.id, fix.z);
        const z = step(this.overlayStack(), id);
        if (z === null) return;
        this.scene.setIndicatorZ(id, z);
        this.syncLegendOrder();
        this.scheduler.invalidate(InvalidateLevel.Full);
        // The stacking is part of the config: host chrome mirroring it (an object tree) follows.
        this.emitConfigChanged();
    }

    /** The pane a bespoke-layer native indicator (volume/vpvr) currently lives in (null = not mounted). */
    private nativeLayerPane(type: 'volume' | 'vpvr'): PaneNode | null {
        for (const m of this.scene.indicators.values()) {
            if (m.native?.type === type) return this.scene.panes.get(m.paneId ?? PRICE_PANE_ID) ?? null;
        }
        return null;
    }

    /**
     * Every canvas of the plot's pile comes from here: absolutely placed over the whole plot,
     * pointer-transparent unless it is the data canvas (which takes the gestures), and pinned
     * left to right whatever the page's direction (see `pinPlotCanvas`).
     * Passing `minSize` overrides the HTML 300×150 default for lazily backed layers so they
     * start unallocated until first paint.
     */
    private createPlotCanvas(opts: { pointerEvents?: boolean; minSize?: number } = {}): HTMLCanvasElement {
        const canvas = document.createElement('canvas');
        if (opts.minSize !== undefined) {
            canvas.width = opts.minSize;
            canvas.height = opts.minSize;
        }
        Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%' });
        if (!opts.pointerEvents) {
            canvas.style.pointerEvents = 'none';
            this.watch2dContextRestore(canvas);
        }
        return pinPlotCanvas(canvas);
    }

    /** Look up a registered layer definition by id, falling back to mounted entries for unmounted test harnesses. */
    private layerDefFor(type: string): RendererLayerDefinition | undefined {
        return this.layerDefs.get(type) ?? this.extLayers.find((l) => l.def.id === type)?.def;
    }

    /** Ensure an optional canvas carries the current plot backing store before painting. */
    private ensureCanvasBacked(canvas: HTMLCanvasElement | null | undefined): void {
        if (!canvas) return;
        const bw = this.plotBackingWidth || this.dataCanvas?.width || 0;
        const bh = this.plotBackingHeight || this.dataCanvas?.height || 0;
        if (bw <= 0 || bh <= 0) return;
        if (canvas.width !== bw || canvas.height !== bh) {
            canvas.width = bw;
            canvas.height = bh;
        }
        if (this.plotCssWidth > 0 && this.plotCssHeight > 0 && canvas.style) {
            canvas.style.width = `${this.plotCssWidth}px`;
            canvas.style.height = `${this.plotCssHeight}px`;
        }
    }

    /** Release an inactive canvas's backing store while leaving its CSS box untouched. */
    private releaseCanvas(canvas: HTMLCanvasElement | null | undefined, minSize = 0): void {
        if (!canvas) return;
        if (canvas.width !== minSize || canvas.height !== minSize) {
            canvas.width = minSize;
            canvas.height = minSize;
        }
    }

    /**
     * Whether a gated SDK layer is currently active, or `null` for standalone layers that
     * are not bound to a chart type or native indicator (never suppressed unless they opt in
     * via `hasContent`).
     */
    private layerGateActive(l: ExtLayer): boolean | null {
        const hasChannelData =
            this.scene.nativeData.get(l.channel) != null || (this.scene.nativePending.get(l.channel)?.length ?? 0) > 0;
        if (l.owner != null) {
            return this.scene.indicators.has(l.owner) || hasChannelData;
        }
        const isChartType = chartType(l.def.id) !== undefined;
        const isNative = nativeIndicatorEntry(l.def.id) !== undefined;
        if (!isChartType && !isNative) return null;
        return (isChartType && this.scene.priceStyle === l.def.id) || (isNative && (this.layerOwner(l) !== null || hasChannelData));
    }

    /**
     * Mount the DEDICATED layer of a native indicator that names its own channel (an
     * instance of a multi-instance type painting through a registered layer): a fresh
     * instance of the layer's definition on its own canvas, reading that channel. Idempotent
     * — a show after hide re-mounts the model, and the layer (kept across the hide, like the
     * z key) is simply reused. Skipped while the renderer itself is unmounted (`mount()`
     * catches up from the scene).
     */
    private ensureInstanceLayer(model: IndicatorModel): void {
        const channel = model.native?.channel;
        if (!channel || !this.plot) return;
        if (this.extLayers.some((l) => l.owner === model.id)) return;
        const def = this.layerDefFor(model.native!.type);
        if (!def) return; // no layer registered for the type — the model paints through its series alone
        const instance = def.create();
        const lazy = typeof instance.hasContent === 'function';
        const canvas = this.createPlotCanvas({ minSize: 0 });
        if (!lazy && this.dataCanvas.width > 0 && this.dataCanvas.height > 0) {
            canvas.width = this.dataCanvas.width;
            canvas.height = this.dataCanvas.height;
        }
        canvas.style.width = this.dataCanvas.style.width || '100%';
        canvas.style.height = this.dataCanvas.style.height || '100%';
        const entry: ExtLayer = { def, instance, canvas, channel, owner: model.id, wasActive: false };
        this.extLayers.push(entry);
        this.plot.insertBefore(canvas, this.chromeCanvas); // re-slotted by the owner's z on the next data frame
        entry.instance.mount(canvas);
    }

    /** Tear down the dedicated layer of a removed indicator (a hide keeps it). */
    private dropInstanceLayer(indicatorId: string): void {
        const i = this.extLayers.findIndex((l) => l.owner === indicatorId);
        if (i < 0) return;
        const [l] = this.extLayers.splice(i, 1);
        l!.instance.destroy?.();
        this.unwatch2dContextRestore(l!.canvas);
        this.releaseCanvas(l!.canvas);
        l!.canvas.remove();
        this.layerOrderSig = '';
    }

    /** The mounted native indicator that OWNS an SDK layer entry. A dedicated entry is
     *  owned by the instance it was mounted for; the base entry by the mounted indicator
     *  whose type equals the layer id and that has no channel of its own (the id doubles
     *  as the data channel, so the pairing is the SDK's own contract). Null for chart-type
     *  channels and while the owner is hidden (a hidden indicator leaves the scene; its
     *  cleared data channel paints nothing anyway). */
    private layerOwner(l: ExtLayer): IndicatorModel | null {
        if (l.owner !== null) return this.scene.indicators.get(l.owner) ?? null;
        for (const m of this.scene.indicators.values()) {
            if (m.native?.type === l.def.id && !m.native.channel) return m;
        }
        return null;
    }

    /** The pane an SDK layer paints on: its owner's pane, else the price pane. */
    private layerPane(l: ExtLayer): PaneNode | null {
        const owner = this.layerOwner(l);
        const paneId = owner ? (owner.paneId ?? PRICE_PANE_ID) : PRICE_PANE_ID;
        return this.scene.panes.get(paneId) ?? null;
    }

    /** The SDK layer canvases split around the data canvas, each side back-to-front:
     *  owned layers by their owner's z key against the candles' (an indicator restacked
     *  below the candles takes its layer canvas along), unowned by declared placement. */
    private orderedLayerCanvases(): { below: HTMLCanvasElement[]; above: HTMLCanvasElement[] } {
        // Keyed by channel — unique per entry (a dedicated entry's channel names its instance).
        const byId = new Map(this.extLayers.map((l) => [l.channel, l.canvas]));
        const { below, above } = stackLayers(
            this.extLayers.map((l) => {
                const owner = this.layerOwner(l);
                return {
                    id: l.channel,
                    placement: l.def.placement ?? 'above-data',
                    ownerZ: owner ? this.scene.zOf(owner.id) : null,
                };
            }),
            this.scene.candleZ,
        );
        return { below: below.map((id) => byId.get(id)!), above: above.map((id) => byId.get(id)!) };
    }

    /** The full canvas pile in paint order (backdrop + layers + data/volume/vpvr) — what
     *  the DOM stacking and the screenshot compositor must both follow. */
    private canvasPile(): HTMLCanvasElement[] {
        const { below, above } = this.orderedLayerCanvases();
        return [this.backdropCanvas, ...below, this.dataCanvas, this.volumeCanvas, this.vpvrCanvas, ...above];
    }

    /** Re-slot the SDK layer canvases in the plot when the computed order changed (a z
     *  write, a restored config, an indicator mount/remove/restack). Runs at the top of
     *  every data frame; a no-op when the signature is unchanged. Re-inserting an
     *  absolutely-positioned, pointer-transparent canvas repaints nothing by itself. */
    private syncLayerCanvasOrder(): void {
        if (this.extLayers.length === 0 || !this.plot) return;
        const { below, above } = this.orderedLayerCanvases();
        const sig = [...below.map((c) => this.extLayers.find((l) => l.canvas === c)!.channel), '|', ...above.map((c) => this.extLayers.find((l) => l.canvas === c)!.channel)].join(',');
        if (sig === this.layerOrderSig) return;
        this.layerOrderSig = sig;
        for (const c of below) this.plot.insertBefore(c, this.dataCanvas);
        for (const c of above) this.plot.insertBefore(c, this.chromeCanvas);
    }

    /** True when an active volume layer is this study pane's ONLY content — so its scale should
     *  come from volume, not the empty {0,1} placeholder. (In the price pane, or alongside a real
     *  series, volume stays a bottom overlay and the master scale wins.) */
    private volumeOwnsPane(pane: PaneNode, masterModels: IndicatorModel[]): boolean {
        if (pane.kind === 'price') return false;
        if (!this.volumeActive || this.volumeHidden || !this.scene.volumeLayer) return false;
        if (this.nativeLayerPane('volume') !== pane) return false;
        // The volume indicator's own (series-less) model doesn't count as real content.
        return masterModels.every((m) => m.native?.type === 'volume');
    }

    /** True when this study pane's master content is only SDK-layer natives (series-less
     *  models whose type names a mounted layer) — its scale then follows the visible bars
     *  (see the call site). Any real master series takes over the scale as usual. */
    private layerNativesOwnPane(pane: PaneNode, masterModels: IndicatorModel[]): boolean {
        if (pane.kind === 'price' || masterModels.length === 0) return false;
        return masterModels.every(
            (m) => m.series.length === 0 && !!m.native && this.layerDefFor(m.native.type) !== undefined,
        );
    }

    /**
     * True for the layer painting the ACTIVE chart type (the base entry whose id is the
     * current price style) while the price series is hidden. The chart type IS the price
     * series, so "hide chart" blanks its layer along with the bars; an indicator's layer
     * (an overlay layer native, on any pane) is independent content and keeps painting.
     */
    private layerHiddenWithCandles(l: ExtLayer): boolean {
        return this.scene.candlesHidden && l.owner === null && l.def.id === this.scene.priceStyle;
    }

    /**
     * True when an overlay layer native (a series-less model whose type names a mounted
     * layer) sits on the price pane: it paints at BAR PRICES without contributing a series,
     * so hiding the candles must keep the bars in the price scale — with nothing else on the
     * pane the scale would fall to the {0,1} placeholder and the layer would paint off-screen
     * and vanish. The chart type's own layer does not count: it is blanked with the candles.
     */
    private priceLayersAnchoredToBars(masterModels: IndicatorModel[]): boolean {
        return masterModels.some((m) => m.series.length === 0 && !!m.native && this.layerDefFor(m.native.type) !== undefined);
    }

    /** True when the pane's master content contributes SOMETHING to its autoscale besides
     *  the candles: a series painted on the pane (force_overlay ones scale elsewhere), a
     *  price line, or a measured drawings range. Mirrors what `computePaneScale` considers. */
    private paneHasMeasurableContent(masterModels: IndicatorModel[], drawings: { min: number; max: number } | null | undefined): boolean {
        if (drawings) return true;
        return masterModels.some((m) => m.priceLines.length > 0 || m.series.some((s) => s.overlay !== true));
    }

    /** Per-pane scale state for a host UI (e.g. a price-axis context menu): the pane's pixel
     *  band (`top`/`height`, so a click y maps to a pane) plus its current axis `mode`/`log`.
     *  Top-to-bottom order. Every pane is independent — the price pane from the scene setting,
     *  study panes from their own. */
    private paneScaleInfos(): Array<{ id: string; kind: 'price' | 'study'; top: number; height: number; mode: ScaleMode; log: boolean; invert: boolean }> {
        return this.scene.orderedPanes().map((p) => ({
            id: p.id,
            kind: p.kind,
            top: p.bounds.top,
            height: p.bounds.height,
            mode: paneScaleMode(this.scene, p),
            log: paneLogScale(this.scene, p),
            invert: paneInvert(this.scene, p),
        }));
    }

    /** Thin projection of the panes for the axis %/L/A hover buttons (top-to-bottom order). */
    private axisScaleViews(): AxisScaleView[] {
        return this.scene.orderedPanes().map((p) => ({
            id: p.id,
            top: p.bounds.top,
            height: p.bounds.height,
            collapsed: p.collapsed,
            auto: p.kind === 'price' ? this.priceAuto : p.manualScale == null,
            log: paneLogScale(this.scene, p),
            percent: paneScaleMode(this.scene, p) === 'percent',
        }));
    }

    private setPriceFlag(
        key: 'showPriceLine' | 'showPriceLabel' | 'showCountdown' | 'showIndicatorValueLabels' | 'showIndicatorNameLabels' | 'showAxisLabels' | 'scalePriceOnly',
        value: boolean,
    ): void {
        if (this.scene[key] === value) return;
        this.scene[key] = value;
        if (key === 'showCountdown') this.syncCountdownTimer();
        this.scheduler?.invalidate(InvalidateLevel.Full);
        this.emitConfigChanged();
    }

    private setPriceAuto(auto: boolean, notify = true): void {
        if (this.priceAuto === auto) return;
        this.priceAuto = auto;
        const pane = this.scene.panes.get(PRICE_PANE_ID);
        if (pane) pane.manualScale = !auto && pane.initialized && this.bars.length > 0 ? { ...pane.scale, log: this.scene.logScale } : null;
        if (notify) this.emitConfigChanged();
    }

    private setHolderAuto(holder: ScaleHolder, auto: boolean): void {
        if (holder === this.scene.panes.get(PRICE_PANE_ID)) this.setPriceAuto(auto);
        else holder.manualScale = auto ? null : { ...holder.scale };
    }

    /** Toggle one pane's autoscale (the A axis button): off freezes the current window into
     *  manual mode, on drops it — the per-pane twin of the chart-level `autoScale` feature. */
    private togglePaneAuto(paneId: string): void {
        const pane = this.scene.panes.get(paneId);
        if (!pane) return;
        this.setHolderAuto(pane, pane.kind === 'price' ? !this.priceAuto : pane.manualScale != null);
        this.scheduler?.invalidate(InvalidateLevel.Full);
    }

    /** Set one pane's axis mode. The price pane routes to the scene-level setting (persisted +
     *  keyboard shortcuts); a study pane keeps its own, so panes never affect each other. */
    private setPaneScaleMode(paneId: string, mode: ScaleMode): void {
        if (paneId === PRICE_PANE_ID) {
            if (this.scene.scaleMode === mode) return;
            this.scene.scaleMode = mode;
        } else {
            const p = this.scene.panes.get(paneId);
            if (!p) return;
            p.scaleMode = mode;
        }
        if (paneId === PRICE_PANE_ID) this.emitConfigChanged();
        this.scheduler?.invalidate(InvalidateLevel.Full);
    }

    /** Set one pane's logarithmic flag; the price pane routes to the scene-level flag.
     *  Log and auto are INDEPENDENT: a frozen (manual) window is kept — its price bounds
     *  stay put and only its `log` tag flips, so the same range re-renders in the new
     *  space instead of snapping back to autoscale. */
    private setPaneLog(paneId: string, log: boolean): void {
        const pane = this.scene.panes.get(paneId);
        if (paneId === PRICE_PANE_ID) {
            if (this.scene.logScale === log) return;
            this.scene.logScale = log;
        } else {
            if (!pane) return;
            pane.logScale = log;
        }
        if (pane?.manualScale) pane.manualScale.log = log;
        if (paneId === PRICE_PANE_ID) this.emitConfigChanged();
        this.scheduler?.invalidate(InvalidateLevel.Full);
    }

    /** Flip one pane's axis (high at the bottom). The price pane routes to the scene-level flag
     *  (persisted with the chart config); study panes keep their own so panes stay independent. */
    private setPaneInvert(paneId: string, invert: boolean): void {
        if (paneId === PRICE_PANE_ID) {
            if (this.scene.invertScale === invert) return;
            this.scene.invertScale = invert;
        } else {
            const p = this.scene.panes.get(paneId);
            if (!p) return;
            p.invert = invert;
        }
        if (paneId === PRICE_PANE_ID) this.emitConfigChanged();
        this.scheduler?.invalidate(InvalidateLevel.Full);
    }

    /** Stamp each pane's current inversion onto the live scale objects that {@link CoordinateSystem}
     *  reads (the pane master scale, its target/manual windows, and any merged own-scale columns),
     *  so `priceToY`/`yToPrice` flip consistently across every layer — data, chrome, drawings,
     *  crosshair, hit-testing. Run once per paint (scales are rebuilt each frame by autoscale/ease),
     *  which also covers pointer-time reads between frames since the objects retain the last stamp. */
    private stampScaleInvert(): void {
        for (const pane of this.scene.panes.values()) {
            const inv = paneInvert(this.scene, pane);
            pane.scale.invert = inv;
            pane.scaleTarget.invert = inv;
            if (pane.manualScale) pane.manualScale.invert = inv;
            for (const model of this.scene.ownScaleIndicatorsForPane(pane.id)) {
                const sl = this.scene.indicatorScales.get(model.id);
                if (!sl) continue;
                sl.scale.invert = inv;
                sl.scaleTarget.invert = inv;
                if (sl.manualScale) sl.manualScale.invert = inv;
            }
        }
    }

    /** The first visible value a study pane (or an `own`-baseline model) measures percent-change
     *  from: scans from `i0` forward up to `i1` so a secondary series whose history starts
     *  partway through the viewport still anchors at its first visible bar. 0 when none. */
    private firstVisibleValue(models: IndicatorModel[], i0: number, i1 = i0): number {
        for (const m of models) {
            const off = this.scene.offsetOf(m.id);
            for (const s of m.series) {
                if (s.overlay === true) continue; // renders on the price pane, not this one
                if (isLineLikeSeries(s)) {
                    for (let i = i0; i <= i1; i += 1) {
                        const v = s.points[i - off]?.value;
                        if (v != null && Number.isFinite(v) && v !== 0) return v;
                    }
                } else if (s.kind === 'candle' || s.kind === 'bar') {
                    for (let i = i0; i <= i1; i += 1) {
                        const b = s.bars[i - off];
                        if (b && Number.isFinite(b.close) && b.close !== 0) return b.close;
                    }
                }
            }
        }
        return 0;
    }

    /** Largest volume across the visible bar-index window (0 when none) — the volume pane's scale top. */
    private maxVisibleVolume(i0: number, i1: number): number {
        let maxVol = 0;
        for (let i = i0; i <= i1; i += 1) {
            const v = this.bars[i]?.volume;
            if (v != null && v > maxVol) maxVol = v;
        }
        return maxVol;
    }

    private layoutPanes(): void {
        const panes = this.scene.orderedPanes();
        const dataHeight = this.coords.height;
        // Tell the legend which panes are collapsed (→ show only the master row) before repositioning.
        this.inputsUI?.setCollapsedPanes(this.collapsedMasterMap());
        // Maximized: the chosen pane fills the plot; the rest collapse to zero-height (hidden but retained).
        const maxPane = this.maximizedPaneId ? this.scene.panes.get(this.maximizedPaneId) : null;
        if (maxPane) {
            let top = 0;
            for (const pane of panes) {
                if (pane === maxPane) { pane.bounds = { top: 0, height: dataHeight }; }
                else { pane.bounds = { top: dataHeight, height: 0 }; }
                top += pane.bounds.height;
            }
            this.inputsUI?.reposition();
            this.paneControls?.reposition();
            this.axisScaleButtons?.reposition();
            this.repositionScrollButton();
            this.positionAttribution();
            this.publishPricePaneBounds();
            return;
        }
        // Collapsed panes take a fixed strip; the rest share the remaining height by weight.
        const collapsed = panes.filter((p) => p.collapsed);
        const flexPanes = panes.filter((p) => !p.collapsed);
        const stripTotal = collapsed.length * COLLAPSED_PANE_H;
        const flexHeight = Math.max(0, dataHeight - stripTotal);
        const totalWeight = flexPanes.reduce((s, p) => s + (p.heightWeight || 1), 0) || 1;
        let top = 0;
        for (const pane of panes) {
            const height = pane.collapsed ? COLLAPSED_PANE_H : (flexHeight * (pane.heightWeight || 1)) / totalWeight;
            pane.bounds = { top, height };
            top += height;
        }
        this.inputsUI?.reposition(); // keep each pane's legend pinned to its pane top
        this.paneControls?.reposition();
        this.axisScaleButtons?.reposition();
        this.repositionScrollButton();
        this.positionAttribution(); // the mark follows the lowest open pane's bottom edge
        this.publishPricePaneBounds();
    }

    /** Pin the scroll-to-realtime button above the bottom-most EXPANDED pane's data area:
     *  with all lower sub-panes collapsed it settles into the lowest open pane. */
    private repositionScrollButton(): void {
        const dataHeight = this.coords.height;
        if (dataHeight <= 0) return;
        const maxPane = this.maximizedPaneId ? this.scene.panes.get(this.maximizedPaneId) : null;
        const visible = maxPane ? [maxPane] : this.scene.orderedPanes().filter((p) => !p.collapsed);
        // Bottom (in data-area coords) of the lowest open pane; falls back to the full data area.
        const paneBottom = visible.length
            ? Math.max(...visible.map((p) => p.bounds.top + p.bounds.height))
            : dataHeight;
        // Extra collapsed strips below that pane push the button up by exactly their height.
        this.scrollBtnBottomPx = SCROLL_BTN_BOTTOM + Math.max(0, dataHeight - paneBottom);
        // Publish the same inset as `--vela-bottom-gutter` (time axis + collapsed strips
        // below the lowest open pane) beside the left/right gutters, so host overlays
        // anchored to the plot's bottom edge (the workspace's shared attribution mark)
        // climb over collapsed strips exactly like the renderer's own bottom chrome.
        this.mountContainer?.style.setProperty('--vela-bottom-gutter', `${TIME_AXIS_H + Math.max(0, dataHeight - paneBottom)}px`);
        // Clear the whole scale gutter (wider when merged own-scale columns are present), not just
        // the single master column — otherwise the button lands inside a multi-column scale.
        this.scrollBtnRightPx = this.rightAxisW + SCROLL_BTN_RIGHT_INSET;
        if (this.scrollButton) {
            this.scrollButton.style.bottom = `${this.scrollBtnBottomPx}px`;
            this.scrollButton.style.right = `${this.scrollBtnRightPx}px`;
        }
    }

    /** For each collapsed pane, the master (master-scale) indicator id whose legend row stays in the
     *  strip — merged own-scale indicators are hidden while collapsed. */
    private collapsedMasterMap(): Map<string, string | null> {
        const map = new Map<string, string | null>();
        for (const pane of this.scene.panes.values()) {
            if (!pane.collapsed) continue;
            // Only models with a legend row can front a collapsed strip.
            const models = this.scene.orderedIndicatorsForPane(pane.id).filter((m) => m.legend !== false);
            const merged = new Set(this.scene.ownScaleIndicatorsForPane(pane.id).map((m) => m.id));
            const master = models.find((m) => !merged.has(m.id)) ?? models[0];
            map.set(pane.id, master?.id ?? null);
        }
        return map;
    }

    /** Reserve `px` of left gutter for the docked drawings toolbar (0 releases it) + re-lay-out the plot. */
    private setToolbarGutter(px: number): void {
        if (px === this.toolbarGutter) return;
        this.toolbarGutter = px;
        this.publishGutters();
        this.positionAttribution();
        this.syncSize();
    }

    /** Publish the gutters on the mount container as `--vela-toolbar-gutter` (left,
     *  drawings toolbar) and `--vela-scale-gutter` (right, the full price-scale width
     *  incl. merged own-scale columns and the layers' side strips), so host overlays sharing that container (a
     *  status line, a watermark, a custom legend) can anchor to the plot's edges
     *  without reaching into the renderer's DOM. */
    private publishGutters(): void {
        this.mountContainer?.style.setProperty('--vela-toolbar-gutter', `${this.toolbarGutter}px`);
        this.mountContainer?.style.setProperty('--vela-scale-gutter', `${this.rightAxisW}px`);
        if (this.settingsButton) this.settingsButton.style.right = `${this.rightAxisW + 10}px`;
    }

    /** Publish the price pane's vertical insets as `--vela-price-pane-top` /
     *  `--vela-price-pane-bottom` on the mount container, so the symbol watermark
     *  (and any other host overlay) can clip to the price pane instead of spanning
     *  study panes and the time axis. A maximized study pane collapses the box to
     *  zero height — the mark does not appear on a study. */
    private publishPricePaneBounds(): void {
        if (!this.mountContainer) return;
        const plotH = this.coords.height + TIME_AXIS_H;
        const price = this.scene.panes.get(PRICE_PANE_ID);
        const top = price ? price.bounds.top : 0;
        const height = price ? price.bounds.height : this.coords.height;
        const bottom = Math.max(0, plotH - (top + height));
        this.mountContainer.style.setProperty('--vela-price-pane-top', `${top}px`);
        this.mountContainer.style.setProperty('--vela-price-pane-bottom', `${bottom}px`);
    }

    /** The built-in mark, or the host's own when one is set. */
    private buildAttributionEl(): HTMLElement {
        return this.attributionHtml !== null
            ? createCustomMark(document, this.attributionHtml, this.theme.background)
            : createAttributionMark(document, this.theme.background, this.i18n);
    }

    /** Swap the mark in place — the content kind changed (built-in ↔ host-supplied). */
    private rebuildAttribution(): void {
        if (!this.attributionEl) return; // pre-mount: mount() builds from the stored state
        this.attributionEl.remove();
        this.attributionEl = this.buildAttributionEl();
        if (!this.attributionEnabled) this.attributionEl.style.display = 'none';
        this.positionAttribution();
        this.wrapper.appendChild(this.attributionEl);
    }

    /** Bottom-left of the LOWEST visible, non-collapsed pane, above the time axis, clear of
     *  the drawings toolbar — the same anchor rule as the scroll-to-realtime button. With
     *  collapsed strips (or a maximize hiding the rest) at the bottom, the mark climbs into
     *  the lowest open pane instead of sitting on a strip's legend. */
    private positionAttribution(): void {
        if (!this.attributionEl) return;
        const dataHeight = this.coords?.height ?? 0;
        const maxPane = this.maximizedPaneId ? this.scene.panes.get(this.maximizedPaneId) : null;
        const visible = maxPane ? [maxPane] : this.scene.orderedPanes().filter((p) => !p.collapsed);
        // Bottom (in data-area coords) of the lowest open pane; falls back to the full data area.
        const paneBottom = dataHeight > 0 && visible.length
            ? Math.max(...visible.map((p) => p.bounds.top + p.bounds.height))
            : dataHeight;
        Object.assign(this.attributionEl.style, {
            left: `${(this.toolbarGutter || 0) + 12}px`,
            bottom: `${TIME_AXIS_H + 10 + Math.max(0, dataHeight - paneBottom)}px`,
        });
    }

    /** Re-tint the mark when the plot background flips light/dark. A host-supplied mark
     *  only gets the ink color — its own artwork keeps whatever colors it declares. */
    private refreshAttributionColor(): void {
        if (!this.attributionEl) return;
        if (this.attributionHtml !== null) this.attributionEl.style.color = attributionMarkColor(this.theme.background);
        else applyAttributionMarkTheme(this.attributionEl, this.theme.background);
    }

    private syncSize(): void {
        if (this.suspended) return;
        const w = this.wrapper.clientWidth;
        const h = this.wrapper.clientHeight;
        if (w <= 0 || h <= 0) return;
        const dpr = this.effectiveDpr();
        // The plot area is inset to the right of the toolbar gutter; the canvases fill the plot
        // sub-container (0-based), so the coordinate system / pointer coords stay unchanged.
        this.plot.style.left = `${this.toolbarGutter}px`;
        // Size the pile from the plot's REAL box, not client sizes: clientWidth/Height are
        // integer-rounded, and on fractional-dpr displays (Windows 125%/150%) a backing store
        // rounded from them covers a different number of device pixels than the box it is
        // displayed in — the compositor then resamples the whole bitmap and every
        // device-snapped edge feathers by ~1px.
        const rect = this.plot.getBoundingClientRect();
        let bw = Math.max(1, Math.round(rect.width * dpr));
        let bh = Math.max(1, Math.round(rect.height * dpr));
        // Prefer the observer-reported device-pixel size when it describes the CURRENT box
        // (within 1 device px of the rect — the browser's snapping can differ from plain
        // rounding by up to a pixel, which is exactly why its report wins). A stale report
        // (e.g. right after the toolbar gutter moved the plot, or while maxDevicePixelRatio
        // caps dpr below the display's native dpr) is rejected.
        const dev = this.plotDeviceSize;
        if (dev && Math.abs(dev.width - rect.width * dpr) <= 1 && Math.abs(dev.height - rect.height * dpr) <= 1) {
            bw = Math.max(1, dev.width);
            bh = Math.max(1, dev.height);
        }
        // Bitmap px == device px (or capped effective px): each canvas gets an explicit CSS
        // size derived from its backing store, so nothing is rescaled at composite time. The
        // box's fractional device OFFSET is left alone on purpose: the compositor pixel-snaps
        // a layer's layout position by itself, but an explicit sub-pixel translate becomes
        // part of the composite matrix and RESAMPLES the texture — a half-device-pixel
        // translate blends every horizontal edge 50/50 (measured, not theory). Never "compensate".
        const pw = bw / dpr;
        const ph = bh / dpr;
        this.plotBackingWidth = bw;
        this.plotBackingHeight = bh;
        this.plotCssWidth = pw;
        this.plotCssHeight = ph;
        const size = (canvas: HTMLCanvasElement): void => {
            if (canvas.width !== bw || canvas.height !== bh) {
                canvas.width = bw;
                canvas.height = bh;
            }
            canvas.style.width = `${pw}px`;
            canvas.style.height = `${ph}px`;
        };
        const sizeCss = (canvas: HTMLCanvasElement): void => {
            canvas.style.width = `${pw}px`;
            canvas.style.height = `${ph}px`;
        };
        size(this.dataCanvas);
        size(this.backdropCanvas);
        if (this.volumeActive && !this.volumeHidden) size(this.volumeCanvas);
        else {
            this.releaseCanvas(this.volumeCanvas, 1);
            sizeCss(this.volumeCanvas);
        }
        for (const l of this.extLayers) {
            const lazy = typeof l.instance.hasContent === 'function' || this.layerGateActive(l) !== null;
            if (!lazy || (l.canvas.width > 0 && l.canvas.height > 0)) size(l.canvas);
            else sizeCss(l.canvas);
        }
        if (this.vpvrActive && !this.vpvrHidden) size(this.vpvrCanvas);
        else {
            this.releaseCanvas(this.vpvrCanvas);
            sizeCss(this.vpvrCanvas);
        }
        size(this.chromeCanvas);
        if (this.drawingsCanvas.width > 0 && this.drawingsCanvas.height > 0) size(this.drawingsCanvas);
        else sizeCss(this.drawingsCanvas);
        size(this.cursorCanvas);
        // Reserve strips for the price axis (right) + time axis (bottom); the
        // data area drives the coordinate transform so series sit clear of them.
        const shown = this.getVisibleRange();
        this.coords.setSize(Math.max(1, pw - this.rightAxisW), Math.max(1, ph - TIME_AXIS_H), dpr);
        this.placeStripCanvas();
        // Geometry changed — the retained crosshair {x,y} now points at the wrong
        // bar/price, so drop it (LWC hides the crosshair until the next move).
        this.scene.crosshair = null;
        this.layoutPanes();
        this.userDrawings?.onResize(); // keep an open drawing edit in view
        if (!this.didInitialFit && this.coords.barCount > 0) {
            this.fitContent();
            this.didInitialFit = true;
        }
        if (this.animator.active) {
            // The width/height assignments above just CLEARED every canvas, and renderFrame
            // yields to the Animator while it runs — so a scheduler flush would paint
            // nothing and the browser would present blank canvases until the animator's
            // next rAF tick (a visible flash on every splitter/divider move of an
            // animating chart, live-bar easing included). Paint synchronously instead.
            this.computeScales();
            this.paintData();
            this.renderCrosshairLayer();
        } else {
            this.scheduler.flushNow(InvalidateLevel.Full);
        }
        // A wider chart shows more bars: what reads the visible range (a heatmap that loads its history) must hear of it.
        const now = this.getVisibleRange();
        if (now && (now.from !== shown?.from || now.to !== shown.to)) this.emitViewportChange();
    }

    private applyBackground(): void {
        this.wrapper.style.background = this.theme.background;
    }
}

/**
 * How many of a model's own index-aligned values sit strictly BEFORE `headTime` — the count
 * to skip when the chart's first bar is later than the model's anchor. Read off the model's
 * series, whose point/bar times ARE the bar times it ran over; a lower bound also covers a
 * head that the model never saw (a gap) and a model that ended before the head entirely.
 * `null` when the model carries no index-aligned series to measure.
 */
function leadingPointsBefore(model: IndicatorModel, headTime: number): number | null {
    for (const s of model.series) {
        const times: ReadonlyArray<{ time: number } | undefined> | null = s.kind === 'candle' || s.kind === 'bar' ? s.bars : isLineLikeSeries(s) ? s.points : null;
        if (!times || times.length === 0) continue;
        const count = slotsBefore(times, headTime);
        if (count !== null) return count;
    }
    return null;
}

/** How many of `times`' slots sit before `headTime`: a lower-bound search, or a scan once it
 *  meets an empty slot (a bar the series has no value for), which carries no time. Null
 *  when every slot is empty. */
function slotsBefore(times: ReadonlyArray<{ time: number } | undefined>, headTime: number): number | null {
    let lo = 0;
    let hi = times.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const t = times[mid]?.time;
        if (t === undefined) return slotsBeforeScan(times, headTime);
        if (t < headTime) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

/**
 * {@link slotsBefore} over empty slots: the index of the first entry at or after `headTime`
 * when it IS the head bar, else one past the last entry before it (the empty slots in
 * between count as at-or-after the head). Null when every slot is empty.
 */
function slotsBeforeScan(times: ReadonlyArray<{ time: number } | undefined>, headTime: number): number | null {
    let lastBefore = -1;
    let any = false;
    for (let i = 0; i < times.length; i += 1) {
        const t = times[i]?.time;
        if (t === undefined) continue;
        any = true;
        if (t >= headTime) return t === headTime ? i : lastBefore + 1;
        lastBefore = i;
    }
    return any ? times.length : null;
}

/** Apply a scene patch to a stored indicator model so the next frame reflects it. */
function applyPatch(model: IndicatorModel, patch: ScenePatch): void {
    if (patch.kind === 'value') {
        for (const delta of patch.series) {
            const s = model.series.find((x) => x.id === delta.seriesId);
            if (!s) continue;
            if (delta.kind === 'points' && isLineLikeSeries(s)) s.points = delta.points;
            else if (delta.kind === 'bars' && (s.kind === 'candle' || s.kind === 'bar')) {
                s.bars = delta.bars;
                if (delta.barColors !== undefined) s.barColors = delta.barColors;
            }
        }
        if (patch.lines) model.lines = patch.lines;
        if (patch.boxes) model.boxes = patch.boxes;
        if (patch.labels) model.labels = patch.labels;
        if (patch.polylines) model.polylines = patch.polylines;
        if (patch.linefills) model.linefills = patch.linefills;
        if (patch.tables) model.tables = patch.tables;
        if (patch.trades) model.trades = patch.trades;
        if (patch.fills) model.fills = patch.fills;
        if (patch.backgrounds) model.backgrounds = patch.backgrounds;
        if (patch.priceLines) model.priceLines = patch.priceLines;
        if (patch.barColors) model.barColors = patch.barColors;
        return;
    }
    for (const id of patch.removed) {
        const i = model.series.findIndex((x) => x.id === id);
        if (i >= 0) model.series.splice(i, 1);
    }
    for (const spec of patch.added) model.series.push(spec);
}

/** Compact stamp for the data-window header in the configured zone (e.g. `2024-03-08 14:30`). */
/** Split a bar timestamp (in the chart's zone) into a `YYYY-MM-DD` date and an `HH:MM` time. */
function formatStampParts(ms: number, timeZone: string): { date: string; time: string } {
    const d = zonedDate(ms, timeZone);
    const p = (n: number): string => (n < 10 ? `0${n}` : String(n));
    return {
        date: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`,
        time: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`,
    };
}

function formatStamp(ms: number, timeZone: string): string {
    const { date, time } = formatStampParts(ms, timeZone);
    return `${date} ${time}`;
}

/** Coerce arbitrary input into a clean, time-ordered list of highlight bands. */
function sanitizeHighlights(value: unknown): HighlightArea[] {
    if (!Array.isArray(value)) return [];
    const out: HighlightArea[] = [];
    for (const raw of value) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as { from?: unknown; to?: unknown; color?: unknown };
        const from = Number(r.from);
        const to = Number(r.to);
        if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) continue;
        out.push({ from, to, color: typeof r.color === 'string' ? r.color : 'rgba(120,130,160,0.10)' });
    }
    return out.sort((a, b) => a.from - b.from);
}

/** Coerce arbitrary input into clean session bands (pre/post or the single extended
 *  phase, plus the optional overnight phase), or null (no session structure). */
function sanitizeSessionZones(value: unknown): SessionZones | null {
    if (value == null || typeof value !== 'object') return null;
    const v = value as { pre?: unknown; post?: unknown; extended?: unknown; overnight?: unknown };
    const windows = (raw: unknown): Array<readonly [number, number]> => {
        if (!Array.isArray(raw)) return [];
        const out: Array<readonly [number, number]> = [];
        for (const w of raw) {
            if (!Array.isArray(w)) continue;
            const from = Number(w[0]);
            const to = Number(w[1]);
            if (Number.isFinite(from) && Number.isFinite(to) && to > from) out.push([from, to]);
        }
        return out.sort((a, b) => a[0] - b[0]);
    };
    const overnight = windows(v.overnight);
    return { pre: windows(v.pre), post: windows(v.post), extended: windows(v.extended), ...(overnight.length > 0 ? { overnight } : {}) };
}

/** Whether a value is one of the supported price-series styles (built-ins + SDK-registered). */
function clamp01(v: number): number {
    return Math.max(0, Math.min(1, v));
}

function isPriceStyle(v: unknown): v is PriceStyle {
    return typeof v === 'string' && (priceStyleIds() as readonly string[]).includes(v);
}

/** Coerce an untrusted value to a valid `ScaleMode`, defaulting to absolute `'price'`. */
function asScaleMode(v: unknown): ScaleMode {
    return v === 'percent' || v === 'indexed' ? v : 'price';
}

/** Sort ascending + dedupe (last write wins). Variable-duration series (tick charts)
 *  preserve distinct bars that open in the same millisecond, collapsing only bars that
 *  explicitly share the same `(time, seq)` identity. */
function normalizeBars(bars: OHLCV[], preserveDuplicateTimes = false): OHLCV[] {
    const sorted = [...bars].sort((a, b) => a.time - b.time || (a.seq ?? 0) - (b.seq ?? 0));
    const out: OHLCV[] = [];
    for (const bar of sorted) {
        const last = out[out.length - 1];
        if (last && last.time === bar.time) {
            if (!preserveDuplicateTimes) {
                out[out.length - 1] = bar;
                continue;
            }
            if (last.seq !== undefined && bar.seq !== undefined && last.seq === bar.seq) {
                out[out.length - 1] = bar;
                continue;
            }
        }
        out.push(bar);
    }
    return out;
}
