// The Vela PLUGIN SDK — the public extension surface a plugin package (e.g. Vela-Pro)
// builds against. Everything here is framework-free and side-effect-free to import.
//
// Extension seams:
//  - CHART TYPES (`registerChartType`): a new price style contributing a bar transform
//    (view-bar stream), a per-chart data engine (secondary per-bar data pushed through the
//    renderer's native channels, incl. the `<id>-pending` loading protocol), and an
//    extended-ticker modifier (`"SYM;id"` for scripts).
//  - NATIVE INDICATORS (`registerNativeIndicator`): core-computed indicators with renderer
//    layers driven through the same native-data channels (volume and VPVR are built on it).
//  - SCRIPTING ENGINES (`chart.registerEngine`): a language runtime executing indicator
//    scripts against Vela-owned bars through the `ScriptingEngine` port — see the section
//    at the bottom for the port plus the model/identity/palette vocabulary it builds with.
//
// UI contributions (style-picker entries, settings sections, shortcuts) arrive with the
// widget SDK — contributions are DATA descriptors, never DOM.

// LOCALIZATION: `msg()` declares a translatable message (stable id + English text), a
// `LocalePack` carries one language's messages and `registerLocale` adds it (a call, never
// an import side effect). Every chart, workspace and widget context carries a `Translator`
// (`chart.i18n`, `ctx.i18n`, renderer-layer `args.i18n`) that resolves messages and
// formats numbers and dates for the chart's locale.
export {
    msg,
    withValues,
    registerLocale,
    registeredLocales,
    createTranslator,
    type MessageDescriptor,
    type MessageLike,
    type MessageValues,
    type MessageArgs,
    type LocalePack,
    type VelaMessageCatalog,
    type VelaMessageId,
    type TextDirection,
    type LocalizationOptions,
    type Translator,
    type LocaleChangedEvent,
} from './core/i18n';
export type {
    FormatSurface,
    FormatContext,
    TimeTickUnit,
    PriceFormatOptions,
    PercentFormatOptions,
    CompactFormatOptions,
    TimeTickFormatOptions,
    TimeStampFormatOptions,
    DurationFormatOptions,
    ClockFormatOptions,
    ClockFormatContext,
    PriceFormatContext,
    PercentFormatContext,
    CompactFormatContext,
    TimeTickFormatContext,
    TimeStampFormatContext,
    DurationFormatContext,
    ResolvedFormatters,
    VelaFormatters,
} from './core/format';
export {
    registerChartType,
    unregisterChartType,
    chartType,
    chartTypes,
    tickerModifierIds,
    normalizeSettingsRow,
    settingsRowValueKeys,
    type ChartTypeDefinition,
    type ChartTypeSettingsSection,
    type ChartTypeSettingsInstance,
    type ChartTypeSettingsSubsection,
    type SettingsRowDescriptor,
    type SettingsValueRow,
    type NormalizedSettingsRow,
    type SettingsInlineControl,
    type SettingsRowValueKey,
    type SettingsRowSwatch,
    type SettingsRowWidth,
    type SettingsRowInlineNumber,
    type SettingsSelectOption,
    type SettingsRowCondition,
    type SettingsRowWhen,
    type SeriesDataEngine,
    type SeriesDataEngineHost,
} from './chart-types/registry';
export { priceStyleApplies, shownPriceStyle } from './chart-types/applicability';
export type { BarTransform } from './core/price-styles/BarTransform';
export { registerRendererDefaults, unregisterRendererDefaults, rendererDefaults } from './core/renderer-defaults';
export { registerShellDefaults, unregisterShellDefaults, shellDefaults, type ShellDefaults } from './widget/shell-defaults';
export {
    registerNativeIndicator,
    unregisterNativeIndicator,
    getNativeIndicator,
    nativeIndicatorTypes,
    type NativeIndicator,
    type NativeIndicatorDescriptor,
    type NativeIndicatorContext,
    type NativeIndicatorOutput,
    type NativeIndicatorInfo,
} from './core/native-indicators/NativeIndicator';
export {
    registerRendererLayer,
    unregisterRendererLayer,
    rendererLayers,
    type RendererLayerDefinition,
    type RendererLayerInstance,
    type RendererLayerArgs,
    type LayerSideStrip,
    type SideStripArgs,
    type BasePaintingModulation,
} from './renderers/native/layers';
// HEATMAPS: a time × price grid of values painted as colored cells. `defineHeatmap`
// registers a heatmap type from one description (its data source, its color scale, its
// look); the type is then added to a chart like any native indicator.
export * from './heatmap';
export {
    registerWidgetAction,
    unregisterWidgetAction,
    widgetActions,
    registerWidgetAttachment,
    unregisterWidgetAttachment,
    widgetAttachments,
    registerSidePanel,
    unregisterSidePanel,
    sidePanels,
    registerLegendAction,
    unregisterLegendAction,
    legendActions,
    registerIndicatorSettings,
    unregisterIndicatorSettings,
    indicatorSettings,
    registerLegendCallout,
    unregisterLegendCallout,
    legendCallouts,
    registerDrawingAction,
    unregisterDrawingAction,
    drawingActions,
    registerDefaultEngine,
    unregisterDefaultEngine,
    resolveEngines,
    registerStatePersistence,
    unregisterStatePersistence,
    statePersistenceHandlers,
    topbarActionOverride,
    OVERRIDABLE_TOPBAR_IDS,
    registerSymbolRanking,
    symbolRanking,
    type SymbolRankingHook,
    type StatePersistenceHandler,
    type CellStateContext,
    type ExternalIndicatorEntry,
    type EngineFactory,
    type LegendActionDescriptor,
    type IndicatorSettingsDescriptor,
    type LegendCalloutDescriptor,
    type LegendCalloutSpec,
    type LegendCalloutContent,
    type LegendCalloutItem,
    type LegendIndicatorInfo,
    type DrawingActionDescriptor,
    type DrawingActionSurface,
    type WidgetActionDescriptor,
    type WidgetActionTarget,
    type WidgetAttachment,
    type WidgetContext,
    type ContextMenuPointer,
    type SidePanelDescriptor,
    type SidePanelHandle,
    type SidePanelHeader,
    type SidePanelButton,
    type TopbarItems,
    type TopbarItemId,
    type PanelDockView,
    type DockedPanelInfo,
    type DockStripOptions,
    type DockedStrip,
    type SidebarControl,
    type FullscreenControl,
} from './widget/contributions';
export { composeSidebar, SIDEBAR_DEFAULT_TOP, SIDEBAR_DEFAULT_BOTTOM, type SidebarComposition } from './widget/sidebar-composition';
// Where the built-in right-click rows sit in the sort `context:*` actions share with them.
export { CONTEXT_MENU_BUILTIN_ORDER } from './widget/context-menu-model';
// A plugin panel gets the shell's own column; these bounds are what `resizable` clamps to.
export { clampPanelWidth, DEFAULT_PANEL_WIDTH, DEFAULT_PANEL_MIN_WIDTH, DEFAULT_PANEL_MAX_WIDTH, type SidePanelOptions } from './widget/side-panel';
export { drawingTypes, getDrawingType, type DrawingTypeMeta } from './core/drawings/registry';
export type { DrawingTypeKey } from './core/drawings/Drawing';

