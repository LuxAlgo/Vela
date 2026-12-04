// The CHART-TYPE registry — the public extension seam for price styles beyond the built-in
// five (candles, bars, line, area, baseline). A chart type may contribute:
//   - a BAR TRANSFORM: a 1:1 time-preserving view over the raw bar stream (Heikin Ashi);
//   - a DATA ENGINE: a per-chart engine that supplies the style's secondary per-bar data
//     to the renderer's native-layer channels (started/suspended as the style is
//     entered/left — the seam an order-flow style plugs into);
//   - an extended-ticker MODIFIER: `"SYM;id"` requests the transformed series from the
//     data plane (`ticker.<id>()` in scripts).
// Registration is global and idempotent-by-id (last registration wins) — plugins register
// once at import time, before or after charts are constructed.
import type { OHLCV } from '../core/model/ohlcv';
import type { BarTransform } from '../core/price-styles/BarTransform';
import type { DataControl } from '../core/DataControl';
import type { SymbolFacts } from '../core/ports/MarketDataFeed';
import { msg, withValues } from '../core/i18n/message';
import type { MessageLike } from '../core/i18n/types';

/** The environment a chart hands to a style's data engine when the style activates. */
export interface SeriesDataEngineHost {
    /** The chart's symbol (as configured, provider prefix stripped by the data layer). */
    symbol: string;
    /** The chart's timeframe (canonical string, e.g. `'60'`). */
    timeframe: string;
    /** Whether the chart runs live (streaming forming bar) or static history. False during
     *  a bar replay — entering and leaving replay REBUILDS the engine, so this never
     *  changes within one host's lifetime. */
    live: boolean;
    /** The chart's trading session (`'regular'` | `'extended'` | `'all'`); undefined = regular /
     *  no session model. A session switch reloads the market and REBUILDS the engine,
     *  so this never changes within one host's lifetime. */
    session?: string;
    /** The chart's CURRENT view bars (post-transform) — read fresh, never cache. */
    bars: () => readonly OHLCV[];
    /** The chart's data control surface (`chart.data`) — providers, capabilities, resolution. */
    data: DataControl;
    /** Push the style's per-bar layer data to the renderer (the `<id>` native channel). */
    pushData: (data: unknown) => void;
    /** Push the ranges still loading (the `<id>-pending` channel — skeleton/reveal UIs). */
    pushPending: (ranges: ReadonlyArray<readonly [number, number]>) => void;
}

/**
 * A per-chart data engine behind a chart type: created on first entry into the style,
 * suspended/resumed as the user switches styles, replaced by a fresh engine when the
 * market or the replay state changes, stopped when the chart is destroyed.
 * All methods are fire-and-forget from the chart's point of view — the engine owns its
 * own scheduling and pushes results through the host channels. The host forwards pushes
 * only from the chart's current, unsuspended engine: work still in flight when the
 * engine is suspended or stopped never reaches the scene.
 */
export interface SeriesDataEngine {
    start(host: SeriesDataEngineHost): void;
    /** The style was left, or a market switch began — stop fetching/pushing, keep state
     *  for a cheap resume. Host pushes are dropped from here until `resume()`. */
    suspend(): void;
    /** The style was re-entered — re-push what the layer shows (nothing pushed while
     *  suspended reached it). */
    resume(): void;
    /** The chart is going away, or the engine is being replaced — release everything.
     *  Its host drops every push from here on. */
    stop(): void;
    /** The visible range changed (pan/zoom) while the style is active. */
    onViewport?(range: { from: number; to: number }): void;
    /** The chart's bars changed while the style is active — a live tick, a new bar (a
     *  replayed one included), or older history prepended. Re-read `host.bars()`; an
     *  engine that streams its own live data may ignore ticks while `host.live`. */
    onBars?(): void;
    /** New settings values from the chart-settings dialog (the type's SDK section).
     *  Also delivered once just BEFORE `start()` whenever stored values exist (a
     *  persisted config, a market switch recreating the engine) — an engine must
     *  accept a pre-start call as pure configuration, so it never fetches on
     *  schema defaults the user has edited away. */
    onSettings?(values: Record<string, unknown>): void;
}

