// Widget CONTRIBUTIONS — the descriptor-based customization seam. Plugins (and host
// apps) contribute ACTIONS as data (never DOM): the widget projects them into its own
// chrome — topbar buttons, context-menu items — so any future view layer (React) can
// project the same descriptors. Register at import time, before widgets are constructed.
import type { Vela } from '../Vela';
import type { DrawingActionView, LegendActionView, LegendCalloutView } from '../core/ports/IChartRenderer';
import type { SerializedDrawing, ToolbarDefinition, ToolGroupAction } from '../core/drawings';
import type { ScriptingEngine } from '../core/ports/ScriptingEngine';
import type { SymbolDescriptor } from '../core/ports/DataProvider';
import type { InputValue } from '../core/model/inputs';
import type { IndicatorHandle } from '../core/IndicatorHandle';
import type { MessageLike, Translator } from '../core/i18n/types';
import { textOf } from '../core/i18n/text';
import { TOPBAR_BUILTIN_IDS } from './topbar-composition';

/** The runtime surface an action's `when`/`run` receives. */
export interface WidgetContext {
    /** The CURRENT inner chart. Read it through this getter rather than capturing it:
     *  a shell may replace its chart instance, and a captured one would be destroyed.
     *  (Symbol and timeframe switches are applied IN PLACE — the instance survives them.) */
    chart: Vela;
    /** LIVE getters, like `chart` — they resolve the ACTIVE cell's market at every
     *  read, so an attachment that holds its mount context keeps reading the truth
     *  after a symbol/timeframe switch. Read them at the point of use; never copy
     *  them into long-lived state. */
    symbol: string;
    timeframe: string;
    priceStyle: string;
    setSymbol(symbol: string): void;
    setTimeframe(tf: string): void;
    setPriceStyle(style: string): void;
    openSymbolSearch(query?: string): void;
    /** Open/close a docked side panel by id (built-in or contributed) — a bare call flips
     *  it. The dock stays exclusive: opening one closes whichever was showing. Unknown ids
     *  are ignored. The seam a plugin uses to open ITS OWN panel programmatically. */
    togglePanel(id: string, open?: boolean): void;
    /** Dock `el` as a full-width strip in the shell's layout, between the chart area and
     *  the bottom bar (or under the bottom bar, see {@link DockStripOptions}) — the charts
     *  shrink to make room. Strips stack in docking order. Returns the undock (removes
     *  `el`; a no-op once it has left the strip area), which also carries `cover(on)` (see
     *  {@link DockedStrip}). The caller owns `el`, its content and styling. */
    dockStrip(el: HTMLElement, opts?: DockStripOptions): DockedStrip;
    /** Dock `el` at the shell's outer right edge, full height — beside the chart column and
     *  any `placement: 'column'` panel, outside both (a rail of toggles). Edge elements
     *  stack left to right in docking order and keep their own width. Returns the undock. */
    dockEdge(el: HTMLElement, side: 'right'): () => void;
    /** The widget's root element — pass it as `host` when mounting kit components
     *  (Dialog/Menu/Tooltip) from an action; without an explicit host they portal to
     *  the body, OUTSIDE the theme variables. A multi-chart shell hands its own root. */
    host: HTMLElement;
    /** The shell's translator: `i18n.t(msg(...))` for text an action or panel renders,
     *  `i18n.format` for its numbers and dates, `i18n.direction` for its layout. It follows
     *  `setLocale`; listen to the shell's `locale:changed` to re-render. */
    i18n: Translator;
    /** The widget's feedback pill (bottom-center, auto-hides). */
    toast(message: string, kind?: 'info' | 'success' | 'error'): void;
    /** Add a SCRIPT indicator to the active chart THROUGH THE SHELL — unlike the raw
     *  `chart.addIndicator`, the addition enters the unified undo/redo timeline, the
     *  topbar indicator count, and the shell's bookkeeping. The entry's source rides the
     *  recorded action, so redo re-adds it even after the original handle died. The
     *  shell does NOT persist these across reloads (they are not manifest entries) —
     *  a plugin that wants them back owns that via {@link registerStatePersistence}. */
    addIndicator(entry: ExternalIndicatorEntry): void;
    /** Add a native (core-computed) indicator to the active chart through the shell —
     *  recorded in the undo/redo timeline, unlike the raw `chart.addNativeIndicator`. */
    addNativeIndicator(type: string, options?: { inputs?: Record<string, InputValue>; presetDefault?: boolean }): void;
    /** Tell the shell some PERSISTABLE third-party state changed (a debounced
     *  `state:changed` + storage write follows). Only needed for state with no shell
     *  event of its own — indicator adds/removals already trigger the save cycle. */
    stateChanged(): void;
    /** The shell's built-in topbar items, shown or hidden at runtime — for a plugin that
     *  hosts one of those controls elsewhere (its own alerts surface, a rail of panel
     *  toggles). See {@link TopbarItems}. */
    topbar: TopbarItems;
    /** The shell's side-panel dock as data: which panels it holds (built-ins included),
     *  which one is open, and a change event. See {@link PanelDockView}. */
    panels: PanelDockView;
    /** The shell's right-edge toolbar (the `sidebar` option): badges on its entries, its
     *  entries hidden or shown at runtime, and a redraw after a sidebar action's `active` or
     *  `when` changed. See {@link SidebarControl}. */
    sidebar: SidebarControl;
    /** The shell's full screen: whether it is on, entering and leaving it, and a change
     *  event — for a plugin that docked something around the charts and steps aside with
     *  the shell's bars. See {@link FullscreenControl}. */
    fullscreen: FullscreenControl;
    /** Where the right-click that opened a context menu landed. Set on the context handed
     *  to `context:*` actions (`when` and `run`); absent everywhere else. */
    pointer?: ContextMenuPointer;
}

/**
 * The shell's full screen ({@link WidgetContext.fullscreen}): the charts alone, the shell's
 * bars hidden and its open side panel closed. The shell hides only what is its own. What a
 * plugin docked around the charts (a strip, an edge element) stays until the plugin that
 * owns it steps aside, which this is for.
 */
