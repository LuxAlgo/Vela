import { msg, withValues } from '../../../core/i18n/message';
import { sourceText, textOf } from '../../../core/i18n/text';
import type { MessageArgs, MessageLike, Translator } from '../../../core/i18n/types';
import { PRICE_STYLE_UNAVAILABLE, priceStyleMessage } from '../../../chart-types/labels';
import type { VelaTheme, ThemeId } from '../../../core/options';
import { registeredThemes } from '../../../core/theme';
import type { ChartConfig } from '../core/chartConfig';
import {
    chartType,
    chartTypes,
    normalizeSettingsRow,
    settingsRowValueKeys,
    settingsRowVisible,
    type ChartTypeSettingsInstance,
    type ChartTypeSettingsSection,
    type SettingsInlineControl,
    type SettingsRowDescriptor,
    type SettingsRowWhen,
    type SettingsSelectOption,
    type SettingsValueRow,
} from '../../../chart-types/registry';
import { iconAt } from '../../../core/icons';
import { TIMEZONES, tzMenuLabel, normalizeTimezone } from '../../../core/timezones';
import { closeOpenPopovers } from '@luxalgo/vela-ui/popover';
import { closeWidthPopover } from '@luxalgo/vela-ui/glyph-select';
import { Dialog } from '@luxalgo/vela-ui/dialog';
import { overlayScrollbarCss } from '@luxalgo/vela-ui/styles';
import {
    fieldGrid,
    fieldRow,
    fieldSection,
    fieldSeparator,
    buildFieldControl,
} from '@luxalgo/vela-ui/field';
import { priceStyleIds, hasOwnCandlePaint } from '../core/chartConfig';
import { chromeHint } from '../../shared/chrome-tooltip';
import { applyDialogTokens } from '../../shared/theme-tokens';
import {
    filterHiddenHostRows,
    filterHiddenRows,
    hostSectionId,
    markGroupSettingsId,
    MARKS_GROUPS_SETTINGS_ID,
    MARKS_SETTINGS_ID,
    settingsIdHidden,
    settingsIdSlug,
} from './settings-visibility';
import type { MarkGroup } from '../../../core/marks/types';
import { markGroupRows } from '../../../core/marks/visibility';
import { withKitTranslator } from '@luxalgo/vela-ui/kit-text';
import { css } from '@luxalgo/vela-ui/css';
import { disposeWithin } from '@luxalgo/vela-ui/dispose';
import { t } from '@luxalgo/vela-ui/t';


const TEXT = {
    sections: msg('chart.settings.sections', 'Sections'),
    chartSettings: msg('chart.settings.chartSettings', 'Chart settings'),
    resetDefaults: msg('chart.settings.resetDefaults', 'Reset defaults'),
    symbol: msg('chart.settings.symbol', 'Symbol'),
    chartType: msg('chart.settings.chartType', 'Chart type'),
    type: msg('chart.settings.type', 'Type'),
    candles: msg('chart.settings.candles', 'Candles'),
    body: msg('chart.settings.body', 'Body'),
    borders: msg('chart.settings.borders', 'Borders'),
    wick: msg('chart.settings.wick', 'Wick'),
    spacing: msg('chart.settings.spacing', 'Spacing'),
    bars: msg('chart.settings.bars', 'Bars'),
    colorUp: msg('chart.settings.colorUp', 'Up color'),
    colorDown: msg('chart.settings.colorDown', 'Down color'),
    line: msg('chart.settings.line', 'Line'),
    color: msg('chart.settings.color', 'Color'),
    width: msg('chart.settings.width', 'Width'),
    area: msg('chart.settings.area', 'Area'),
    lineColor: msg('chart.settings.lineColor', 'Line color'),
    topFill: msg('chart.settings.topFill', 'Top fill'),
    bottomFill: msg('chart.settings.bottomFill', 'Bottom fill'),
    baseline: msg('chart.settings.baseline', 'Baseline'),
    topLine: msg('chart.settings.topLine', 'Top line'),
    bottomLine: msg('chart.settings.bottomLine', 'Bottom line'),
    fillTopArea: msg('chart.settings.fillTopArea', 'Fill top area'),
    fillBottomArea: msg('chart.settings.fillBottomArea', 'Fill bottom area'),
    baseLevelPct: msg('chart.settings.baseLevelPct', 'Base level %'),
    columns: msg('chart.settings.columns', 'Columns'),
    animation: msg('chart.settings.animation', 'Animation'),
    animateZoom: msg('chart.settings.animateZoom', 'Animate zoom'),
    animateZoomHint: msg('chart.settings.animateZoomHint', 'Glide the chart to each zoom step instead of jumping.'),
    panMomentum: msg('chart.settings.panMomentum', 'Pan momentum'),
    panMomentumHint: msg('chart.settings.panMomentumHint', 'Keep gliding briefly after a drag release, and ease scroll-to-latest and keyboard pans.'),
    animatePriceScale: msg('chart.settings.animatePriceScale', 'Animate price scale'),
    animatePriceScaleHint: msg('chart.settings.animatePriceScaleHint', 'Glide the price scale to its new range while zooming or panning.'),
    animatePriceChanges: msg('chart.settings.animatePriceChanges', 'Animate price changes'),
    animatePriceChangesHint: msg('chart.settings.animatePriceChangesHint', 'Glide the live bar to each new price instead of snapping.'),
    revealOnLoad: msg('chart.settings.revealOnLoad', 'Reveal on load'),
    revealOnLoadHint: msg('chart.settings.revealOnLoadHint', 'Draw the candles in when a chart first loads. Takes effect on the next load.'),
    timeZone: msg('chart.settings.timeZone', 'Time zone'),
    scalesAndLines: msg('chart.settings.scalesAndLines', 'Scales and lines'),
    priceScale: msg('chart.settings.priceScale', 'Price scale'),
    mode: msg('chart.settings.mode', 'Mode'),
    regular: msg('chart.settings.regular', 'Regular'),
    percent: msg('chart.settings.percent', 'Percent'),
    indexedTo100: msg('chart.settings.indexedTo100', 'Indexed to 100'),
    logarithmic: msg('chart.settings.logarithmic', 'Logarithmic'),
    invertScale: msg('chart.settings.invertScale', 'Invert scale'),
    scalePriceOnly: msg('chart.settings.scalePriceOnly', 'Scale price chart only'),
    freePan: msg('chart.settings.freePan', 'Free pan'),
    lastPriceLine: msg('chart.settings.lastPriceLine', 'Last price line'),
    lastPriceLabel: msg('chart.settings.lastPriceLabel', 'Last price label'),
    countdownToBarClose: msg('chart.settings.countdownToBarClose', 'Countdown to bar close'),
    indicatorValueLabels: msg('chart.settings.indicatorValueLabels', 'Indicator value labels'),
    indicatorNameLabels: msg('chart.settings.indicatorNameLabels', 'Indicator name labels'),
    bidAskLabels: msg('chart.settings.bidAskLabels', 'Bid and ask labels'),
    bidAskLines: msg('chart.settings.bidAskLines', 'Bid and ask lines'),
    axisLabels: msg('chart.settings.axisLabels', 'Axis labels'),
    scaleBorderColor: msg('chart.settings.scaleBorderColor', 'Scale border color'),
    crosshair: msg('chart.settings.crosshair', 'Crosshair'),
    style: msg('chart.settings.style', 'Style'),
    solid: msg('chart.settings.solid', 'Solid'),
    dashed: msg('chart.settings.dashed', 'Dashed'),
    dotted: msg('chart.settings.dotted', 'Dotted'),
    canvas: msg('chart.settings.canvas', 'Canvas'),
    backgroundAndText: msg('chart.settings.backgroundAndText', 'Background & text'),
    background: msg('chart.settings.background', 'Background'),
    textColor: msg('chart.settings.textColor', 'Text color'),
    textSize: msg('chart.settings.textSize', 'Text size'),
    paneSeparatorColor: msg('chart.settings.paneSeparatorColor', 'Panel separator color'),
    grid: msg('chart.settings.grid', 'Grid'),
    vertical: msg('chart.settings.vertical', 'Vertical'),
    horizontal: msg('chart.settings.horizontal', 'Horizontal'),
    margins: msg('chart.settings.margins', 'Margins'),
    top: msg('chart.settings.top', 'Top'),
    bottom: msg('chart.settings.bottom', 'Bottom'),
    right: msg('chart.settings.right', 'Right'),
    theme: msg('chart.settings.theme', 'Theme'),
    events: msg('chart.settings.events', 'Events'),
    visibleEvents: msg('chart.settings.visibleEvents', 'Visible events'),
};

/** Built-in styles drawn with another style's settings: Heikin Ashi is candle-drawn, and
 *  the line with markers and the step line are the line drawn two other ways. */
const SHARED_STYLE_GROUP: ReadonlyMap<string, string> = new Map([
    ['heikinashi', 'candles'],
    ['linemarkers', 'line'],
    ['stepline', 'line'],
]);

/** A nested partial of `ChartConfig` — what a single control edit emits. */
type ConfigPatch = Record<string, unknown>;

/**
 * The native renderer's chart-settings dialog (item 15): a DOM overlay, opened from
 * an in-chart gear, that edits a curated slice of the serializable `ChartConfig`
 * (background, candle/grid/crosshair colors, fonts, price scale, timezone, …). Each
 * control emits a minimal nested patch via `onChange`; the renderer merges it onto
 * the live config and repaints with NO indicator re-run. A footer exposes the whole
 * config as JSON for export/import — the templating surface.
 *
 * It is renderer chrome (a positioned overlay on the chart container), kept
 * dependency-free and themed to match the chart, mirroring `InputsUI`.
 */

/** A host-contributed settings row: callback-based (the host owns the state).
 *  `heading` opens a titled group inside the tab (an in-pane section title);
 *  `color` is a swatch opening the themed picker (any CSS color, alpha included).
 *  `id` is the row's stable visibility id (defaults to the label's slug) — hiding a
 *  heading's id hides its whole group (see `settings-visibility.ts`). */
export type HostSettingsRow =
    | { kind: 'heading'; label: MessageLike; id?: string }
    | { kind: 'toggle'; label: MessageLike; get: () => boolean; set: (v: boolean) => void; id?: string }
    | { kind: 'select'; label: MessageLike; options: readonly SettingsSelectOption[]; get: () => string; set: (v: string) => void; id?: string }
    | { kind: 'color'; label: MessageLike; get: () => string; set: (v: string) => void; id?: string };

/** A host-contributed settings tab (see `RendererControl.setSettingsSections`). */
export interface HostSettingsSection {
    title: MessageLike;
    rows: readonly HostSettingsRow[];
    /** Tab position: own tab after Symbol (default), end of the rail, or rows INSIDE
     *  the Symbol tab itself (`'symbol'` — e.g. the widget's watermark toggle). */
    placement?: 'after-symbol' | 'end' | 'symbol';
    /** Stable visibility id (defaults to the title's slug). Row ids scope under it. */
    id?: string;
}


