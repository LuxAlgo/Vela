import type { VelaTheme } from '../../../core/options';
import { msg } from '../../../core/i18n/message';
import type { MessageLike } from '../../../core/i18n/types';
import type { Drawing, DrawingToolDefaults, DrawingToolTemplate } from '../../../core/drawings';
import { applyChromeTokens } from '../../shared/theme-tokens';
import { createButton } from '@luxalgo/vela-ui/button';
import { Popover, closeOpenPopovers } from '@luxalgo/vela-ui/popover';
import { css } from '@luxalgo/vela-ui/css';
import { t } from '@luxalgo/vela-ui/t';
import type { SettingsActions } from './DrawingSettingsPopup';

export const STYLE_MENU_TEXT = {
    styles: msg('drawing.settings.styles', 'Styles'),
    resetToDefault: msg('drawing.settings.resetToDefault', 'Reset to default'),
    saveAsStyle: msg('drawing.settings.saveAsStyle', 'Save as style…'),
    deleteStyle: msg('drawing.settings.deleteStyle', 'Delete {name}'),
    styleName: msg('drawing.settings.styleName', 'Style name'),
    save: msg('drawing.settings.save', 'Save'),
};
const TEXT = STYLE_MENU_TEXT;

const STYLE_ID = 'vela-dsm-styles';
const STYLE_REV = '4';

const CROSS = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="m4.5 4.5 7 7M11.5 4.5l-7 7"/></svg>';

function ensureStyles(): void {
    if (typeof document === 'undefined') return;
    const existing = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
    if (existing?.dataset.rev === STYLE_REV) return;
    const s = existing ?? document.createElement('style');
    s.id = STYLE_ID;
    s.dataset.rev = STYLE_REV;
    s.textContent = css`@layer vela.chrome {

.vela-dsp-menu { min-width: 220px; max-height: 320px; overflow-y: auto; padding: 4px; display: flex; flex-direction: column; gap: 1px; }
.vela-dsp-mi { all: unset; box-sizing: border-box; cursor: pointer; display: flex; align-items: center; gap: 8px; width: 100%; padding: 0 4px 0 8px; height: 30px; border-radius: ${t.radius.sm}; color: inherit; }
.vela-dsp-mi:hover, .vela-dsp-mi:focus-visible { background: ${t.hover.strong}; }
.vela-dsp-mi[aria-checked='true'] { color: ${t.fg.bright}; font-weight: 600; }
.vela-dsp-mi > .vela-dsp-mi-t { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vela-dsp-mi-x { all: unset; cursor: pointer; flex: none; width: 24px; height: 24px; border-radius: ${t.radius.sm}; display: flex; align-items: center; justify-content: center; color: ${t.fg.muted}; }
.vela-dsp-mi-x:hover { background: ${t.hover}; color: ${t.danger}; }
.vela-dsp-msep { height: 1px; background: ${t.border}; margin: 4px 0; }
.vela-dsp-mname { display: flex; gap: 6px; padding: 4px; }
.vela-dsp-mname > input { flex: 1; min-width: 0; height: 28px; box-sizing: border-box; padding: 0 8px; border-radius: ${t.radius.md}; border: 1px solid ${t.border.strong}; background: transparent; color: inherit; font: inherit; outline: 2px solid transparent; }
.vela-dsp-mname > input:focus { border-color: ${t.selected.bg}; }
}`;
    if (!existing) document.head.appendChild(s);
}

/** What a style menu works on, and how its opener follows along. */
export interface StyleMenuOptions {
    /** The chart host the menu stays inside. */
    host: HTMLElement;
    theme: VelaTheme;
    /** The opener's translator. */
    t(m: MessageLike, values?: Record<string, string | number>): string;
    /** The drawing as it is now (every edit replaces the instance). */
    live(): Drawing;
    actions: SettingsActions;
    /** Which edge of the trigger the menu lines up with. */
    align: 'start' | 'end';
    /** Put the keyboard on the first row (the menu was opened from the keyboard). */
    focusFirst?: boolean;
    /** A style was applied or the drawing went back to its defaults (the menu is closed by then).
     *  `restoreFocus` is true when keyboard focus was inside the menu before it closed. */
    onApplied(restoreFocus: boolean): void;
    /** The saved styles changed (one saved or deleted); the menu stays open. */
    onSavedChange?(): void;
    onClose?(): void;
}

