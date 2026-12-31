import { inputVisible, joinMultiValue, parseMultiValue, type InputGroupHelp, type InputSchema, type InputValue, type SymbolPickerFn } from '../../core/model/inputs';
import type { VelaTheme } from '../../core/options';
import type { MessageLike, Translator } from '../../core/i18n/types';
import { msg, withValues } from '../../core/i18n/message';
import { textOf } from '../../core/i18n/text';
import { isDarkColor } from '../../core/color';
import { iconAt } from '../../core/icons';
import { applyChromeTokens, applyDialogTokens } from './theme-tokens';
import { openTemplatesMenu, templatesTrigger, TEMPLATES_MENU_TEXT } from './IndicatorTemplatesMenu';
import { captureValues } from '../../core/IndicatorPresetsControl';
import { presetValuesFor, type IndicatorPresetValues, type IndicatorPresetsUi } from '../../core/indicator-presets';
import { attachChromeTooltip, chromeHint } from './chrome-tooltip';
import { safeUrl } from '../../ui/sanitize-html';
import { toggleSelectList, type SelectOption } from '@luxalgo/vela-ui/select';
import { Popover, closeOpenPopovers, eventDismissedPopover, isPopoverOpen, openPopoverTrigger } from '@luxalgo/vela-ui/popover';
import { Dialog } from '@luxalgo/vela-ui/dialog';
import { createButton } from '@luxalgo/vela-ui/button';
import { Checkbox } from '@luxalgo/vela-ui/checkbox';
import { createTabs } from '@luxalgo/vela-ui/tabs';
import { DatePicker, normalizeDateInput } from '@luxalgo/vela-ui/date-picker';
import { fieldRow, fieldSection, buildFieldControl, fieldGridColumns, FIELD_GAP_PX } from '@luxalgo/vela-ui/field';
import { overlayScrollbarCss, FIELD_FOCUS_CSS, FIELD_FOCUS_RING } from '@luxalgo/vela-ui/styles';
import { withKitTranslator } from '@luxalgo/vela-ui/kit-text';
import { css } from '@luxalgo/vela-ui/css';
import { t } from '@luxalgo/vela-ui/t';


/** Emitted when the user edits an input in the in-chart settings dialog. */
export interface InputsUIChange {
    indicatorId: string;
    key: string;
    value: InputValue;
    /** What was edited: a script input (default) or a declaration prop (the "Properties" tab). */
    kind?: 'input' | 'prop';
}

/** The slice of a legend row the settings dialog needs. */
export interface IndicatorDialogRow {
    id: string;
    /** Dialog header — the same compact text the legend chip shows. */
    title: string;
    inputs: InputSchema[];
    values: Record<string, InputValue>;
    /** Declaration-props schema + values — rendered on the "Properties" tab. */
    props: InputSchema[];
    propValues: Record<string, InputValue>;
}

/** The settings-dialog tab hosting declaration props. */
export const PROPS_TAB = 'Properties';

/** An input decl as the dialog renders it — `prop` marks a declaration-prop entry:
 *  reads/writes route to `row.propValues` and its commits carry `kind: 'prop'`. */
type DialogDecl = InputSchema & { prop?: boolean };

/** The value bag a decl reads from / writes to (inputs vs declaration props). */
function bagOf(row: IndicatorDialogRow, decl: DialogDecl): Record<string, InputValue> {
    return decl.prop ? row.propValues : row.values;
}

export interface IndicatorDialogHost {
    container: HTMLElement;
    theme: () => VelaTheme;
    mobile: () => boolean;
    dialogHost: () => HTMLElement | null;
    symbolPicker: () => SymbolPickerFn | null;
    /** The chart's translator (the calendar's month names, week start and digits); absent = English. */
    i18n?: () => Translator | null;
    onChange: ((c: InputsUIChange) => void) | null;
    onBackdropClose: () => void;
    /** Saved settings: present, the footer's reset button becomes the Templates menu. */
    presets?: () => IndicatorPresetsUi | null;
}

const SOURCES = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'volume'];

const TEXT = {
    cancel: msg('chart.indicatorSettings.cancel', 'Cancel'),
    ok: msg('chart.indicatorSettings.ok', 'OK'),
    resetDefaults: msg('chart.indicatorSettings.resetDefaults', 'Reset defaults'),
    close: msg('chart.indicatorSettings.close', 'Close'),
    inputsTab: msg('chart.indicatorSettings.inputsTab', 'Inputs'),
    propertiesTab: msg('chart.indicatorSettings.propertiesTab', 'Properties'),
    openTimeList: msg('chart.indicatorSettings.openTimeList', 'Open time list'),
    openCalendar: msg('chart.indicatorSettings.openCalendar', 'Open calendar'),
    selectSymbol: msg('chart.indicatorSettings.selectSymbol', 'Select symbol…'),
    help: msg('chart.indicatorSettings.help', 'Help'),
    noneChecked: msg('chart.indicatorSettings.noneChecked', 'None'),
};

/**
 * Indicator settings dialog — tabbed live-edit form opened from the legend gear.
 * Cancel reverts to the open-time snapshot; Ok / × / backdrop / Esc keep live edits;
 * Reset defaults restores every input's declared `defval` (still cancelable).
 */
export class IndicatorInputsDialog {
    private dialog: HTMLElement | null = null;
    private backdrop: HTMLElement | null = null;
    private uiDialog: Dialog | null = null;
    openId: string | null = null;
    private row: IndicatorDialogRow | null = null;
    private snapshot: Record<string, InputValue> | null = null;
    private propSnapshot: Record<string, InputValue> | null = null;
    private dialogTips: Array<() => void> = [];
    /** Re-applies every `when` gate against current values; set while the dialog is open. */
    private refreshVisibility: (() => void) | null = null;
    private choicePop: Popover | null = null;
    private calendarPop: Popover | null = null;
    private calendarAnchor: HTMLElement | null = null;

    constructor(private readonly host: IndicatorDialogHost) {}

    /** The chart's translator, or null for English. */
    private get i18n(): Translator | null {
        return this.host.i18n?.() ?? null;
    }

    private t(m: MessageLike, values?: Record<string, string | number>): string {
        return textOf(this.i18n, m, values);
    }

    isOpen(): boolean {
        return this.dialog !== null;
    }