// CUSTOM DRAWING TOOLS: a tool is a type in the drawing registry. `defineDrawing` registers
// one from a single object whose `shapes()` returns what to paint; the classes are there for
// a tool that extends a family Vela already draws (a new Fibonacci tool, a new pattern).
export {
    defineDrawing,
    registerDrawingType,
    unregisterDrawingType,
    registerDrawingGroup,
    unregisterDrawingGroup,
    onDrawingTypesChange,
    isBuiltinDrawingType,
    createDrawing,
    reviveDrawing,
    Drawing,
    ShapeDrawing,
    UnknownDrawing,
    SegmentDrawing,
    TwoPointLine,
    FibRatios,
    FibLevels,
    RadialFib,
    PatternDrawing,
    HarmonicPattern,
    CalloutBase,
    PinnedLabel,
    GlyphStamp,
    LINE_FIELDS,
    BORDER_FIELDS,
    FILL_FIELDS,
    TEXT_FIELDS,
    shapeContext,
    hitShapes,
    shapesBounds,
    usableShapes,
    lineValueAt,
    distToSegment,
    distToPolyline,
    pointInBox,
    pointInCircle,
    pointInPolygon,
    handleAt,
    extendRay,
} from './core/drawings';
export type {
    BuiltinDrawingType,
    SerializedDrawing,
    AnchorSlot,
    DrawingPoint,
    FreeAxis,
    Projector,
    SegmentGeometry,
    DrawingStyle,
    LineMarker,
    DrawingText,
    SettingsField,
    SettingsSchema,
    FieldKind,
    DrawingGroupMeta,
    DrawingDefinition,
    DrawingData,
    ShapeContext,
    ComputeContext,
    BarsChange,
    AnchorSpec,
    PlacementStep,
    ShapeHandle,
    DrawingHit,
    DrawingHost,
    DrawingReadoutRow,
    SnapTarget,
    DrawingSnapSource,
    DrawingShape,
    ShapeCommon,
    ShapePoint,
    ShapeStroke,
    ShapeFill,
    ShapeColor,
    ShapeGradient,
    ShapeHatch,
    ShapeDash,
    ShapeBar,
    ShapeView,
    ShapeTheme,
    LineShape,
    PathShape,
    RectShape,
    EllipseShape,
    CurveShape,
    PathCommand,
    BandShape,
    RowsShape,
    TextShape,
    MarkerShape,
    MarkerGlyph,
    ImageShape,
    TagShape,
    EmbeddedShape,
    FibLevel,
    FibEntryLine,
    HarmonicRanges,
    RatioBand,
} from './core/drawings';
export { registerIcon, iconMarkup } from '@luxalgo/vela-ui/icons';
export type { KeyBindingDescriptor, ResolvedBinding } from './ui/keymap';
export type { PriceStyle } from './core/options';
export type { DataProvider, ProviderInfo, ProviderCapabilities, SymbolDescriptor } from './core/ports/DataProvider';
export {
    registerSeriesAdapter,
    unregisterSeriesAdapter,
    seriesAdapters,
    type SeriesAdapter,
    type SeriesAdapterContext,
} from './data/series-adapters';
export { timeframeToMs, parseTickTimeframe, isTickTimeframe, isVariableDurationTimeframe } from './data/timeframe';
// THE PAGE'S CLOCK: the time the countdown to bar close and the bottom-bar clock read — the
// host's server time when the page gave a source, else the device clock with what live
// candles prove about it. A plugin reads `clockCorrection.now()` where it means the market's
// current time (which bar is forming, whether a session is open), and ticks a time display
// on a `SecondClock`. Giving the clock its server time source is the host's call.
export { clockCorrection, ClockCorrection, SecondClock, type WallClock, type ServerTimeSource } from './core/util/wall-clock';
export { isSameBar, isNewerBar } from './core/model/ohlcv';
// A provider's PERMANENT refusal of a series (a timeframe finer than the series' own): throw
// it from `getBars`; engines detect it on a rejected `fetchSeries` with the guard, which reads
// the name, never the class (a provider may bundle its own copy of Vela).
export { DataUnavailableError, isDataUnavailableError, type DataUnavailableReason, type DataUnavailableDetails } from './core/data-unavailable';

