// The three-dots drawer (mobile) — the catch-all for everything the hidden topbar and
// desktop bottombar used to carry: undo/redo/screenshot as an action row, then rows for
// chart type, the multi-chart layout (workspace shells), the side panels (data window,
// object tree, contributed), alerts, and every contributed topbar action. Chart type,
// layout and alerts open as IN-DRAWER sub-views with a back button — a drawer inside a
// drawer would stack sheets. Time zone lives on a long-press of the time axis (see
// `timezone-drawer.ts`), not here.
import { msg } from '../core/i18n/message';
import { eventTimeText, textOf } from '../core/i18n/text';
import type { MessageArgs, MessageLike, Translator } from '../core/i18n/types';
import { Drawer } from '@luxalgo/vela-ui/drawer';
import { iconEl } from '@luxalgo/vela-ui/icons';
import { injectChromeStyles } from '../ui/chromeStyles';
import { layoutGridCanvas, layoutGridLabel, paintLayoutGrid } from './layout-picker';
import { css } from '@luxalgo/vela-ui/css';
import { t } from '@luxalgo/vela-ui/t';

const TEXT = {
    compare: msg('widget.moreDrawer.compare', 'Compare symbol'),
    chartType: msg('widget.moreDrawer.chartType', 'Chart type'),
    layout: msg('widget.moreDrawer.layout', 'Layout'),
    alerts: msg('widget.moreDrawer.alerts', 'Alerts'),
    undo: msg('widget.moreDrawer.undo', 'Undo'),
    redo: msg('widget.moreDrawer.redo', 'Redo'),
    screenshot: msg('widget.moreDrawer.screenshot', 'Screenshot'),
    sync: msg('widget.moreDrawer.sync', 'Sync'),
    noAlerts: msg('widget.moreDrawer.noAlerts', 'No alerts yet.'),
    alert: msg('widget.moreDrawer.alert', '{title}: {message}'),
};

const STYLE_ID = 'vela-widget-more-drawer';
const CSS = css`@layer vela.chrome {

.vela-md-actions {
    display: flex;
    gap: 6px;
    padding: 2px 2px 10px;
    border-bottom: 1px solid ${t.border};
}
.vela-md-action {
    all: unset;
    box-sizing: border-box;
    flex: 1 1 0;
    min-height: 48px;
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    border-radius: 8px;
    font-size: 11px;
    color: ${t.fg};
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
}
.vela-md-action:active { background: ${t.hover}; }
.vela-md-action:disabled { opacity: 0.35; cursor: default; }
.vela-md-action .vela-icon { font-size: 17px; width: 17px; height: 17px; }
.vela-md-list { padding: 6px 0 4px; }
.vela-md-row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 46px;
    padding: 0 2px;
    border-radius: 8px;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
}
.vela-md-row:active { background: ${t.hover}; }
.vela-md-row[data-checked='1'] { background: ${t.hover.strong}; }
.vela-md-row[data-disabled] { opacity: 0.4; cursor: default; }
.vela-md-row[data-disabled]:active { background: transparent; }
.vela-md-row .vela-icon { flex: none; font-size: 17px; width: 17px; height: 17px; color: ${t.fg.muted}; }
.vela-md-row-label { flex: 1 1 auto; min-width: 0; font-size: 14px; color: ${t.fg.bright}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vela-md-row-value { flex: none; font-size: 13px; color: ${t.fg.muted}; }
.vela-md-back {
    all: unset;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 42px;
    padding: 0 2px;
    font-size: 14px;
    font-weight: 600;
    color: ${t.fg.bright};
    cursor: pointer;
    border-bottom: 1px solid ${t.border};
    width: 100%;
    box-sizing: border-box;
    -webkit-tap-highlight-color: transparent;
}
/* The layout sub-view's grid canvas, centered and touch-sized (the base .vela-lp-grid
   squares are popover-sized for a mouse). */
.vela-md-gridwrap { display: flex; justify-content: center; padding: 14px 0 10px; }
.vela-md-gridwrap .vela-lp-grid { grid-template-columns: repeat(4, 44px); grid-auto-rows: 44px; gap: 8px; }
.vela-md-section {
    padding: 12px 2px 4px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.4px;
    text-transform: uppercase;
    color: ${t.fg.muted};
}
.vela-md-empty { padding: 18px 2px; color: ${t.fg.muted}; font-size: 13px; }

}`;