    private readonly onDialogKey = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') {
            // A nested dialog (such as a symbol picker) opened on top of this dialog owns
            // Escape — leave our dialog open until the user returns to it. Do NOT bail on
            // `e.defaultPrevented` alone: chart-container key handlers (e.g. clearing the
            // crosshair) call preventDefault() before the event reaches `document`.
            const targetDialog = (e.target as Element | null)?.closest('[role="dialog"]');
            if (targetDialog && targetDialog !== this.dialog) return;
            const doc = this.dialog?.ownerDocument ?? document;
            const hasDialogAbove = [...doc.querySelectorAll('[role="dialog"][data-state="open"]')].some(
                (el) => el !== this.dialog && (!this.dialog || !!(this.dialog.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)),
            );
            if (hasDialogAbove) return;
            e.preventDefault();
            if (isPopoverOpen()) { closeOpenPopovers(); return; }
            this.close();
        }
    };

    open(row: IndicatorDialogRow): void {
        // Kit controls built here (steppers, color pickers) speak the chart's language too.
        withKitTranslator(this.i18n, () => this.build(row));
    }

    /** External replacement establishes a new input baseline. Pending prop edits remain cancelable. */
    refreshInputs(row: IndicatorDialogRow): void {
        const propSnapshot = this.propSnapshot;
        this.open(row);
        this.propSnapshot = propSnapshot;
    }

    private build(row: IndicatorDialogRow): void {
        this.close();
        if (row.inputs.length === 0 && row.props.length === 0) return;
        this.row = row;
        this.openId = row.id;
        this.snapshot = { ...row.values };
        this.propSnapshot = { ...row.propValues };
        ensureDialogStyles();
        const t = this.host.theme();
        const host = this.host.dialogHost() ?? this.host.container;

        const i18n = this.i18n;
        const ui = new Dialog({
            host,
            title: row.title,
            ...(i18n ? { i18n } : {}),
            // Non-modal: live-edit dialog — a modal machine locks pointer events on the
            // whole body, killing the chart and the body-portaled popovers.
            modal: false,
            align: 'center',
            draggable: !this.host.mobile(),
            flush: true,
            variant: 'form',
            className: 'vela-ind-dialog',
            closeOnEscape: false,
            footer: (foot) => {
                foot.append(
                    this.presetsAction(row) ?? this.resetAction(),
                    this.dialogButton(this.t(TEXT.cancel), false, () => this.revertAndClose()),
                    this.dialogButton(this.t(TEXT.ok), true, () => this.close()),
                );
            },
            // Stale-guard: destroying a dialog fires its machine's onOpenChange(false)
            // asynchronously — after a reset rebuild that notification must not close
            // the replacement dialog.
            onOpenChange: (open) => { if (!open && this.uiDialog === ui) this.close(); },
        });
        applyDialogTokens([ui.backdrop, ui.positioner], host, t);
        applyChromeTokens(ui.panel, t);
        ui.panel.style.colorScheme = this.isDarkTheme() ? 'dark' : 'light';
        this.dialogTips.push(attachChromeTooltip(ui.panel.querySelector('.vela-dialog-close') as HTMLElement, {
            host: this.host.container,
            theme: () => this.host.theme(),
            text: () => this.t(TEXT.close),
        }));

        const tabDefs = tabInputs(row.inputs);
        if (row.props.length > 0) {
            // Props always render on the trailing "Properties" tab — an engine schema
            // carries no `tab=`, and a script input that DECLARES tab='Properties'
            // shares the tab rather than spawning a duplicate strip label.
            const propDecls: DialogDecl[] = row.props.map((p) => {
                const d: DialogDecl = { ...p, prop: true };
                delete d.tab;
                return d;
            });
            const existing = tabDefs.find((t) => t.name === PROPS_TAB);
            if (existing) existing.inputs.push(...propDecls);
            else tabDefs.push({ name: PROPS_TAB, inputs: propDecls });
        }
        const bodies: HTMLElement[] = [];
        const gates: VisibilityGate[] = [];
        const tabGates: Array<{ id: string; visible: VisibilityGate['visible'] }> = [];
        const showBody = (id: string): void => {
            bodies.forEach((body, i) => {
                body.style.display = String(i) === id ? 'grid' : 'none';
            });
        };
        const tabs = createTabs({
            variant: 'line',
            className: 'vela-ind-tabs',
            items: tabDefs.map((def, idx) => ({ value: String(idx), label: this.tabLabel(def.name) })),
            onValueChange: showBody,
        });
        for (const [idx, def] of tabDefs.entries()) {
            bodies.push(this.buildTabBody(def.inputs, row, gates));
            // The strip label leaves only when every input on the tab is gated out —
            // possible only when all of them carry a `when`.
            if (def.inputs.every((d) => d.when)) {
                tabGates.push({ id: String(idx), visible: (bag) => def.inputs.some((d) => inputVisible(d.when, bag)) });
            }
        }
        ui.body.appendChild(tabs.el);
        bodies.forEach((b, i) => {
            tabs.panel(String(i), b);
            ui.body.appendChild(b);
        });
        showBody(tabs.value ?? '0');
        const refresh = (): void => {
            const bag = valuesBag(row);
            for (const g of gates) g.el.style.display = g.visible(bag) ? '' : 'none';
            // Gating the ACTIVE tab out lands the user on the first live one.
            for (const g of tabGates) tabs.setHidden(g.id, !g.visible(bag));
        };
        this.refreshVisibility = refresh;
        refresh();

        const onBackdropDown = (e: Event): void => {
            if (e.target !== ui.backdrop && e.target !== ui.positioner) return;
            // An open portaled popover (color picker, select list, calendar) is part of
            // the dialog: the first outside click dismisses it, not the dialog itself.
            if (isPopoverOpen() || eventDismissedPopover(e)) {
                closeOpenPopovers();
                return;
            }
            this.close();
            this.host.onBackdropClose();
        };
        ui.backdrop.addEventListener('pointerdown', onBackdropDown);
        ui.positioner.addEventListener('pointerdown', onBackdropDown);
        this.uiDialog = ui;
        this.dialog = ui.panel;
        this.backdrop = ui.backdrop;
        ui.show();
        document.addEventListener('keydown', this.onDialogKey);
    }

    /** One tab's scrollable body — one shared grid so every group's controls share a
     *  left edge (a 100px number field lines up with a wider session/time pair). */
    private buildTabBody(inputs: InputSchema[], row: IndicatorDialogRow, gates: VisibilityGate[]): HTMLElement {
        const body = document.createElement('div');
        // `display:contents` on each group lets headers + rows participate in this
        // one grid; per-section grids would each pick their own control-column width.
        // overflow-x is pinned to hidden: `overflow-y:auto` alone would compute overflow-x
        // to auto too, and a transient sliver of horizontal overflow (layout settling, the
        // vertical scrollbar stealing width from the fit-content card) then flashes a
        // horizontal scrollbar across the bottom of the dialog.
        // overflow-anchor is OFF: Chrome's scroll anchoring miscompensates when a body-portaled
        // popover (color picker, select list) is swapped in one gesture, jumping this scroller
        // to its max — content here only scrolls when the user scrolls it.
        body.style.cssText = inputDialogBodyStyle(this.host.mobile());
        for (const group of groupInputs(inputs)) {
            const section = document.createElement('div');
            section.style.cssText = 'display:contents;';
            let header: HTMLElement | null = null;
            if (group.name) {
                header = fieldSection(group.label ? this.t(group.label) : group.name, {
                    variant: 'inputs',
                    first: body.childElementCount === 0,
                    info: group.help ? this.groupHelpMark(group.help) : undefined,
                });
                section.appendChild(header);
            }
            for (const inputRow of group.rows) {
                const el = this.buildInputRow(section, inputRow, row);
                if (inputRow.some((d) => d.when)) {
                    gates.push({ el, visible: (bag) => rowVisible(inputRow, bag) });
                }
            }
            // The heading follows its rows out only when every row can actually hide.
            if (header && group.rows.every((r) => r.every((d) => d.when))) {
                const rows = group.rows;
                gates.push({ el: header, visible: (bag) => rows.some((r) => rowVisible(r, bag)) });
            }
            body.appendChild(section);
        }
        return body;
    }

    close(): void {
        document.removeEventListener('keydown', this.onDialogKey);
        closeOpenPopovers();
        this.refreshVisibility = null;
        this.choicePop = null;
        this.calendarPop = null;
        this.calendarAnchor = null;
        for (const dispose of this.dialogTips.splice(0)) dispose(); // a tip open right now dies with its dialog
        const ui = this.uiDialog;
        this.uiDialog = null;
        this.backdrop = null;
        this.dialog = null;
        this.openId = null;
        this.row = null;
        this.snapshot = null;
        this.propSnapshot = null;
        ui?.destroy();
    }

    /** Restore every input and prop to its open-time value (re-running the indicator), then close. */
    private revertAndClose(): void {
        const row = this.row;
        const snap = this.snapshot;
        if (row && snap) {
            for (const inp of row.inputs) {
                const snapped = snap[inp.key];
                const before: InputValue = snapped !== undefined ? snapped : inp.defval;
                if (row.values[inp.key] !== before) {
                    row.values[inp.key] = before;
                    this.host.onChange?.({ indicatorId: row.id, key: inp.key, value: before });
                }
            }
        }
        const propSnap = this.propSnapshot;
        if (row && propSnap) {
            for (const p of row.props) {
                const snapped = propSnap[p.key];
                const before: InputValue = snapped !== undefined ? snapped : p.defval;
                if (row.propValues[p.key] !== before) {
                    row.propValues[p.key] = before;
                    this.host.onChange?.({ indicatorId: row.id, key: p.key, value: before, kind: 'prop' });
                }
            }
        }
        this.close();
    }

    /** The footer's reset button — same chip as Cancel, pinned to the LEFT edge
     *  (`margin-right:auto` against the footer's flex-end keeps Cancel/Ok right). */
    private resetAction(): HTMLButtonElement {
        const b = this.dialogButton(this.t(TEXT.resetDefaults), false, () => this.resetToDefaults());
        b.style.marginRight = 'auto';
        return b;
    }

    /** The footer's Templates menu, pinned to the LEFT edge like the reset button it replaces —
     *  null when the chart keeps no saved settings, or the indicator has no key yet. */
    private presetsAction(row: IndicatorDialogRow): HTMLButtonElement | null {
        const api = this.host.presets?.() ?? null;
        const key = api?.keyOf(row.id) ?? null;
        if (!api || !key) return null;
        const b = templatesTrigger(this.t(TEMPLATES_MENU_TEXT.templates), (button) => {
            if (button.getAttribute('aria-expanded') === 'true') {
                closeOpenPopovers();
                return;
            }
            const live = this.row;
            if (!live) return;
            openTemplatesMenu(button, {
                theme: this.host.theme(),
                t: (m, values) => this.t(m, values),
                boundary: this.dialog,
                api,
                key,
                name: live.title,
                current: () => captureValues(live.inputs.map((i) => i.key), live.values, live.props.map((p) => p.key), live.propValues),
                apply: (values) => this.applyValues(values),
                onDefaultSet: () => this.showNotice(this.t(TEMPLATES_MENU_TEXT.defaultSet, { name: live.title })),
            });
        });
        b.style.marginRight = 'auto';
        return b;
    }

    /** Restore every input to its declared default (re-running the indicator). */
    private resetToDefaults(): void {
        this.applyValues(null);
    }

    /** Put saved settings on the indicator — or, with null, every input's declared default —
     *  then re-open the form so each control re-reads the values (the same rebuild-after-reset
     *  move as the chart-settings dialog). The open-time snapshot survives the rebuild, so
     *  Cancel afterwards still reverts the whole session. */
    private applyValues(values: IndicatorPresetValues | null): void {
        const row = this.row;
        if (!row) return;
        const snap = this.snapshot;
        const propSnap = this.propSnapshot;
        const inputs = presetValuesFor(row.inputs, values?.inputs);
        for (const inp of row.inputs) {
            const next = inputs[inp.key]!;
            if (row.values[inp.key] !== next) {
                row.values[inp.key] = next;
                this.host.onChange?.({ indicatorId: row.id, key: inp.key, value: next });
            }
        }
        // Props fall back to their EFFECTIVE defaults (the script's declared value, else the
        // engine's) — the schema's defval already carries that resolution.
        const props = presetValuesFor(row.props, values?.props);
        for (const p of row.props) {
            const next = props[p.key]!;
            if (row.propValues[p.key] !== next) {
                row.propValues[p.key] = next;
                this.host.onChange?.({ indicatorId: row.id, key: p.key, value: next, kind: 'prop' });
            }
        }
        this.open(row);
        if (snap) this.snapshot = snap;
        if (propSnap) this.propSnapshot = propSnap;
    }

    /** A short confirmation over the bottom of the dialog, gone after a few seconds. */
    private showNotice(text: string): void {
        const panel = this.uiDialog?.panel;
        if (!panel) return;
        panel.querySelector('.vela-ind-notice')?.remove();
        const note = document.createElement('div');
        note.className = 'vela-ind-notice';
        note.setAttribute('role', 'status');
        note.textContent = text;
        panel.appendChild(note);
        const ui = this.uiDialog;
        setTimeout(() => {
            if (this.uiDialog === ui) note.remove();
        }, 3500);
    }

    /** Write one edit through: store it, notify the host, and re-apply the `when` gates. */
    private commit(row: IndicatorDialogRow, decl: DialogDecl, value: InputValue): void {
        bagOf(row, decl)[decl.key] = value;
        this.host.onChange?.({ indicatorId: row.id, key: decl.key, value, ...(decl.prop ? { kind: 'prop' as const } : {}) });
        this.refreshVisibility?.();
    }

    /** One settings row (or several `inline=` inputs) placed into a section's grid. */
    private buildInputRow(grid: HTMLElement, decls: InputSchema[], row: IndicatorDialogRow): HTMLElement {
        const idOf = (inp: InputSchema): string => `vela-inp-${row.id}-${inp.key}`;
        const append = (el: HTMLElement): HTMLElement => {
            grid.appendChild(el);
            return el;
        };

        if (decls.length > 1) {
            return append(fieldRow({
                label: '',
                inline: decls.map((d) => ({
                    label: nameOf(d, this.i18n) || undefined,
                    id: idOf(d),
                    control: this.buildControl(row, d, idOf(d)),
                    toggleFirst: d.type === 'bool',
                    fit: isFitControl(d),
                })),
                info: [...decls].reverse().find((d) => d.tooltip)?.tooltip
                    ? this.infoButton(this.tooltipOf([...decls].reverse().find((d) => d.tooltip)!))
                    : undefined,
            }));
        }

        const lead = decls[0]!;
        const id = idOf(lead);
        const info = lead.tooltip ? this.infoButton(this.tooltipOf(lead)) : undefined;

        if (lead.type === 'bool') {
            const current = Boolean(bagOf(row, lead)[lead.key] ?? lead.defval);
            return append(fieldRow({
                label: nameOf(lead, this.i18n),
                id,
                bool: true,
                info,
                toggle: {
                    id,
                    checked: current,
                    onChange: (v) => this.commit(row, lead, v),
                },
            }));
        }

        if (lead.type === 'text_area') {
            return append(fieldRow({
                label: nameOf(lead, this.i18n),
                id,
                stacked: true,
                info,
                control: this.buildControl(row, lead, id),
            }));
        }

        const fit = isFitControl(lead);
        const controlWidth = fit ? undefined : lead.type === 'symbol' ? SYMBOL_CONTROL_PX : CONTROL_PX;
        return append(fieldRow({
            label: nameOf(lead, this.i18n),
            id,
            fit,
            controlWidth,
            info,
            control: this.buildControl(row, lead, id),
        }));
    }

    /** Build the typed control for one input, committing edits live via `onChange`. */
    private buildControl(row: IndicatorDialogRow, inp: DialogDecl, id: string): HTMLElement {
        const current = bagOf(row, inp)[inp.key] ?? inp.defval;
        const emit = (value: InputValue): void => this.commit(row, inp, value);

        if (inp.type === 'bool') {
            return buildFieldControl({ kind: 'switch', id, checked: Boolean(current), onChange: (v) => emit(v) }).el;
        }
        if (inp.options && inp.options.length > 0) {
            const labels = inp.display?.options;
            const pairs = inp.options.map((o) => {
                const value = String(o);
                const label = labels?.[value];
                return { value, label: label ? this.t(label) : value };
            });
            if (inp.multiple && inp.type === 'string') return this.buildMultiSelect(id, inp, pairs, current, emit);
            return this.selectPairs(id, pairs, String(current), emit);
        }
        if (inp.type === 'source') return this.select(id, SOURCES, String(current), emit);
        if (inp.type === 'color') {
            return buildFieldControl({
                kind: 'color',
                id,
                theme: this.host.theme(),
                get: () => String(bagOf(row, inp)[inp.key] ?? inp.defval),
                onChange: (v) => emit(v),
                // An input change re-executes the script over its whole history: commit the
                // opacity drag once on release, not once per pointer move.
                commit: 'release',
            }).el;
        }
        if (inp.type === 'symbol') return this.buildSymbol(id, String(current), emit);
        if (inp.type === 'timeframe') return this.selectPairs(id, TIMEFRAME_OPTIONS.map((o) => ({ value: o.value, label: this.t(o.label) })), String(current), emit);
        if (inp.type === 'session') return this.buildSession(id, String(current), emit);
        if (inp.type === 'time') return this.buildTime(id, Number(current) || 0, emit);
        if (inp.type === 'text_area') {
            return buildFieldControl({
                kind: 'textarea',
                id,
                value: String(current),
                onChange: (v) => emit(v),
            }).el;
        }
        if (inp.type === 'int' || inp.type === 'float' || inp.type === 'price') {
            return buildFieldControl({
                kind: 'number',
                id,
                value: Number(current),
                min: inp.min,
                max: inp.max,
                step: inp.step ?? (inp.type === 'int' ? 1 : 0.1),
                integer: inp.type === 'int',
                commit: 'blur',
                onChange: (v) => emit(v),
            }).el;
        }
        return this.buildTextField(id, String(current), emit);
    }

    /** A plain text field that commits on blur / Enter (shared by string inputs and the pickerless symbol field). */
    private buildTextField(id: string, current: string, emit: (v: InputValue) => void): HTMLElement {
        return buildFieldControl({ kind: 'text', id, value: current, onChange: emit }).el;
    }

    /** An input's tooltip as the chart's language reads it. */
    private tooltipOf(inp: InputSchema): string {
        return inp.display?.tooltip ? this.t(inp.display.tooltip) : (inp.tooltip ?? '');
    }

    /** A tab's strip label: the built-in tabs read translated, a script's own tab names
     *  read as declared. */
    private tabLabel(name: string): string {
        if (name === DEFAULT_INPUT_TAB) return this.t(TEXT.inputsTab);
        if (name === PROPS_TAB) return this.t(TEXT.propertiesTab);
        return name;
    }

    /** The shared ⓘ hint carrying an input's `tooltip` (see {@link chromeHint}). */
    private infoButton(tooltip: string): HTMLElement {
        const { el, dispose } = chromeHint(tooltip, { host: this.host.container, theme: () => this.host.theme(), size: 18 });
        this.dialogTips.push(dispose);
        return el;
    }

    /** A section heading's help mark (`groupHelp`): its text as the tooltip, its URL opened in a
     *  new tab. A URL other than http(s) is never linked; with no text left either, no mark. */
    private groupHelpMark(help: InputGroupHelp): HTMLElement | undefined {
        const text = help.text ? this.t(help.text) : '';
        const href = help.url ? (safeUrl(help.url, true) ?? undefined) : undefined;
        if (!text && !href) return undefined;
        const { el, dispose } = chromeHint(text, {
            host: this.host.container,
            theme: () => this.host.theme(),
            size: 16,
            icon: 'help',
            href,
            label: this.t(TEXT.help),
        });
        this.dialogTips.push(dispose);
        return el;
    }

    /** A dropdown over plain string options (value === label) — a thin case of {@link selectPairs}. */
    private select(id: string, options: string[], current: string, emit: (v: InputValue) => void): HTMLElement {
        return this.selectPairs(id, options.map((o) => ({ value: o, label: o })), current, emit);
    }

    /** A dropdown whose visible labels differ from the committed values (label ≠ value pairs). */
    private selectPairs(id: string, pairs: readonly SelectOption[], current: string, onChange: (v: string) => void): HTMLElement {
        const select = buildFieldControl({
            kind: 'select',
            id,
            options: pairs,
            value: current,
            theme: this.host.theme(),
            list: this.listPopover(),
            onChange,
        }).el;
        return hugWidest(select, pairs.map((p) => p.label), this.host.mobile());
    }

    /**
     * A multi-select (`multiple` on a string input with options): a select-like field showing
     * the checked options' labels joined by the separator, opening a list of checkboxes.
     * Locked options are checked and disabled. The list stays open while the user toggles
     * (several picks are the point); each toggle commits the joined value at once, like a
     * single select's pick. Escape, Tab, an outside click or the field itself closes it.
     */
    private buildMultiSelect(id: string, inp: InputSchema, pairs: readonly SelectOption[], current: InputValue, emit: (v: InputValue) => void): HTMLElement {
        const sep = inp.multiple?.separator ?? '';
        const locked = new Set(inp.multiple?.locked ?? []);
        const labelOf = new Map(pairs.map((p) => [p.value, p.label]));
        let checked = parseMultiValue(inp, current);

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = id;
        btn.className = 'vela-ind-multi-trigger';
        btn.setAttribute('aria-haspopup', 'true');
        btn.setAttribute('aria-expanded', 'false');
        const text = document.createElement('span');
        text.className = 'vela-ind-multi-value';
        const chevron = document.createElement('span');
        chevron.className = 'vela-ind-multi-chevron';
        chevron.innerHTML = iconAt('chevron-down', 12);
        btn.append(text, chevron);
        const paint = (): void => {
            const shown = checked.map((v) => labelOf.get(v) ?? v).join(sep);
            text.textContent = shown || this.t(TEXT.noneChecked);
            text.toggleAttribute('data-placeholder', shown === '');
        };
        paint();

        const toggle = (value: string, on: boolean): void => {
            const next = new Set(checked);
            if (on) next.add(value);
            else next.delete(value);
            const joined = joinMultiValue(inp, next);
            checked = parseMultiValue(inp, joined);
            paint();
            emit(joined);
        };

        const open = (): void => {
            const boxes: Checkbox[] = [];
            const pop: Popover = new Popover({
                trigger: btn,
                theme: this.host.theme(),
                matchWidth: true,
                collisionBoundary: this.dialog ?? 'viewport',
                boundaryInset: 8,
                sideOffset: 4,
                className: 'vela-ind-multi',
                onClose: () => {
                    btn.setAttribute('aria-expanded', 'false');
                    const active = document.activeElement;
                    if (!active || active === document.body || pop.el.contains(active)) btn.focus({ preventScroll: true });
                    for (const box of boxes.splice(0)) box.destroy();
                },
                content: (el) => {
                    el.setAttribute('role', 'group');
                    if (document.getElementById(`${id}--title`)) el.setAttribute('aria-labelledby', `${id}--title`);
                    pairs.forEach((p, i) => {
                        const boxId = `${id}-opt-${i}`;
                        const row = document.createElement('div');
                        row.className = 'vela-ind-multi-row';
                        if (locked.has(p.value)) row.dataset.locked = '';
                        const box = new Checkbox({
                            id: boxId,
                            checked: checked.includes(p.value),
                            disabled: locked.has(p.value),
                            onCheckedChange: (on) => toggle(p.value, on),
                        });
                        boxes.push(box);
                        const label = document.createElement('label');
                        label.className = 'vela-ind-multi-label';
                        label.htmlFor = boxId;
                        label.textContent = p.label;
                        row.append(box.el, label);
                        // The row's own padding toggles too: the whole row is the target.
                        row.addEventListener('click', (e) => {
                            if (e.target === row) row.querySelector('input')?.click();
                        });
                        el.appendChild(row);
                    });
                    el.addEventListener('keydown', (e) => {
                        const inputs = [...el.querySelectorAll<HTMLInputElement>('input:not(:disabled)')];
                        const at = inputs.indexOf(document.activeElement as HTMLInputElement);
                        const focusAt = (i: number): void => {
                            e.preventDefault();
                            const next = inputs[(i + inputs.length) % inputs.length];
                            next?.focus({ preventScroll: true });
                            next?.closest('.vela-ind-multi-row')?.scrollIntoView?.({ block: 'nearest' });
                        };
                        if (e.key === 'ArrowDown') focusAt(at + 1);
                        else if (e.key === 'ArrowUp') focusAt(at < 0 ? -1 : at - 1);
                        else if (e.key === 'Home') focusAt(0);
                        else if (e.key === 'End') focusAt(-1);
                        else if (e.key === 'Enter' && at >= 0) {
                            e.preventDefault();
                            inputs[at]!.click();
                        } else if (e.key === 'Tab') {
                            // Focus goes back to the field, and the Tab moves on from there.
                            pop.hide();
                        }
                    });
                },
            });
            pop.show();
            btn.setAttribute('aria-expanded', 'true');
            pop.el.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus({ preventScroll: true });
        };

        // Suppress the default mousedown focus, as the kit select does: when this press
        // dismisses an open popover, Chrome's focus action can scroll the dialog body.
        btn.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            btn.focus({ preventScroll: true });
        });
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (openPopoverTrigger() === btn) closeOpenPopovers();
            else open();
        });
        btn.addEventListener('keydown', (e) => {
            if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && openPopoverTrigger() !== btn) {
                e.preventDefault();
                open();
            }
        });
        // As wide as the longest value it can show: every option checked.
        return hugWidest(btn, [pairs.map((p) => p.label).join(sep)], this.host.mobile());
    }

    /** `input.session` → two typeable HH:MM comboboxes committing a `HHMM-HHMM` session string. */
    private buildSession(id: string, current: string, emit: (v: InputValue) => void): HTMLElement {
        const [start, end] = sessionToTimes(current);
        const wrap = document.createElement('div');
        wrap.style.cssText = 'display:flex;align-items:center;gap:6px;flex:none;';
        let from = start;
        let to = end;
        const commit = (): void => emit(timesToSession(from, to));
        wrap.append(
            this.timeCombobox(id, from, 86, (v) => { from = v; commit(); }),
            this.timeCombobox(`${id}-end`, to, 86, (v) => { to = v; commit(); }),
        );
        return wrap;
    }

    /** `input.time` → a date picker + an HH:MM dropdown, committing an epoch-ms timestamp. */
    private buildTime(id: string, current: number, emit: (v: InputValue) => void): HTMLElement {
        const parts = timeParts(current);
        const wrap = document.createElement('div');
        wrap.style.cssText = 'display:flex;align-items:center;gap:6px;flex:none;';
        let date = parts.date;
        let time = parts.time;
        const commit = (): void => {
            if (!date) return; // no date chosen yet → nothing to commit
            const ms = Date.parse(`${date}T${time}:00`);
            if (Number.isFinite(ms)) emit(ms);
        };
        const dateField = this.dateField(id, date, (v) => { date = v; commit(); });
        const timeSel = this.timeCombobox(`${id}-time`, time, 86, (v) => { time = v; commit(); });
        wrap.append(dateField, timeSel);
        return wrap;
    }

    /** A fixed-width HH:MM combobox (typeable, plus a 30-minute-step dropdown) used by session + time. */
    private timeCombobox(id: string, current: string, width: number, onChange: (v: string) => void): HTMLElement {
        const wrap = document.createElement('div');
        wrap.className = 'vela-ind-combo';
        wrap.style.cssText = `position:relative;width:${width}px;flex:none;`;
        const input = document.createElement('input');
        input.type = 'text';
        input.id = id;
        input.value = current;
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.style.cssText = `${this.ctrlStyle()}padding-right:26px;`;
        const chevron = document.createElement('button');
        chevron.type = 'button';
        chevron.tabIndex = -1;
        chevron.className = 'vela-ind-combo-chevron';
        chevron.setAttribute('aria-label', this.t(TEXT.openTimeList));
        chevron.innerHTML = CLOCK_SVG;
        let value = current;
        const commitTyped = (): void => {
            const next = normalizeTimeInput(input.value);
            if (!next) { input.value = value; return; }
            input.value = next;
            if (next !== value) { value = next; onChange(next); }
        };
        input.addEventListener('blur', () => {
            // A click on the open list focuses the item, not the input — don't revert yet.
            if (isPopoverOpen()) return;
            commitTyped();
        });
        const pick = (v: string): void => {
            value = v;
            input.value = v;
            onChange(v);
        };
        const openList = (): void => {
            this.choicePop = toggleSelectList(wrap, TIME_OPTIONS, value, pick, {
                ...this.listPopover(),
                onClose: () => { this.choicePop = null; },
            });
        };
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); commitTyped(); input.blur(); }
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                openList();
            }
        });
        const open = (e: Event): void => {
            e.preventDefault();
            e.stopPropagation();
            openList();
        };
        // The field itself is the dropdown trigger — typing still works while the list is open.
        input.addEventListener('click', open);
        chevron.addEventListener('mousedown', (e) => e.preventDefault()); // keep input focused
        chevron.addEventListener('click', open);
        wrap.append(input, chevron);
        return wrap;
    }

    /** A typeable YYYY-MM-DD field that also opens a themed month calendar. */
    private dateField(id: string, current: string, onChange: (v: string) => void): HTMLElement {
        const wrap = document.createElement('div');
        wrap.className = 'vela-ind-combo';
        wrap.style.cssText = 'position:relative;width:128px;flex:none;';
        const input = document.createElement('input');
        input.type = 'text';
        input.id = id;
        input.value = current;
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.style.cssText = `${this.ctrlStyle()}padding-right:26px;`;
        const chevron = document.createElement('button');
        chevron.type = 'button';
        chevron.tabIndex = -1;
        chevron.className = 'vela-ind-combo-chevron';
        chevron.setAttribute('aria-label', this.t(TEXT.openCalendar));
        chevron.innerHTML = CALENDAR_SVG;
        let value = current;
        const commitTyped = (): void => {
            const next = normalizeDateInput(input.value);
            if (!next) { input.value = value; return; }
            input.value = next;
            if (next !== value) { value = next; onChange(next); }
        };
        input.addEventListener('blur', () => {
            if (isPopoverOpen()) return;
            commitTyped();
        });
        const pick = (v: string): void => {
            value = v;
            input.value = v;
            onChange(v);
        };
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); commitTyped(); input.blur(); }
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                this.openCalendar(wrap, value, pick);
            }
        });
        const open = (e: Event): void => {
            e.preventDefault();
            e.stopPropagation();
            if (openPopoverTrigger() === wrap) {
                closeOpenPopovers();
                return;
            }
            this.openCalendar(wrap, value, pick);
        };
        input.addEventListener('click', open);
        chevron.addEventListener('mousedown', (e) => e.preventDefault());
        chevron.addEventListener('click', open);
        wrap.append(input, chevron);
        return wrap;
    }

    /** Placement shared by the indicator dialog's dropdowns and the time combobox. */
    private listPopover(): { theme: VelaTheme; matchWidth: boolean; collisionBoundary: HTMLElement | 'viewport'; boundaryInset: number; sideOffset: number } {
        return {
            theme: this.host.theme(),
            matchWidth: true,
            collisionBoundary: this.dialog ?? 'viewport',
            boundaryInset: 8,
            sideOffset: 4,
        };
    }

    /** Open a themed month calendar under `anchor` — same surface + shadow as the choice list. */
    private openCalendar(anchor: HTMLElement, current: string, onPick: (iso: string) => void): void {
        const pop = new Popover({
            trigger: anchor,
            theme: this.host.theme(),
            className: 'vela-ind-cal',
            collisionBoundary: this.dialog ?? 'viewport',
            boundaryInset: 8,
            sideOffset: 4,
            onClose: () => {
                this.calendarPop = null;
                this.calendarAnchor = null;
            },
            content: (el) => {
                const picker = new DatePicker({
                    value: current,
                    i18n: this.host.i18n?.() ?? undefined,
                    onPick: (iso) => {
                        pop.hide();
                        onPick(iso);
                    },
                });
                el.append(picker.el);
            },
        });
        this.calendarPop = pop;
        this.calendarAnchor = anchor;
        pop.show();
    }

    /**
     * `input.symbol` → a field that opens the host's ticker-selection UI when a picker is wired
     * (the chosen symbol is written back), else a plain text field (type the ticker).
     */
    private buildSymbol(id: string, current: string, emit: (v: InputValue) => void): HTMLElement {
        const picker = this.host.symbolPicker();
        if (!picker) return this.buildTextField(id, current, emit);
        // Track the stored symbol so the picker is seeded with the actual value (not the
        // placeholder), and stays in sync after each pick for subsequent openings.
        let value = current;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = id;
        btn.style.cssText = `${this.ctrlStyle()}display:flex;align-items:center;cursor:pointer;text-align:left;`;
        const label = document.createElement('span');
        const syncLabel = (): void => {
            label.textContent = value || this.t(TEXT.selectSymbol);
            label.style.color = value ? '' : 'var(--vela-fg-muted)';
        };
        label.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        syncLabel();
        btn.append(label);
        btn.addEventListener('click', () => picker(value, (picked) => {
            if (!picked) return;
            value = picked;
            syncLabel();
            emit(picked);
        }));
        return btn;
    }

    /** Shared field chrome for text / number / select controls (fills its wrapper's width). */
    private ctrlStyle(): string {
        return 'width:100%;box-sizing:border-box;height:34px;background:transparent;border:1px solid var(--vela-border-strong);color:var(--vela-fg-bright);border-radius:6px;padding:0 8px;font-size:14px;font-family:inherit;outline:none;';
    }

    /** Whether the active theme is dark (drives the dialog's `color-scheme`). */
    private isDarkTheme(): boolean {
        return isDarkColor(this.host.theme().background);
    }

    private dialogButton(label: string, primary: boolean, onClick: () => void): HTMLButtonElement {
        return createButton({ text: label, variant: primary ? 'default' : 'outline', onClick }).el;
    }
}