/** One registered chart type. */
export interface ChartTypeDefinition {
    /** The price-style id (`'heikinashi'`; a plugin might register `'footprint'`, `'renko'`…). */
    id: string;
    /** Human-readable label for style pickers. Defaults to the id. A message (`msg()`)
     *  reads in the chart's language. */
    label?: MessageLike;
    /** Raw `<svg>` markup for style pickers (surfaced as icon id `style-<id>`). */
    icon?: string;
    /** Optional SETTINGS SECTION rendered inside the chart-settings dialog — declarative
     *  rows (never DOM). Values persist in the renderer config under `chartTypes.<id>`
     *  and are pushed to the type's `<id>-settings` native-data channel on change. */
    settings?: ChartTypeSettingsSection;
    /** View-bar transform applied at the chart's outbound bar seam (1:1, time-preserving). */
    barTransform?: BarTransform;
    /**
     * Whether the type participates in extended tickers (`"SYM;id"` — scripts request the
     * transformed series via `ticker.*`). Defaults to `true` when `barTransform` is set:
     * a transform-based type is exactly what the data plane can re-derive server-side.
     */
    tickerModifier?: boolean;
    /** Factory for the style's per-chart data engine (created lazily on first activation). */
    dataEngine?: () => SeriesDataEngine;
    /**
     * What the renderer paints for the PRICE SERIES while this style is active.
     * `'candles'` (default) keeps the base candle painting under the type's layers;
     * `'none'` suppresses it — for types whose renderer layer fully REPLACES the
     * price representation (an order-flow grid, bricks, …). Axes, grid, volume,
     * indicators and drawings are unaffected.
     */
    basePainting?: 'candles' | 'none';
    /**
     * Whether the style can draw a symbol, from the facts its data source states about it
     * (`SymbolFacts`: `ohlc: false` for one value per bar, `volume: false` for no volume).
     * Return `false` and the style menus grey the type out for that symbol, and a chart set
     * to it shows a close-based style (a line) instead, without changing the chosen style:
     * the type comes back on the next symbol it supports. Only called once the facts are
     * known; while they are not, every type applies. Absent ⇒ the type applies to every
     * symbol. Keep it pure and cheap: the chart calls it on every symbol change and menu build.
     */
    supports?(facts: Readonly<SymbolFacts>): boolean;
}

/**
 * A declarative visibility condition on another row's CURRENT value (stored value,
 * or that row's `defval` while unset). Pure data — the dialog evaluates it live as
 * the user edits, so dependent rows appear/disappear without a rebuild.
 * `anyOf` wins over `equals` when both are given.
 */
export interface SettingsRowCondition {
    key: string;
    equals?: boolean | string | number;
    anyOf?: readonly (boolean | string | number)[];
}

/** A row's visibility gate: one condition, or several AND-ed together. */
export type SettingsRowWhen = SettingsRowCondition | readonly SettingsRowCondition[];

/**
 * An inline color swatch on a toggle row — the color(s) the toggle governs, edited
 * right on the toggle's row (dimmed while the toggle is off) instead of a
 * conditionally revealed row below. Each swatch stores under its own bag key.
 */
export interface SettingsRowSwatch {
    key: string;
    /** Names the color for the swatch's tooltip (`'Highlight color'`). */
    label: MessageLike;
    defval: string;
    /**
     * Optional visibility gate, evaluated live against the values bag exactly like a
     * row's own `when` — lets one toggle row swap its swatch set as another value
     * changes (a mode's two colors while it is on, its one alternative while off).
     * A gated swatch is EXEMPT from the toggle-off dim: its gate already says when
     * it matters, and it may exist specifically for the off state.
     */
    when?: SettingsRowWhen;
}

/**
 * An inline LINE-WIDTH dropdown on a toggle row — sits beside the row's color
 * swatches (dimmed with them while the toggle is off) and stores a px number under
 * its own bag key. The control offers the classic drawing-bar weights (1–5 px),
 * each option previewed as a line at that weight.
 */
export interface SettingsRowWidth {
    key: string;
    /** Names the control for its tooltip (`'Line width'`). */
    label: MessageLike;
    defval: number;
}

/**
 * An inline NUMBER input on a toggle row — sits AHEAD of the row's color swatches
 * (dimmed with them while the toggle is off) and stores a number under its own bag
 * key. For the one value the toggle governs (a percent, a count) — the declarative
 * alternative to a separate `number` row gated on the toggle.
 */
export interface SettingsRowInlineNumber {
    key: string;
    /** Names the input for its tooltip (`'Value area (%)'`). */
    label: MessageLike;
    defval: number;
    min?: number;
    max?: number;
    step?: number;
}