export interface MoreDrawerAction {
    label: string;
    icon?: string;
    run: () => void;
}

export interface MoreDrawerOptions {
    host: HTMLElement;
    /** Omitted (with onRedo) ⇒ no undo/redo action buttons — the shell's topbar
     *  composition removed `'undo-redo'`; the keyboard chords are the shell's call. */
    onUndo?: () => void;
    onRedo?: () => void;
    /** Omitted ⇒ no screenshot action button (composition removed `'screenshot'`). */
    onScreenshot?: () => void;
    /** Omitted ⇒ no Compare symbol row (composition removed `'compare'`). */
    onCompare?: () => void;
    canUndo: () => boolean;
    canRedo: () => boolean;
    /** Chart style list + current selection (read live at open). An `unavailable` style is
     *  listed greyed, with `title` as its tooltip, and cannot be picked. */
    priceStyles: () => Array<{ id: string; label: string; icon?: string; unavailable?: boolean; title?: string }>;
    priceStyle: () => string;
    onPriceStyle: (id: string) => void;
    /** Docked side panels (built-in + contributed), toggled by id. */
    panels: () => Array<{ id: string; title: string; icon: string }>;
    onTogglePanel: (id: string) => void;
    /** Omitted ⇒ no Alerts row (composition removed `'alerts'`). */
    alerts?: () => Array<{ title: string; message: string; time: number }>;
    /** Contributed topbar actions, projected as plain rows at the end of the list. */
    actions: () => MoreDrawerAction[];
    /** Contributed PRIMARY actions (left cluster, menu-placed) — rows right after Layout. */
    primaryActions?: () => MoreDrawerAction[];
    /** Multi-chart layout switching (workspace shells) — the row is hidden when omitted.
     *  The sub-view carries the SAME surface as the desktop layout dropdown: the 4×4
     *  tap-to-apply grid canvas, the presets the canvas cannot express as rows, and the
     *  sync switches. Everything is read live at open. */
    layout?: {
        /** Current layout's canvas shape (null = a preset the canvas cannot express). */
        shape: () => { rows: number; cols: number } | null;
        /** Registered layouts NOT expressible on the canvas — rendered as labeled rows. */
        presets: () => Array<{ id: string; label: string; checked: boolean }>;
        onSelectGrid: (rows: number, cols: number) => void;
        onSelectPreset: (id: string) => void;
        syncs?: () => Array<{ id: string; label: string; checked: boolean }>;
        onToggleSync?: (id: string) => void;
        /** The current layout's 16px glyph (`<svg>` markup) for the Layout row. Omitted
         *  ⇒ the registered `'layout'` icon. */
        glyph?: () => string;
    };
    onOpenChange?: (open: boolean) => void;
    /** The shell's translator. Absent: English. */
    i18n?: Translator;
}

type MoreView = 'main' | 'style' | 'layout' | 'alerts';

export class MoreDrawer {
    private readonly drawer: Drawer;
    private view: MoreView = 'main';

    constructor(private readonly opts: MoreDrawerOptions) {
        injectChromeStyles(STYLE_ID, CSS, opts.host.ownerDocument);
        this.drawer = new Drawer({ host: opts.host, onOpenChange: opts.onOpenChange });
    }

    open(): void {
        this.view = 'main';
        this.render();
        this.drawer.show();
    }

    close(): void {
        this.drawer.hide();
    }

    destroy(): void {
        this.drawer.destroy();
    }

    private t(text: MessageLike, values?: MessageArgs): string {
        return textOf(this.opts.i18n, text, values);
    }

    private show(view: MoreView): void {
        this.view = view;
        this.render();
    }