/** The tool's saved looks. */
export function toolStyles(actions: SettingsActions): readonly DrawingToolTemplate[] {
    return actions.templates?.() ?? [];
}

/** A style's name as a menu shows it: translated when it carries a label, else as typed. */
export function styleName(tpl: DrawingToolTemplate, tr: StyleMenuOptions['t']): string {
    return tpl.label ? tr(tpl.label) : tpl.name;
}

/**
 * The style menu of a drawing: the looks saved for its tool (hover to preview, click
 * to apply), saving the current look under a name, and going back to the tool's defaults.
 * Opened from the settings panel's header and from the drawing's toolbar.
 */
export function openStyleMenu(anchor: HTMLElement, o: StyleMenuOptions): Popover {
    closeOpenPopovers();
    ensureStyles();
    const th = o.theme;
    const doc = anchor.ownerDocument;
    let outsideDismiss = false;
    const onDown = (e: Event): void => {
        const target = e.target as Node | null;
        outsideDismiss = target != null && !el.contains(target) && !anchor.contains(target);
    };
    const pop = new Popover({
        trigger: anchor,
        host: o.host,
        theme: th,
        position: 'absolute',
        collisionBoundary: o.host,
        boundaryInset: 4,
        viewportInset: 0,
        sideOffset: 6,
        align: o.align,
        zIndex: 6000,
        onClose: () => {
            doc.removeEventListener('pointerdown', onDown, true);
            o.actions.preview?.(null);
            anchor.setAttribute('aria-expanded', 'false');
            // The menu may already be gone (Escape, or a pick): hand focus back unless the user
            // clicked outside to move elsewhere.
            const at = doc.activeElement;
            if (!outsideDismiss && (!at || at === doc.body || el.contains(at))) anchor.focus();
            o.onClose?.();
        },
    });
    const el = pop.el;
    el.classList.add('vela-dsp-menu');
    el.setAttribute('role', 'menu');
    el.style.cssText += `background:${th.background};border:1px solid var(--vela-border);border-radius:var(--vela-radius-lg);box-shadow:var(--vela-shadow);color:${th.textColor};font:13px ${th.fontFamily};pointer-events:auto;`;
    applyChromeTokens(el, th);
    // Arrow keys walk the rows; the name field keeps its own keys.
    el.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        const rows = [...el.querySelectorAll<HTMLElement>('.vela-dsp-mi')];
        if (rows.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        const at = rows.indexOf(doc.activeElement as HTMLElement);
        const next = e.key === 'ArrowDown' ? (at + 1) % rows.length : (at <= 0 ? rows.length : at) - 1;
        rows[next]!.focus();
    });

    /** Lay the rows out again, then put the keyboard on the newly saved style (by name) or on the
     *  row now at `focus` (the one after a deleted style). */
    const fill = (focus?: string | number): void => {
        el.replaceChildren();
        const saved = toolStyles(o.actions);
        let namedRow: HTMLElement | null = null;
        const item = (tpl: DrawingToolTemplate): HTMLElement => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'vela-dsp-mi';
            // A radio item: assistive tech announces which style the drawing wears.
            row.setAttribute('role', 'menuitemradio');
            row.setAttribute('aria-checked', String(matchesTemplate(o.live(), tpl.settings)));
            row.setAttribute('aria-keyshortcuts', 'Delete');
            if (typeof focus === 'string' && tpl.name === focus) namedRow = row;
            const name = document.createElement('span');
            name.className = 'vela-dsp-mi-t';
            name.textContent = styleName(tpl, o.t);
            row.append(name);
            const x = document.createElement('span');
            x.className = 'vela-dsp-mi-x';
            x.setAttribute('role', 'button');
            x.setAttribute('aria-label', o.t(TEXT.deleteStyle, { name: styleName(tpl, o.t) }));
            x.innerHTML = CROSS;
            const remove = (): void => {
                const at = [...el.querySelectorAll('.vela-dsp-mi')].indexOf(row);
                o.actions.preview?.(null);
                o.actions.removeTemplate?.(tpl.name);
                fill(at);
                o.onSavedChange?.();
            };
            x.addEventListener('click', (e) => {
                e.stopPropagation();
                remove();
            });
            // The × is for the pointer; from the keyboard, Delete removes the focused style.
            row.addEventListener('keydown', (e) => {
                if (e.ctrlKey || e.metaKey || e.altKey) return;
                if (e.key !== 'Delete' && e.key !== 'Backspace') return;
                e.preventDefault();
                e.stopPropagation();
                remove();
            });
            row.appendChild(x);
            row.addEventListener('pointerenter', () => o.actions.preview?.(tpl.settings));
            row.addEventListener('pointerleave', () => o.actions.preview?.(null));
            row.addEventListener('click', () => {
                const restoreFocus = el.contains(doc.activeElement);
                o.actions.preview?.(null);
                pop.hide();
                o.actions.applyToolSettings?.(tpl.settings);
                o.onApplied(restoreFocus);
            });
            return row;
        };
        for (const tpl of saved) el.appendChild(item(tpl));
        if (saved.length) el.appendChild(separator());
        if (o.actions.saveTemplate) el.appendChild(saveRow(o, fill, () => pop.reposition()));
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.className = 'vela-dsp-mi';
        reset.setAttribute('role', 'menuitem');
        reset.appendChild(menuText(o.t(TEXT.resetToDefault)));
        reset.addEventListener('click', () => {
            const restoreFocus = el.contains(doc.activeElement);
            pop.hide();
            o.actions.resetSettings();
            o.onApplied(restoreFocus);
        });
        el.appendChild(reset);
        if (pop.open) pop.reposition();
        const rows = [...el.querySelectorAll<HTMLElement>('.vela-dsp-mi')];
        const target = typeof focus === 'string' ? (namedRow ?? el.querySelector<HTMLElement>('[aria-checked="true"]')) : focus == null ? null : rows[Math.min(focus, rows.length - 1)];
        target?.focus();
    };
    fill();
    anchor.setAttribute('aria-expanded', 'true');
    doc.addEventListener('pointerdown', onDown, true);
    pop.show();
    if (o.focusFirst) el.querySelector<HTMLElement>('.vela-dsp-mi')?.focus();
    return pop;
}

