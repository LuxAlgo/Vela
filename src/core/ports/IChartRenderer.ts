import type { OHLCV } from '../model/ohlcv';
import type { Pane } from '../model/scene';
import type { IndicatorModel } from '../model/indicator';
import type { ScenePatch } from '../model/patch';
import type { InputValue, SymbolPickerFn } from '../model/inputs';
import type { Millis } from '../model/time';
import type { VelaTheme, ThemeId, MoveTarget, PriceStyle } from '../options';
import type { Unsubscribe } from '../util/types';
import type { WallClock } from '../util/wall-clock';
import type { IDrawingsRendererPort } from '../drawings/port';
import type { MarkClickEvent, MarkGroup, TimelineMark } from '../marks/types';
import type { SymbolFacts } from './MarketDataFeed';
import type { MessageLike, TextDirection, Translator } from '../i18n/types';
import type { IndicatorPresetsUi } from '../indicator-presets';

/** The language and direction attributes of a renderer's root element (`null` = unset). */
export interface RendererRootAttributes {
    lang: string | null;
    dir: TextDirection | null;
}

/** What a rendering backend supports — drives graceful degradation + warnings. */
export interface RendererCapabilities {
    panes: boolean;
    /**
     * Full pane management: moving/merging an indicator between panes (with its own
     * scale column), reordering panes, and pane collapse/maximize. A renderer without
     * it keeps one-pane-per-indicator behavior; `chart.panes` mutations warn + no-op.
     */
    paneManagement: boolean;
    fills: 'native' | 'primitive' | 'unsupported';
    bgcolor: 'native' | 'primitive' | 'unsupported';
    hline: 'native' | 'primitive' | 'unsupported';
    markers: boolean;
    barcolor: 'native' | 'approximated' | 'unsupported';
    perPointColor: boolean;
    /** Pine drawing objects (line/box/label/polyline/linefill) via custom primitives. */
    drawings: boolean;
    /** Interactive USER drawing tools (toolbar + hit-test + handles). Distinct from `drawings`. */
    userDrawings: boolean;
    /** Whether user drawings share ONE draw-order space with the pane's series — a drawing's
     *  `zIndex` then places it anywhere in the stack: over everything, under the candles, or
     *  between two indicators. Absent/false: every drawing paints in front, `zIndex` orders
     *  only the drawings among themselves, and a host UI should not offer depth slots. */
    drawingDepth?: boolean;
    /** Pine `table.new` dashboards via a DOM overlay. */
    tables: boolean;
    /** Strategy trade markers (`IndicatorModel.trades`): order-fill arrows + labels + price
     *  ticks on the price pane, plus the `tradeMarkers` display feature. Absent/false ⇒ the
     *  channel is carried through mounts/patches but never painted. */
    trades?: boolean;
    /** Timeline marks (`chart.marks`): host events pinned to a bar, painted as glyphs on a lane
     *  above the time axis with a detail popup on click. Absent/false ⇒ the model still fills
     *  (`chart.marks.all()`) but nothing paints. */
    timelineMarks?: boolean;
    /** Whether the renderer provides the in-chart inputs/settings UI. */
    inputsUI: boolean;
}

/** Opaque handle to a mounted indicator, returned by `mountIndicator()`. */
export interface IndicatorRenderHandle {
    readonly id: string;
}

/** An indicator's live status, shown in its legend row. */
export type IndicatorStatus = 'idle' | 'loading' | 'live';

/**
 * One host-contributed legend-row action, as the renderer consumes it: pure data plus a
 * thunk. The shell resolves the plugin descriptor (its `when` gate, the context, the
 * indicator info) BEFORE it reaches the renderer, so the renderer stays ignorant of the
 * plugin layer — it just paints an icon button and calls `run` on click.
 */
export interface LegendActionView {
    id: string;
    /** Icon id in the core icon registry (`registerIcon`). */
    icon: string;
    tooltip: string;
    run(): void;
}