export interface FullscreenControl {
    /** Whether the shell is in full screen right now. */
    isOn(): boolean;
    /** Enter (`true`) or leave (`false`). Entering is ignored on the mobile layout. */
    set(on: boolean): void;
    /** Called after the shell enters or leaves full screen, by any path: its key, its topbar
     *  button, Esc, code. Returns the unsubscribe. */
    onDidChange(cb: (on: boolean) => void): () => void;
}

/**
 * The shell's right-edge toolbar ({@link WidgetContext.sidebar}). Its entries are the
 * side-panel toggles and the actions registered with `target: 'sidebar'`. Every method is
 * a no-op while the shell shows no sidebar (the option is off, or the layout is mobile).
 */
export interface SidebarControl {
    /** Whether the shell was built with a sidebar. */
    readonly enabled: boolean;
    /** A small count or mark on an entry (a panel id or a sidebar action id). `null`, `0`
     *  and `''` clear it; numbers above 99 show as `99+`. */
    setBadge(id: string, badge: string | number | null): void;
    /** Redraw the entries: re-read each sidebar action's `active` and `when`. */
    refresh(): void;
    /** Whether an entry (a panel id or a sidebar action id) shows right now: placed by the
     *  host's composition, available, and not hidden at runtime. */
    isVisible(id: string): boolean;
    /** Hide an entry (`false`) or give it back (`true`), as `ctx.topbar.setVisible` does for
     *  the topbar. It never adds an entry the composition left out, and it is not saved with
     *  the layout: a plugin applies it again when it mounts. */
    setVisible(id: string, visible: boolean): void;
}

/** A built-in topbar item a plugin can hide at runtime — every built-in id but the `'actions'` flow slot. */
export type TopbarItemId = Exclude<(typeof TOPBAR_BUILTIN_IDS)[number], 'actions'>;

/**
 * Runtime visibility of the shell's built-in topbar items ({@link WidgetContext.topbar}).
 * It narrows the host's `topbar` composition and follows the same rule: hiding an item
 * removes its other entry points with it — its row in the mobile three-dots menu, its
 * bottom-bar stop, its keyboard chord. It never adds an item the composition left out,
 * and it is not saved with the layout: a plugin applies it again when it mounts.
 */
export interface TopbarItems {
    /** Whether the item shows right now: in the composition, and not hidden at runtime. */
    isVisible(id: TopbarItemId): boolean;
    /** Hide the item (`false`) or give it back (`true`). Unknown ids are ignored. */
    setVisible(id: TopbarItemId, visible: boolean): void;
    /** The bar's element. Reach it here rather than through `ctx.host`: a host can mount the
     *  bar elsewhere on its page. */
    element(): HTMLElement;
}

/** One panel the dock holds, as {@link PanelDockView.list} reports it. */
export interface DockedPanelInfo {
    id: string;
    /** The panel's title in the shell's language. */
    title: string;
    icon: string;
    /** The shell's own panel (object tree, data window) rather than a contributed one. */
    builtIn: boolean;
}

/** The side-panel dock as data ({@link WidgetContext.panels}); `ctx.togglePanel` acts on it. */
export interface PanelDockView {
    /** Every docked panel, built-ins included, in dock order. */
    list(): ReadonlyArray<DockedPanelInfo>;
    /** The open panel's id, or null when the column is closed. */
    openId(): string | null;
    /** Whether the panel covers the shell's charts right now (see `maximizable`). */
    isMaximized(id: string): boolean;
    /** Called after a panel opens, closes, maximizes or restores, and after panels are
     *  added or removed. Returns the unsubscribe. */
    onDidChange(cb: () => void): () => void;
}
/** Where {@link WidgetContext.dockStrip} places a strip. */
export interface DockStripOptions {
    /** `'above-bottombar'` (default): between the charts and the bottom bar.
     *  `'below-bottombar'`: under the bottom bar, at the foot of the chart column. */
    position?: 'above-bottombar' | 'below-bottombar';
}

/**
 * A docked strip: call it to undock. `cover(true)` lays the strip over the whole chart
 * column — the topbar, the charts, the strips and the bottom bar — but not over a
 * `placement: 'column'` panel, an edge element ({@link WidgetContext.dockEdge}) or the
 * mobile layout's bottom bar; `cover(false)` puts it back in its place in the column.
 */
export type DockedStrip = (() => void) & { cover(on: boolean): void };

/**
 * What the chart's crosshair reported when a context menu opened ({@link WidgetContext.pointer}),
 * on the chart that received the right-click — in a workspace, the cell under the pointer.
 * Captured once at open: moving through the menu before picking a row does not change it.
 * The axis menus get what the crosshair reports over the axis: off the plot, `price` and
 * `paneKind` are null, while `time` still names the bar column under the pointer (on the
 * time axis, the bar above the click; null past the last bar).
 */
export interface ContextMenuPointer {
    /** The value under the pointer on the pane it landed on: a price on the price pane, an
     *  indicator value on a study pane (see `paneKind`). Null off the plot. */
    price: number | null;
    /** Open time of the bar under the pointer; null off the bars. */
    time: number | null;
    /** The kind of pane the pointer is on; null off the plot. */
    paneKind: 'price' | 'study' | null;
    /** The id of the pane the pointer is on, as `chart.panes.list()` reports it; null off the plot. */
    paneId: string | null;
}