const TEXT_THEME = {
    colorTheme: msg('chart.settings.colorTheme', 'Color theme'),
    dark: msg('chart.settings.themeDark', 'Dark'),
    light: msg('chart.settings.themeLight', 'Light'),
};

/** Units after a number input. */
const TEXT_UNITS = {
    bars: msg('chart.settings.unitBars', '{count, plural, one {bar} other {bars}}'),
};

/** The instance strip's buttons; `{name}` is the instance's label. */
const TEXT_STRIP = {
    remove: msg('chart.settings.removeInstance', 'Remove {name}'),
    add: msg('chart.settings.addInstance', 'Add {name}'),
};

const SD_STYLE_ID = 'vela-settings-controls';
const SD_STYLE_REV = '6';

/**
 * The dialog's surface palette. It follows the STABLE chrome surface (the tokens written on
 * the chart container), not the live plot background: recoloring the plot must not repaint
 * the dialog, but switching the app between dark and light must.
 */
export const SETTINGS_SURFACE = 'var(--vela-surface)';
export const SETTINGS_BORDER = 'var(--vela-border)';
export const SETTINGS_TEXT = 'var(--vela-fg)';

/** The reference control styles (checkbox, selects/inputs, swatches, scrollbars). */
function ensureControlStyles(): void {
    if (typeof document === 'undefined') return;
    const existing = document.getElementById(SD_STYLE_ID) as HTMLStyleElement | null;
    if (existing?.dataset.rev === SD_STYLE_REV) return;
    const st = existing ?? document.createElement('style');
    st.id = SD_STYLE_ID;
    st.dataset.rev = SD_STYLE_REV;
    st.textContent = css`@layer vela.chrome {

${overlayScrollbarCss('.vela-sd-pane')}
/* Tab rail / footer button / header close: base styles live HERE, not inline on the
   elements — inline declarations always beat stylesheet :hover rules, which is exactly
   what killed these hovers before. Active tab state is the .on class,
   hover fills follow the app convention (--vela-hover + --vela-fg-bright, fast transition). */
.vela-sd-tab{text-align:start;padding:9px 12px;background:transparent;border:none;border-radius:${t.radius.md};color:${t.fg.muted};font-weight:600;font-size:13px;font-family:inherit;cursor:pointer;transition:background ${t.dur.fast} ease,color ${t.dur.fast} ease;}
.vela-sd-tab:hover{background:${t.hover};color:${t.fg.bright};}
.vela-sd-tab.on{background:${t.active};color:${t.fg.bright};}
.vela-sd-btn{height:30px;padding:0 14px;font-size:${t.fontSize.md};color:${t.fg};background:${t.surface.sunken};border:1px solid ${t.border};border-radius:${t.radius.md};cursor:pointer;font-family:inherit;transition:background ${t.dur.fast} ease,border-color ${t.dur.fast} ease,color ${t.dur.fast} ease;}
.vela-sd-btn:hover{background:${t.hover};border-color:${t.border.strong};color:${t.fg.bright};}
.vela-sd-close{cursor:pointer;display:inline-flex;align-items:center;justify-content:center;background:transparent;border:none;color:${t.fg.muted};line-height:0;width:30px;height:30px;border-radius:${t.radius.sm};transition:background ${t.dur.fast} ease,color ${t.dur.fast} ease;}
.vela-sd-close:hover{background:${t.hover};color:${t.fg.bright};}
/* Rows/blocks gated away by chart-type conditions, TOC filters, or the instance strip.
   !important: the pane grid rewrites inline display ('contents') AFTER the initial
   visibility pass, so a class must win. */
.vela-sd-hide{display:none !important;}
/* Indented rail sub-entry (a chart-type section's subsection tab). */
.vela-sd-tab-sub{padding-inline-start:28px;font-weight:600;font-size:12px;}
/* Instance strip: a tab per present instance (label, ✕ on the active removable one)
   and a dashed + that turns on the next absent instance. The rule under it separates
   the strip from the instance's TOC + rows area. */
.vela-sd-itabs{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:14px 0 0;padding-bottom:12px;border-bottom:1px solid ${t.border};}
.vela-sd-itab{display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 11px;background:transparent;border:1px solid ${t.border};border-radius:${t.radius.md};color:${t.fg.muted};font-family:inherit;font-size:${t.fontSize.md};font-weight:600;cursor:pointer;transition:background ${t.dur.fast} ease,color ${t.dur.fast} ease,border-color ${t.dur.fast} ease;}
.vela-sd-itab:hover{background:${t.hover};color:${t.fg.bright};}
.vela-sd-itab.on{background:${t.active};color:${t.fg.bright};border-color:${t.border.strong};}
.vela-sd-ix{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;margin-inline-end:-4px;border-radius:${t.radius.sm};color:${t.fg.muted};font-size:10px;line-height:1;}
.vela-sd-ix:hover{background:${t.hover};color:${t.fg.bright};}
.vela-sd-itab-add{border-style:dashed;min-width:30px;justify-content:center;padding:0;}
/* Structured pane: group TOC column + rows column, TOP-ALIGNED (the shared padding-top
   lives on the wrap, never on one column). The TOC sticks while the pane scrolls; the
   vertical rule sits on the rows column so it spans the full content height. When every
   group gates out the TOC hides and .no-toc drops the rule with it. */
.vela-sd-struct{display:flex;align-items:flex-start;padding-top:14px;}
.vela-sd-toc{position:sticky;top:0;flex:0 0 auto;min-width:104px;display:flex;flex-direction:column;gap:2px;padding:2px 14px 0 0;}
.vela-sd-struct>[data-sd-rows-host]{border-inline-start:1px solid ${t.border};padding-inline-start:18px;}
.vela-sd-struct.no-toc>[data-sd-rows-host]{border-inline-start:none;padding-inline-start:0;}
.vela-sd-toc-btn{text-align:start;padding:6px 10px;background:transparent;border:none;border-radius:${t.radius.sm};color:${t.fg.muted};font-family:inherit;font-size:12px;font-weight:600;cursor:pointer;transition:background ${t.dur.fast} ease,color ${t.dur.fast} ease;}
.vela-sd-toc-btn:hover{background:${t.hover};color:${t.fg.bright};}
.vela-sd-toc-btn.on{background:${t.active};color:${t.fg.bright};}
/* Soft-disable: a subsection's enableKey is off — rows stay visible (browseable) but
   muted and non-interactive. Applied to each row's children so it survives display:contents;
   !important beats the inline opacity on labels. */
.vela-sd-soft>*{opacity:0.4 !important;pointer-events:none !important;}
/* A mark group nested under a parent group on the Events tab: indented one step per level
   (--vela-sd-depth). The indent rides the first child (the switch) as a MARGIN — padding
   would push the switch's own tick out of its box. */
.vela-sd-nested>*:first-child{margin-inline-start:calc(var(--vela-sd-depth,1)*24px);}
/* ── mobile presentation (.vela-sd-mobile on the scrim; structural sizes are inline in open()) ──
   The tab rail becomes a burger-opened overlay sidebar; the group TOC becomes a sticky
   row of horizontally scrollable tabs; the instance strip scrolls instead of wrapping;
   controls grow to touch size and labels may wrap (the grid gives them a flexible track). */
.vela-sd-mobile .vela-sd-burger{cursor:pointer;display:inline-flex;align-items:center;justify-content:center;background:transparent;border:none;color:${t.fg};line-height:0;width:36px;height:36px;border-radius:${t.radius.sm};margin-inline-end:2px;}
.vela-sd-mobile .vela-sd-burger:active{background:${t.hover};}
.vela-sd-mobile .vela-sd-railscrim{position:absolute;inset:0;z-index:2;background:${t.backdrop};display:none;}
.vela-sd-mobile .vela-sd-railscrim.open{display:block;}
.vela-sd-mobile .vela-sd-rail{position:absolute;inset-inline-start:0;top:0;bottom:0;z-index:3;width:min(240px,80%);box-sizing:border-box;background:${t.surface};border-inline-end:1px solid ${t.border};box-shadow:${t.shadow.dialog};transform:translateX(-105%);transition:transform ${t.dur.med} ${t.ease};}
.vela-sd-mobile .vela-sd-rail.open{transform:translateX(0);}
.vela-sd-mobile .vela-sd-tab{padding:12px;}
.vela-sd-mobile .vela-sd-struct{flex-direction:column;padding-top:8px;}
.vela-sd-mobile .vela-sd-toc{position:sticky;top:0;z-index:1;background:${t.surface};flex-direction:row;overflow-x:auto;scrollbar-width:none;min-width:0;width:100%;box-sizing:border-box;gap:4px;padding:2px 0 8px;}
.vela-sd-mobile .vela-sd-toc::-webkit-scrollbar{display:none;}
.vela-sd-mobile .vela-sd-toc-btn{flex:none;padding:8px 12px;font-size:13px;}
.vela-sd-mobile .vela-sd-struct>[data-sd-rows-host]{border-inline-start:none;padding-inline-start:0;width:100%;}
.vela-sd-mobile .vela-sd-itabs{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;}
.vela-sd-mobile .vela-sd-itabs::-webkit-scrollbar{display:none;}
.vela-sd-mobile .vela-sd-itab{height:36px;flex:none;}
.vela-sd-mobile .vela-switch{width:22px;height:22px;}
.vela-sd-mobile .vela-select-trigger,.vela-sd-mobile .vela-num input,.vela-sd-mobile .vela-width-field{height:34px;}
.vela-sd-mobile .vela-sd-close{width:40px;height:40px;}
.vela-sd-mobile .vela-sd-btn{height:38px;}
.vela-sd-mobile .vela-sd-row span,.vela-sd-mobile .vela-sd-bool span,.vela-sd-mobile .vela-field-label{white-space:normal !important;}
/* The wrap rule above is for ROW LABELS only: a select's closed value must keep its
   single-line ellipsis, or a long option wraps to several lines inside the 34px
   trigger and spills over the rows around it. Three classes so it outranks the
   two-classes-plus-element selector above. The kit's fixed 100px column is a desktop
   alignment device; on mobile the trigger hugs its value instead (the grid's control
   column is max-content), capped so a long option still ellipsizes before the label. */
.vela-sd-mobile .vela-select-trigger .vela-select-label{white-space:nowrap !important;}
.vela-sd-mobile .vela-select:not([data-fill]){width:auto;min-width:100px;max-width:min(220px,55vw);}
}`;
    if (!existing) document.head.appendChild(st);
}