/**
 * One HOST-CONTRIBUTED action of a drawing, resolved by the shell for one drawing: an icon
 * button on the drawing's selection toolbar, a labelled button in its settings dialog, a
 * row of the toolbar's overflow menu. Plain data plus a bound `run` thunk, like
 * {@link LegendActionView}.
 */
export interface DrawingActionView {
    id: string;
    /** Icon id in the core icon registry (`registerIcon`). */
    icon: string;
    /** The toolbar button's tooltip and accessible name, and the text of the settings dialog
     *  button and of the menu row. */
    label: string;
    /** Show it on the selection toolbar. */
    toolbar: boolean;
    /** Show it in the settings dialog. */
    settings: boolean;
    /** Show it as a row of the selection toolbar's overflow menu. */
    menu: boolean;
    run(): void;
}

/** One block of a legend callout's deployed panel — plain text, or an action button. */
export type LegendCalloutPanelItem =
    | { type: 'text'; text: string }
    | {
          type: 'button';
          label: string;
          /** Emphasized (selection-colored) button — the panel's main action. */
          primary?: boolean;
          /** Close the panel after `run` (default true). */
          close?: boolean;
          run(): void;
      };

/** The panel a clickable legend callout deploys: an optional heading over ordered blocks. */
export interface LegendCalloutPanel {
    title?: string;
    items: LegendCalloutPanelItem[];
}

/**
 * One host-contributed legend CALLOUT, as the renderer consumes it: a small tinted
 * bubble with a centered icon, visible beside the indicator's legend title while
 * the row is idle (hidden while its hover/selection controls are out). When
 * `content` is present the bubble is clickable and deploys that panel — below the
 * bubble, flipping above when the bottom screen edge is too close. Pure data plus
 * thunks, same rule as {@link LegendActionView}: the shell resolves the plugin
 * descriptor before it reaches the renderer.
 */
export interface LegendCalloutView {
    id: string;
    /** Icon id in the core icon registry (`registerIcon`). */
    icon: string;
    /** Bubble fill — any CSS color. */
    background: string;
    /** Icon ink (default: the legend row's text color). */
    color?: string;
    tooltip: string;
    /** Deployed panel — presence makes the bubble clickable. */
    content?: LegendCalloutPanel;
}

/** OHLCV of the price bar under the crosshair (the "data window" source). */
export interface CrosshairOHLC extends OHLCV {}

export interface CrosshairEvent {
    time: Millis | null;
    /** Value at the cursor on ITS pane's scale — a price on the price pane, an
     *  indicator value on a study pane (which one: see {@link paneKind}). */
    price: number | null;
    /** The kind of pane the cursor (and thus `price`) is on — how a consumer tells a
     *  real price from a study-pane value (e.g. crosshair sync only mirrors the
     *  horizontal level from the price pane). Optional and additive: a renderer that
     *  doesn't track panes omits it. */
    paneKind?: 'price' | 'study' | null;
    /** The id of the pane under the cursor — the same id `chart.panes.list()` reports;
     *  null off the plot. Optional and additive, like {@link paneKind}. */
    paneId?: string | null;
    /** Value at the crosshair per series, keyed by stable series id. */
    values: ReadonlyMap<string, number>;
    /** The hovered price bar's OHLCV (null when the cursor is off any bar). */
    ohlc: CrosshairOHLC | null;
}

export interface ClickEvent {
    time: Millis | null;
    /** Value at the click on its pane's scale, as {@link CrosshairEvent.price}. */
    price: number | null;
    /** The kind of pane clicked; null off the plot. Optional — a renderer that doesn't track panes omits it. */
    paneKind?: 'price' | 'study' | null;
    /** The id of the pane clicked (as `chart.panes.list()` reports it); null off the plot. Optional. */
    paneId?: string | null;
}

/** A touch long-press on an axis strip — the mobile substitute for a right-click menu. */
export interface AxisLongPressEvent {
    axis: 'price' | 'time';
    /** Plot-local pixel of the press (y maps a multi-pane price scale to its pane). */
    x: number;
    y: number;
}

