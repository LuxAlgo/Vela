import type { VelaTheme } from '../../core/options';
import { msg } from '../../core/i18n/message';
import type { MessageLike } from '../../core/i18n/types';
import { samePresetValues, type IndicatorPreset, type IndicatorPresetValues, type IndicatorPresetsUi } from '../../core/indicator-presets';
import { applyChromeTokens } from './theme-tokens';
import { createButton } from '@luxalgo/vela-ui/button';
import { Popover, closeOpenPopovers } from '@luxalgo/vela-ui/popover';
import { css } from '@luxalgo/vela-ui/css';
import { t } from '@luxalgo/vela-ui/t';

export const TEMPLATES_MENU_TEXT = {
    templates: msg('chart.indicatorSettings.templates', 'Templates'),
    yourTemplates: msg('chart.indicatorSettings.yourTemplates', 'Your {name} templates'),
    saveAsTemplate: msg('chart.indicatorSettings.saveAsTemplate', 'Save as template…'),
    setAsDefault: msg('chart.indicatorSettings.setAsDefault', 'Set as default'),
    removeDefault: msg('chart.indicatorSettings.removeDefault', 'Remove default'),
    resetSettings: msg('chart.indicatorSettings.resetSettings', 'Reset settings'),
    defaultTag: msg('chart.indicatorSettings.defaultTag', 'Default'),
    deleteTemplate: msg('chart.indicatorSettings.deleteTemplate', 'Delete {name}'),
    templateName: msg('chart.indicatorSettings.templateName', 'Template name'),
    save: msg('chart.indicatorSettings.save', 'Save'),
    replace: msg('chart.indicatorSettings.replace', 'Replace'),
    cancel: msg('chart.indicatorSettings.cancel', 'Cancel'),
    replacesTemplate: msg('chart.indicatorSettings.replacesTemplate', 'Replaces your saved “{name}”'),
    replaceQuestion: msg('chart.indicatorSettings.replaceQuestion', 'Replace “{name}”?'),
    defaultSet: msg('chart.indicatorSettings.defaultSet', 'New {name} indicators will open with these settings'),
};
const TEXT = TEMPLATES_MENU_TEXT;

const STYLE_ID = 'vela-itm-styles';
const STYLE_REV = '1';

const CROSS = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="m4.5 4.5 7 7M11.5 4.5l-7 7"/></svg>';
const CHEVRON = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 9.5 3.5-3.5 3.5 3.5"/></svg>';

function ensureStyles(): void {
    if (typeof document === 'undefined') return;
    const existing = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
    if (existing?.dataset.rev === STYLE_REV) return;
    const s = existing ?? document.createElement('style');
    s.id = STYLE_ID;
    s.dataset.rev = STYLE_REV;
    s.textContent = css`@layer vela.chrome {

.vela-itm { min-width: 220px; max-width: 300px; padding: 4px; display: flex; flex-direction: column; gap: 1px; }
.vela-itm-list { display: flex; flex-direction: column; gap: 1px; max-height: 217px; overflow-y: auto; }
.vela-itm-cap { padding: 4px 8px 2px; font-size: 11px; color: ${t.fg.muted}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vela-itm-mi { all: unset; box-sizing: border-box; cursor: pointer; display: flex; align-items: center; gap: 8px; padding: 0 4px 0 8px; height: 30px; border-radius: ${t.radius.sm}; color: inherit; }
.vela-itm-mi:hover, .vela-itm-mi:focus-visible { background: ${t.hover.strong}; }
.vela-itm-mi[aria-checked='true'] { color: ${t.fg.bright}; font-weight: 600; }
.vela-itm-mi > .vela-itm-t { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vela-itm-tag { flex: none; font-size: 11px; font-weight: 400; line-height: 16px; padding: 0 5px; border-radius: ${t.radius.sm}; border: 1px solid ${t.border.strong}; color: ${t.fg.muted}; }
.vela-itm-x { all: unset; cursor: pointer; flex: none; width: 24px; height: 24px; border-radius: ${t.radius.sm}; display: flex; align-items: center; justify-content: center; color: ${t.fg.muted}; }
.vela-itm-x:hover { background: ${t.hover}; color: ${t.danger}; }
.vela-itm-sep { height: 1px; background: ${t.border}; margin: 4px 0; flex: none; }
.vela-itm-form { display: flex; flex-direction: column; gap: 6px; padding: 4px; }
.vela-itm-field { display: flex; gap: 6px; }
.vela-itm-field > input { flex: 1; min-width: 0; height: 28px; box-sizing: border-box; padding: 0 8px; border-radius: ${t.radius.md}; border: 1px solid ${t.border.strong}; background: transparent; color: inherit; font: inherit; outline: 2px solid transparent; }
.vela-itm-field > input:focus { border-color: ${t.selected.bg}; }
.vela-itm-note { font-size: 12px; color: ${t.fg.muted}; padding: 0 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vela-itm-q { font-weight: 600; padding: 2px 2px 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vela-itm-qbtns { display: flex; justify-content: flex-end; gap: 6px; }
.vela-itm-trigger svg { transition: transform ${t.dur.fast} ease; }
.vela-itm-trigger[aria-expanded='false'] svg { transform: rotate(180deg); }
}`;
    if (!existing) document.head.appendChild(s);
}