export class SettingsDialog {
    private root: HTMLElement | null = null;
    private ui: Dialog | null = null;
    private onChange: ((patch: ConfigPatch) => void) | null = null;
    private onImport: ((json: unknown) => void) | null = null;
    private onReset: (() => void) | null = null;
    private config: ChartConfig | null = null;
    /** The style the chart draws and the styles its symbol rules out, read at every build
     *  (see {@link setPriceStyleState}). Absent: the config's style, nothing ruled out. */
    private priceStyleState: (() => { shown: string; unavailable: readonly string[] }) | null = null;
    private syncTypeTabs: ((style: string) => void) | null = null;
    private hostSections: HostSettingsSection[] = [];
    /** The timeline-mark groups (defined + named by marks) — one checkbox each on the Events tab. */
    private markGroups: MarkGroup[] = [];
    /** A group's OWN switch (what its checkbox shows) — a child under an off parent keeps its own state. */
    private markGroupOwnVisible: (id: string) => boolean = () => true;
    private markGroupVisible: (id: string) => boolean = () => true;
    /** The Canvas → Theme row: current app theme + where a pick is raised. The row is a
     *  host callback, NOT a config patch — the app theme stays out of the persisted
     *  `ChartConfig`, so exported templates never carry it. */
    private themeControl: { current: ThemeId; onSelect: (id: ThemeId) => void } | null = null;
    /** The built tabs, by title — how `showSection` reaches a pane while the dialog is open. */
    private tabs: Array<{ title: string; show: () => void }> = [];
    private hintTips: Array<() => void> = []; // ⓘ tooltip disposers of the open build (see hint)
    /** Active instance-strip tab per chart type — remembered across dialog rebuilds. */
    private readonly typeActiveInstance = new Map<string, number>();
    /** Active TOC group per structured pane (`<typeId>/<pane>` → group label). */
    private readonly typeActiveGroup = new Map<string, string>();
    /** The tab currently shown, so a theme change (which rebuilds) lands back on it. */
    private activeSection: string | null = null;
    /** Mobile chrome: fullscreen card, burger-opened section sidebar, TOC as top tabs. */
    private mobileLayout = false;
    /** Opens/closes the mobile section sidebar of the CURRENT build (the burger in the
     *  shell header outlives pane rebuilds, so it reaches the rail through here). */
    private toggleRail: ((open?: boolean) => void) | null = null;

    /** The visibility policy: setting ids hidden by the host (subtree semantics). */
    private hiddenSettings: ReadonlySet<string> = new Set();

    /** Host-app sections (e.g. the widget's Status line tab) — re-shown on next open. */
    setHostSections(sections: HostSettingsSection[]): void {
        this.hostSections = sections;
    }

    /** The timeline-mark groups and their current visibility — the Events tab's rows on next open. */
    setMarkGroups(groups: MarkGroup[], visible: (id: string) => boolean, ownVisible: (id: string) => boolean = visible): void {
        this.markGroupOwnVisible = ownVisible;
        this.markGroups = groups;
        this.markGroupVisible = visible;
    }

    /** Replace the visibility policy — an open dialog rebuilds in place to honor it. */
    setHiddenSettings(ids: readonly string[]): void {
        const next = new Set(ids);
        const same = next.size === this.hiddenSettings.size && [...next].every((id) => this.hiddenSettings.has(id));
        this.hiddenSettings = next;
        if (!same) this.reopenIfLive();
    }

    /** Where the Type row reads the style the chart DRAWS (its value — a fallback while the
     *  symbol rules the chosen one out) and the styles to grey out (not selectable). */
    setPriceStyleState(read: () => { shown: string; unavailable: readonly string[] }): void {
        this.priceStyleState = read;
    }

    /** Configure the Canvas → Theme row (see {@link themeControl}); null hides the row. */
    setThemeControl(current: ThemeId, onSelect: (id: ThemeId) => void): void {
        this.themeControl = { current, onSelect };
    }

    /** Refresh the stored config snapshot — a theme swap re-bases layout values while the
     *  dialog is open, and the rebuilt controls must show the live ones, not the open-time
     *  snapshot. */
    refreshConfig(config: ChartConfig): void {
        if (this.config) this.config = config;
    }

    constructor(
        private readonly container: HTMLElement,
        private theme: VelaTheme,
        /** The chart's translator (absent: English). */
        private readonly i18n: (() => Translator) | null = null,
    ) {
        if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
    }

    /** Display text in the chart's language. */
    private t(m: MessageLike, values?: MessageArgs): string {
        return textOf(this.i18n?.() ?? null, m, values);
    }

    /** The chart's language changed: an open dialog rebuilds in it. */
    relocalize(): void {
        this.reopenIfLive();
    }

    setTheme(theme: VelaTheme): void {
        this.theme = theme;
        this.reopenIfLive();
    }

    /** The host shell's chrome size class — mobile presents the dialog fullscreen with
     *  the tab rail behind a burger sidebar and the TOC as top tabs. An open dialog
     *  re-presents in place, on the same tab. */
    setLayoutMode(mode: 'mobile' | 'desktop'): void {
        const mobile = mode === 'mobile';
        if (mobile === this.mobileLayout) return;
        this.mobileLayout = mobile;
        this.reopenIfLive();
    }

    /** Rebuild an open dialog in place (theme swap, layout-mode flip) on the same tab. */
    private reopenIfLive(): void {
        if (!this.root) return;
        const cfg = this.config;
        const oc = this.onChange;
        const oi = this.onImport;
        const orst = this.onReset;
        const section = this.activeSection;
        this.close();
        if (cfg && oc) this.open(cfg, oc, oi ?? undefined, orst ?? undefined, section ?? undefined);
    }

    isOpen(): boolean {
        return this.root !== null;
    }

    /** Toggle the dialog; `config` is the current resolved config to seed controls.
     *  `section` selects the tab to land on (a tab title; unknown ones fall back to the first). */
    toggle(config: ChartConfig, onChange: (patch: ConfigPatch) => void, onImport?: (json: unknown) => void, onReset?: () => void, section?: string): void {
        if (this.root) this.close();
        else this.open(config, onChange, onImport, onReset, section);
    }

    /** Switch an already-open dialog to a tab by title — no-op when closed or unknown. */
    showSection(section: string): void {
        this.tabs.find((t) => t.title.toLowerCase() === section.toLowerCase())?.show();
    }

    open(config: ChartConfig, onChange: (patch: ConfigPatch) => void, onImport?: (json: unknown) => void, onReset?: () => void, section?: string): void {
        this.close();
        this.config = config;
        this.onChange = onChange;
        this.onImport = onImport ?? null;
        this.onReset = onReset ?? null;

        // Scrim + centered box — the reference settings-dialog shell (top-aligned modal,
        // left tab rail, scrollable pane, footer). Section markers emitted by `section()`
        // are post-processed into tabs below. The scrim stays TRANSPARENT: the chart must
        // remain fully readable while its settings are edited live; the scrim only exists
        // to catch the click-outside-to-close.
        ensureControlStyles();
        const mobile = this.mobileLayout;
        let burger: HTMLButtonElement | undefined;
        if (mobile) {
            burger = document.createElement('button');
            burger.type = 'button';
            burger.className = 'vela-sd-burger';
            burger.innerHTML = iconAt('burger', 16);
            burger.title = this.t(TEXT.sections);
            burger.addEventListener('click', () => this.toggleRail?.());
        }
        const i18n = this.i18n?.();
        const ui = new Dialog({
            host: this.container,
            title: this.t(TEXT.chartSettings),
            ...(i18n ? { i18n } : {}),
            // Non-modal: a live-edit dialog must leave the page interactive — a modal
            // machine locks pointer events on the whole body, killing the chart, the
            // legend, and the body-portaled popovers (color picker, select lists).
            modal: false,
            align: 'top',
            draggable: !mobile,
            flush: true,
            variant: 'settings',
            headerStart: burger,
            closeOnBackdrop: true,
            footer: (foot) => {
                foot.style.cssText = `padding:10px 14px;display:flex;align-items:center;justify-content:flex-start;gap:8px;`;
                const resetBtn = document.createElement('button');
                resetBtn.type = 'button';
                resetBtn.textContent = this.t(TEXT.resetDefaults);
                resetBtn.className = 'vela-sd-btn';
                resetBtn.addEventListener('click', () => this.onReset?.());
                foot.appendChild(resetBtn);
            },
            // A close signal may only close ITS OWN dialog: the machine reports the exit
            // asynchronously, so a close-then-reopen in one tick would otherwise see the
            // old instance's signal tear down the freshly opened one.
            onOpenChange: (open) => { if (!open && this.ui === ui) this.close(); },
        });
        if (mobile) ui.positioner.classList.add('vela-sd-mobile');
        else ui.positioner.style.paddingTop = '8vh';
        applyDialogTokens([ui.backdrop, ui.positioner], this.container, this.theme);

        this.root = ui.positioner;
        this.ui = ui;
        // Kit controls built here (steppers, color pickers) speak the chart's language too.
        const panes = withKitTranslator(this.i18n?.(), () => this.buildContent(ui, config, section, mobile));
        ui.show();
        this.layoutPanes(panes);
    }

    /**
     * Re-seed every control of an OPEN dialog from `config`, in place: the shell stays
     * (no close/open transition), only the tab rail and panes rebuild, landing back on
     * the current tab. The reset path — the restored values must show without the
     * dialog re-entering. No-op while closed.
     */
    refresh(config: ChartConfig): void {
        const ui = this.ui;
        if (!ui) return;
        closeOpenPopovers();
        closeWidthPopover();
        for (const dispose of this.hintTips) dispose();
        this.hintTips = [];
        this.config = config;
        disposeWithin(ui.body);
        ui.body.replaceChildren();
        this.layoutPanes(withKitTranslator(this.i18n?.(), () => this.buildContent(ui, config, this.activeSection ?? undefined, this.mobileLayout)));
    }

    /** Structured chart-type panes (instance strip / group TOC) own their layout and
     *  tag their rows hosts instead; each host gets its own field grid. Runs on a SHOWN
     *  dialog — the grids measure their labels. */
    private layoutPanes(panes: readonly HTMLElement[]): void {
        for (const el of panes) {
            const hosts = [...el.querySelectorAll('[data-sd-rows-host]')] as HTMLElement[];
            if (hosts.length === 0) {
                this.layoutSettingsGrids(el);
                continue;
            }
            for (const h of hosts) this.layoutSettingsGrids(h);
        }
    }