/** What {@link WidgetContext.addIndicator} takes: a named script, ready to run. */
export interface ExternalIndicatorEntry {
    name: string;
    /** The script source (the recorded undo/redo action re-adds from it). */
    script: string;
    /** The indicator's id on the chart (see `AddIndicatorOptions.id`) — what a persistence
     *  handler stores and hands back on restore so the indicator comes back under the id
     *  its document knows. Omitted: the chart mints one. Either way undo/redo re-add the
     *  indicator under the id it first ran with. An id already live on the cell's chart
     *  is rejected (a warning; nothing is added). */
    id?: string;
    /** Engine language (default: the chart's default engine). */
    language?: string;
    /** Input-value overrides applied at add time (what a persistence handler restores). */
    inputs?: Record<string, InputValue>;
    /** Declaration-prop overrides applied at add time. */
    props?: Record<string, InputValue>;
    /** Restore hidden: the indicator is suspended right after the add (legend row
     *  stays, marked hidden) — a persistence handler carrying a hidden flag applies
     *  it here so the engine never spends anything on a tucked-away indicator. */
    hidden?: boolean;
    /** The user is adding a NEW copy: start from their saved default for this script
     *  (`chart.indicatorPresets`), under any explicit `inputs`/`props`. Leave it out when
     *  restoring one a document describes. */
    presetDefault?: boolean;
}

/** Where an action is projected. `'drawings'` is the menu of a drawing toolbar group (see
 *  {@link WidgetActionDescriptor.group}). */
export type WidgetActionTarget = 'topbar' | 'sidebar' | 'drawings' | 'context:body' | 'context:price-axis' | 'context:time-axis';

export interface WidgetActionDescriptor {
    /** Stable id — re-registering an id replaces it. */
    id: string;
    target: WidgetActionTarget;
    /** Always required, even icon-only: it is the button's aria-label and tooltip, the
     *  mobile drawer row's text, and the context-menu item's label. A message
     *  (`msg(id, 'English')`) follows the shell's language; a plain string shows as is. */
    label: MessageLike;
    /** Icon id from the `vela/ui` icon registry (register yours with `registerIcon`). The
     *  axis context menus carry no icons, so a row added there shows without it. */
    icon?: string;
    /** Topbar only: render the DESKTOP button icon-only, like the built-in tools — the
     *  `label` moves to the aria-label and a kit tooltip instead of button text (mobile
     *  surfaces keep their text). The right cluster gets the native 32px tool look; the
     *  left cluster keeps the primary chrome, minus the text. Requires `icon` — without
     *  one the flag is ignored (with a console warning) and the label renders. The piece
     *  that makes a `'screenshot'` slot override pixel-faithful to the native button. */
    iconOnly?: boolean;
    /** Sort key (ascending; default 0; ties keep registration order). On the topbar it orders
     *  the contributed group, and on the sidebar the `'actions'` flow slot. In a context menu (`context:*`) contributed rows sort TOGETHER
     *  with the menu's built-in rows, which sit at the ranks of `CONTEXT_MENU_BUILTIN_ORDER`:
     *  the built-in actions below 0 and the settings row at 1000. So an action without
     *  `order` lands after the built-in actions and before the settings row, `order: -100`
     *  leads the menu, and on a tie the built-in row comes first. */
    order?: number;
    /** Topbar only: which cluster the button joins. `'right'` (default) is the
     *  right-hand tools cluster; `'left'` puts it with the PRIMARY chrome buttons —
     *  right after the style/layout dropdowns, styled like them (the spot and look of
     *  the built-in Indicators button, for actions that replace it). */
    align?: 'left' | 'right';
    /** Topbar only: where the action goes on the MOBILE layout (the topbar is hidden
     *  there). `'bar'` is an icon stop on the bottom bar; `'menu'` is a row in the
     *  three-dots menu — a left (primary) action right after Layout, a right one at the
     *  end. Default: `'bar'` for `align: 'left'`, `'menu'` otherwise. */
    mobile?: 'bar' | 'menu';
    /** Drawings only, and required there: the id of the toolbar group whose menu lists the
     *  action, after the group's tools — a built-in group's id (`'text'`, `'measurements'`…)
     *  or a group of yours (`registerDrawingGroup`). The mobile drawings drawer lists it at
     *  the end of the same group. An action that names no group on the bar shows nowhere:
     *  register the group with `showEmpty` to have the menu before its first tool. */
    group?: string;
    /** Runtime gate — omitted ⇒ always shown. */
    when?: (ctx: WidgetContext) => boolean;
    /** Sidebar only: the pressed look of a toggle that is on (a panel of the plugin's own,
     *  a mode). Read whenever the sidebar redraws — call `ctx.sidebar.refresh()` after the
     *  state behind it changed. */
    active?: (ctx: WidgetContext) => boolean;
    run: (ctx: WidgetContext) => void;
}

/** Where a topbar action lands on the mobile layout (see {@link WidgetActionDescriptor.mobile}). */
export function mobilePlacement(action: Pick<WidgetActionDescriptor, 'align' | 'mobile'>): 'bar' | 'menu' {
    return action.mobile ?? (action.align === 'left' ? 'bar' : 'menu');
}

/**
 * A widget ATTACHMENT — a contributed unit of per-widget behavior/UI beyond a single
 * button: overlays, gesture handlers, custom key handling. `mount` runs once per
 * widget (at construction, or on `refreshActions()` for late registrations) with the
 * widget's {@link WidgetContext}; the returned disposer runs at widget destroy.
 * Everything the attachment touches must come from `ctx` (never module globals).
 */
export interface WidgetAttachment {
    /** Stable id — re-registering an id replaces it (mounted widgets keep the old one until destroy). */
    id: string;
    mount(ctx: WidgetContext): () => void;
}

/**
 * A contributed side panel's runtime handle — what `mount` hands back. Every member is
 * optional: a panel that only paints its body once needs none of them.
 */
export interface SidePanelHandle {
    /** (Re)bind to a chart instance: on mount, after every widget rebuild, and — in a
     *  workspace — whenever the active cell changes. */
    onChart?(chart: Vela): void;
    /** The panel just became visible. Panels that render lazily do it here. */
    onOpen?(): void;
    /** Released when the panel is dropped (widget destroy, or a re-registration). */
    destroy?(): void;
}

/**
 * The header surface a contributed panel may use: a SLOT between the title and the close
 * button for compact controls (a document name, action icons), and the title text itself.
 * Everything else in the header (the close button, the row) stays the shell's.
 */