/**
 * A select option: a bare string (value = label) or a `[value, label]` pair when the
 * stored id differs from the human-readable text (`['bidAskProfile', 'Bid × Ask Profile']`).
 */
export type SettingsSelectOption = string | readonly [value: string, label: MessageLike];

/**
 * One INLINE CONTROL on a composite `row` — the composable unit every value row is
 * made of. Each keyed control stores under its own bag key; `label` names it for the
 * control's tooltip. A control may carry its own `when` gate (same shape as a row's),
 * evaluated live against the values bag: a gated control appears/disappears as other
 * values change, and is EXEMPT from the row's toggle-off dim — its gate already says
 * when it matters, and it may exist specifically for the off state.
 *
 * - `number` — a compact number input. With `placeholder`, an input at the default
 *   value renders EMPTY showing it, and clearing the input stores the default back —
 *   the placeholder names the "unset" state (`'Off'` for a 0-disables bound).
 * - `color` — a color swatch opening the shared color picker.
 * - `width` — a line-width dropdown (the classic drawing-bar 1–5 px weights, each
 *   option previewed as a line at that weight), storing a px number.
 * - `select` — a dropdown over {@link SettingsSelectOption}s.
 * - `hint` — display-only dimmed text between controls (the `–` of a min–max pair,
 *   a unit); stores nothing.
 */
export type SettingsInlineControl =
    | { kind: 'number'; key: string; label: MessageLike; defval: number; min?: number; max?: number; step?: number; placeholder?: MessageLike; when?: SettingsRowWhen }
    | { kind: 'color'; key: string; label: MessageLike; defval: string; when?: SettingsRowWhen }
    | { kind: 'width'; key: string; label: MessageLike; defval: number; when?: SettingsRowWhen }
    | { kind: 'select'; key: string; label: MessageLike; options: readonly SettingsSelectOption[]; defval: string; when?: SettingsRowWhen }
    | { kind: 'hint'; text: MessageLike };

/**
 * One declarative settings row. To add a NEW inline control kind, see
 * docs/architecture/settings-rows.md.
 *
 * `heading` titles a GROUP of rows: the heading plus everything after it up to the next
 * heading. In a flat `rows` section headings render as inline group titles; inside
 * `instances`/`subsections` (or a `layout: 'grouped'` section) they become entries of
 * the pane's group TOC (see {@link ChartTypeSettingsSection}).
 *
 * `header` is an in-pane subgroup title: same visual as a flat heading, but inside a
 * structured pane it stays in the rows column (does NOT become a TOC entry). Use it to
 * cluster rows inside a TOC group (e.g. Colors / Values under Display).
 *
 * `row` is the COMPOSITE form every value row reduces to: a label, an optional leading
 * `toggle` (a checkbox storing a boolean under `toggle.key`; while off, the row's
 * controls dim and ignore input), and an ordered list of {@link SettingsInlineControl}s
 * in the control column. Any mix of control kinds in any order — no per-combination
 * SDK surface.
 *
 * The remaining kinds are SUGAR over `row` (see {@link normalizeSettingsRow}):
 * - `toggle` — a checkbox row; optional inline `number`, color `colors`, and `width`
 *   attachments render in that order.
 * - `number` / `color` / `select` — one control on its own row.
 * - `range` — a min–max pair (two number inputs under `minKey`/`maxKey`, both seeded
 *   from the shared `defval`, with `placeholder` naming the unset state).
 *
 * Any row may carry `when` — it is shown only while the condition holds.
 */
export type SettingsRowDescriptor =
    | { kind: 'heading'; label: MessageLike; when?: SettingsRowWhen }
    | { kind: 'header'; label: MessageLike; when?: SettingsRowWhen }
    | { kind: 'row'; label: MessageLike; toggle?: { key: string; defval: boolean }; controls: readonly SettingsInlineControl[]; when?: SettingsRowWhen }
    | { kind: 'toggle'; key: string; label: MessageLike; defval: boolean; number?: SettingsRowInlineNumber; colors?: readonly SettingsRowSwatch[]; width?: SettingsRowWidth; when?: SettingsRowWhen }
    | { kind: 'number'; key: string; label: MessageLike; defval: number; min?: number; max?: number; step?: number; when?: SettingsRowWhen }
    | { kind: 'color'; key: string; label: MessageLike; defval: string; when?: SettingsRowWhen }
    | { kind: 'select'; key: string; label: MessageLike; options: readonly SettingsSelectOption[]; defval: string; when?: SettingsRowWhen }
    | { kind: 'range'; label: MessageLike; minKey: string; maxKey: string; defval: number; min?: number; max?: number; step?: number; placeholder?: MessageLike; when?: SettingsRowWhen };