    /**
     * Build the tab rail + one pane per section into `ui.body` (the linear `body` of
     * section markers and rows is split afterwards), select `section` (the active
     * style's own tab when none is asked for), and return the pane elements for
     * {@link layoutPanes}.
     */
    private buildContent(ui: Dialog, config: ChartConfig, section: string | undefined, mobile: boolean): HTMLElement[] {
        const body = document.createElement('div');
        body.style.cssText = 'display:flex;flex-direction:column;gap:0;';

        // Stamp an element with its visibility id (`settings-visibility.ts`) — the
        // hidden-policy pass below removes stamped elements before the pane split.
        // Keep the literals in sync with BUILTIN_SETTINGS_IDS.
        const sid = (el: HTMLElement, id: string): HTMLElement => {
            el.dataset.sdId = id;
            return el;
        };

        // ══ SYMBOL — chart type + per-style cosmetics + time zone (the reference tab) ══
        body.append(sid(this.section(TEXT.symbol), 'symbol'));
        body.append(sid(this.sectionTitle(TEXT.chartType), 'symbol.type'));
        const styles = this.priceStyleState?.() ?? { shown: config.series.style, unavailable: [] };
        const shownStyle = styles.shown;
        const unavailable = new Set(styles.unavailable);
        const groups: Partial<Record<string, HTMLElement>> = {};
        const showActive = (style: string): void => {
            const active = SHARED_STYLE_GROUP.get(style) ?? style;
            // Gate via the !important class, not inline display: the field-grid pass
            // rewrites every group's display to 'contents' AFTER this visibility pass.
            for (const key of priceStyleIds()) {
                groups[key]?.classList.toggle('vela-sd-hide', key !== active);
            }
        };
        body.append(
            sid(this.selectRowLabeled(TEXT.type, shownStyle, priceStyleIds().map((id) => [id, priceStyleMessage(id)] as const), (v) => {
                this.emit({ series: { style: v } });
                showActive(v);
                this.syncTypeTabs?.(v);
            }, { ids: unavailable, title: PRICE_STYLE_UNAVAILABLE }), 'symbol.type'),
        );
        // Candles — the reference compact rows: one toggle + an up/down swatch pair each.
        const candles = sid(this.group(), 'symbol.style.candles');
        candles.append(this.sectionTitle(TEXT.candles));
        candles.append(sid(this.toggleRow(TEXT.body, config.candles.bodyVisible, (v) => this.emit({ candles: { bodyVisible: v } }), [
            this.swatch(config.candles.upColor, (v) => this.emit({ candles: { upColor: v } })),
            this.swatch(config.candles.downColor, (v) => this.emit({ candles: { downColor: v } })),
        ]), 'symbol.style.candles.body'));
        candles.append(sid(this.toggleRow(TEXT.borders, config.candles.borderVisible, (v) => this.emit({ candles: { borderVisible: v } }), [
            this.swatch(config.candles.borderUpColor, (v) => this.emit({ candles: { borderUpColor: v } })),
            this.swatch(config.candles.borderDownColor, (v) => this.emit({ candles: { borderDownColor: v } })),
        ]), 'symbol.style.candles.borders'));
        candles.append(sid(this.toggleRow(TEXT.wick, config.candles.wickVisible, (v) => this.emit({ candles: { wickVisible: v } }), [
            this.swatch(config.candles.wickUpColor, (v) => this.emit({ candles: { wickUpColor: v } })),
            this.swatch(config.candles.wickDownColor, (v) => this.emit({ candles: { wickDownColor: v } })),
        ]), 'symbol.style.candles.wick'));
        candles.append(sid(this.numberRow(TEXT.spacing, config.series.spacing, 0.1, 10, 0.1, (v) => this.emit({ series: { spacing: v } })), 'symbol.style.candles.spacing'));
        groups.candles = candles;
        body.append(candles);

        const bars = sid(this.group(), 'symbol.style.bars');
        bars.append(this.sectionTitle(TEXT.bars));
        bars.append(sid(this.colorRow(TEXT.colorUp, config.bars.upColor, (v) => this.emit({ bars: { upColor: v } })), 'symbol.style.bars.up-color'));
        bars.append(sid(this.colorRow(TEXT.colorDown, config.bars.downColor, (v) => this.emit({ bars: { downColor: v } })), 'symbol.style.bars.down-color'));
        bars.append(sid(this.numberRow(TEXT.spacing, config.series.spacing, 0.1, 10, 0.1, (v) => this.emit({ series: { spacing: v } })), 'symbol.style.bars.spacing'));
        groups.bars = bars;
        body.append(bars);

        const line = sid(this.group(), 'symbol.style.line');
        line.append(this.sectionTitle(TEXT.line));
        line.append(sid(this.colorRow(TEXT.color, config.line.color, (v) => this.emit({ line: { color: v } })), 'symbol.style.line.color'));
        line.append(sid(this.numberRow(TEXT.width, config.line.width, 1, 10, 1, (v) => this.emit({ line: { width: v } })), 'symbol.style.line.width'));
        groups.line = line;
        body.append(line);

        const area = sid(this.group(), 'symbol.style.area');
        area.append(this.sectionTitle(TEXT.area));
        area.append(sid(this.colorRow(TEXT.lineColor, config.area.lineColor, (v) => this.emit({ area: { lineColor: v } })), 'symbol.style.area.line-color'));
        area.append(sid(this.numberRow(TEXT.width, config.area.width, 1, 10, 1, (v) => this.emit({ area: { width: v } })), 'symbol.style.area.width'));
        area.append(sid(this.colorRow(TEXT.topFill, config.area.topColor, (v) => this.emit({ area: { topColor: v } })), 'symbol.style.area.top-fill'));
        area.append(sid(this.colorRow(TEXT.bottomFill, config.area.bottomColor, (v) => this.emit({ area: { bottomColor: v } })), 'symbol.style.area.bottom-fill'));
        groups.area = area;
        body.append(area);

        const baseline = sid(this.group(), 'symbol.style.baseline');
        baseline.append(this.sectionTitle(TEXT.baseline));
        baseline.append(sid(this.rowWith(TEXT.topLine, [this.swatch(config.baseline.topLineColor, (v) => this.emit({ baseline: { topLineColor: v } }))]), 'symbol.style.baseline.top-line'));
        baseline.append(sid(this.rowWith(TEXT.bottomLine, [this.swatch(config.baseline.bottomLineColor, (v) => this.emit({ baseline: { bottomLineColor: v } }))]), 'symbol.style.baseline.bottom-line'));
        baseline.append(sid(this.rowWith(TEXT.fillTopArea, [
            this.swatch(config.baseline.topFillColor, (v) => this.emit({ baseline: { topFillColor: v } })),
            this.swatch(config.baseline.topFillColor2, (v) => this.emit({ baseline: { topFillColor2: v } })),
        ]), 'symbol.style.baseline.fill-top'));
        baseline.append(sid(this.rowWith(TEXT.fillBottomArea, [
            this.swatch(config.baseline.bottomFillColor2, (v) => this.emit({ baseline: { bottomFillColor2: v } })),
            this.swatch(config.baseline.bottomFillColor, (v) => this.emit({ baseline: { bottomFillColor: v } })),
        ]), 'symbol.style.baseline.fill-bottom'));
        baseline.append(sid(this.numberRow(TEXT.baseLevelPct, config.baseline.baselineLevel, 0, 100, 1, (v) => this.emit({ baseline: { baselineLevel: v } })), 'symbol.style.baseline.base-level'));
        baseline.append(sid(this.numberRow(TEXT.width, config.baseline.width, 1, 10, 1, (v) => this.emit({ baseline: { width: v } })), 'symbol.style.baseline.width'));
        groups.baseline = baseline;
        body.append(baseline);

        const columns = sid(this.group(), 'symbol.style.columns');
        columns.append(this.sectionTitle(TEXT.columns));
        columns.append(sid(this.colorRow(TEXT.colorUp, config.columns.upColor, (v) => this.emit({ columns: { upColor: v } })), 'symbol.style.columns.up-color'));
        columns.append(sid(this.colorRow(TEXT.colorDown, config.columns.downColor, (v) => this.emit({ columns: { downColor: v } })), 'symbol.style.columns.down-color'));
        columns.append(sid(this.numberRow(TEXT.spacing, config.series.spacing, 0.1, 10, 0.1, (v) => this.emit({ series: { spacing: v } })), 'symbol.style.columns.spacing'));
        groups.columns = columns;
        body.append(columns);

        // Candle-based PLUGIN styles (an order-flow type keeps candles under its layer):
        // the same candle rows, but stored in the type's OWN bag (chartTypes.<id>.candle*)
        // so edits style THAT type's candles without touching the shared candles block the
        // candles/heikin-ashi styles paint with. Unset keys inherit the shared values.
        for (const def of chartTypes()) {
            if (!hasOwnCandlePaint(def.id)) continue;
            const bag = config.chartTypes[def.id] ?? {};
            const colorOf = (key: string, shared: string): string => (typeof bag[key] === 'string' && bag[key] !== '' ? bag[key] as string : shared);
            const boolOf = (key: string, shared: boolean): boolean => (typeof bag[key] === 'boolean' ? bag[key] as boolean : shared);
            const g = sid(this.group(), `symbol.style.${def.id}`);
            g.append(this.sectionTitle(TEXT.candles));
            g.append(sid(this.toggleRow(TEXT.body, boolOf('candleBodyVisible', config.candles.bodyVisible), (v) => this.emitType(def.id, 'candleBodyVisible', v), [
                this.swatch(colorOf('candleUpColor', config.candles.upColor), (v) => this.emitType(def.id, 'candleUpColor', v)),
                this.swatch(colorOf('candleDownColor', config.candles.downColor), (v) => this.emitType(def.id, 'candleDownColor', v)),
            ]), `symbol.style.${def.id}.body`));
            g.append(sid(this.toggleRow(TEXT.borders, boolOf('candleBorderVisible', config.candles.borderVisible), (v) => this.emitType(def.id, 'candleBorderVisible', v), [
                this.swatch(colorOf('candleBorderUpColor', config.candles.borderUpColor), (v) => this.emitType(def.id, 'candleBorderUpColor', v)),
                this.swatch(colorOf('candleBorderDownColor', config.candles.borderDownColor), (v) => this.emitType(def.id, 'candleBorderDownColor', v)),
            ]), `symbol.style.${def.id}.borders`));
            g.append(sid(this.toggleRow(TEXT.wick, boolOf('candleWickVisible', config.candles.wickVisible), (v) => this.emitType(def.id, 'candleWickVisible', v), [
                this.swatch(colorOf('candleWickUpColor', config.candles.wickUpColor), (v) => this.emitType(def.id, 'candleWickUpColor', v)),
                this.swatch(colorOf('candleWickDownColor', config.candles.wickDownColor), (v) => this.emitType(def.id, 'candleWickDownColor', v)),
            ]), `symbol.style.${def.id}.wick`));
            g.append(sid(this.numberRow(TEXT.spacing, config.series.spacing, 0.1, 10, 0.1, (v) => this.emit({ series: { spacing: v } })), `symbol.style.${def.id}.spacing`));
            groups[def.id] = g;
            body.append(g);
        }
        showActive(shownStyle);

        // Style-independent (every motion applies to every price style), so it gets its own
        // group. On/off switches only — the durations stay the host's.
        body.append(sid(this.sectionTitle(TEXT.animation), 'symbol.animation'));
        body.append(sid(this.boolRow(
            TEXT.animateZoom,
            config.animations.zoom,
            (v) => this.emit({ animations: { zoom: v } }),
            this.hint(TEXT.animateZoomHint),
        ), 'symbol.animation.zoom'));
        body.append(sid(this.boolRow(
            TEXT.panMomentum,
            config.animations.pan,
            (v) => this.emit({ animations: { pan: v } }),
            this.hint(TEXT.panMomentumHint),
        ), 'symbol.animation.pan'));
        body.append(sid(this.boolRow(
            TEXT.animatePriceScale,
            config.animations.autoscale,
            (v) => this.emit({ animations: { autoscale: v } }),
            this.hint(TEXT.animatePriceScaleHint),
        ), 'symbol.animation.autoscale'));
        body.append(sid(this.boolRow(
            TEXT.animatePriceChanges,
            config.priceScale.animateLastPrice,
            (v) => this.emit({ priceScale: { animateLastPrice: v } }),
            this.hint(TEXT.animatePriceChangesHint),
        ), 'symbol.animation.price-changes'));
        body.append(sid(this.boolRow(
            TEXT.revealOnLoad,
            config.animations.intro,
            (v) => this.emit({ animations: { intro: v } }),
            this.hint(TEXT.revealOnLoadHint),
        ), 'symbol.animation.intro'));

        body.append(sid(this.sectionTitle(TEXT.timeZone), 'symbol.timezone'));
        body.append(sid(this.selectRowLabeled(TEXT.timeZone, normalizeTimezone(config.timeScale.timezone), this.timezoneOptions(config.timeScale.timezone), (v) => this.emit({ timeScale: { timezone: v } })), 'symbol.timezone'));

        // ══ HOST SECTIONS — tabs contributed by the embedding app (widget Status line…) ══
        const renderHostSections = (placement: 'after-symbol' | 'end' | 'symbol'): void => {
            for (const hs of this.hostSections) {
                if ((hs.placement ?? 'after-symbol') !== placement) continue;
                // The visibility policy filters at the DESCRIPTOR level: a hidden
                // section (or one whose rows are all hidden) never renders, hidden
                // rows drop out, a hidden heading takes its group with it.
                const scope = hostSectionId(hs);
                if (settingsIdHidden(scope, this.hiddenSettings)) continue;
                const rows = filterHiddenHostRows(hs.rows, scope, this.hiddenSettings);
                if (rows.length === 0) continue;
                // 'symbol' inlines rows into the CURRENT pane (a section title, no tab).
                body.append(placement === 'symbol' ? this.sectionTitle(hs.title) : this.section(hs.title));
                for (const hr of rows) {
                    if (hr.kind === 'heading') body.append(this.sectionTitle(hr.label));
                    else if (hr.kind === 'toggle') body.append(this.boolRow(hr.label, hr.get(), (v) => hr.set(v)));
                    else if (hr.kind === 'color') body.append(this.colorRow(hr.label, hr.get(), (v) => hr.set(v)));
                    else body.append(this.selectRowLabeled(hr.label, hr.get(), normalizeSelectOptions(hr.options), (v) => hr.set(v)));
                }
            }
        };
        // ══ CHART-TYPE SDK SECTIONS — each registered type's declarative settings tab.
        //    visibility 'active' (default) shows the tab only while the style is active;
        //    'always' keeps it visible. Values persist under config.chartTypes[<id>] and
        //    are pushed to the `<id>-settings` channel by the renderer's applyConfig.
        //    placement 'after-symbol' puts the tab (and its subsections) right under
        //    Symbol; 'end' (default) keeps the historical position after the built-ins.
        const renderChartTypeSections = (placement: 'after-symbol' | 'end'): void => {
            for (const def of chartTypes()) {
                const typeSettings = def.settings;
                if (!typeSettings) continue;
                if ((typeSettings.placement ?? 'end') !== placement) continue;
                if (settingsIdHidden(`type:${def.id}`, this.hiddenSettings)) continue;
                this.chartTypeSection(def.id, typeSettings, config, body);
            }
        };

        // 'symbol' rows FIRST — they must land before any host TAB marker, or the
        // split walker files them into that tab's pane instead of Symbol's.
        // Chart-type 'after-symbol' tabs precede host ones: an active style's own tab
        // sits DIRECTLY under Symbol.
        renderHostSections('symbol');
        renderChartTypeSections('after-symbol');
        renderHostSections('after-symbol');

        // ══ SCALES AND LINES — price scale + crosshair (the reference tab) ══
        body.append(sid(this.section(TEXT.scalesAndLines), 'scales'));
        body.append(sid(this.sectionTitle(TEXT.priceScale), 'scales.price-scale'));
        body.append(
            sid(this.selectRowLabeled(
                TEXT.mode,
                config.priceScale.log ? 'log' : config.priceScale.mode,
                [['price', TEXT.regular], ['percent', TEXT.percent], ['indexed', TEXT.indexedTo100], ['log', TEXT.logarithmic]] as const,
                (v) => this.emit({ priceScale: v === 'log' ? { mode: 'price', log: true } : { mode: v, log: false } }),
            ), 'scales.price-scale.mode'),
        );
        body.append(sid(this.boolRow(TEXT.invertScale, config.priceScale.invert, (v) => this.emit({ priceScale: { invert: v } })), 'scales.price-scale.invert'));
        body.append(sid(this.boolRow(TEXT.scalePriceOnly, config.priceScale.priceOnly, (v) => this.emit({ priceScale: { priceOnly: v } })), 'scales.price-scale.price-only'));
        body.append(sid(this.boolRow(TEXT.freePan, config.priceScale.freePan, (v) => this.emit({ priceScale: { freePan: v } })), 'scales.price-scale.free-pan'));
        body.append(sid(this.separator(), 'scales.price-scale'));
        body.append(sid(this.boolRow(TEXT.lastPriceLine, config.priceScale.currentPriceLine, (v) => this.emit({ priceScale: { currentPriceLine: v } })), 'scales.price-scale.last-price-line'));
        body.append(sid(this.boolRow(TEXT.lastPriceLabel, config.priceScale.priceLabel, (v) => this.emit({ priceScale: { priceLabel: v } })), 'scales.price-scale.last-price-label'));
        body.append(sid(this.boolRow(TEXT.countdownToBarClose, config.priceScale.countdown, (v) => this.emit({ priceScale: { countdown: v } })), 'scales.price-scale.countdown'));
        body.append(sid(this.boolRow(TEXT.indicatorValueLabels, config.priceScale.indicatorValueLabels, (v) => this.emit({ priceScale: { indicatorValueLabels: v } })), 'scales.price-scale.indicator-value-labels'));
        body.append(sid(this.boolRow(TEXT.indicatorNameLabels, config.priceScale.indicatorNameLabels, (v) => this.emit({ priceScale: { indicatorNameLabels: v } })), 'scales.price-scale.indicator-name-labels'));
        body.append(sid(this.boolRow(TEXT.bidAskLabels, config.priceScale.bidAskLabels ?? false, (v) => this.emit({ priceScale: { bidAskLabels: v } })), 'scales.price-scale.bid-ask-labels'));
        body.append(sid(this.boolRow(TEXT.bidAskLines, config.priceScale.bidAskLines ?? false, (v) => this.emit({ priceScale: { bidAskLines: v } })), 'scales.price-scale.bid-ask-lines'));
        body.append(sid(this.boolRow(TEXT.axisLabels, config.priceScale.labelsVisible, (v) => this.emit({ priceScale: { labelsVisible: v } })), 'scales.price-scale.axis-labels'));
        body.append(sid(this.colorRow(TEXT.scaleBorderColor, config.priceScale.borderColor, (v) => this.emit({ priceScale: { borderColor: v } })), 'scales.price-scale.border-color'));
        body.append(sid(this.sectionTitle(TEXT.crosshair), 'scales.crosshair'));
        body.append(sid(this.colorRow(TEXT.color, config.crosshair.color, (v) => this.emit({ crosshair: { color: v } })), 'scales.crosshair.color'));
        body.append(sid(this.numberRow(TEXT.width, config.crosshair.width, 0.5, 8, 0.5, (v) => this.emit({ crosshair: { width: v } })), 'scales.crosshair.width'));
        body.append(sid(this.selectRowLabeled(TEXT.style, config.crosshair.style, [['solid', TEXT.solid], ['dashed', TEXT.dashed], ['dotted', TEXT.dotted]] as const, (v) => this.emit({ crosshair: { style: v } })), 'scales.crosshair.style'));

        // ══ CANVAS — background/text + grid (the reference tab) ══
        body.append(sid(this.section(TEXT.canvas), 'canvas'));
        body.append(sid(this.sectionTitle(TEXT.backgroundAndText), 'canvas.background'));
        body.append(sid(this.colorRow(TEXT.background, config.layout.background, (v) => this.emit({ layout: { background: v } })), 'canvas.background.color'));
        body.append(sid(this.colorRow(TEXT.textColor, config.layout.textColor, (v) => this.emit({ layout: { textColor: v } })), 'canvas.background.text-color'));
        body.append(sid(this.numberRow(TEXT.textSize, config.layout.fontSize, 6, 32, 1, (v) => this.emit({ layout: { fontSize: v } })), 'canvas.background.text-size'));
        body.append(sid(this.colorRow(TEXT.paneSeparatorColor, config.panes.separatorColor, (v) => this.emit({ panes: { separatorColor: v } })), 'canvas.background.pane-separator'));
        body.append(sid(this.sectionTitle(TEXT.grid), 'canvas.grid'));
        body.append(sid(this.toggleRow(TEXT.vertical, config.grid.vertLines.visible, (v) => this.emit({ grid: { vertLines: { visible: v } } }), [
            this.swatch(config.grid.vertLines.color, (v) => this.emit({ grid: { vertLines: { color: v } } })),
        ]), 'canvas.grid.vertical'));
        body.append(sid(this.toggleRow(TEXT.horizontal, config.grid.horzLines.visible, (v) => this.emit({ grid: { horzLines: { visible: v } } }), [
            this.swatch(config.grid.horzLines.color, (v) => this.emit({ grid: { horzLines: { color: v } } })),
        ]), 'canvas.grid.horizontal'));
        body.append(sid(this.sectionTitle(TEXT.margins), 'canvas.margins'));
        body.append(sid(this.numberRow(TEXT.top, config.margins.top, 0, 40, 1, (v) => this.emit({ margins: { top: v } }), '%'), 'canvas.margins.top'));
        body.append(sid(this.numberRow(TEXT.bottom, config.margins.bottom, 0, 40, 1, (v) => this.emit({ margins: { bottom: v } }), '%'), 'canvas.margins.bottom'));
        body.append(sid(this.numberRow(TEXT.right, config.margins.right, 0, 200, 1, (v) => this.emit({ margins: { right: v } }), TEXT_UNITS.bars), 'canvas.margins.right'));
        if (this.themeControl) {
            const tc = this.themeControl;
            body.append(sid(this.sectionTitle(TEXT.theme), 'canvas.theme'));
            const choices: Array<readonly [string, MessageLike]> = [['dark', TEXT_THEME.dark], ['light', TEXT_THEME.light], ...registeredThemes().map((t) => [t.id, t.label] as const)];
            body.append(sid(this.selectRowLabeled(TEXT_THEME.colorTheme, tc.current, choices, (v) => tc.onSelect(v)), 'canvas.theme'));
        }

        // ══ EVENTS — timeline-mark group visibility, a tab of its own (present only while marks name groups) ══
        if (this.markGroups.length > 0) {
            body.append(sid(this.section(TEXT.events), MARKS_SETTINGS_ID));
            body.append(sid(this.sectionTitle(TEXT.visibleEvents), MARKS_GROUPS_SETTINGS_ID));
            // Children list indented under their parent and dim while the parent is off — the
            // parent is the master switch, the child keeps its own choice for when it returns.
            const rowsById = new Map<string, HTMLElement>();
            const rows = markGroupRows(this.markGroups);
            const refreshDimming = (): void => {
                for (const { group } of rows) {
                    const el = rowsById.get(group.id);
                    if (!el || group.parent === undefined) continue;
                    el.classList.toggle('vela-sd-soft', !this.markGroupVisible(group.parent));
                }
            };
            for (const { group: g, depth } of rows) {
                const row = this.boolRow(g.label, this.markGroupOwnVisible(g.id), (v) => {
                    this.emit({ marks: { groups: { [g.id]: v } } });
                    refreshDimming();
                });
                if (depth > 0) {
                    row.classList.add('vela-sd-nested');
                    row.style.setProperty('--vela-sd-depth', String(depth));
                }
                rowsById.set(g.id, row);
                body.append(sid(row, markGroupSettingsId(g.id)));
            }
            refreshDimming();
        }

        renderChartTypeSections('end');

        renderHostSections('end');

        // ── Visibility policy: drop hidden BUILT-IN elements before the pane split ──
        // Host and chart-type sections were already filtered at the descriptor level;
        // the built-ins carry `data-sd-id` stamps instead. A hidden tab marker takes
        // its whole linear run (up to the next marker); a hidden group id takes the
        // group title and, by dot-prefix, every row stamped under it.
        if (this.hiddenSettings.size > 0) {
            let skipTab = false;
            for (const child of [...body.children] as HTMLElement[]) {
                if (child.dataset.sdTab !== undefined) {
                    skipTab = child.dataset.sdId !== undefined && settingsIdHidden(child.dataset.sdId, this.hiddenSettings);
                }
                if (skipTab || (child.dataset.sdId !== undefined && settingsIdHidden(child.dataset.sdId, this.hiddenSettings))) {
                    disposeWithin(child);
                    child.remove();
                    continue;
                }
                for (const el of [...child.querySelectorAll('[data-sd-id]')] as HTMLElement[]) {
                    if (!settingsIdHidden(el.dataset.sdId!, this.hiddenSettings)) continue;
                    disposeWithin(el);
                    el.remove();
                }
            }
        }

        // ── Split the linear sections into a left tab rail + one pane per section ──
        const shell = document.createElement('div');
        shell.style.cssText = mobile
            ? 'display:flex;min-height:0;flex:1 1 auto;position:relative;overflow:hidden;'
            : 'display:flex;min-height:360px;max-height:calc(70vh - 100px);flex:1 1 auto;';
        const rail = document.createElement('div');
        rail.className = 'vela-sd-rail';
        // Mobile: the class rules turn the rail into the slide-in sidebar; the inline
        // styles here carry only its inner layout. Desktop keeps the fixed column.
        rail.style.cssText = mobile
            ? 'display:flex;flex-direction:column;gap:2px;padding:10px 8px;overflow-y:auto;'
            : `flex:0 0 170px;display:flex;flex-direction:column;gap:2px;padding:10px 8px;border-right:1px solid ${SETTINGS_BORDER};overflow-y:auto;`;
        let railScrim: HTMLElement | null = null;
        if (mobile) {
            railScrim = document.createElement('div');
            railScrim.className = 'vela-sd-railscrim';
            railScrim.addEventListener('click', () => this.toggleRail?.());
            this.toggleRail = (open?: boolean) => {
                const on = open ?? !rail.classList.contains('open');
                rail.classList.toggle('open', on);
                railScrim?.classList.toggle('open', on);
            };
        }
        const paneHost = document.createElement('div');
        paneHost.className = 'vela-sd-pane';
        // overflow-anchor off: Chrome's scroll anchoring can jump this scroller when a
        // body-portaled popover (select list, color picker) is swapped in one gesture.
        paneHost.style.cssText = mobile ? 'flex:1;min-width:0;overflow-y:auto;overflow-anchor:none;padding:6px 14px calc(14px + env(safe-area-inset-bottom, 0px));' : 'flex:1;overflow-y:auto;overflow-anchor:none;padding:6px 18px 14px;';

        const panes: Array<{ title: string; label: string; el: HTMLElement; tab: HTMLButtonElement; style?: string; visibility?: string }> = [];
        let current: HTMLElement | null = null;
        for (const child of [...body.children] as HTMLElement[]) {
            const title = child.dataset.sdTab;
            if (title !== undefined) {
                const label = child.dataset.sdTabLabel ?? title;
                const el = document.createElement('div');
                el.style.display = 'none';
                const tab = document.createElement('button');
                tab.type = 'button';
                tab.textContent = label;
                tab.className = 'vela-sd-tab' + (child.dataset.sdSub !== undefined ? ' vela-sd-tab-sub' : '');
                panes.push({ title, label, el, tab, style: child.dataset.sdStyle, visibility: child.dataset.sdVisibility });
                current = el;
                child.remove();
                continue;
            }
            if (current) current.appendChild(child);
        }
        // A pane emptied by the visibility policy loses its rail tab too (in place —
        // the closures below share this array).
        for (let i = panes.length - 1; i >= 0; i--) {
            if (panes[i]!.el.childElementCount === 0) panes.splice(i, 1);
        }
        // Chart-type tabs with visibility 'active' follow the Type select live.
        this.syncTypeTabs = (active: string): void => {
            let hidActive = false;
            panes.forEach((pn, idx) => {
                if (!pn.style) return;
                const show = pn.visibility === 'always' || pn.style === active || (active === 'heikinashi' && pn.style === 'heikinashi');
                pn.tab.style.display = show ? '' : 'none';
                if (!show && pn.el.style.display === 'block') hidActive = true;
                void idx;
            });
            if (hidActive) activate(0);
        };

        const activate = (idx: number): void => {
            panes.forEach((p, i) => {
                p.el.style.display = i === idx ? 'block' : 'none';
                p.tab.classList.toggle('on', i === idx);
            });
            this.activeSection = panes[idx]?.title ?? null;
            if (mobile) {
                ui.titleEl.textContent = panes[idx]?.label ?? this.t(TEXT.chartSettings);
                this.toggleRail?.(false);
            }
        };
        panes.forEach((p, i) => {
            p.tab.addEventListener('click', () => activate(i));
            rail.appendChild(p.tab);
            paneHost.appendChild(p.el);
        });
        this.tabs = panes.map((p, i) => ({ title: p.title, show: () => activate(i) }));
        // No section asked for: land on the ACTIVE chart type's own tab when it has one
        // (the tab a user opening settings under that style is usually after; its
        // subsections stay rail entries) — Symbol otherwise.
        const wanted =
            section !== undefined
                ? panes.findIndex((p) => p.title.toLowerCase() === section.toLowerCase())
                : panes.findIndex((p) => p.style === shownStyle && !p.tab.classList.contains('vela-sd-tab-sub'));
        activate(wanted >= 0 ? wanted : 0);
        this.syncTypeTabs?.(shownStyle);

        shell.append(rail, paneHost);
        if (railScrim) shell.append(railScrim);
        ui.body.appendChild(shell);
        return panes.map((p) => p.el);
    }