/** "Save as style…": a menu row that turns into a name field. */
function saveRow(o: StyleMenuOptions, refill: (savedName: string) => void, reposition: () => void): HTMLElement {
    const wrap = document.createElement('div');
    const start = document.createElement('button');
    start.type = 'button';
    start.className = 'vela-dsp-mi';
    start.setAttribute('role', 'menuitem');
    start.appendChild(menuText(o.t(TEXT.saveAsStyle)));
    start.addEventListener('click', (e) => {
        e.stopPropagation();
        const form = document.createElement('div');
        form.className = 'vela-dsp-mname';
        const input = document.createElement('input');
        input.type = 'text';
        input.placeholder = o.t(TEXT.styleName);
        input.maxLength = 60;
        input.setAttribute('aria-label', o.t(TEXT.styleName));
        const save = createButton({ text: o.t(TEXT.save), variant: 'default', size: 'sm', onClick: () => commit() }).el;
        save.style.height = '28px';
        const commit = (): void => {
            const name = input.value.trim();
            if (!name) return;
            o.actions.saveTemplate?.(name);
            refill(name);
            o.onSavedChange?.();
        };
        input.addEventListener('keydown', (ev) => {
            ev.stopPropagation();
            if (ev.key === 'Enter') commit();
        });
        form.append(input, save);
        wrap.replaceChildren(form);
        reposition();
        input.focus();
    });
    wrap.appendChild(start);
    return wrap;
}


function separator(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'vela-dsp-msep';
    return el;
}

/** A menu row's text, in the row's text slot. */
function menuText(text: string): HTMLElement {
    const span = document.createElement('span');
    span.className = 'vela-dsp-mi-t';
    span.textContent = text;
    return span;
}

/** Whether a drawing already wears a style: every setting the style names matches. */
export function matchesTemplate(d: Drawing, s: DrawingToolDefaults): boolean {
    const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const style = d.style as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(s.style ?? {})) if (!same(style[k], v)) return false;
    const text = (d.text ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(s.text ?? {})) if (!same(text[k], v)) return false;
    const props = d.serialize().props ?? {};
    for (const [k, v] of Object.entries(s.props ?? {})) if (!same(props[k], v)) return false;
    return Object.keys(s.style ?? {}).length + Object.keys(s.text ?? {}).length + Object.keys(s.props ?? {}).length > 0;
}