    private render(): void {
        const doc = this.drawer.body.ownerDocument;
        this.drawer.body.replaceChildren();

        if (this.view !== 'main') {
            const back = doc.createElement('button');
            back.className = 'vela-md-back';
            back.appendChild(iconEl('chevron-left', doc));
            back.appendChild(doc.createTextNode(this.t(this.view === 'style' ? TEXT.chartType : this.view === 'layout' ? TEXT.layout : TEXT.alerts)));
            back.addEventListener('click', () => this.show('main'));
            this.drawer.body.appendChild(back);
        }

        if (this.view === 'main') this.renderMain(doc);
        else if (this.view === 'style') this.renderStyle(doc);
        else if (this.view === 'layout') this.renderLayout(doc);
        else this.renderAlerts(doc);
    }

    private row(doc: Document, label: string, opts: { icon?: string; glyph?: string; value?: string; chevron?: boolean; checked?: boolean; disabled?: boolean; title?: string; onClick: () => void }): HTMLElement {
        const el = doc.createElement('div');
        el.className = 'vela-md-row';
        if (opts.title) el.title = opts.title;
        if (opts.icon) {
            const icon = iconEl(opts.icon, doc);
            if (opts.glyph) icon.innerHTML = opts.glyph;
            el.appendChild(icon);
        }
        const text = doc.createElement('span');
        text.className = 'vela-md-row-label';
        text.textContent = label;
        el.appendChild(text);
        if (opts.value) {
            const value = doc.createElement('span');
            value.className = 'vela-md-row-value';
            value.textContent = opts.value;
            el.appendChild(value);
        }
        if (opts.checked) el.dataset.checked = '1';
        if (opts.chevron) el.appendChild(iconEl('chevron-right', doc));
        if (opts.disabled) {
            el.dataset.disabled = '';
            el.setAttribute('aria-disabled', 'true');
            return el;
        }
        el.addEventListener('click', opts.onClick);
        return el;
    }

    private renderMain(doc: Document): void {
        const actions = doc.createElement('div');
        actions.className = 'vela-md-actions';
        const action = (icon: string, label: MessageLike, enabled: boolean, run: () => void): void => {
            const b = doc.createElement('button');
            b.className = 'vela-md-action';
            b.disabled = !enabled;
            b.appendChild(iconEl(icon, doc));
            b.appendChild(doc.createTextNode(this.t(label)));
            b.addEventListener('click', () => {
                run();
                this.drawer.hide();
            });
            actions.appendChild(b);
        };
        if (this.opts.onUndo) action('undo', TEXT.undo, this.opts.canUndo(), this.opts.onUndo);
        if (this.opts.onRedo) action('redo', TEXT.redo, this.opts.canRedo(), this.opts.onRedo);
        if (this.opts.onScreenshot) action('camera', TEXT.screenshot, true, this.opts.onScreenshot);
        if (actions.childElementCount > 0) this.drawer.body.appendChild(actions);

        const list = doc.createElement('div');
        list.className = 'vela-md-list';
        if (this.opts.onCompare) {
            list.appendChild(
                this.row(doc, this.t(TEXT.compare), {
                    icon: 'circle-plus',
                    onClick: () => {
                        this.drawer.hide();
                        this.opts.onCompare?.();
                    },
                }),
            );
        }
        const current = this.opts.priceStyles().find((s) => s.id === this.opts.priceStyle());
        list.appendChild(this.row(doc, this.t(TEXT.chartType), { icon: 'style-line', value: current?.label, chevron: true, onClick: () => this.show('style') }));
        if (this.opts.layout) {
            const shape = this.opts.layout.shape();
            const value = shape ? layoutGridLabel(shape.cols, shape.rows, this.opts.i18n) : this.opts.layout.presets().find((p) => p.checked)?.label;
            list.appendChild(this.row(doc, this.t(TEXT.layout), { icon: 'layout', glyph: this.opts.layout.glyph?.(), value, chevron: true, onClick: () => this.show('layout') }));
        }
        for (const act of this.opts.primaryActions?.() ?? []) list.appendChild(this.actionRow(doc, act));
        for (const panel of this.opts.panels()) {
            list.appendChild(
                this.row(doc, panel.title, {
                    icon: panel.icon,
                    onClick: () => {
                        this.opts.onTogglePanel(panel.id);
                        this.drawer.hide();
                    },
                }),
            );
        }
        if (this.opts.alerts) {
            const alertCount = this.opts.alerts().length;
            list.appendChild(this.row(doc, this.t(TEXT.alerts), { icon: 'bell', value: alertCount > 0 ? String(alertCount) : undefined, chevron: true, onClick: () => this.show('alerts') }));
        }
        for (const act of this.opts.actions()) list.appendChild(this.actionRow(doc, act));
        this.drawer.body.appendChild(list);
    }