/** A value-carrying row (everything except the key-less `heading`/`header` titles). */
export type SettingsValueRow = Exclude<SettingsRowDescriptor, { kind: 'heading' | 'header' }>;

/** The canonical row shape every {@link SettingsValueRow} reduces to (the `row` kind's fields). */
export interface NormalizedSettingsRow {
    label: MessageLike;
    toggle?: { key: string; defval: boolean };
    controls: readonly SettingsInlineControl[];
    when?: SettingsRowWhen;
}

/** The tooltips of a range's two inputs; `{label}` is the row's own label. */
const RANGE_MIN = msg('chart.settings.rangeMin', '{label} — min');
const RANGE_MAX = msg('chart.settings.rangeMax', '{label} — max');

/**
 * Reduce a value row to the canonical composite shape — the ONE contract view layers
 * render and the persistence layer enumerates. The sugar kinds map exactly onto their
 * historical rendering: `toggle` attachments in number → colors → width order, `range`
 * as two number controls around a `–` hint (placeholder semantics preserved).
 */
export function normalizeSettingsRow(r: SettingsValueRow): NormalizedSettingsRow {
    switch (r.kind) {
        case 'row':
            return { label: r.label, toggle: r.toggle, controls: r.controls, when: r.when };
        case 'toggle': {
            const controls: SettingsInlineControl[] = [];
            if (r.number) controls.push({ kind: 'number', ...r.number });
            for (const c of r.colors ?? []) controls.push({ kind: 'color', ...c });
            if (r.width) controls.push({ kind: 'width', ...r.width });
            return { label: r.label, toggle: { key: r.key, defval: r.defval }, controls, when: r.when };
        }
        case 'number':
            return { label: r.label, controls: [{ kind: 'number', key: r.key, label: r.label, defval: r.defval, min: r.min, max: r.max, step: r.step }], when: r.when };
        case 'color':
            return { label: r.label, controls: [{ kind: 'color', key: r.key, label: r.label, defval: r.defval }], when: r.when };
        case 'select':
            return { label: r.label, controls: [{ kind: 'select', key: r.key, label: r.label, options: r.options, defval: r.defval }], when: r.when };
        case 'range':
            return {
                label: r.label,
                controls: [
                    { kind: 'number', key: r.minKey, label: withValues(RANGE_MIN, { label: r.label }), defval: r.defval, min: r.min, max: r.max, step: r.step, placeholder: r.placeholder },
                    { kind: 'hint', text: '–' },
                    { kind: 'number', key: r.maxKey, label: withValues(RANGE_MAX, { label: r.label }), defval: r.defval, min: r.min, max: r.max, step: r.step, placeholder: r.placeholder },
                ],
                when: r.when,
            };
    }
}

/** One value a settings row stores: its bag key, runtime type, and registry default. */
export interface SettingsRowValueKey {
    key: string;
    type: 'boolean' | 'number' | 'string';
    defval: boolean | number | string;
}

/**
 * EVERY key a row stores (toggle key + each keyed inline control), with its expected
 * type and default — the single enumeration the dialog seeds from and the factory
 * reset restores, so no key can fall through a kind-specific walk.
 */
export function settingsRowValueKeys(r: SettingsRowDescriptor): SettingsRowValueKey[] {
    if (r.kind === 'heading' || r.kind === 'header') return [];
    const n = normalizeSettingsRow(r);
    const keys: SettingsRowValueKey[] = [];
    if (n.toggle) keys.push({ key: n.toggle.key, type: 'boolean', defval: n.toggle.defval });
    for (const c of n.controls) {
        if (c.kind === 'hint') continue;
        if (c.kind === 'color' || c.kind === 'select') keys.push({ key: c.key, type: 'string', defval: c.defval });
        else keys.push({ key: c.key, type: 'number', defval: c.defval });
    }
    return keys;
}

/** Whether a row's `when` gate passes against the current values bag. */
export function settingsRowVisible(when: SettingsRowWhen | undefined, bag: Record<string, unknown>): boolean {
    if (!when) return true;
    const conds: readonly SettingsRowCondition[] = Array.isArray(when) ? when : [when as SettingsRowCondition];
    return conds.every((c) => (c.anyOf ? c.anyOf.some((x) => x === bag[c.key]) : bag[c.key] === c.equals));
}