/** The footer button that opens the menu: "Templates" with a chevron. */
export function templatesTrigger(label: string, onClick: (button: HTMLButtonElement) => void): HTMLButtonElement {
    ensureStyles();
    const b = createButton({ text: label, variant: 'outline', onClick: () => onClick(b) }).el;
    b.classList.add('vela-itm-trigger');
    b.setAttribute('aria-haspopup', 'menu');
    b.setAttribute('aria-expanded', 'false');
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    icon.style.cssText = 'display:inline-flex;margin-inline-start:4px;';
    icon.innerHTML = CHEVRON;
    b.appendChild(icon);
    return b;
}

/** What the Templates menu works on. */
export interface TemplatesMenuOptions {
    theme: VelaTheme;
    t(m: MessageLike, values?: Record<string, string | number>): string;
    /** Where the menu may extend: the dialog. */
    boundary: HTMLElement | null;
    api: IndicatorPresetsUi;
    /** The indicator's key in {@link api}. */
    key: string;
    /** The indicator's name, as the dialog's title shows it. */
    name: string;
    /** The indicator's settings as the dialog shows them now. */
    current(): IndicatorPresetValues;
    /** Put these settings on the indicator; null puts back the ones it declares. */
    apply(values: IndicatorPresetValues | null): void;
    /** The current settings became the default (the menu is closed by then). */
    onDefaultSet(): void;
    /** Put the keyboard on the first row (opened from the keyboard). */
    focusFirst?: boolean;
}

/**
 * An indicator's Templates menu: its saved templates (click to apply, × to delete, the one
 * new copies start from tagged "Default"), then Save as template…, Set as default, Remove
 * default (when one is set) and Reset settings (to the default, else the indicator's own).
 */