export interface SidePanelHeader {
    /** Lay out inline controls here; the close button stays pinned right of it. */
    slot: HTMLElement;
    /** Replace the header title (an empty string hides it). The topbar toggle keeps the
     *  DECLARED `title` as its tooltip. */
    setTitle(title: MessageLike): void;
    /** Whether the panel covers every chart right now (see `maximizable`). */
    readonly maximized: boolean;
    /** Maximize the panel over the shell's charts, or restore it — what its header button
     *  does. A no-op unless the descriptor is `maximizable`. Closing restores it too. */
    setMaximized(maximized: boolean): void;
    /** Close the panel — what the header's close button does. A panel declared
     *  `header: 'none'` wires its own close control to this. */
    close(): void;
}

/**
 * A contributed SIDE PANEL — a docked column in the shell's panel dock, alongside the object
 * tree and the data window, with a toggle button in the topbar's panel group.
 *
 * The shell owns the chrome (header, close button, dock exclusivity, the button and its pressed
 * state) and hands `mount` the panel's BODY element to fill — plus a {@link SidePanelHeader}
 * for panels that dock controls in their header; the contribution never reaches into
 * the shell's DOM. Register at import time, before widgets are constructed (`refreshActions()`
 * picks up later registrations on an already-built widget).
 */
export interface SidePanelDescriptor {
    /** Stable id — re-registering an id replaces it. Also the key its width persists under. */
    id: string;
    /** Header title, and the tooltip of its topbar button. A message follows the shell's language. */
    title: MessageLike;
    /** Icon id from the `vela/ui` icon registry (register yours with `registerIcon`). */
    icon: string;
    /** Sort key among the panel buttons (ascending; default 100 — after the built-ins). */
    order?: number;
    /** Declared width in px (default 280). */
    width?: number;
    /** Let the user drag the panel's inner edge (default false — a fixed column). */
    resizable?: boolean;
    minWidth?: number;
    maxWidth?: number;
    /** Float over the chart's right edge instead of docking beside it: the chart keeps its
     *  width and layout, and the panel covers its right-hand part (default false — a docked
     *  column that shrinks the chart). For panels wide enough that a column would crush
     *  the plot. The dock stays exclusive either way. */
    overlay?: boolean;
    /** A header button that maximizes the panel over every chart of the shell, and restores
     *  it (default false). For panels that are sometimes the main work surface, like an
     *  editor; the contribution can drive it too ({@link SidePanelHeader.setMaximized}). */
    maximizable?: boolean;
    /** `'none'` drops the shell's header row (title, header buttons, close) so the panel
     *  draws its own in its body, wiring its close control to {@link SidePanelHeader.close}
     *  (default `'default'`). On the mobile layout the header's close is the panel's only
     *  way out, so a headless panel must provide one. */
    header?: 'default' | 'none';
    /** `'chart'` (default): a column in the chart row, beside the charts only. `'column'`: a
     *  full-height column at the shell's right, beside the topbar, the charts, the strips and
     *  the bottom bar, which all narrow to make room. On the mobile layout both kinds cover
     *  the chart area alike; maximized, a `'column'` panel covers the chart column too. */
    placement?: 'chart' | 'column';
    mount(ctx: WidgetContext, body: HTMLElement, header: SidePanelHeader): SidePanelHandle | void;
}

/** One panel toggle, as the shell's chrome consumes it (data, never DOM). */
export interface SidePanelButton {
    id: string;
    title: string;
    icon: string;
}

const registry = new Map<string, WidgetActionDescriptor>();
const attachments = new Map<string, WidgetAttachment>();
const panels = new Map<string, SidePanelDescriptor>();

/** Register (or replace) a widget attachment. Returns an unregister disposer. */
export function registerWidgetAttachment(att: WidgetAttachment): () => void {
    attachments.set(att.id, att);
    return () => {
        if (attachments.get(att.id) === att) attachments.delete(att.id);
    };
}

export function unregisterWidgetAttachment(id: string): void {
    attachments.delete(id);
}

/** Every registered attachment (registration order). */
export function widgetAttachments(): WidgetAttachment[] {
    return [...attachments.values()];
}

/** Sort key of a panel that declares none — after the shell's own panels. */
export const DEFAULT_PANEL_ORDER = 100;

/** Register (or replace) a side panel. Returns an unregister disposer. */
export function registerSidePanel(desc: SidePanelDescriptor): () => void {
    panels.set(desc.id, desc);
    return () => {
        if (panels.get(desc.id) === desc) panels.delete(desc.id);
    };
}

export function unregisterSidePanel(id: string): void {
    panels.delete(id);
}

/** Every registered side panel, `order`-sorted (registration order breaks ties). */
export function sidePanels(): SidePanelDescriptor[] {
    return [...panels.values()].sort((a, b) => (a.order ?? DEFAULT_PANEL_ORDER) - (b.order ?? DEFAULT_PANEL_ORDER));
}

/** The built-in topbar slots a contributed action may TAKE OVER by registering under
 *  their id — the "simple button" slots. The composites (symbol, timeframes, style,
 *  layout, undo-redo, alerts, panels) are stateful controls the shell pushes state
 *  into; a plain `{label, icon, run}` descriptor cannot stand in for them. */
export const OVERRIDABLE_TOPBAR_IDS = ['indicators', 'screenshot', 'compare'] as const;

const overridableSet = new Set<string>(OVERRIDABLE_TOPBAR_IDS);
const builtinTopbarSet = new Set<string>(TOPBAR_BUILTIN_IDS);

/**
 * The action OVERRIDING a built-in topbar slot, if one is registered — an action whose
 * `id` IS the built-in id. An override takes the slot's WHOLE surface: the desktop
 * button (at the slot's position), the mobile counterpart, and the keyboard chord all
 * route to `run`, and the native machinery behind the slot (the built-in indicator
 * picker) is not constructed. Shells resolve this at construction — register at import
 * time, like every contribution.
 */
export function topbarActionOverride(id: string): WidgetActionDescriptor | undefined {
    if (!overridableSet.has(id)) return undefined;
    return registry.get(id);
}