/** One indicator plot's readout line in the data window. */
export interface DataWindowRow {
    label: string;
    value: string;
    color: string;
}

/** The OHLCV block of a data-window readout, formatted on the price pane's scale. */
export interface DataWindowOHLC {
    o: string;
    h: string;
    l: string;
    c: string;
    vol?: string;
    /** Close ≥ open → tint the values with the up color, else the down color. */
    up: boolean;
}

/** One indicator's readout: its title plus a row per plot. */
export interface DataWindowGroup {
    name: string;
    rows: DataWindowRow[];
}

/**
 * A data-window snapshot — the bar's timestamp split into date + time, its OHLCV, and one
 * group per indicator. Every value arrives pre-formatted on the scale of the pane it belongs
 * to, so a host panel lays the readout out without doing any numeric formatting itself.
 */
export interface DataWindowReadout {
    /** Bar date, pre-formatted (e.g. `2026-07-03`); empty when there is no bar. */
    date: string;
    /** Bar time of day, pre-formatted `HH:MM`; empty when there is no bar. */
    time: string;
    ohlc: DataWindowOHLC | null;
    groups: DataWindowGroup[];
}

/** Raised by the renderer when the user edits an input in the settings dialog. */
export interface InputChangeEvent {
    indicatorId: string;
    key: string;
    value: InputValue;
    /** What was edited: a script input (default) or a declaration prop (the "Properties" tab). */
    kind?: 'input' | 'prop';
}

export interface VisibleRange {
    from: Millis;
    to: Millis;
}

/** How {@link IChartRenderer.setVisibleRange} frames a range. */
export interface VisibleRangeOptions {
    /** Keep the configured right margin (whitespace past `range.to`) inside the frame. */
    rightMargin?: boolean;
}

/** A user-initiated pane action reported by the renderer (hover buttons / double-clicks). */
export type PaneAction =
    | { type: 'move'; paneId: string; dir: 'up' | 'down' }
    | { type: 'remove'; paneId: string }
    | { type: 'collapse'; paneId: string; collapsed: boolean }
    | { type: 'maximize'; paneId: string; maximized: boolean }
    /** The user finished resizing panes (a separator drag or reset); read the new weights back through `paneHeightWeight`. */
    | { type: 'resize'; paneIds: string[] };

/**
 * The rendering backend abstraction. No backend (e.g. lightweight-charts) types
 * cross this boundary — that is what makes the renderer swappable. The only MVP
 * implementation is `src/renderers/lightweight-charts/LwcRenderer.ts`.
 */
export interface IChartRenderer {
    readonly capabilities: RendererCapabilities;

    /** Stable identity of this renderer (e.g. `'native'`, `'lwc'`) — the warn label and `chart.renderer.name`. */
    readonly name: string;
    /** Feature keys this renderer can get/set at runtime via `chart.renderer.set` / `.get`. */
    readonly features: readonly string[];
    /** Apply a supported feature live (the caller has already checked `features`); repaints as needed. */
    applyFeature(key: string, value: unknown): void;
    /** Read a feature's current value (`undefined` if unsupported). */
    readFeature(key: string): unknown;

    mount(container: HTMLElement, theme: VelaTheme): void;
    setTheme(theme: VelaTheme): void;
    /**
     * Adopt the chart's localization: render text through `i18n` and numbers and dates
     * through `i18n.format`, then repaint. Called once after `mount` and again after every
     * `chart.setLocale`. `lang` and `dir` are what the renderer's root element should carry
     * (`null` = leave the attribute alone, the host page decides). Optional: a renderer
     * without it keeps English text and formatting.
     */
    setLocalization?(i18n: Translator, root: RendererRootAttributes): void;
    resize(): void;
    /**
     * Suspend (`true`) or resume (`false`) rendering surfaces and frame scheduling.
     * When suspended, the renderer shrinks its canvas backing stores to minimal dimensions
     * (releasing GPU and bitmap memory) and pauses scheduled paints; resuming restores
     * backing stores and repaints. Optional.
     */
    setSuspended?(on: boolean): void;
    /** Whether rendering is currently suspended via {@link setSuspended}. Optional. */
    isSuspended?(): boolean;
    destroy(): void;