export function openTemplatesMenu(anchor: HTMLElement, o: TemplatesMenuOptions): Popover {
    closeOpenPopovers();
    ensureStyles();
    const th = o.theme;
    const doc = anchor.ownerDocument;
    const pop = new Popover({
        trigger: anchor,
        theme: th,
        side: 'top',
        align: 'start',
        sideOffset: 6,
        collisionBoundary: o.boundary ?? 'viewport',
        boundaryInset: 4,
        onClose: () => {
            anchor.setAttribute('aria-expanded', 'false');
            const at = doc.activeElement;
            if (!at || at === doc.body || el.contains(at)) anchor.focus({ preventScroll: true });
        },
    });
    const el = pop.el;
    el.classList.add('vela-itm');
    el.setAttribute('role', 'menu');
    el.setAttribute('aria-label', o.t(TEXT.templates));
    el.style.cssText += `background:${th.background};border:1px solid var(--vela-border);border-radius:var(--vela-radius-lg);box-shadow:var(--vela-shadow);color:${th.textColor};font:13px ${th.fontFamily};pointer-events:auto;`;
    applyChromeTokens(el, th);
    el.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        const rows = [...el.querySelectorAll<HTMLElement>('.vela-itm-mi')];
        if (rows.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        const at = rows.indexOf(doc.activeElement as HTMLElement);
        const next = e.key === 'ArrowDown' ? (at + 1) % rows.length : (at <= 0 ? rows.length : at) - 1;
        rows[next]!.focus();
    });

    const close = (): void => pop.hide();

    /** Lay out the menu again, then put the keyboard on the named template or on the row at `focus`. */
    const fill = (focus?: string | number): void => {
        el.replaceChildren();
        const saved = o.api.templates(o.key);
        const def = o.api.defaultOf(o.key);
        const now = o.current();
        let namedRow: HTMLElement | null = null;
        if (saved.length > 0) {
            const cap = document.createElement('div');
            cap.className = 'vela-itm-cap';
            cap.textContent = o.t(TEXT.yourTemplates, { name: o.name });
            el.appendChild(cap);
            const list = document.createElement('div');
            list.className = 'vela-itm-list';
            for (const tpl of saved) {
                const row = templateRow(tpl, samePresetValues(tpl, now), def !== null && samePresetValues(tpl, def));
                if (typeof focus === 'string' && tpl.name.toLocaleLowerCase() === focus.toLocaleLowerCase()) namedRow = row;
                list.appendChild(row);
            }
            el.append(list, separator());
        }
        el.appendChild(action(TEXT.saveAsTemplate, () => showNameForm(), true));
        el.appendChild(
            action(TEXT.setAsDefault, () => {
                o.api.setDefault(o.key, o.current());
                close();
                o.onDefaultSet();
            }),
        );
        if (def) {
            el.appendChild(
                action(TEXT.removeDefault, () => {
                    const at = [...el.querySelectorAll('.vela-itm-mi')].length - 2;
                    o.api.setDefault(o.key, null);
                    fill(at);
                }),
            );
        }
        el.appendChild(
            action(TEXT.resetSettings, () => {
                close();
                o.apply(o.api.defaultOf(o.key));
            }),
        );
        if (pop.open) pop.reposition();
        const rows = [...el.querySelectorAll<HTMLElement>('.vela-itm-mi')];
        const target = typeof focus === 'string' ? namedRow : focus == null ? null : rows[Math.max(0, Math.min(focus, rows.length - 1))];
        target?.focus();
    };

    const templateRow = (tpl: IndicatorPreset, current: boolean, isDefault: boolean): HTMLElement => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'vela-itm-mi';
        row.setAttribute('role', 'menuitemradio');
        row.setAttribute('aria-checked', String(current));
        row.setAttribute('aria-keyshortcuts', 'Delete');
        const name = document.createElement('span');
        name.className = 'vela-itm-t';
        name.textContent = tpl.name;
        name.title = tpl.name;
        row.appendChild(name);
        if (isDefault) {
            const tag = document.createElement('span');
            tag.className = 'vela-itm-tag';
            tag.textContent = o.t(TEXT.defaultTag);
            row.appendChild(tag);
        }
        const x = document.createElement('span');
        x.className = 'vela-itm-x';
        x.setAttribute('role', 'button');
        x.setAttribute('aria-label', o.t(TEXT.deleteTemplate, { name: tpl.name }));
        x.innerHTML = CROSS;
        const remove = (): void => {
            const at = [...el.querySelectorAll('.vela-itm-mi')].indexOf(row);
            o.api.removeTemplate(o.key, tpl.name);
            fill(at);
        };
        x.addEventListener('click', (e) => {
            e.stopPropagation();
            remove();
        });
        row.addEventListener('keydown', (e) => {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key !== 'Delete' && e.key !== 'Backspace') return;
            e.preventDefault();
            e.stopPropagation();
            remove();
        });
        row.appendChild(x);
        row.addEventListener('click', () => {
            close();
            o.apply(tpl);
        });
        return row;
    };

    const action = (label: MessageLike, run: () => void, keepOpen = false): HTMLElement => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'vela-itm-mi';
        row.setAttribute('role', 'menuitem');
        const text = document.createElement('span');
        text.className = 'vela-itm-t';
        text.textContent = o.t(label);
        row.appendChild(text);
        row.addEventListener('click', (e) => {
            if (keepOpen) e.stopPropagation();
            run();
        });
        return row;
    };

    /** "Save as template…": a name field. A name already saved (any case) turns Save into
     *  Replace, which asks before it overwrites. */
    const showNameForm = (prefill = ''): void => {
        el.replaceChildren();
        const form = document.createElement('div');
        form.className = 'vela-itm-form';
        const field = document.createElement('div');
        field.className = 'vela-itm-field';
        const input = document.createElement('input');
        input.type = 'text';
        input.value = prefill;
        input.placeholder = o.t(TEXT.templateName);
        input.maxLength = 60;
        input.setAttribute('aria-label', o.t(TEXT.templateName));
        const note = document.createElement('div');
        note.className = 'vela-itm-note';
        note.setAttribute('aria-live', 'polite');
        const button = createButton({ text: o.t(TEXT.save), variant: 'default', size: 'sm', onClick: () => commit() }).el;
        button.style.height = '28px';
        const existing = (): IndicatorPreset | undefined => {
            const name = input.value.trim().toLocaleLowerCase();
            return name ? o.api.templates(o.key).find((t) => t.name.toLocaleLowerCase() === name) : undefined;
        };
        const sync = (): void => {
            const match = existing();
            button.textContent = o.t(match ? TEXT.replace : TEXT.save);
            note.textContent = match ? o.t(TEXT.replacesTemplate, { name: match.name }) : '';
            note.hidden = !match;
        };
        const commit = (): void => {
            const name = input.value.trim();
            if (!name) {
                input.focus();
                return;
            }
            const match = existing();
            if (match) {
                showReplaceQuestion(name, match.name);
                return;
            }
            o.api.saveTemplate(o.key, name, o.current());
            fill(name);
        };
        input.addEventListener('input', sync);
        input.addEventListener('keydown', (ev) => {
            ev.stopPropagation();
            if (ev.key === 'Enter') {
                ev.preventDefault();
                commit();
            } else if (ev.key === 'Escape') {
                ev.preventDefault();
                close();
            }
        });
        field.append(input, button);
        form.append(field, note);
        el.appendChild(form);
        sync();
        pop.reposition();
        input.focus();
        input.select();
    };

    /** "Replace “X”?" — Cancel goes back to the name field; Replace overwrites. */
    const showReplaceQuestion = (typed: string, savedName: string): void => {
        el.replaceChildren();
        const form = document.createElement('div');
        form.className = 'vela-itm-form';
        form.setAttribute('role', 'alertdialog');
        const q = document.createElement('div');
        q.className = 'vela-itm-q';
        q.id = `vela-itm-q-${Math.random().toString(36).slice(2)}`;
        q.textContent = o.t(TEXT.replaceQuestion, { name: savedName });
        form.setAttribute('aria-labelledby', q.id);
        const btns = document.createElement('div');
        btns.className = 'vela-itm-qbtns';
        const back = (): void => showNameForm(typed);
        const cancel = createButton({ text: o.t(TEXT.cancel), variant: 'outline', size: 'sm', onClick: back }).el;
        const replace = createButton({
            text: o.t(TEXT.replace),
            variant: 'destructive',
            size: 'sm',
            onClick: () => {
                o.api.saveTemplate(o.key, typed, o.current());
                fill(typed);
            },
        }).el;
        form.addEventListener('keydown', (ev) => {
            if (ev.key !== 'Escape') return;
            ev.preventDefault();
            ev.stopPropagation();
            back();
        });
        btns.append(cancel, replace);
        form.append(q, btns);
        el.appendChild(form);
        pop.reposition();
        cancel.focus();
    };

    fill();
    anchor.setAttribute('aria-expanded', 'true');
    pop.show();
    if (o.focusFirst) el.querySelector<HTMLElement>('.vela-itm-mi')?.focus();
    return pop;
}

function separator(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'vela-itm-sep';
    return el;
}