/** The width of the dialog's control column: number and text fields, and a dropdown's minimum. */
const CONTROL_PX = 100;
/** Wider column for symbol inputs so qualified tickers (`BINANCE:ETHUSDT`) read cleanly. */
const SYMBOL_CONTROL_PX = 160;

/** Whether an input renders as a dropdown (single or multi-select); mirrors `buildControl`. */
function isSelectInput(inp: InputSchema): boolean {
    return inp.type !== 'bool' && ((inp.options?.length ?? 0) > 0 || inp.type === 'source' || inp.type === 'timeframe');
}

/** Controls that size themselves instead of sitting in the 100px column: swatches, toggles,
 *  multi-field pickers, and dropdowns (see {@link hugWidest}). */
function isFitControl(inp: InputSchema): boolean {
    return isSelectInput(inp) || inp.type === 'color' || inp.type === 'bool' || inp.type === 'session' || inp.type === 'time';
}

/**
 * Wrap a dropdown so it is as wide as its longest label: never narrower than the 100px
 * control column, never wider than the room its row leaves (the trigger ellipsizes past
 * that). A hidden sizer holds the labels; the wrapper's one `minmax(0,1fr)` track takes the
 * sizer's width as its preferred size yet lets the row shrink it, which a plain width would
 * not. On mobile the label column shares the row with it, so it stops at half the screen.
 */