    /**
     * Replace all price bars. By default re-frames the view (a fresh series). Pass
     * `{ preserveView: true }` to keep the current viewport — used when extending the
     * same series in place (e.g. swapping a quick preview for the full history) so
     * candles don't jump. Pass `{ variableDuration: true }` for series whose bars have
     * no fixed wall-clock period (tick bars, etc.): duplicate-millisecond bars are
     * preserved, time-based bar countdowns stay hidden, and sub-minute stamps show seconds.
     */
    setBars(bars: OHLCV[], opts?: { preserveView?: boolean; variableDuration?: boolean }): void;
    /**
     * Append a new bar, or replace the bar that opens at the same time, decided by time: the
     * forming (last) bar, or a closed one whose final values arrived late.
     */
    updateBar(bar: OHLCV): void;

    /**
     * Set the active symbol's tick size (e.g. `0.01`) so the price axis renders the
     * instrument's true precision. Passed as soon as symbol metadata resolves; `undefined`
     * (or absent) ⇒ the renderer falls back to its zoom-derived decimals. Optional.
     */
    setPricePrecision?(mintick: number | undefined): void;

    /**
     * Set the facts about the active symbol that decide which price styles can draw it
     * (`SymbolFacts`, derived from `SymbolInfo`): passed when they land and again on every
     * symbol change, `null` while unknown. A renderer draws a style the facts rule out
     * (candles for `ohlc: false`) with a close-based fallback instead, keeping the chosen
     * style as its `priceStyle`, and greys such styles in its own pickers. Optional — a
     * renderer without it draws whatever style is set.
     */
    setSymbolFacts?(facts: SymbolFacts | null): void;

    /**
     * Set the active symbol's short display name (bare ticker, e.g. `'AAPL'`), used when
     * the price axis labels multiple instruments side by side. Optional.
     */
    setSymbolName?(name: string | undefined): void;

    /**
     * Push a bespoke NATIVE-LAYER render payload, keyed by layer `type`. Visuals that aren't
     * ordinary series/fills draw through a dedicated renderer layer instead of the model; this is
     * the channel. Producers are native indicators (`'volume'`, `'vpvr'` — layer config) and core
     * data engines behind a price style (a plugin chart type pushing per-bar secondary data
     * through its own channel). Optional: a renderer without the
     * layers omits it.
     */
    setNativeData?(type: string, data: unknown): void;

    /**
     * Replace the timeline marks + their group definitions (the `chart.marks` model). The
     * renderer snaps each mark onto its bar, folds same-bar/same-group marks into clusters, and
     * paints the lane above the time axis; group visibility is its own display state (the
     * `marks` feature). Present iff `capabilities.timelineMarks`.
     */
    setTimelineMarks?(marks: readonly TimelineMark[], groups: readonly MarkGroup[]): void;
    /** A timeline-mark glyph was clicked — every mark of its cluster is listed. Present iff `capabilities.timelineMarks`. */
    onMarkClick?(cb: (e: MarkClickEvent) => void): Unsubscribe;

    /**
     * Reflect an indicator's live status in its legend row: `'loading'` (a fetch is in flight —
     * spinner), `'live'` (live-updating — a distinct pulse), or `'idle'` (nothing). Optional.
     */
    setIndicatorStatus?(handle: IndicatorRenderHandle, status: IndicatorStatus): void;

    /**
     * A market load is in flight with NO bars painted yet — the first load, or a
     * symbol/timeframe switch (the host clears the old series first). Renderers may show a
     * subtle loading affordance, and must hide any content that does NOT ride the bar series
     * (corner-anchored tables); bar-mapped content vanishes with the cleared series on its
     * own. The host turns the flag off with the first series it hands over (or when a load
     * fails or parks) — the core also mirrors this state to plugins as `load:start`/`load:end`.
     * Optional.
     */
    setLoading?(loading: boolean): void;