// SCRIPTING ENGINES (`chart.registerEngine` / the widget's `engines` option): a language
// runtime implementing the `ScriptingEngine` port — prepare/execute sessions over bars
// Vela owns and passes in. Engines are per-chart instances rather than a global registry,
// but the port, the model vocabulary engine output is built from, and the series-identity
// contract all live here so an engine package builds against `vela/plugin` alone.
export type {
    ScriptingEngine,
    EngineCapabilities,
    PreparedScript,
    ExecutionRequest,
    ExecutionHandlers,
    ExecutionSession,
    ExecutionMarket,
    FetchSeries,
    EngineAlert,
    EngineWarning,
    VisibleBarRange,
    BarsChangeReason,
    EngineContextSnapshot,
    ContextSelect,
} from './core/ports/ScriptingEngine';
export type { MarketDataFeed, SymbolInfo, SymbolFacts, BarRange } from './core/ports/MarketDataFeed';
// What an engine fills so a host can read a running strategy (`EngineContextSnapshot.strategy`
// / `.trades`) and what the core reshapes it into (`script:run`, `chart.runScript()`).
export type { StrategyState, StrategyTrade, StrategyFill } from './core/model/strategy';
export type { ScriptRun, ScriptRunCause, ScriptRunResult } from './core/script-run';
// The full model vocabulary (`OHLCV`, `IndicatorModel`, series/scene/drawing specs) — what
// engine `onModel` payloads and native-indicator outputs are made of.
export type * from './core/model';
// Series ids must come from `stableSeriesId` so renderer reconciliation and persisted
// per-series settings survive re-runs identically whichever engine produced the series.
export { stableSeriesId } from './core/model';
// Resolve a series' per-surface visibility (`display` over the `visible` shorthand) the
// way the native renderer does — for renderers, layers and host readouts alike.
export { seriesShownOn, seriesInScale } from './core/model';
// Evaluate an input's `when` gate the way the settings dialog does (host-built inputs UIs).
export { inputVisible } from './core/model';
// Diff a value bag against its schema's declaration defaults — what state-persistence
// handlers store (deltas only; defaults are never frozen into documents).
export { inputDeltas } from './core/model';
// The semantic palette (fixed brand/meaning colors, never theme-dependent) so plugin
// output — default plot colors, layer inks — matches core affordances exactly.
export * from './core/palette';