    close(): void {
        closeOpenPopovers();
        closeWidthPopover();
        const ui = this.ui;
        this.ui = null;
        this.root = null;
        this.toggleRail = null;
        this.tabs = [];
        for (const dispose of this.hintTips) dispose(); // a tip open at close time must not outlive its row
        this.hintTips = [];
        ui?.destroy();
    }

    destroy(): void {
        this.close();
        this.onChange = null;
        this.onImport = null;
        this.config = null;
    }

    /** Emit one chart-type SDK settings value (persisted under chartTypes[<id>]). */
    private emitType(typeId: string, key: string, value: unknown): void {
        this.emit({ chartTypes: { [typeId]: { [key]: value } } } as ConfigPatch);
    }

    private emit(patch: ConfigPatch): void {
        this.onChange?.(patch);
    }

    /** In-pane section title. The generous top margin is what separates groups. */
    private sectionTitle(text: MessageLike): HTMLElement {
        return fieldSection(this.t(text));
    }

    /**
     * One chart type's settings tab (and its subsection tabs), appended to the linear
     * `body` for the pane splitter to file. One live values BAG serves the whole section
     * — instances and subsections share the per-type store, so a `when` gate anywhere
     * can reference a key edited anywhere else; every edit runs every registered
     * refresher.
     */
    private chartTypeSection(typeId: string, section: ChartTypeSettingsSection, config: ChartConfig, body: HTMLElement): void {
        const marker = this.section(section.title);
        marker.dataset.sdStyle = typeId;
        marker.dataset.sdVisibility = section.visibility ?? 'active';
        body.append(marker);

        const values = config.chartTypes[typeId] ?? {};
        const bag: Record<string, unknown> = {};
        // One generic walk over EVERY key a row stores (registry-enumerated) — no
        // kind-specific seeding to keep in sync with the descriptor union.
        const seed = (rows: readonly SettingsRowDescriptor[]): void => {
            for (const r of rows) {
                for (const k of settingsRowValueKeys(r)) {
                    const v = values[k.key];
                    bag[k.key] = typeof v === k.type ? v : k.defval;
                }
            }
        };
        if (section.rows) seed(section.rows);
        for (const inst of section.instances ?? []) seed(inst.rows);
        for (const sub of section.subsections ?? []) seed(sub.rows);
        // Instance / subsection presence keys may have no row of their own — absent means OFF.
        for (const inst of section.instances ?? []) {
            if (!inst.enableKey || inst.enableKey in bag) continue;
            bag[inst.enableKey] = values[inst.enableKey] === true;
        }
        for (const sub of section.subsections ?? []) {
            if (!sub.enableKey || sub.enableKey in bag) continue;
            bag[sub.enableKey] = values[sub.enableKey] === true;
        }

        const refreshers: Array<() => void> = [];
        const put = (key: string, v: unknown): void => {
            bag[key] = v;
            this.emitType(typeId, key, v);
            for (const r of refreshers) r();
        };

        // The visibility policy filters DESCRIPTORS (never the bag): the seeding above
        // ran on the full row set, so `when` gates keep reading hidden keys' defaults
        // and hidden values keep persisting and delivering.
        const scope = `type:${typeId}`;
        if (section.instances && section.instances.length > 0) {
            const instances = section.instances.map((inst) => ({ ...inst, rows: filterHiddenRows(inst.rows, scope, this.hiddenSettings) }));
            body.append(this.instancesBlock(typeId, instances, bag, put, refreshers));
        } else if (section.rows) {
            const rows = filterHiddenRows(section.rows, scope, this.hiddenSettings);
            // 'grouped' promotes the flat rows to the structured pane's group-TOC
            // presentation (the TOC column right of the tab rail) — same rows, no strip.
            if (section.layout === 'grouped') body.append(this.groupedRows(`${typeId}/rows`, rows, bag, put, refreshers));
            else this.flatTypeRows(rows, bag, put, refreshers, body);
        }

        for (const sub of section.subsections ?? []) {
            if (settingsIdHidden(`${scope}.${settingsIdSlug(sub.title)}`, this.hiddenSettings)) continue;
            const rows = filterHiddenRows(sub.rows, scope, this.hiddenSettings);
            if (rows.length === 0) continue;
            const subMarker = this.section(sub.title);
            subMarker.dataset.sdStyle = typeId;
            subMarker.dataset.sdVisibility = section.visibility ?? 'active';
            subMarker.dataset.sdSub = '1';
            body.append(subMarker);
            body.append(this.groupedRows(`${typeId}/${sourceText(sub.title)}`, rows, bag, put, refreshers, sub.enableKey));
        }
        for (const r of refreshers) r();
    }