    ensurePane(pane: Pane): void;
    removePane(id: string): void;

    /**
     * Move a mounted indicator to another pane (merge/unmerge). `ownScale` gives the
     * indicator its own scale column within the target pane, rescaled so its visible
     * extent lines up with the pane's; omitted/false shares the pane scale. Present iff
     * `capabilities.paneManagement`.
     */
    setIndicatorPane?(handle: IndicatorRenderHandle, paneId: string, opts?: { ownScale?: boolean }): void;
    /** Set the top-to-bottom pane display order (an array of pane ids). */
    orderPanes?(orderedIds: string[]): void;
    /** Collapse a pane to a thin strip (legend + expand button) or restore it. Collapsing the
     *  maximized pane restores the split first — a pane is never collapsed and maximized at once. */
    setPaneCollapsed?(paneId: string, collapsed: boolean): void;
    /** Maximize one pane to fill the plot, or restore the previous split (`null`). Maximizing a
     *  collapsed pane expands it first. */
    setPaneMaximized?(paneId: string | null): void;
    /**
     * Set a pane's height weight: panes share the plot height in proportion to their weights
     * (collapsed panes aside). The weight must survive later `ensurePane` calls that carry
     * none — only an explicit `heightWeight` replaces it.
     */
    setPaneHeightWeight?(paneId: string, weight: number): void;
    /** A pane's current height weight, or null when the renderer has no such pane. */
    paneHeightWeight?(paneId: string): number | null;
    /**
     * The renderer reports a user-initiated pane action (from a pane hover button or a
     * double-click). The host/core reflects it: `'remove'` tears down the pane's
     * indicators; the rest are already applied by the renderer and just keep core's
     * `chart.panes` view in sync. Present iff `capabilities.paneManagement`.
     */
    onPaneAction?(cb: (action: PaneAction) => void): Unsubscribe;
    /**
     * The renderer reports a user request to move/merge an indicator to another pane, made
     * from its own in-chart UI (the legend "Move to" menu or a legend-row drag). Core routes
     * it through `moveIndicator`. Present iff `capabilities.paneManagement`.
     */
    onMoveIndicator?(cb: (id: string, target: MoveTarget) => void): Unsubscribe;

    /** Mount an indicator's series + its in-chart legend/settings UI. */
    mountIndicator(model: IndicatorModel): IndicatorRenderHandle;
    updateIndicator(handle: IndicatorRenderHandle, patch: ScenePatch): void;
    removeIndicator(handle: IndicatorRenderHandle): void;
    /** Reflect a programmatic input change in the settings UI. In `'replace'` mode
     *  discard previous inputs and refresh any open form's Cancel baseline. */
    setIndicatorInputs(handle: IndicatorRenderHandle, values: Record<string, InputValue>, props?: Record<string, InputValue>, mode?: 'replace'): void;

    /**
     * Supply a symbol picker so the settings dialog's `input.symbol` control opens the host's own
     * ticker-selection UI (the host wires this). Optional — without it, `input.symbol` is a plain
     * text field. Pass `null` to detach.
     */
    setSymbolPicker?(picker: SymbolPickerFn | null): void;

    /**
     * Supply the HOST-CONTRIBUTED actions of each legend row (the shells wire the plugin
     * registry through this — see `registerLegendAction`). The provider is called per row,
     * lazily, so `when()` gates and late registrations resolve at render time; calling this
     * again replaces the provider AND re-projects the rows already on screen. Optional — a
     * renderer without it simply never shows contributed legend actions.
     */
    setLegendActions?(provider: ((indicatorId: string) => LegendActionView[]) | null): void;

    /**
     * Supply the HOST-CONTRIBUTED actions of each drawing (the shells wire the plugin
     * registry through this — see `registerDrawingAction`). The provider is called with the
     * drawing's id each time its selection toolbar or settings dialog opens, so `when()`
     * gates and late registrations resolve then; an open toolbar keeps the buttons it
     * opened with. Optional — a renderer without it never shows contributed drawing actions.
     */
    setDrawingActions?(provider: ((drawingId: string) => DrawingActionView[]) | null): void;