    /** A contributed action's row: closes the drawer, then runs it. An action that opens a sheet of its own would
     *  have it closed with the drawer the other way round. */
    private actionRow(doc: Document, act: MoreDrawerAction): HTMLElement {
        return this.row(doc, act.label, {
            icon: act.icon,
            onClick: () => {
                this.drawer.hide();
                act.run();
            },
        });
    }

    private renderStyle(doc: Document): void {
        const list = doc.createElement('div');
        list.className = 'vela-md-list';
        const current = this.opts.priceStyle();
        for (const style of this.opts.priceStyles()) {
            list.appendChild(
                this.row(doc, style.label, {
                    icon: style.icon,
                    checked: style.id === current,
                    disabled: style.unavailable,
                    title: style.title,
                    onClick: () => {
                        this.opts.onPriceStyle(style.id);
                        this.drawer.hide();
                    },
                }),
            );
        }
        this.drawer.body.appendChild(list);
    }

    private renderLayout(doc: Document): void {
        const layout = this.opts.layout;
        if (!layout) return;
        const list = doc.createElement('div');
        list.className = 'vela-md-list';
        // The desktop dropdown's grid canvas, touch-sized: the current rows×cols
        // rectangle is lit, a tap applies that grid immediately (no hover preview).
        const wrap = doc.createElement('div');
        wrap.className = 'vela-md-gridwrap';
        const { el: grid, squares } = layoutGridCanvas(doc, this.opts.i18n);
        paintLayoutGrid(squares, layout.shape());
        grid.addEventListener('click', (e) => {
            const sq = (e.target as Element | null)?.closest?.('.vela-lp-sq');
            if (!(sq instanceof HTMLButtonElement)) return;
            layout.onSelectGrid(Number(sq.dataset.r) + 1, Number(sq.dataset.c) + 1);
            this.drawer.hide();
        });
        wrap.appendChild(grid);
        list.appendChild(wrap);
        for (const preset of layout.presets()) {
            list.appendChild(
                this.row(doc, preset.label, {
                    checked: preset.checked,
                    onClick: () => {
                        layout.onSelectPreset(preset.id);
                        this.drawer.hide();
                    },
                }),
            );
        }
        const syncs = layout.syncs?.() ?? [];
        if (syncs.length > 0) {
            const heading = doc.createElement('div');
            heading.className = 'vela-md-section';
            heading.textContent = this.t(TEXT.sync);
            list.appendChild(heading);
            for (const s of syncs) {
                list.appendChild(
                    this.row(doc, s.label, {
                        checked: s.checked,
                        onClick: () => {
                            layout.onToggleSync?.(s.id);
                            this.render(); // a toggle stays in the drawer — reflect the flip in place
                        },
                    }),
                );
            }
        }
        this.drawer.body.appendChild(list);
    }

    private renderAlerts(doc: Document): void {
        const alerts = this.opts.alerts?.() ?? [];
        if (alerts.length === 0) {
            const empty = doc.createElement('div');
            empty.className = 'vela-md-empty';
            empty.textContent = this.t(TEXT.noAlerts);
            this.drawer.body.appendChild(empty);
            return;
        }
        const list = doc.createElement('div');
        list.className = 'vela-md-list';
        for (const a of alerts) {
            list.appendChild(this.row(doc, this.t(TEXT.alert, { title: a.title, message: a.message }), { value: eventTimeText(a.time, this.opts.i18n), onClick: () => undefined }));
        }
        this.drawer.body.appendChild(list);
    }
}