    /** The FLAT chart-type form: rows appended straight to the body (the pane grid wraps
     *  them), headings/headers as inline group titles, `when` gates refreshed live. */
    private flatTypeRows(
        rows: readonly SettingsRowDescriptor[],
        bag: Record<string, unknown>,
        put: (key: string, v: unknown) => void,
        refreshers: Array<() => void>,
        body: HTMLElement,
    ): void {
        const entries: Array<{ el: HTMLElement; when?: SettingsRowWhen }> = [];
        for (const r of rows) {
            const el = r.kind === 'heading' || r.kind === 'header' ? this.sectionTitle(r.label) : this.typeRow(r, bag, put, refreshers);
            entries.push({ el, when: r.when });
            body.append(el);
        }
        refreshers.push(() => {
            // A class, not inline display: the pane grid dissolves rows into
            // display:contents AFTER the first pass, which would wipe inline 'none'.
            for (const e of entries) e.el.classList.toggle('vela-sd-hide', !settingsRowVisible(e.when, bag));
        });
    }

    /**
     * One value row for a chart-type descriptor, writing through `put`. EVERY kind is
     * first reduced to the canonical composite shape ({@link normalizeSettingsRow}) and
     * rendered by the ONE path: optional leading toggle, then the ordered inline
     * controls in the control column. A control carrying its own `when` registers a
     * visibility refresher — it appears and disappears live as the bag changes,
     * independent of the row's gate — and is exempt from the toggle-off dim (it may
     * exist FOR the off state).
     */
    private typeRow(
        r: SettingsValueRow,
        bag: Record<string, unknown>,
        put: (key: string, v: unknown) => void,
        refreshers: Array<() => void>,
    ): HTMLElement {
        const n = normalizeSettingsRow(r);
        const controls: HTMLElement[] = [];
        for (const c of n.controls) {
            const el = this.inlineControl(c, bag, put, n.toggle !== undefined);
            // Keyed controls re-read the bag on every refresh ('vela-sync') — several
            // `when`-gated rows may share one key (a per-mode row set over one stored
            // state), and the hidden twins must not go stale when the visible one edits.
            if (c.kind !== 'hint') refreshers.push(() => el.dispatchEvent(new Event('vela-sync')));
            if (c.kind !== 'hint' && c.when) {
                el.dataset.sdSelfGated = '1';
                const when = c.when;
                refreshers.push(() => {
                    el.style.display = settingsRowVisible(when, bag) ? '' : 'none';
                });
            }
            controls.push(el);
        }
        if (n.toggle) {
            const t = n.toggle;
            const el = this.toggleRow(n.label, bag[t.key] as boolean, (v) => put(t.key, v), controls, () => bag[t.key] === true);
            refreshers.push(() => el.dispatchEvent(new Event('vela-sync')));
            return el;
        }
        return this.rowWith(n.label, controls);
    }