    /**
     * Supply the HOST-CONTRIBUTED callout bubbles of each legend row (the shells wire
     * the plugin registry through this — see `registerLegendCallout`). Same contract as
     * {@link setLegendActions}: the provider is called per row, lazily; calling this
     * again replaces the provider AND re-projects the rows already on screen. Optional —
     * a renderer without it simply never shows contributed callouts.
     */
    setLegendCallouts?(provider: ((indicatorId: string) => LegendCalloutView[]) | null): void;

    /**
     * Replace the indicator legend's fold toggle with a HOST action (or restore it with
     * null): the chip stays — a list glyph plus the indicator count — but pressing it
     * runs the action instead of unfolding the rows, which stay hidden while the
     * override is in force. Multi-chart shells route it to their indicator overview
     * (e.g. an object-tree panel), where per-indicator controls live instead. Optional —
     * a renderer without a foldable legend omits it.
     */
    setLegendOverviewAction?(action: (() => void) | null): void;

    /**
     * Open the settings dialog of one mounted indicator — the programmatic twin of the
     * legend row's gear button, for host chrome that reaches indicators outside the
     * legend (an object tree's action menu). Silent no-op for an unknown id. Optional —
     * a renderer without per-indicator settings UI omits it.
     */
    openIndicatorSettings?(indicatorId: string): void;

    /**
     * Let the HOST open an indicator's settings itself (the shells wire the plugin registry
     * through this — see `registerIndicatorSettings`). The opener is asked wherever this
     * renderer would open its settings dialog (the legend gear, a double-click on the row,
     * {@link openIndicatorSettings}); `true` means it showed a surface of its own, and the
     * built-in dialog stays closed. Pass `null` to detach. Optional — a renderer without it
     * always opens its own dialog.
     */
    setIndicatorSettingsOpener?(opener: ((indicatorId: string) => boolean) | null): void;

    /**
     * Hand the settings dialog the chart's saved indicator settings (`chart.indicatorPresets`):
     * with them, its footer offers a Templates menu (saved templates, Save as template…, Set as
     * default, Reset settings) in place of the plain reset button. The chart calls this once.
     * Optional — a renderer without it keeps its reset button.
     */
    setIndicatorPresets?(presets: IndicatorPresetsUi | null): void;

    /**
     * Hide (`false`) or show (`true`) a mounted indicator's visuals while keeping its legend row
     * (marked hidden). Optional — a renderer that can't suppress an indicator omits it (and the
     * core's hide still works for resource suspension; only the in-chart legend eye is unavailable).
     * On show the core re-mounts the indicator, so this need only drop the visuals + flag the row.
     */
    setIndicatorVisible?(handle: IndicatorRenderHandle, visible: boolean): void;

    /** Override the numbers beside a mounted indicator's legend title. Null restores the
     *  chart-wide preference. Applying this must not emit a user edit. */
    setLegendValuesVisible?(handle: IndicatorRenderHandle, visible: boolean | null): void;

    /**
     * The renderer tells core when the base price style it DRAWS changes — from ANY source
     * (the `priceStyle` feature, the in-chart settings dialog, an applied config template,
     * symbol facts that rule the chosen style out: see {@link setSymbolFacts}).
     * Display state stays renderer-owned; the core listens because some styles carry a
     * DATA requirement (a plugin style may need its data engine running). Optional —
     * a renderer without runtime style switching omits it.
     */
    onPriceStyleChange?(cb: (style: PriceStyle) => void): Unsubscribe;

    /**
     * The renderer tells core that the base price style is ABOUT to change, `from` → `to`
     * — the same sources as {@link onPriceStyleChange} (one runtime write path), called
     * synchronously before the renderer touches its scene, so the chart still paints
     * `from` while the callback runs. Never called for the constructed style or for a
     * write of the style already shown. Callbacks must not change the style themselves.
     * Optional — a renderer without runtime style switching omits it.
     */
    onPriceStyleWillChange?(cb: (from: PriceStyle, to: PriceStyle) => void): Unsubscribe;