/**
 * One tab of a section's INSTANCE STRIP — a repeated block of settings (e.g. one of
 * several overlays a style can paint). The dialog shows a tab per PRESENT instance,
 * a dashed `+` that turns on the next absent one, and an `×` on the active removable
 * tab that turns it off. Presence is the boolean at `enableKey` (stored in the same
 * per-type bag as every other value); an instance without `enableKey` is always
 * present and not removable — the base instance.
 */
export interface ChartTypeSettingsInstance {
    label: MessageLike;
    /** Boolean bag key controlling presence; omitted = always present, not removable. */
    enableKey?: string;
    rows: readonly SettingsRowDescriptor[];
}

/** An indented sub-entry under the section's rail tab, with its own pane of rows. */
export interface ChartTypeSettingsSubsection {
    title: MessageLike;
    rows: readonly SettingsRowDescriptor[];
    /**
     * Boolean bag key that masters this pane. While it is false, every row EXCEPT the
     * one whose `key` matches stays visible but grayed out (not hidden) — so users can
     * still browse and preview settings with the feature off. The matching toggle is
     * typically the first row of the Display group.
     */
    enableKey?: string;
}

/**
 * A chart type's settings tab. Two forms:
 *
 * - **Flat**: `rows` only — rendered as one scrollable pane, `heading` rows as inline
 *   group titles (the historical form). `layout: 'grouped'` upgrades the same rows to
 *   the GROUP TOC presentation (below) without declaring an instance strip.
 * - **Structured**: `instances` (and optionally `subsections`) — the pane opens with an
 *   instance TAB STRIP, and each instance's rows are organized by a GROUP TOC on the
 *   left of the pane (right of the dialog's tab rail) built from its `heading` rows
 *   (rows before the first heading always show above the groups; selecting a TOC entry
 *   shows only that group's rows). `subsections` add indented rail entries under the
 *   section's tab, each a pane with the same TOC treatment. A TOC entry hides itself
 *   while every row of its group is hidden by `when` gates.
 *
 * All values — every instance and subsection included — live in the ONE per-type bag
 * (`config.chartTypes[<id>]`), so consumers keep receiving a single flat object.
 */
export interface ChartTypeSettingsSection {
    /** Section heading in the settings dialog. */
    title: MessageLike;
    /** Flat form. Ignored when `instances` is declared. */
    rows?: readonly SettingsRowDescriptor[];
    /** How `rows` are presented: `'flat'` (default) renders headings as inline group
     *  titles; `'grouped'` promotes them to a group TOC beside the rows (the structured
     *  pane's presentation, without an instance strip). Ignored with `instances`. */
    layout?: 'flat' | 'grouped';
    /** Structured form: the pane's instance tab strip. */
    instances?: readonly ChartTypeSettingsInstance[];
    /** Indented sub-entries under this section's rail tab. */
    subsections?: readonly ChartTypeSettingsSubsection[];
    /** `'active'` (default): shown only while this chart type is the active price style;
     *  `'always'`: shown whenever the type is registered. */
    visibility?: 'always' | 'active';
    /** Rail position: `'end'` (default, after the built-in tabs) or `'after-symbol'`
     *  (directly under the Symbol tab). Subsections follow their parent. */
    placement?: 'after-symbol' | 'end';
}

const registry = new Map<string, ChartTypeDefinition>();

/** Register (or replace) a chart type. */
export function registerChartType(def: ChartTypeDefinition): void {
    registry.set(def.id, def);
}

/** Remove a registered chart type (built-ins can be re-registered via their register fn). */
export function unregisterChartType(id: string): void {
    registry.delete(id);
}

/** The definition behind a price-style id, or undefined for built-ins/unknown ids. */
export function chartType(id: unknown): ChartTypeDefinition | undefined {
    return typeof id === 'string' ? registry.get(id) : undefined;
}

/** Every registered chart type (registration order). */
export function chartTypes(): ChartTypeDefinition[] {
    return [...registry.values()];
}

/** Ids that act as extended-ticker modifiers (`"SYM;id"`). */
export function tickerModifierIds(): string[] {
    return [...registry.values()].filter((d) => d.tickerModifier ?? d.barTransform != null).map((d) => d.id);
}
