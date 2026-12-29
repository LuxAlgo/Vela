// Public composition root + default backends
export { Vela } from './Vela';
export type { VelaDeps, RunIndicatorResult } from './Vela';
export { RendererControl } from './core/RendererControl';
// The second pulse behind time displays — share one between a host clock and
// `chart.renderer.setWallClock` so the countdown chip never reads a different second.
// A host clock display reads `clockCorrection.now()`, the time the chips use: the server's
// time once `clockCorrection.setServerTimeSource` is given one, else this device's clock
// corrected by what live candles prove about it.
export { SecondClock, ClockCorrection, clockCorrection, type WallClock, type ServerTimeSource } from './core/util/wall-clock';
export { NativeRenderer } from './renderers/native/NativeRenderer';
// The drawing-toolbar VIEW as a standalone component — a workspace shell mounts ONE
// shared bar (dock:'static') and routes it to the active chart's `chart.drawings`.
export { DrawingToolbar, type DrawingToolbarOptions } from './renderers/native/drawings/DrawingToolbar';
export type { ChartConfig, ChartStyle } from './renderers/native/core/chartConfig';
export { MultiProviderFeed } from './data/MultiProviderFeed';
export { CachingDataFeed } from './data/CachingDataFeed';
export { BarStore, sharedBarStore } from './data/BarStore';
export { timeframeToMs, parseTickTimeframe, isTickTimeframe, isVariableDurationTimeframe } from './data/timeframe';
export {
    registerSeriesAdapter,
    unregisterSeriesAdapter,
    seriesAdapters,
    type SeriesAdapter,
    type SeriesAdapterContext,
} from './data/series-adapters';
export { DataControl } from './core/DataControl';
export { DrawingsControl } from './core/DrawingsControl';
export { MarksControl } from './core/MarksControl';
export { IndicatorPresetsControl } from './core/IndicatorPresetsControl';
export {
    sanitizeIndicatorPresets,
    nativePresetKey,
    scriptPresetKey,
    type IndicatorPreset,
    type IndicatorPresetEntry,
    type IndicatorPresetValues,
    type IndicatorPresetsState,
} from './core/indicator-presets';
export {
    ReplayControl,
    type ReplayState,
    type ReplayStartOptions,
    type ReplayEndReason,
    type ReplayBounds,
    type ReplayTick,
    type ReplayTickSource,
} from './core/ReplayControl';
export { lowerTimeframeTicks, barsToTicks } from './core/replayTicks';

// Native indicators (core-computed, no scripting engine) — register a type, then chart.addNativeIndicator(type)
export { registerNativeIndicator, unregisterNativeIndicator, getNativeIndicator, nativeIndicatorTypes, nativeIndicatorDescriptors } from './core/native-indicators';
export type { NativeIndicator, NativeIndicatorContext, NativeIndicatorDescriptor, NativeIndicatorInfo, NativeIndicatorOutput } from './core/native-indicators';
export { DARK_THEME, LIGHT_THEME, resolveTheme, registerTheme, registeredThemes, type RegisteredTheme } from './core/theme';
export {
    createTheme,
    checkTheme,
    type UiTheme,
    type ThemeInput,
    type ThemeSettings,
    type CreateThemeOptions,
    type ComponentSettings,
    type TokenName,
} from '@luxalgo/vela-ui/theme';
export { TypedEventBus } from './core/events/EventBus';

// User drawings (model + registry + persistence; renderer-agnostic)
export {
    Drawing,
    DrawingStore,
    registerDrawingType,
    createDrawing,
    deserializeDrawing,
    defaultToolbar,
    buildToolbar,
} from './core/drawings';
export type {
    DrawingTypeKey,
    SerializedDrawing,
    DrawingPoint,
    DrawingStyle,
    DrawingText,
    DrawingsDocument,
    DrawingGroup,
    DrawingsOption,
    DrawingTypeMeta,
    ToolbarDefinition,
    ToolbarGroupConfig,
    SettingsSchema,
    SettingsField,
    Projector,
    PriceSteps,
    SnapMode,
    DrawingIntent,
    DrawingMode,
    IDrawingsRendererPort,
    DrawingSeriesBar,
    DrawingSeriesState,
    DrawingSeriesGateway,
} from './core/drawings';

// Timeline marks (`chart.marks`): host events on a lane above the time axis.
export type { TimelineMark, MarkGlyph, MarkShape, MarkContent, MarkContentSource, MarkPanelItem, MarkGroup, MarkClickEvent } from './core/marks';

// Public types
export type * from './core/model';
export type {
    VelaOptions,
    MarketConfig,
    MarketHistoryConfig,
    MarketSwitch,
    MarketSnapshot,
    WebGLAntialias,
    VelaTheme,
    ThemeName,
    ThemeId,
    ProviderName,
    RendererConstructor,
    RendererDisplayOptions,
    AnimationConfig,
    IntroStyle,
    IntroConfig,
    IntroAnimation,
    AddIndicatorOptions,
    SettingsVisibilityPolicy,
    PriceAxisOptions,
    PriceAxisTick,
    PriceAxisTickContext,
    PriceAxisTicksFn,
    FreePanEvent,
    FreePanTrigger,
} from './core/options';
export type { CodeUpdateResult, IndicatorHandle, IndicatorEventMap } from './core/IndicatorHandle';
export type { VelaEventMap } from './core/events/types';
// The script-run surface: the `script:run` payload and what `chart.runScript()` resolves.
export type { ScriptRun, ScriptRunCause, ScriptRunResult } from './core/script-run';
export type { StrategyState, StrategyTrade, StrategyFill } from './core/model/strategy';
export type {
    IChartRenderer,
    RendererCapabilities,
    IndicatorRenderHandle,
    CrosshairEvent,
    ClickEvent,
    AxisLongPressEvent,
    InputChangeEvent,
    VisibleRange,
    VisibleRangeOptions,
    DataWindowReadout,
    DrawingActionView,
    DataWindowGroup,
    DataWindowRow,
    DataWindowOHLC,
} from './core/ports/IChartRenderer';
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
export type { MarketDataFeed, SymbolInfo, BarRange } from './core/ports/MarketDataFeed';
export type { DataProvider, ProviderInfo, ProviderCapabilities, SymbolDescriptor } from './core/ports/DataProvider';
export type { Resolved, ParsedSymbol } from './data/ProviderRegistry';
export type { SceneInspection, IndicatorSummary } from './core/engine/inspect';
export type { VisibleRangePreset } from './core/visible-range';

// The plugin SDK surface (also available as the `vela/plugin` subpath).
export * from './plugin';
export * from './vantage';