    /** The renderer tells core when the user edits an input in-chart. */
    onInputChange(cb: (e: InputChangeEvent) => void): Unsubscribe;
    /** The renderer tells core when the user removes an indicator in-chart (the legend ✕). */
    onRemoveIndicator(cb: (id: string) => void): Unsubscribe;
    /** The renderer tells core when the user toggles an indicator's visibility in-chart (the legend eye). */
    onToggleIndicatorVisible?(cb: (id: string, visible: boolean) => void): Unsubscribe;
    /** A legend row's values toggle changed, or a chart-wide change reset every override (null). */
    onLegendValuesChange?(cb: (change: { id: string; visible: boolean } | null) => void): Unsubscribe;
    onCrosshairMove(cb: (e: CrosshairEvent) => void): Unsubscribe;
    onClick(cb: (e: ClickEvent) => void): Unsubscribe;
    /** Touch long-press on a price or time axis strip. Optional — a renderer without
     *  touch axis gestures omits it; host chrome (timezone / price-scale sheets) keys off it. */
    onAxisLongPress?(cb: (e: AxisLongPressEvent) => void): Unsubscribe;

    /**
     * Display an EXTERNAL crosshair at a data-space position — a ghost marker driven by
     * another chart (multi-chart crosshair sync), not by this chart's own pointer.
     * `time` is epoch-ms (`null` clears); `price` optionally adds the horizontal line
     * when the caller knows the scales are comparable (same-symbol groups). The ghost
     * must NEVER re-emit `onCrosshairMove` — that one-way rule is what makes the sync
     * loop-free. OPTIONAL — detect by presence (`RendererControl.supportsExternalCrosshair`);
     * a renderer without the seam simply never shows foreign crosshairs.
     */
    setExternalCrosshair?(time: Millis | null, price?: number | null): void;

    /**
     * A pre-formatted readout of the bar under the crosshair — or of the latest bar when the
     * cursor is off the plot, so the snapshot is always useful. Pull it on crosshair movement
     * to drive a host data-window panel. Optional: a renderer that tracks no hovered bar omits
     * it (`RendererControl.dataWindowReadout()` then returns null).
     */
    getDataWindowReadout?(): DataWindowReadout;

    getVisibleRange(): VisibleRange | null;
    /**
     * Frame `range` across the plot width. With `opts.rightMargin`, the renderer also
     * leaves its configured right margin (whitespace past `range.to`, in bars) inside the
     * frame — how a named preset frames the newest bars, so a preset (and "Reset chart
     * view") never drops that margin. A renderer without a right margin ignores the option.
     */
    setVisibleRange(range: VisibleRange, opts?: VisibleRangeOptions): void;
    /**
     * Pan by a fraction of the visible width at constant zoom (positive ⇒ toward the
     * latest bars), behaving exactly like a pointer drag: same pan limits (including the
     * bounded whitespace past the newest bar), eased if the renderer animates pans.
     * OPTIONAL — without it the core falls back to an instant `setVisibleRange` shift.
     */
    panBy?(fraction: number): void;
    onViewportChange(cb: (range: VisibleRange) => void): Unsubscribe;

    /**
     * Export the current chart as a PNG data URL (optional — a renderer that can't
     * rasterize its surface omits it). DOM overlays may not be included.
     */
    screenshot?(): string | null;
    /**
     * Raster of the current chart onto a canvas (optional). Same pixels as
     * {@link screenshot}, for hosts that composite several charts into one image.
     */
    screenshotCanvas?(): HTMLCanvasElement | null;