/** Register (or replace) a widget action. Widgets read the registry live.
 *  Registering under a RESERVED built-in topbar id (`'indicators'`, `'screenshot'`)
 *  OVERRIDES that slot — see {@link topbarActionOverride}. Built-in ids that are
 *  stateful composites cannot be overridden and the registration is refused. */
export function registerWidgetAction(desc: WidgetActionDescriptor): () => void {
    if (builtinTopbarSet.has(desc.id) && !overridableSet.has(desc.id)) {
        console.warn(`[vela] widget action "${desc.id}": this built-in topbar slot is a stateful control and cannot be overridden — ignored. Overridable slots: ${OVERRIDABLE_TOPBAR_IDS.join(', ')}.`);
        return () => undefined;
    }
    registry.set(desc.id, desc);
    return () => {
        if (registry.get(desc.id) === desc) registry.delete(desc.id);
    };
}

export function unregisterWidgetAction(id: string): void {
    registry.delete(id);
}

/** Actions for one target, `order`-sorted, `when`-filtered when a context is given. */
export function widgetActions(target: WidgetActionTarget, ctx?: WidgetContext): WidgetActionDescriptor[] {
    const list = [...registry.values()].filter((d) => d.target === target);
    list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    return ctx ? list.filter((d) => !d.when || d.when(ctx)) : list;
}

/**
 * `def` with the `'drawings'` actions added to the groups they name — what a shell hands
 * its drawing toolbar and its drawings drawer. `when` is read now, against `context()`;
 * `run` gets a fresh context per click (the widget context rule).
 */
export function toolbarWithActions(def: ToolbarDefinition, i18n: Translator | null | undefined, context: () => WidgetContext): ToolbarDefinition {
    const byGroup = new Map<string, ToolGroupAction[]>();
    for (const action of widgetActions('drawings', context())) {
        if (!action.group) continue;
        const view: ToolGroupAction = { id: action.id, label: textOf(i18n, action.label), run: () => action.run(context()) };
        if (action.icon) view.icon = action.icon;
        if (!byGroup.has(action.group)) byGroup.set(action.group, []);
        byGroup.get(action.group)!.push(view);
    }
    if (byGroup.size === 0) return def;
    return { groups: def.groups.map((g) => (byGroup.has(g.id) ? { ...g, actions: byGroup.get(g.id)! } : g)) };
}

// ── Legend actions ─────────────────────────────────────────────────────────────────

/** What a legend action sees about the indicator whose row it sits on. */
export interface LegendIndicatorInfo {
    id: string;
    title: string;
    /** The script source the indicator runs NOW (read at click time, so an in-place code
     *  update shows through); undefined for a NATIVE (core-computed) indicator. The usual
     *  `when` gate for source-centric actions. */
    source?: string;
    /** The language id of the engine running the script (`IndicatorHandle.language`);
     *  undefined for a NATIVE indicator. The `when` gate for actions that only make sense
     *  for one language, such as opening the row in that language's editor. */
    language?: string;
    /** The type id of a NATIVE indicator (`IndicatorHandle.nativeType`); undefined for a
     *  script. The `when` gate for contributions that belong to one native indicator. */
    nativeType?: string;
}

/**
 * A contributed LEGEND-ROW action: an icon button on every indicator's legend row,
 * revealed with the built-in controls (hover/selection), between them and the ✕.
 * `when` gates per indicator (e.g. `(ind) => ind.source !== undefined` for actions
 * that need the script). `run` receives the shell's {@link WidgetContext} and the row's
 * {@link LegendIndicatorInfo}.
 */
export interface LegendActionDescriptor {
    /** Stable id — re-registering an id replaces it. */
    id: string;
    /** Icon id from the `vela/ui` icon registry (register yours with `registerIcon`). */
    icon: string;
    /** Hover text. A message follows the chart's language. */
    tooltip: MessageLike;
    /** Sort key within the contributed group (ascending; default 0). */
    order?: number;
    /** Per-indicator gate — omitted ⇒ shown on every row. */
    when?: (indicator: LegendIndicatorInfo) => boolean;
    run(ctx: WidgetContext, indicator: LegendIndicatorInfo): void;
}

const legendRegistry = new Map<string, LegendActionDescriptor>();

/** Register (or replace) a legend action. Returns an unregister disposer. */
export function registerLegendAction(desc: LegendActionDescriptor): () => void {
    legendRegistry.set(desc.id, desc);
    return () => {
        if (legendRegistry.get(desc.id) === desc) legendRegistry.delete(desc.id);
    };
}

export function unregisterLegendAction(id: string): void {
    legendRegistry.delete(id);
}