    /**
     * Build ONE inline control from its descriptor — the factory behind the composite
     * row path. `compact` narrows number inputs on toggle rows (80px) while standalone
     * rows keep the 100px kit column.
     */
    private inlineControl(
        c: SettingsInlineControl,
        bag: Record<string, unknown>,
        put: (key: string, v: unknown) => void,
        compact: boolean,
    ): HTMLElement {
        if (c.kind === 'hint') {
            const s = document.createElement('span');
            s.textContent = this.t(c.text);
            s.style.cssText = 'color:var(--vela-fg-muted);';
            return s;
        }
        if (c.kind === 'color') {
            return buildFieldControl({
                kind: 'color',
                theme: this.theme,
                get: () => bag[c.key] as string,
                onChange: (v) => put(c.key, v),
                title: this.t(c.label),
            }).el;
        }
        if (c.kind === 'width') {
            const def = typeof bag[c.key] === 'number' ? (bag[c.key] as number) : c.defval;
            return buildFieldControl({
                kind: 'width',
                theme: this.theme,
                get: () => (typeof bag[c.key] === 'number' ? (bag[c.key] as number) : def),
                onChange: (v) => put(c.key, v),
                title: this.t(c.label),
            }).el;
        }
        if (c.kind === 'select') {
            const def = typeof bag[c.key] === 'string' ? (bag[c.key] as string) : c.defval;
            return buildFieldControl({
                kind: 'select',
                options: normalizeSelectOptions(c.options).map(([value, label]) => ({ value, label: this.t(label) })),
                value: def,
                fill: false,
                theme: this.theme,
                title: this.t(c.label),
                onChange: (v) => put(c.key, v),
                sync: () => (typeof bag[c.key] === 'string' ? (bag[c.key] as string) : c.defval),
            }).el;
        }
        const def = typeof bag[c.key] === 'number' ? (bag[c.key] as number) : c.defval;
        return buildFieldControl({
            kind: 'number',
            value: def,
            min: c.min,
            max: c.max,
            step: c.step ?? 1,
            fill: false,
            commit: 'live',
            clamp: c.placeholder !== undefined,
            steppers: true,
            compact,
            title: this.t(c.label),
            placeholder: c.placeholder !== undefined ? this.t(c.placeholder) : undefined,
            emptyValue: c.placeholder !== undefined ? c.defval : undefined,
            onChange: (v) => put(c.key, v),
            sync: () => (typeof bag[c.key] === 'number' ? (bag[c.key] as number) : c.defval),
        }).el;
    }