    /**
     * Snapshot the renderer's full cosmetic configuration as a serializable,
     * versioned document — for persistence (templates, saved user settings).
     * Optional: a renderer without a rich config omits it. The returned value is
     * plain JSON; its concrete shape is renderer-defined.
     */
    getConfig?(): unknown;
    /**
     * Apply a (possibly partial) config document produced by `getConfig()`.
     * Implementations validate untrusted input and ignore unknown/malformed fields,
     * repainting with no indicator re-run.
     */
    applyConfig?(config: unknown): void;
    /**
     * The renderer's cosmetic config changed, for example via {@link applyConfig}
     * or a price-axis control. Host chrome and persistence can follow in-chart edits.
     * Re-pull {@link getConfig} / `readFeature` for the new values. Optional — paired
     * with `applyConfig`.
     */
    onConfigChanged?(cb: () => void): Unsubscribe;

    /**
     * The renderer reports a user request to switch the APP THEME, made from its own
     * in-chart UI (the settings dialog's Canvas → Theme row): a built-in theme's name or
     * a registered theme's id. The core owns the canonical theme: it resolves the id,
     * calls {@link setTheme}, and emits `theme:changed` so host chrome follows.
     * Optional — a renderer without an in-chart theme control omits it.
     */
    onThemeSelect?(cb: (theme: ThemeId) => void): Unsubscribe;

    /**
     * Move keyboard focus onto the chart's interactive surface (the element its keyboard
     * shortcuts key off). Optional — a host UI calls it after its own controls steal focus
     * (e.g. a shared workspace toolbar click) so chart/drawing keys keep working.
     */
    focus?(): void;

    /**
     * Close any in-chart dialogs the renderer owns (the indicator settings dialog, the
     * chart-settings gear dialog). Optional — used by a host to keep its own dialogs mutually
     * exclusive with the renderer's. A no-op when nothing is open.
     */
    closeDialogs?(): void;
    /**
     * Open (or toggle) the renderer's own settings dialog, when it has one. `section` names
     * the tab to land on (matched against the dialog's section titles, unknown ones ignored);
     * with a section an already-open dialog switches tab rather than closing.
     */
    openSettingsDialog?(section?: string): void;
    /** A chart type's SDK settings changed (dialog edit / applyConfig) — the core forwards
     *  them to the type's data engine. */
    onChartTypeSettingsChange?(cb: (typeId: string, values: Record<string, unknown>) => void): Unsubscribe;
    /** Host-app settings tabs (callback rows) shown by the renderer's settings dialog.
     *  `id` names a section for the visibility policy (defaults to the title's slug). */
    setSettingsSections?(sections: ReadonlyArray<{ title: MessageLike; rows: readonly unknown[]; id?: string }>): void;
    /** Settings-dialog visibility policy: `hidden` lists setting ids to hide (a tab, a
     *  group, or a row — subtree semantics). Presentation-only: hidden values keep
     *  being stored and applied. Optional — a renderer without a settings dialog omits it. */
    setSettingsVisibility?(policy: { hidden?: readonly string[] }): void;
    /** Every addressable setting id of this chart (built-ins, chart-type sections,
     *  host sections) — the discovery surface for the visibility policy. */
    listSettingsIds?(): string[];

    /**
     * The host shell's chrome size class. `'mobile'` asks the renderer's own chrome
     * (dialogs, toolbars, buttons) for its touch-first presentation — fullscreen
     * dialogs, no hover-gated affordances; `'desktop'` (the default) keeps the
     * pointer-first one. Optional — a renderer without adaptive chrome omits it.
     */
    setLayoutMode?(mode: 'mobile' | 'desktop'): void;

    /**
     * Drive the renderer's time-of-day displays (the countdown-to-bar-close chip) from the
     * HOST's second pulse instead of the renderer's own, so they read the same second as
     * the host's clock chrome. `null` restores the renderer's own pulse. Optional — a
     * renderer without time-of-day chrome omits it.
     */
    setWallClock?(clock: WallClock | null): void;

    /**
     * Interactive user-drawings surface. Present iff `capabilities.userDrawings`.
     * The core `DrawingController` drives it (commands down) and listens for
     * intents (up); a renderer without drawing tools simply omits it.
     */
    readonly userDrawingsPort?: IDrawingsRendererPort;
}