/** Every registered legend action, `order`-sorted (registration order breaks ties). */
export function legendActions(): LegendActionDescriptor[] {
    return [...legendRegistry.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/** The {@link LegendIndicatorInfo} of one indicator — natives carry neither `source` nor
 *  `language`, scripts no `nativeType`. */
function legendInfoOf(h: IndicatorHandle): LegendIndicatorInfo {
    return {
        id: h.id,
        title: h.title,
        ...(h.source !== undefined ? { source: h.source } : {}),
        ...(h.language !== undefined ? { language: h.language } : {}),
        ...(h.nativeType !== undefined ? { nativeType: h.nativeType } : {}),
    };
}

/**
 * The provider a shell hands to `chart.renderer.setLegendActions` — resolves the row's
 * indicator on THAT chart, gates each descriptor, and binds `run` to a fresh context per
 * click (never a cached one; the widget context rule). Both shells wire exactly this.
 */
export function legendActionsProviderFor(chart: Vela, context: () => WidgetContext): (indicatorId: string) => LegendActionView[] {
    return (indicatorId) => {
        const find = (): IndicatorHandle | undefined => chart.indicators().find((h) => h.id === indicatorId);
        const handle = find();
        if (!handle) return [];
        const info = legendInfoOf(handle);
        // `run` reads the indicator AGAIN at click time: rows are built once, and an
        // in-place code update since then must not hand the action the old source.
        return legendActions()
            .filter((d) => !d.when || d.when(info))
            .map((d) => ({ id: d.id, icon: d.icon, tooltip: textOf(chart.i18n, d.tooltip), run: () => d.run(context(), legendInfoOf(find() ?? handle)) }));
    };
}

// ── Indicator settings ─────────────────────────────────────────────────────────────

/**
 * A contributed SETTINGS SURFACE for some indicators: what opens in place of the built-in
 * settings dialog wherever the chrome opens an indicator's settings (the legend row's gear,
 * a double-click on the row, an object tree's settings entry). `when` picks the indicators
 * it stands for; `open` receives the shell's {@link WidgetContext} and the indicator, and
 * shows the surface. The indicator's inputs stay what they are: the surface reads and
 * writes them through the chart (`ctx.chart.indicators()`, `setInputs`).
 */
export interface IndicatorSettingsDescriptor {
    /** Stable id — re-registering an id replaces it. */
    id: string;
    /** Which one answers when several stand for an indicator: the lowest (default 0;
     *  registration order breaks ties). */
    order?: number;
    /** Per-indicator gate — omitted ⇒ every indicator. */
    when?: (indicator: LegendIndicatorInfo) => boolean;
    open(ctx: WidgetContext, indicator: LegendIndicatorInfo): void;
}

const indicatorSettingsRegistry = new Map<string, IndicatorSettingsDescriptor>();

/** Register (or replace) an indicator settings surface. Returns an unregister disposer. */
export function registerIndicatorSettings(desc: IndicatorSettingsDescriptor): () => void {
    indicatorSettingsRegistry.set(desc.id, desc);
    return () => {
        if (indicatorSettingsRegistry.get(desc.id) === desc) indicatorSettingsRegistry.delete(desc.id);
    };
}

export function unregisterIndicatorSettings(id: string): void {
    indicatorSettingsRegistry.delete(id);
}

/** Every registered settings surface, `order`-sorted (registration order breaks ties). */
export function indicatorSettings(): IndicatorSettingsDescriptor[] {
    return [...indicatorSettingsRegistry.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/**
 * The opener a shell hands to `chart.renderer.setIndicatorSettingsOpener` — resolves the
 * indicator on THAT chart and opens the first contributed surface that stands for it, with
 * a fresh context (the widget context rule). It answers whether one did: `false` leaves
 * the built-in dialog to open. Read at call time, so a late registration needs no re-wiring.
 */
export function indicatorSettingsOpenerFor(chart: Vela, context: () => WidgetContext): (indicatorId: string) => boolean {
    return (indicatorId) => {
        const handle = chart.indicators().find((h) => h.id === indicatorId);
        if (!handle) return false;
        const info = legendInfoOf(handle);
        const surface = indicatorSettings().find((d) => !d.when || d.when(info));
        if (!surface) return false;
        surface.open(context(), info);
        return true;
    };
}

// ── Legend callouts ────────────────────────────────────────────────────────────────

/** One block of a legend callout's deployed panel, descriptor-side: plain text, or a
 *  button whose `run` receives the shell's {@link WidgetContext} and the row's
 *  indicator — the same signature as a legend action's `run`. */
export type LegendCalloutItem =
    | { type: 'text'; text: MessageLike }
    | {
          type: 'button';
          label: MessageLike;
          /** Emphasized (selection-colored) button — the panel's main action. */
          primary?: boolean;
          /** Close the panel after `run` (default true). */
          close?: boolean;
          run(ctx: WidgetContext, indicator: LegendIndicatorInfo): void;
      };

/** The panel a clickable callout deploys: an optional heading over ordered blocks. */
export interface LegendCalloutContent {
    title?: MessageLike;
    items: LegendCalloutItem[];
}

/** A callout's resolved presentation for one row — what {@link LegendCalloutDescriptor.callout} returns. */
export interface LegendCalloutSpec {
    /** Icon id from the `vela/ui` icon registry (register yours with `registerIcon`). */
    icon: string;
    /** Bubble fill — any CSS color (`color-mix` token washes match the built-in badges). */
    background: string;
    /** Icon ink (default: the legend row's text color). */
    color?: string;
    /** Hover text; also the bubble's accessible name. A message follows the chart's language. */
    tooltip: MessageLike;
    /** Deployed panel — presence makes the bubble clickable. */
    content?: LegendCalloutContent;
}

/**
 * A contributed LEGEND CALLOUT: a small tinted bubble with a centered icon, visible
 * right of the indicator's legend title while the row is idle (hidden while its
 * hover/selection controls are out). When the spec carries `content`, clicking the
 * bubble deploys that panel — below it, flipping above near the bottom screen edge.
 *
 * Unlike a legend action's static icon, a callout's whole presentation is resolved
 * per row through `callout` — return `null` to show none (the per-indicator gate),
 * or a spec whose icon/tint/panel follow your own state (a market-status bubble
 * changes dress as sessions roll). Late state changes re-project through the shells'
 * `refreshActions()`, like every contribution.
 */
export interface LegendCalloutDescriptor {
    /** Stable id — re-registering an id replaces it. */
    id: string;
    /** Sort key within the contributed group (ascending; default 0). */
    order?: number;
    /** Resolve the row's bubble — `null`/`undefined` shows none. */
    callout(indicator: LegendIndicatorInfo): LegendCalloutSpec | null | undefined;
}

const calloutRegistry = new Map<string, LegendCalloutDescriptor>();

/** Register (or replace) a legend callout. Returns an unregister disposer. */
export function registerLegendCallout(desc: LegendCalloutDescriptor): () => void {
    calloutRegistry.set(desc.id, desc);
    return () => {
        if (calloutRegistry.get(desc.id) === desc) calloutRegistry.delete(desc.id);
    };
}

export function unregisterLegendCallout(id: string): void {
    calloutRegistry.delete(id);
}

/** Every registered legend callout, `order`-sorted (registration order breaks ties). */
export function legendCallouts(): LegendCalloutDescriptor[] {
    return [...calloutRegistry.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/**
 * The provider a shell hands to `chart.renderer.setLegendCallouts` — resolves the row's
 * indicator on THAT chart, lets each descriptor dress (or skip) the row, and binds every
 * panel button to a fresh context per click (never a cached one; the widget context
 * rule). Both shells wire exactly this, beside {@link legendActionsProviderFor}.
 */
export function legendCalloutsProviderFor(chart: Vela, context: () => WidgetContext): (indicatorId: string) => LegendCalloutView[] {
    return (indicatorId) => {
        const handle = chart.indicators().find((h) => h.id === indicatorId);
        if (!handle) return [];
        const info = legendInfoOf(handle);
        const views: LegendCalloutView[] = [];
        const t = (m: MessageLike): string => textOf(chart.i18n, m);
        for (const d of legendCallouts()) {
            const spec = d.callout(info);
            if (!spec) continue;
            views.push({
                id: d.id,
                icon: spec.icon,
                background: spec.background,
                ...(spec.color !== undefined ? { color: spec.color } : {}),
                tooltip: t(spec.tooltip),
                ...(spec.content !== undefined
                    ? {
                          content: {
                              ...(spec.content.title !== undefined ? { title: t(spec.content.title) } : {}),
                              items: spec.content.items.map((item) =>
                                  item.type === 'text'
                                      ? { type: 'text' as const, text: t(item.text) }
                                      : {
                                            type: 'button' as const,
                                            label: t(item.label),
                                            ...(item.primary !== undefined ? { primary: item.primary } : {}),
                                            ...(item.close !== undefined ? { close: item.close } : {}),
                                            run: () => item.run(context(), info),
                                        },
                              ),
                          },
                      }
                    : {}),
            });
        }
        return views;
    };
}

// ── Drawing actions ────────────────────────────────────────────────────────────────

/** Where a contributed drawing action shows: the selection toolbar that floats by a
 *  selected drawing, the drawing's settings dialog, and the drawing's menus (`'menu'`: the
 *  toolbar's overflow menu, and the chart's right-click menu over the drawing). */
export type DrawingActionSurface = 'toolbar' | 'settings' | 'menu';

/**
 * A contributed DRAWING action: an icon button on the toolbar that floats by a selected
 * drawing, placed before its settings wheel, and a labelled button at the start of the
 * drawing's settings dialog footer. With the `'menu'` surface it is a row at the end of the
 * toolbar's overflow menu and at the top of the chart's right-click menu over the drawing.
 * It acts on one drawing, so a multi-selection's toolbar leaves it out. `when` gates per
 * drawing (its type, its anchors); `run` receives the shell's {@link WidgetContext} and the
 * drawing as it is at click time.
 */
export interface DrawingActionDescriptor {
    /** Stable id — re-registering an id replaces it. */
    id: string;
    /** Icon id from the `vela/ui` icon registry (register yours with `registerIcon`). */
    icon: string;
    /** The toolbar button's tooltip and accessible name, and the text of the settings dialog
     *  button and of the menu rows. A message (`msg(id, 'English')`) follows the chart's
     *  language. */
    label: MessageLike;
    /** Sort key within the contributed group (ascending; default 0; ties keep registration order). */
    order?: number;
    /** Where the action shows (default: the toolbar and the settings dialog). */
    surfaces?: readonly DrawingActionSurface[];
    /** Per-drawing gate — omitted ⇒ shown on every drawing. */
    when?: (drawing: SerializedDrawing) => boolean;
    run(ctx: WidgetContext, drawing: SerializedDrawing): void;
}

const drawingActionRegistry = new Map<string, DrawingActionDescriptor>();

/** Register (or replace) a drawing action. Returns an unregister disposer. */
export function registerDrawingAction(desc: DrawingActionDescriptor): () => void {
    drawingActionRegistry.set(desc.id, desc);
    return () => {
        if (drawingActionRegistry.get(desc.id) === desc) drawingActionRegistry.delete(desc.id);
    };
}

export function unregisterDrawingAction(id: string): void {
    drawingActionRegistry.delete(id);
}

/** Every registered drawing action, `order`-sorted (registration order breaks ties). */
export function drawingActions(): DrawingActionDescriptor[] {
    return [...drawingActionRegistry.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/**
 * The provider a shell hands to `chart.renderer.setDrawingActions` — resolves the drawing
 * on THAT chart, gates each descriptor, and binds `run` to a fresh context per click (never
 * a cached one; the widget context rule). Both shells wire exactly this.
 */
export function drawingActionsProviderFor(chart: Vela, context: () => WidgetContext): (drawingId: string) => DrawingActionView[] {
    return (drawingId) => {
        if (!chart.drawings.supported) return [];
        const find = (): SerializedDrawing | undefined => chart.drawings.all().find((d) => d.id === drawingId);
        const drawing = find();
        if (!drawing) return [];
        return drawingActions()
            .filter((d) => !d.when || d.when(drawing))
            .map((d) => {
                const on = d.surfaces ?? ['toolbar', 'settings'];
                return {
                    id: d.id,
                    icon: d.icon,
                    label: textOf(chart.i18n, d.label),
                    toolbar: on.includes('toolbar'),
                    settings: on.includes('settings'),
                    menu: on.includes('menu'),
                    // Read the drawing AGAIN at click time: the toolbar outlives drags and edits.
                    run: () => d.run(context(), find() ?? drawing),
                };
            });
    };
}

// ── State persistence (the `ext` seam) ─────────────────────────────────────────────

/**
 * The surface a `scope: 'cell'` persistence handler works against — bound to ONE cell
 * (never the active one by proxy), because serialize/restore run per cell, including
 * cells that are not active. `addIndicator`/`addNativeIndicator` target THIS cell and
 * are ALWAYS muted — unlike their {@link WidgetContext} namesakes they never enter the
 * undo timeline, even from an async `restore` continuation (fetch, then add): applying
 * a document is state application, not a user edit.
 */
export interface CellStateContext {
    /** The cell's durable identity (`'c1'`, a declared name). */
    cellId: string;
    /** The cell's LIVE chart. */
    chart: Vela;
    /** Add a script indicator to THIS cell through the shell (see {@link WidgetContext.addIndicator}). */
    addIndicator(entry: ExternalIndicatorEntry): void;
    /** Add a native indicator to THIS cell through the shell. */
    addNativeIndicator(type: string, options?: { inputs?: Record<string, InputValue>; presetDefault?: boolean }): void;
}

/**
 * A third-party STATE PERSISTENCE handler — how a plugin puts its own state into the
 * shell's persisted document (the `ext` bag of `WorkspaceState` / per-chart state)
 * instead of running a parallel store. `key` is namespaced (`'vendor.feature'`) and
 * flat — one entry per handler. `serialize` runs on every shell snapshot (`getState`,
 * the persist write) and returns a JSON-serializable payload, or `undefined` for "no
 * entry". `restore` runs when a document carrying the key is applied (boot restore,
 * `applyState`) — AFTER the core state (chart alive, engines registered, indicator
 * ledger converged) and, for cell scope, inside the cell's history-mute, so nothing it
 * does enters undo/redo. The payload is UNTRUSTED (the codec passes `ext` through
 * opaquely): validate it. `restore` is only called for keys present in the document.
 *
 * Register at import time, before shells are constructed — the rule every contribution
 * registry shares. A key with no registered handler still round-trips verbatim, so a
 * session without the plugin never loses its state.
 */
export type StatePersistenceHandler =
    | {
          /** Namespaced entry key (`'velapro.indicators'`) — re-registering a key replaces it. */
          key: string;
          /** Where the entry lives: per chart (`charts[i].ext`) — follows the cell through pool/layout moves. */
          scope: 'cell';
          serialize(ctx: CellStateContext): unknown;
          restore(payload: unknown, ctx: CellStateContext): void;
      }
    | {
          key: string;
          /** Document root (`state.ext`) — one entry per document, whatever the grid. */
          scope: 'global';
          serialize(ctx: WidgetContext): unknown;
          restore(payload: unknown, ctx: WidgetContext): void;
      };

const stateHandlers = new Map<string, StatePersistenceHandler>();

/** Register (or replace) a state-persistence handler. Returns an unregister disposer. */
export function registerStatePersistence(handler: StatePersistenceHandler): () => void {
    stateHandlers.set(handler.key, handler);
    return () => {
        if (stateHandlers.get(handler.key) === handler) stateHandlers.delete(handler.key);
    };
}

export function unregisterStatePersistence(key: string): void {
    stateHandlers.delete(key);
}

/** The registered handlers of one scope (registration order). */
export function statePersistenceHandlers<S extends StatePersistenceHandler['scope']>(scope: S): Array<Extract<StatePersistenceHandler, { scope: S }>> {
    return [...stateHandlers.values()].filter((h): h is Extract<StatePersistenceHandler, { scope: S }> => h.scope === scope);
}

// ── Symbol ranking (the picker's display order) ────────────────────────────────────

/**
 * Reorder the symbol picker's AGGREGATED pool — every source combined, exactly what
 * the search dialog displays. Called when the pool changes (a provider's index lands
 * or refreshes), NOT per keystroke: the picker caches the result. May be async (a
 * server-fetched top list) — the picker shows the current order and refreshes when
 * the promise resolves.
 *
 * The returned list may INJECT descriptors absent from the pool (they must carry
 * their `provider` and be genuinely servable, or selecting them parks the load) and
 * may OMIT entries (hiding them). The picker dedupes by venue+ticker, FIRST
 * occurrence winning — injecting at the head fixes both position and display data.
 *
 * While a ranking is registered, the picker's built-in empty-query pin (the hardcoded
 * majors) stands down: the head of YOUR list is the dialog's opening screen. Under a
 * typed query the relevance tiers still lead — the ranking orders within each tier.
 */
export type SymbolRankingHook = (pool: SymbolDescriptor[]) => SymbolDescriptor[] | Promise<SymbolDescriptor[]>;

let symbolRankingHook: SymbolRankingHook | undefined;

/** Register (or replace — ONE ranking at a time, last wins) the symbol ranking.
 *  Returns an unregister disposer. Register at import time, like every contribution. */
export function registerSymbolRanking(hook: SymbolRankingHook): () => void {
    symbolRankingHook = hook;
    return () => {
        if (symbolRankingHook === hook) symbolRankingHook = undefined;
    };
}

/** The registered ranking, if any — what the shells' symbol picker consults. */
export function symbolRanking(): SymbolRankingHook | undefined {
    return symbolRankingHook;
}

// ── Default scripting engines ──────────────────────────────────────────────────────

/** Makes ONE engine instance for ONE chart — engines hold per-chart sessions (and
 *  possibly a worker), so the shell calls the factory per chart build, never shares. */
export type EngineFactory = () => ScriptingEngine;

const defaultEngines = new Map<string, EngineFactory>();

/**
 * Register (or replace) a DEFAULT scripting engine for a language: every widget and
 * workspace cell built afterwards registers `make()` on its chart automatically — the
 * app-level wiring for hosts that pair Vela with an engine package, same shape as the
 * other contribution registries. A per-instance `engines` option still wins for the
 * same language, and the bare `Vela` chart is untouched: with nothing registered here,
 * nothing changes anywhere (there is still no bundled default engine).
 */
export function registerDefaultEngine(language: string, make: EngineFactory): () => void {
    defaultEngines.set(language, make);
    return () => {
        if (defaultEngines.get(language) === make) defaultEngines.delete(language);
    };
}

export function unregisterDefaultEngine(language: string): void {
    defaultEngines.delete(language);
}

/** The registered defaults merged UNDER `overrides` — per-instance factories win per
 *  language. The shell layers (widget, workspace cell) register exactly this result. */
export function resolveEngines(overrides?: Record<string, EngineFactory>): Record<string, EngineFactory> {
    return { ...Object.fromEntries(defaultEngines), ...overrides };
}