function hugWidest(control: HTMLElement, labels: readonly string[], mobile: boolean): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'vela-ind-hug';
    if (mobile) wrap.dataset.mobile = '';
    const sizer = document.createElement('div');
    sizer.className = 'vela-ind-hug-sizer';
    sizer.setAttribute('aria-hidden', 'true');
    for (const label of labels) {
        const line = document.createElement('span');
        line.textContent = label;
        sizer.appendChild(line);
    }
    wrap.append(control, sizer);
    return wrap;
}

/**
 * Display name for an input: its `title` (its translated `display.title` when it has one, in
 * `i18n`'s language), first letter capitalized. A blank title yields no label (empty string) —
 * the Pine idiom for a companion `inline=` control (e.g. `input.timeframe('1', '')`). An omitted
 * title is already substituted with the input's key upstream in `mapInputs`, so a blank title
 * reaching here is an explicit "no label" rather than a missing one.
 */
export function nameOf(inp: InputSchema, i18n?: Translator | null): string {
    const t = inp.display?.title ? textOf(i18n, inp.display.title) : inp.title;
    return t.length > 0 ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

/** Label↔control and between-row rhythm of the indicator settings dialog. */
export const INPUT_DIALOG_GAP_PX = FIELD_GAP_PX;

/**
 * Inline style for one tab's scrollable settings grid.
 * `align-content:start` is load-bearing on mobile: the body flex-grows to fill the
 * fullscreen card, and grid's default stretch would inflate each row past the
 * {@link INPUT_DIALOG_GAP_PX} rhythm.
 */
export function inputDialogBodyStyle(mobile: boolean): string {
    const columns = fieldGridColumns('inputs', mobile);
    return (
        `padding:16px 20px;overflow-y:auto;overflow-x:hidden;overflow-anchor:none;` +
        `flex:1 1 auto;display:grid;grid-template-columns:${columns};` +
        `align-items:center;align-content:start;` +
        `column-gap:${INPUT_DIALOG_GAP_PX}px;row-gap:${INPUT_DIALOG_GAP_PX}px;`
    );
}

/** The settings-dialog tab hosting inputs that declare no `tab=`. */
export const DEFAULT_INPUT_TAB = 'Inputs';

/** One settings-dialog tab: its strip label and the inputs it hosts (declaration order). */
export interface InputTab {
    name: string;
    inputs: InputSchema[];
}

/**
 * Partition inputs into settings-dialog tabs. Inputs without a `tab=` land on the
 * default "Inputs" tab (an explicit `tab='Inputs'` merges with it), which leads the
 * strip whenever it has members; declared tabs follow in first-seen order. Within a
 * tab, declaration order is kept — `group=`/`inline=` layout happens per tab.
 */
export function tabInputs(inputs: InputSchema[]): InputTab[] {
    const byTab = new Map<string, InputSchema[]>();
    for (const inp of inputs) {
        const name = inp.tab && inp.tab.length > 0 ? inp.tab : DEFAULT_INPUT_TAB;
        if (!byTab.has(name)) byTab.set(name, []);
        byTab.get(name)!.push(inp);
    }
    const names = [...byTab.keys()];
    if (names.includes(DEFAULT_INPUT_TAB)) {
        names.splice(names.indexOf(DEFAULT_INPUT_TAB), 1);
        names.unshift(DEFAULT_INPUT_TAB);
    }
    return names.map((name) => ({ name, inputs: byTab.get(name)! }));
}

/** A dialog element shown only while `visible(bag)` holds — a gated row, group heading, or tab label. */
interface VisibilityGate {
    el: HTMLElement;
    visible: (bag: Record<string, InputValue>) => boolean;
}

/** A row shows while ANY of its `inline=` members' gates pass (a member with no gate always passes). */
function rowVisible(decls: InputSchema[], bag: Record<string, InputValue>): boolean {
    return decls.some((d) => inputVisible(d.when, bag));
}

/** Current values resolved for gate evaluation: the stored value, else the input's `defval`. */
function valuesBag(row: IndicatorDialogRow): Record<string, InputValue> {
    const bag: Record<string, InputValue> = {};
    for (const inp of row.inputs) bag[inp.key] = row.values[inp.key] ?? inp.defval;
    return bag;
}

interface InputGroup {
    name: string | null;
    /** The section heading's translatable text (its first member's `display.group`). */
    label?: MessageLike;
    /** The section heading's help mark (its first member's `groupHelp`). */
    help?: InputGroupHelp;
    rows: InputSchema[][];
}

/**
 * Bucket inputs into `group=` sections (first-seen order — a section appears at its first
 * member's position, ungrouped inputs stay where declared) and, within each, collapse
 * inputs that share an `inline=` id onto one row (Pine convention).
 */
function groupInputs(inputs: InputSchema[]): InputGroup[] {
    const order: (string | null)[] = [];
    const byGroup = new Map<string | null, InputSchema[]>();
    for (const inp of inputs) {
        const g = inp.group && inp.group.length > 0 ? inp.group : null;
        if (!byGroup.has(g)) {
            byGroup.set(g, []);
            order.push(g);
        }
        byGroup.get(g)!.push(inp);
    }
    return order.map((name) => {
        const members = byGroup.get(name)!;
        const label = members.find((m) => m.display?.group)?.display?.group;
        const help = members.find((m) => m.groupHelp)?.groupHelp;
        const rows: InputSchema[][] = [];
        const inlineRowIndex = new Map<string, number>();
        for (const inp of members) {
            const inline = inp.inline && inp.inline.length > 0 ? inp.inline : null;
            if (inline && inlineRowIndex.has(inline)) {
                rows[inlineRowIndex.get(inline)!]!.push(inp);
            } else {
                if (inline) inlineRowIndex.set(inline, rows.length);
                rows.push([inp]);
            }
        }
        return { name, ...(label ? { label } : {}), ...(help ? { help } : {}), rows };
    });
}

const CALENDAR_SVG = iconAt('calendar', 14);
const CLOCK_SVG = iconAt('clock', 14);

const DIALOG_STYLE_ID = 'vela-ind-dialog-styles';
/** Bump when the injected sheet's rules change so an already-mounted page refreshes them. */
const DIALOG_STYLE_REV = '33';
const LEGEND_ICON_PX = 16;

/** Inject the scoped styles inline cssText can't reach (color-swatch, focus ring, scrollbar). */
export function ensureDialogStyles(): void {
    if (typeof document === 'undefined') return;
    const existing = document.getElementById(DIALOG_STYLE_ID) as HTMLStyleElement | null;
    if (existing?.dataset.rev === DIALOG_STYLE_REV) return;
    const s = existing ?? document.createElement('style');
    s.id = DIALOG_STYLE_ID;
    s.dataset.rev = DIALOG_STYLE_REV;
    s.textContent = css`@layer vela.chrome {

.vela-ind-combo input{${FIELD_FOCUS_CSS}}
.vela-ind-dialog{position:relative}.vela-ind-notice{position:absolute;inset-inline:12px;bottom:60px;box-sizing:border-box;padding:8px 10px;border-radius:${t.radius.lg};border:1px solid ${t.border};background:${t.surface.elev};box-shadow:${t.shadow};font-size:12px;pointer-events:none;}
.vela-ind-combo input:hover{border-color:${t.fg.muted};}
.vela-ind-combo input:focus{${FIELD_FOCUS_RING}}
.vela-ind-combo-chevron{position:absolute;inset-inline-end:0;top:0;bottom:0;width:26px;border:none;background:transparent;color:inherit;opacity:0.55;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;}
.vela-ind-combo-chevron:hover{opacity:0.9;}
.vela-ind-cal{background:${t.bg};color:${t.fg};border:none;border-radius:${t.radius.md};box-shadow:${t.shadow};font:14px ${t.font};padding:10px 12px;user-select:none;}
${overlayScrollbarCss('.vela-dialog.vela-ind-dialog *')}
.vela-ind-tabs{padding:0 20px;flex:0 0 auto;}
.vela-ind-tabs>.vela-tab:only-child{cursor:default;}
.vela-ind-ctl,.vela-ind-close{background-color:transparent;color:inherit;transition:color ${t.dur.fast} ease,background-color ${t.dur.fast} ease;}
.vela-ind-ctl svg,.vela-ind-close svg{width:${LEGEND_ICON_PX}px;height:${LEGEND_ICON_PX}px;display:block;flex:none;stroke-width:1;}
.vela-ind-ctl:hover{background-color:${t.hover.strong};}
.vela-ind-close:hover{color:${t.danger} !important;background-color:${t.hover.strong};}
.vela-ind-fold{transition:border-color ${t.dur.fast} ease,opacity ${t.dur.fast} ease;}
.vela-ind-fold:hover{border-color:${t.border.strong};opacity:0.9;}
.vela-ind-hug{display:grid;grid-template-columns:minmax(0,1fr);min-width:${CONTROL_PX}px;}
.vela-ind-hug[data-mobile]{max-width:50vw;}
.vela-ind-hug-sizer{visibility:hidden;height:0;overflow:hidden;font-size:14px;}
.vela-ind-hug-sizer>span{display:block;height:0;white-space:nowrap;padding-inline:8px 26px;border-inline:1px solid transparent;}
.vela-ind-multi-trigger{position:relative;display:flex;align-items:center;width:100%;min-width:0;box-sizing:border-box;height:34px;padding-block:0;padding-inline:8px 26px;background:transparent;border:1px solid ${t.border.strong};border-radius:${t.radius.md};color:${t.fg.bright};font-size:14px;font-family:inherit;cursor:pointer;text-align:start;${FIELD_FOCUS_CSS}}
.vela-ind-multi-trigger:hover{border-color:${t.fg.muted};}
.vela-ind-multi-trigger:focus{${FIELD_FOCUS_RING}}
.vela-ind-multi-value{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.vela-ind-multi-value[data-placeholder]{color:${t.fg.muted};}
.vela-ind-multi-chevron{position:absolute;inset-inline-end:8px;top:50%;transform:translateY(-50%);display:flex;opacity:0.55;line-height:0;pointer-events:none;}
.vela-ind-multi{background:${t.bg};color:${t.fg};border-radius:${t.radius.md};box-shadow:${t.shadow};font:14px ${t.font};padding:4px;max-height:min(280px,50vh);overflow-y:auto;user-select:none;}
${overlayScrollbarCss('.vela-ind-multi')}
.vela-ind-multi-row{display:flex;align-items:center;gap:10px;padding-inline-start:10px;border-radius:${t.radius.sm};white-space:nowrap;cursor:pointer;}
.vela-ind-multi-row:hover,.vela-ind-multi-row:has([data-focus-visible]){background:${t.hover};}
.vela-ind-multi-label{flex:1;padding-block:7px;padding-inline:0 10px;cursor:inherit;}
.vela-ind-multi-row[data-locked]{cursor:default;}
.vela-ind-multi-row[data-locked]:hover{background:transparent;}
.vela-ind-multi-row[data-locked] .vela-ind-multi-label{color:${t.fg.muted};}
}`;
    if (!existing) document.head.appendChild(s);
}

const MINUTES = msg('chart.indicatorSettings.timeframe.minutes', '{count, plural, one {# minute} other {# minutes}}');
const HOURS = msg('chart.indicatorSettings.timeframe.hours', '{count, plural, one {# hour} other {# hours}}');

/** `input.timeframe` choices — label shown, Pine resolution string committed (`''` = chart's). */
const TIMEFRAME_OPTIONS: readonly { value: string; label: MessageLike }[] = [
    { value: '', label: msg('chart.indicatorSettings.timeframe.chart', 'Chart') },
    { value: '1', label: withValues(MINUTES, { count: 1 }) },
    { value: '3', label: withValues(MINUTES, { count: 3 }) },
    { value: '5', label: withValues(MINUTES, { count: 5 }) },
    { value: '15', label: withValues(MINUTES, { count: 15 }) },
    { value: '30', label: withValues(MINUTES, { count: 30 }) },
    { value: '45', label: withValues(MINUTES, { count: 45 }) },
    { value: '60', label: withValues(HOURS, { count: 1 }) },
    { value: '120', label: withValues(HOURS, { count: 2 }) },
    { value: '180', label: withValues(HOURS, { count: 3 }) },
    { value: '240', label: withValues(HOURS, { count: 4 }) },
    { value: 'D', label: msg('chart.indicatorSettings.timeframe.day', '1 day') },
    { value: 'W', label: msg('chart.indicatorSettings.timeframe.week', '1 week') },
    { value: 'M', label: msg('chart.indicatorSettings.timeframe.month', '1 month') },
];

/** HH:MM options at 30-minute steps (`00:00` … `23:30`) for the session + time dropdowns. */
const TIME_OPTIONS: readonly { value: string; label: string }[] = Array.from({ length: 48 }, (_, i) => {
    const hh = String(Math.floor(i / 2)).padStart(2, '0');
    const mm = i % 2 === 0 ? '00' : '30';
    const v = `${hh}:${mm}`;
    return { value: v, label: v };
});

export { normalizeDateInput };

/** Accept `HH:MM`, `H:MM`, or `HHMM` and return a padded `HH:MM`, or null if unusable. */
export function normalizeTimeInput(raw: string): string | null {
    const t = raw.trim();
    const m = /^(\d{1,2}):(\d{2})$/.exec(t) ?? /^(\d{2})(\d{2})$/.exec(t);
    if (!m) return null;
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh > 23 || mm > 59) return null;
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** Split a Pine `HHMM-HHMM` session into two `HH:MM` strings (defaults `09:00`–`16:00`). */
function sessionToTimes(session: string): [string, string] {
    const m = /^(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(session.trim());
    if (!m) return ['09:00', '16:00'];
    return [`${m[1]}:${m[2]}`, `${m[3]}:${m[4]}`];
}

/** Recombine two `HH:MM` strings into a Pine `HHMM-HHMM` session string. */
function timesToSession(start: string, end: string): string {
    return `${start.replace(':', '')}-${end.replace(':', '')}`;
}

/** Split an epoch timestamp (s or ms) into a `YYYY-MM-DD` date + a 30-min-snapped `HH:MM`. */
function timeParts(ts: number): { date: string; time: string } {
    if (!ts) return { date: '', time: '09:30' };
    const ms = ts < 1e12 ? ts * 1000 : ts; // Pine epochs may arrive in seconds
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return { date: '', time: '09:30' };
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const snapped = Math.round((d.getHours() * 60 + d.getMinutes()) / 30) * 30;
    const hh = String(Math.floor(snapped / 60) % 24).padStart(2, '0');
    const mm = String(snapped % 60).padStart(2, '0');
    return { date, time: `${hh}:${mm}` };
}