    /**
     * The INSTANCE STRIP block: a tab per present instance (label, `×` on the active
     * removable one), a dashed `+` while an instance is still absent, and one
     * grouped-rows content per instance below — only the active tab's content shows.
     * Presence is the boolean at each instance's `enableKey`; the strip rebuilds on
     * every section edit, so gates elsewhere stay coherent.
     */
    private instancesBlock(
        typeId: string,
        instances: readonly ChartTypeSettingsInstance[],
        bag: Record<string, unknown>,
        put: (key: string, v: unknown) => void,
        refreshers: Array<() => void>,
    ): HTMLElement {
        const wrap = document.createElement('div');
        const strip = document.createElement('div');
        strip.className = 'vela-sd-itabs';
        // A lone always-present instance has nothing to switch or add — sections that
        // go structured purely for the group TOC get no one-tab strip.
        if (instances.length > 1 || instances[0]?.enableKey !== undefined) wrap.append(strip);
        const contents = instances.map((inst, i) => {
            const content = this.groupedRows(`${typeId}/#${i}`, inst.rows, bag, put, refreshers);
            wrap.append(content);
            return content;
        });

        const present = (inst: ChartTypeSettingsInstance): boolean => !inst.enableKey || bag[inst.enableKey] === true;
        const refresh = (): void => {
            let active = this.typeActiveInstance.get(typeId) ?? 0;
            if (!present(instances[active] ?? instances[0]!)) active = 0;
            this.typeActiveInstance.set(typeId, active);

            strip.replaceChildren();
            instances.forEach((inst, i) => {
                if (!present(inst)) return;
                const tab = document.createElement('button');
                tab.type = 'button';
                tab.className = 'vela-sd-itab' + (i === active ? ' on' : '');
                const lbl = document.createElement('span');
                lbl.textContent = this.t(inst.label);
                tab.append(lbl);
                if (i === active && inst.enableKey) {
                    const x = document.createElement('span');
                    x.className = 'vela-sd-ix';
                    x.textContent = '✕';
                    x.title = this.t(TEXT_STRIP.remove, { name: inst.label });
                    x.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.typeActiveInstance.set(typeId, 0);
                        put(inst.enableKey!, false); // put() re-runs every refresher, this one included
                    });
                    tab.append(x);
                }
                tab.addEventListener('click', () => {
                    this.typeActiveInstance.set(typeId, i);
                    refresh();
                });
                strip.append(tab);
            });
            const absent = instances.findIndex((inst) => !present(inst));
            if (absent >= 0) {
                const add = document.createElement('button');
                add.type = 'button';
                add.className = 'vela-sd-itab vela-sd-itab-add';
                add.textContent = '+';
                add.title = this.t(TEXT_STRIP.add, { name: instances[absent]!.label });
                add.addEventListener('click', () => {
                    this.typeActiveInstance.set(typeId, absent);
                    put(instances[absent]!.enableKey!, true);
                });
                strip.append(add);
            }
            contents.forEach((c, i) => c.classList.toggle('vela-sd-hide', i !== active));
        };
        refreshers.push(refresh);
        return wrap;
    }

    /**
     * A GROUPED rows pane: a TOC column of the group labels (from `heading` rows) and
     * ONE rows host holding every row — the active group's rows show, the rest hide.
     * Rows BEFORE the first heading are the always block, visible above every group.
     * `header` rows stay in the rows column as in-group subgroup titles (not TOC
     * entries). A group whose value rows are all gated out (or whose heading's own
     * `when` fails) leaves the TOC; the whole TOC hides when no group is live. The
     * rows host is tagged for `layoutSettingsGrids`, keeping one shared label column
     * across all groups.
     *
     * `enableKey` (optional): while that bag boolean is false, every row except the one
     * whose key matches is soft-disabled (visible but grayed / non-interactive) so the
     * pane stays browseable with the feature off.
     */
    private groupedRows(
        paneKey: string,
        rows: readonly SettingsRowDescriptor[],
        bag: Record<string, unknown>,
        put: (key: string, v: unknown) => void,
        refreshers: Array<() => void>,
        enableKey?: string,
    ): HTMLElement {
        const wrap = document.createElement('div');
        wrap.className = 'vela-sd-struct';
        const toc = document.createElement('div');
        toc.className = 'vela-sd-toc';
        const rowsHost = document.createElement('div');
        rowsHost.dataset.sdRowsHost = '1';
        rowsHost.style.cssText = 'flex:1 1 auto;min-width:0;';
        wrap.append(toc, rowsHost);

        const entries: Array<{ el: HTMLElement; when?: SettingsRowWhen; group: number; key?: string; header?: boolean }> = [];
        // A group's identity (the remembered active group) is its English title.
        const groups: string[] = [];
        const groupLabels: MessageLike[] = [];
        const groupWhens: Array<SettingsRowWhen | undefined> = [];
        let g = -1; // -1 = the always block before the first heading
        for (const r of rows) {
            if (r.kind === 'heading') {
                g = groups.length;
                groups.push(sourceText(r.label));
                groupLabels.push(r.label);
                groupWhens.push(r.when);
                continue; // headings live in the TOC, not the rows column
            }
            if (r.kind === 'header') {
                entries.push({ el: this.sectionTitle(r.label), when: r.when, group: g, header: true });
                rowsHost.append(entries[entries.length - 1]!.el);
                continue;
            }
            const el = this.typeRow(r, bag, put, refreshers);
            // The key an `enableKey` soft-disable matches: the row's boolean toggle
            // (composite rows carry it under `toggle`), else the row's own value key.
            const key = r.kind === 'row' ? r.toggle?.key : r.kind === 'range' ? undefined : r.key;
            entries.push({ el, when: r.when, group: g, key });
            rowsHost.append(el);
        }

        const refresh = (): void => {
            // Headers don't keep a TOC group alive — only value rows do.
            const live = groups.map((_, gi) =>
                settingsRowVisible(groupWhens[gi], bag)
                && entries.some((e) => e.group === gi && !e.header && settingsRowVisible(e.when, bag)));
            let activeIdx = groups.indexOf(this.typeActiveGroup.get(paneKey) ?? '');
            if (activeIdx < 0 || !live[activeIdx]) activeIdx = live.findIndex(Boolean);
            if (activeIdx >= 0) this.typeActiveGroup.set(paneKey, groups[activeIdx]!);

            toc.replaceChildren();
            groups.forEach((label, gi) => {
                if (!live[gi]) return;
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'vela-sd-toc-btn' + (gi === activeIdx ? ' on' : '');
                b.textContent = this.t(groupLabels[gi] ?? label);
                b.addEventListener('click', () => {
                    this.typeActiveGroup.set(paneKey, label);
                    refresh();
                });
                toc.append(b);
            });
            const anyGroup = live.some(Boolean);
            toc.classList.toggle('vela-sd-hide', !anyGroup);
            wrap.classList.toggle('no-toc', !anyGroup);

            const enabled = !enableKey || bag[enableKey] === true;
            for (let i = 0; i < entries.length; i++) {
                const e = entries[i]!;
                let visible = (e.group === -1 || e.group === activeIdx) && settingsRowVisible(e.when, bag);
                // A header with no visible content under it (until the next header /
                // group end) collapses so empty subgroups don't leave orphan titles.
                if (visible && e.header) {
                    let hasContent = false;
                    for (let j = i + 1; j < entries.length; j++) {
                        const n = entries[j]!;
                        if (n.group !== e.group || n.header) break;
                        if (settingsRowVisible(n.when, bag)) { hasContent = true; break; }
                    }
                    visible = hasContent;
                }
                e.el.classList.toggle('vela-sd-hide', !visible);
                // Soft-disable everything except the master toggle while the feature is off.
                e.el.classList.toggle('vela-sd-soft', visible && !enabled && e.key !== enableKey);
            }
        };
        refreshers.push(refresh);
        return wrap;
    }

    /** Vertical breathing space between row clusters — grouping reads from whitespace. */
    private separator(): HTMLElement {
        return fieldSeparator();
    }

    /** Wrap a pane (or a structured rows host) in the shared field grid. */
    private layoutSettingsGrids(pane: HTMLElement): void {
        if (pane.childElementCount === 0) return;
        const grid = fieldGrid({ variant: 'settings', mobile: this.mobileLayout });
        while (pane.firstChild) grid.appendChild(pane.firstChild);
        pane.appendChild(grid);
        for (const kid of [...grid.children] as HTMLElement[]) {
            if (kid.dataset.sdGroup !== undefined) this.flattenGroup(kid, grid);
        }
    }

    /** `display:contents` groups dissolve so their children land on the pane grid. */
    private flattenGroup(group: HTMLElement, grid: HTMLElement): void {
        group.style.display = 'contents';
        for (const kid of [...group.children] as HTMLElement[]) {
            if (kid.dataset.sdGroup !== undefined) this.flattenGroup(kid, grid);
        }
    }

    /** A bare color swatch (toggle-row right groups / swatch pairs). */
    private swatch(value: string, onChange: (v: string) => void, get?: () => string): HTMLElement {
        let current = value;
        return buildFieldControl({
            kind: 'color',
            theme: this.theme,
            get: () => (get ? get() : current),
            onChange: (v) => { current = v; onChange(v); },
        }).el;
    }

    /** A label row with arbitrary controls in the shared control column (no toggle). */
    private rowWith(label: MessageLike, controls: HTMLElement[]): HTMLElement {
        return fieldRow({ label: this.t(label), labelSize: 'sm', control: controls, className: 'vela-sd-row' });
    }

    /** A tab MARKER — the shell splits the linear build into panes at these. The tab's
     *  identity is its English title (what `section` arguments and the remembered active
     *  tab name); it shows translated. */
    private section(title: MessageLike): HTMLElement {
        const el = document.createElement('div');
        el.dataset.sdTab = sourceText(title);
        el.dataset.sdTabLabel = this.t(title);
        el.style.display = 'none';
        return el;
    }

    /** A display:contents wrapper grouping one price style's rows, so toggling it
     *  (contents ⇄ none) shows/hides the set without disturbing the body flex layout. */
    private group(): HTMLElement {
        const el = document.createElement('div');
        el.dataset.sdGroup = '';
        el.style.cssText = 'display:contents;';
        return el;
    }

    private colorRow(label: MessageLike, value: string, onChange: (v: string) => void): HTMLElement {
        let current = value;
        return fieldRow({
            label: this.t(label),
            labelSize: 'sm',
            fit: true,
            className: 'vela-sd-row',
            control: buildFieldControl({
                kind: 'color',
                theme: this.theme,
                get: () => current,
                onChange: (v) => { current = v; onChange(v); },
            }).el,
        });
    }

    /** A toggle row: the checkbox sits to the LEFT of its label (never in the control area).
     *  `info` (see {@link hint}) rides after the label. */
    private boolRow(label: MessageLike, value: boolean, onChange: (v: boolean) => void, info?: HTMLElement): HTMLElement {
        return this.toggleRow(label, value, onChange, [], undefined, info);
    }

    /** An enable row: checkbox + label in the label column, dependent controls in the
     *  shared control column; the control group dims and ignores input while the toggle
     *  is off. With `get`, the row re-reads its state on a 'vela-sync' event. */
    private toggleRow(label: MessageLike, value: boolean, onToggle: (v: boolean) => void, controls: HTMLElement[], get?: () => boolean, info?: HTMLElement): HTMLElement {
        return fieldRow({
            label: this.t(label),
            labelSize: 'sm',
            bool: controls.length === 0,
            toggle: { checked: value, onChange: onToggle, get },
            control: controls,
            info,
            className: controls.length === 0 ? 'vela-sd-bool' : 'vela-sd-row',
        });
    }

    /** The shared ⓘ hint after a row label (see {@link chromeHint}). Disposed with the dialog. */
    private hint(text: MessageLike): HTMLElement {
        const { el, dispose } = chromeHint(this.t(text), { host: this.container, theme: () => this.theme });
        this.hintTips.push(dispose);
        return el;
    }

    /** `unit` (optional) trails the input as muted text ("bars"); it receives the input's
     *  value as `count`, so its wording agrees with the number. */
    private numberRow(label: MessageLike, value: number, min: number, max: number, step: number, onChange: (v: number) => void, unit?: MessageLike): HTMLElement {
        const u = unit ? document.createElement('span') : null;
        const showUnit = (count: number): void => {
            if (u && unit) u.textContent = this.t(unit, { count });
        };
        const commit = (v: number): void => {
            showUnit(v);
            onChange(v);
        };
        const controls = [buildFieldControl({ kind: 'number', value, min, max, step, fill: false, commit: 'live', steppers: true, onChange: commit }).el];
        if (u) {
            showUnit(value);
            u.style.cssText = 'color:var(--vela-fg-muted);';
            controls.push(u);
        }
        return this.rowWith(label, controls);
    }

    /** A dropdown whose option values differ from their display labels. */
    private selectRowLabeled(
        label: MessageLike,
        value: string,
        options: readonly (readonly [string, MessageLike])[],
        onChange: (v: string) => void,
        /** Options listed but not selectable, with the tooltip saying why. */
        unavailable?: { ids: ReadonlySet<string>; title: MessageLike },
    ): HTMLElement {
        const off = unavailable && unavailable.ids.size > 0 ? { ids: unavailable.ids, title: this.t(unavailable.title) } : null;
        return fieldRow({
            label: this.t(label),
            labelSize: 'sm',
            className: 'vela-sd-row',
            control: buildFieldControl({
                kind: 'select',
                options: options.map(([v, l]) => (off?.ids.has(v) ? { value: v, label: this.t(l), disabled: true, title: off.title } : { value: v, label: this.t(l) })),
                value,
                fill: false,
                theme: this.theme,
                onChange,
            }).el,
        });
    }

    /** The shared zone catalog as labeled options, with the current value guaranteed
     *  present (so an externally-set custom zone still shows selected). */
    private timezoneOptions(current: string): readonly (readonly [string, string])[] {
        const i18n = this.i18n?.() ?? null;
        const options = TIMEZONES.map((t) => [t.value, tzMenuLabel(t.value, textOf(i18n, t.name), i18n)] as const);
        const normalized = normalizeTimezone(current);
        if (TIMEZONES.some((t) => t.value === normalized)) return options;
        return [[normalized, tzMenuLabel(normalized, normalized, i18n)] as const, ...options];
    }
}

/** Normalize a select descriptor's options to `[value, label]` pairs. */
function normalizeSelectOptions(options: readonly SettingsSelectOption[]): readonly (readonly [string, MessageLike])[] {
    return options.map((o) => (typeof o === 'string' ? [o, o] as const : o));
}

