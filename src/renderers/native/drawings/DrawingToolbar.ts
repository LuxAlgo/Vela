import { layerHost } from '@luxalgo/vela-ui/page-layer';
import type { VelaTheme } from '../../../core/options';
import type { DrawingTypeKey, SnapMode } from '../../../core/drawings';
import type { ToolbarDefinition, ToolGroup, ToolSection } from '../../../core/drawings';
import { icon } from '../../../core/icons';
import { applyChromeTokens } from '../../shared/theme-tokens';
import { attachChromeTooltip } from '../../shared/chrome-tooltip';
import { announceSurface } from '@luxalgo/vela-ui/surface-events';
import { holdForExit, type SurfaceExit } from '@luxalgo/vela-ui/surface-exit';
import { msg } from '../../../core/i18n/message';
import { textOf, upperCase } from '../../../core/i18n/text';
import type { MessageLike, Translator } from '../../../core/i18n/types';
import { css } from '@luxalgo/vela-ui/css';
import { t } from '@luxalgo/vela-ui/t';


const TEXT = {
    cursor: msg('drawing.toolbar.cursor', 'Cursor'),
    measure: msg('drawing.toolbar.measure', 'Measure'),
    eraser: msg('drawing.toolbar.eraser', 'Eraser (click/drag to delete)'),
    stay: msg('drawing.toolbar.stay', 'Stay in drawing mode'),
    sync: msg('drawing.toolbar.sync', 'Sync drawings on all charts'),
    collapse: msg('drawing.toolbar.collapse', 'Collapse toolbar'),
    expand: msg('drawing.toolbar.expand', 'Expand toolbar'),
    removeFavorite: msg('drawing.toolbar.removeFavorite', 'Remove from favorites'),
    addFavorite: msg('drawing.toolbar.addFavorite', 'Add to favorites'),
    more: msg('drawing.toolbar.more', '{tool} — more'),
    magnetSnap: msg('drawing.toolbar.magnetSnap', 'Magnet snap'),
    magnetOff: msg('drawing.toolbar.magnetSnapOff', 'Magnet snap: Off'),
    magnetWeak: msg('drawing.toolbar.magnetSnapWeak', 'Magnet snap: Weak'),
    magnetStrong: msg('drawing.toolbar.magnetSnapStrong', 'Magnet snap: Strong'),
    magnet: msg('drawing.toolbar.magnet', 'Magnet'),
    off: msg('drawing.toolbar.magnet.off', 'Off'),
    weak: msg('drawing.toolbar.magnet.weak', 'Weak'),
    strong: msg('drawing.toolbar.magnet.strong', 'Strong'),
};

/** Expanded bar width in px — a docked host's left-gutter reservation must match it. */
export const TOOLBAR_WIDTH = 44;
/** Collapsed-strip width in px — just the expand chevron. */
export const TOOLBAR_COLLAPSED_WIDTH = 16;
/** Space between the bar's edge and an open flyout: the clearance the topbar dropdowns
 *  keep below the topbar. */
const FLYOUT_GAP = 3;

/** Cosmetic/placement options — defaults reproduce the in-renderer docked bar exactly. */
export interface DrawingToolbarOptions {
    /** Border/divider color. Default: the theme's border color (follows theme swaps). */
    borderColor?: string;
    /** Bar width in px. In docked (`'absolute'`) use it MUST match the host renderer's
     *  left-gutter reservation ({@link TOOLBAR_WIDTH}, 44). Default 44. */
    width?: number;
    /** `'absolute'` (default): pinned over the renderer's left gutter. `'static'`: a
     *  normal column child — a workspace docks ONE shared bar in its own layout. */
    dock?: 'absolute' | 'static';
    /** Collapse/expand notification — a docked host resizes its gutter reservation to
     *  {@link TOOLBAR_COLLAPSED_WIDTH} / the full width (a static bar reflows on its own). */
    onCollapse?: (collapsed: boolean) => void;
    /** When given, a drawings-sync toggle renders below the stay button: enabled, every
     *  NEWLY CREATED drawing is copied onto the other linked charts and the set stays
     *  linked — edits and removals follow (a multi-chart host's concern — a
     *  single-chart bar omits the callback and never shows it). */
    onDrawingsSync?: (on: boolean) => void;
    /** The chart's (or the workspace's) translator, read each time the bar renders text.
     *  Absent: English. */
    i18n?: () => Translator;
}

/**
 * The vertical drawing toolbar (renderer chrome), docked as a flush bar in the left gutter. Each
 * {@link ToolGroup} is a cell: clicking the icon arms the group's last-used tool; a chevron beside
 * it — its own hover target, revealed on cell hover — opens a flyout listing the group's tools. A
 * cursor button returns to select/idle; measure/eraser modes sit at the bottom, and the magnet is a
 * cell whose chevron opens an Off/Weak/Strong menu (its icon toggles the last-used strength on/off).
 * Below the magnet, a stay-in-drawing-mode toggle keeps tools armed after each placement.
 * Hover and active tints are CSS-driven (`:hover` + `[data-active]`) so they never lag. Every
 * icon carries a themed tooltip (the chrome default 700ms dwell); a group cell's tip names the
 * tool its icon arms (the last-used one). Pure vanilla DOM on the host (a `pointer-events:auto`
 * island).
 */
export class DrawingToolbar {
    private readonly root: HTMLDivElement;
    private def: ToolbarDefinition = { groups: [] };
    private active: DrawingTypeKey | null = null;
    private readonly lastUsed = new Map<string, DrawingTypeKey>();
    /** FAVORITE tool types (core-authoritative; pushed via setFavorites). */
    private favorites = new Set<DrawingTypeKey>();
    /** Per-tool shortcut display strings (host-pushed via setShortcuts). */
    private shortcuts = new Map<DrawingTypeKey, string>();
    /** Star elements of the currently open flyout, by tool type (live-updated, never stale). */
    private readonly starEls = new Map<DrawingTypeKey, HTMLElement>();
    private flyout: HTMLDivElement | null = null;
    private flyoutOwnerId: string | null = null; // group id (or MAGNET_ID) whose flyout is open
    private flyoutCell: HTMLElement | null = null; // the cell the open flyout is anchored to
    /** Closed flyouts still playing their exit animation, by owner id — reopening the same
     *  owner takes its element back instead of stacking a second one on it. */
    private readonly exitingFlyouts = new Map<string, { fly: HTMLDivElement; exit: SurfaceExit }>();
    private readonly groupCells = new Map<string, HTMLElement>(); // the composite cell (hover/active bg + flyout anchor)
    private readonly groupIcons = new Map<string, HTMLButtonElement>(); // the icon button inside each cell
    private cursorBtn: HTMLButtonElement | null = null;
    private magnetCell: HTMLElement | null = null;
    private magnetIcon: HTMLButtonElement | null = null;
    private magnetMode: SnapMode = 'off';
    private lastMagnetOn: SnapMode = 'weak'; // strength restored when the magnet icon toggles back on
    private measureBtn: HTMLButtonElement | null = null;
    private measureActive = false;
    private eraserBtn: HTMLButtonElement | null = null;
    private eraserActive = false;
    private stayBtn: HTMLButtonElement | null = null;
    private stayActive = false;
    private syncBtn: HTMLButtonElement | null = null;
    private syncActive = false;
    private collapseBtn: HTMLButtonElement | null = null;
    private collapsed = false;
    private visible = false;
    private readonly tipText = new WeakMap<HTMLElement, string>(); // per-anchor tooltip text (magnet's changes with mode)
    /** Chrome-tooltip disposers — flushed whenever the cells are recreated (rebuild/destroy). */
    private tipDisposers: Array<() => void> = [];

    /** Explicit border override from options; `null` follows the live theme's border. */
    private readonly borderOverride: string | null;
    private readonly width: number;
    private readonly dock: 'absolute' | 'static';
    private readonly onCollapse: (collapsed: boolean) => void;
    private readonly onDrawingsSync: ((on: boolean) => void) | null;
    private readonly i18n: (() => Translator) | null;

    constructor(
        private readonly host: HTMLElement,
        private theme: VelaTheme,
        private readonly onArm: (type: DrawingTypeKey | null) => void,
        private readonly onMagnet: (mode: SnapMode) => void = () => {},
        private readonly onMeasure: () => void = () => {},
        private readonly onEraser: () => void = () => {},
        private readonly onToggleFavorite: (type: DrawingTypeKey, on: boolean) => void = () => {},
        private readonly onStayMode: (on: boolean) => void = () => {},
        options: DrawingToolbarOptions = {},
    ) {
        this.borderOverride = options.borderColor ?? null;
        this.width = options.width ?? TOOLBAR_WIDTH;
        this.dock = options.dock ?? 'absolute';
        this.onCollapse = options.onCollapse ?? (() => {});
        this.onDrawingsSync = options.onDrawingsSync ?? null;
        this.i18n = options.i18n ?? null;
        ensureStyles();
        this.root = document.createElement('div');
        this.root.className = 'vela-dtb';
        this.styleRoot();
        host.appendChild(this.root);
    }

    private t(m: MessageLike, values?: Record<string, string | number>): string {
        return textOf(this.i18n?.() ?? null, m, values);
    }

    /** Re-read every label in the current language (the chart's language changed). */
    relabel(): void {
        this.closeFlyout();
        this.rebuild();
    }

    /** Live divider/border ink — the option override, else the current theme's border
     *  (so a theme swap re-inks the bar without a rebuild option). */
    private get borderColor(): string {
        return this.borderOverride ?? this.theme.borderColor;
    }

    /** Flush vertical bar pinned to the left gutter (full height, right border, no card chrome).
     *  The shared tokens are written on the root so the scoped stylesheet drives every
     *  hover/active state without per-frame JS — and so a workspace can dock the bar outside a
     *  chart container and still resolve them. */
    private styleRoot(): void {
        const t = this.theme;
        applyChromeTokens(this.root, t);
        // Docked (default): pinned over the renderer's left gutter — width must match the
        // host's gutter reservation. Static: a normal column child (a workspace's
        // shared bar) — the host's own layout places it. Collapsed, the bar narrows to a
        // slim strip carrying only the expand chevron (the stylesheet hides the rest).
        const width = this.collapsed ? TOOLBAR_COLLAPSED_WIDTH : this.width;
        this.root.dataset.collapsed = this.collapsed ? '1' : '';
        const placement = this.dock === 'absolute'
            ? `position:absolute;left:0;top:0;height:100%;width:${width}px;z-index:21;`
            : `position:relative;height:100%;width:${width}px;flex:none;`;
        this.root.style.cssText =
            placement +
            `display:${this.visible ? 'flex' : 'none'};flex-direction:column;gap:4px;` +
            `padding:6px 0;box-sizing:border-box;background:${t.background};border-right:1px solid ${this.borderColor};color:var(--vela-fg-muted);` + // no h-padding → buttons span the bar width
            `pointer-events:auto;overflow-y:auto;overflow-x:hidden;`;
    }

    setDefinition(def: ToolbarDefinition): void {
        this.closeFlyout(); // it lists the previous definition's rows, anchored to a cell rebuilt below
        // A group with no tool and no action has nothing to arm and nothing to list.
        this.def = { groups: def.groups.filter((g) => g.tools.length > 0 || (g.actions?.length ?? 0) > 0) };
        for (const g of this.def.groups) {
            const first = g.tools[0];
            if (first && !this.lastUsed.has(g.id)) this.lastUsed.set(g.id, first.type);
        }
        this.rebuild();
    }

    /** Reflect the core's favorite set. An OPEN flyout updates its stars IN PLACE — starring
     *  is a side action, so it must never close the menu the user is still browsing. */
    setFavorites(types: readonly DrawingTypeKey[]): void {
        this.favorites = new Set(types);
        for (const [type, el] of this.starEls) this.paintStar(el, type);
    }

    /** Per-tool shortcut hints (pre-formatted display strings, e.g. `'Alt+T'`) shown at the
     *  right edge of the flyout rows, beside the favorite star. */
    setShortcuts(map: Readonly<Partial<Record<DrawingTypeKey, string>>>): void {
        this.shortcuts = new Map(Object.entries(map) as [DrawingTypeKey, string][]);
    }

    /** Paint one star for the current favorite state (filled + gold, or outline). */
    private paintStar(el: HTMLElement, type: DrawingTypeKey): void {
        const on = this.favorites.has(type);
        el.classList.toggle('vela-fav', on);
        el.setAttribute('aria-label', this.t(on ? TEXT.removeFavorite : TEXT.addFavorite));
        el.setAttribute('aria-pressed', on ? 'true' : 'false');
        el.innerHTML = sizedIcon(on ? STAR_FILLED_ICON : STAR_ICON);
    }

    setVisible(visible: boolean): void {
        this.visible = visible;
        this.root.style.display = visible ? 'flex' : 'none';
    }

    setActiveTool(type: DrawingTypeKey | null): void {
        this.active = type;
        if (type) {
            const group = this.def.groups.find((g) => g.tools.some((t) => t.type === type));
            if (group) {
                this.lastUsed.set(group.id, type);
                this.paintGroupIcon(group);
            }
        }
        this.closeFlyout();
        this.highlight();
    }

    setTheme(theme: VelaTheme): void {
        this.theme = theme;
        this.styleRoot();
        this.rebuild();
    }

    destroy(): void {
        this.closeFlyout();
        for (const { exit } of [...this.exitingFlyouts.values()]) exit.finish();
        for (const dispose of this.tipDisposers.splice(0)) dispose();
        this.root.remove();
    }

    // ── internals ──
    private rebuild(): void {
        for (const dispose of this.tipDisposers.splice(0)) dispose(); // the cells are recreated below
        this.root.replaceChildren();
        this.groupCells.clear();
        this.groupIcons.clear();
        this.cursorBtn = this.makeButton(CURSOR_ICON, this.t(TEXT.cursor), () => this.onCursorClick());
        this.root.appendChild(this.cursorBtn);
        if (this.def.groups.length > 0) this.root.appendChild(this.divider());
        for (const g of this.def.groups) {
            const cell = this.makeGroupCell(g);
            this.root.appendChild(cell);
            this.paintGroupIcon(g);
        }
        // Measure ruler + eraser + magnet — renderer-local modes, not persistent-drawing tools.
        this.root.appendChild(this.divider());
        this.measureBtn = this.makeButton(RULER_ICON, this.t(TEXT.measure), () => this.onMeasure());
        this.root.appendChild(this.measureBtn);
        this.eraserBtn = this.makeButton(ERASER_ICON, this.t(TEXT.eraser), () => this.onEraser());
        this.root.appendChild(this.eraserBtn);
        this.root.appendChild(this.makeMagnetCell());
        this.stayBtn = this.makeButton(STAY_ICON, this.t(TEXT.stay), () => this.toggleStay());
        this.root.appendChild(this.stayBtn);
        // Drawings-sync toggle — only a multi-chart host provides the callback.
        if (this.onDrawingsSync) {
            this.syncBtn = this.makeButton(SYNC_ICON, this.t(TEXT.sync), () => this.toggleDrawingsSync());
            this.root.appendChild(this.syncBtn);
        }
        // Collapse/expand toggle — pinned to the bottom; the only child a collapsed strip shows.
        this.collapseBtn = this.makeButton(COLLAPSE_ICON, this.t(TEXT.collapse), () => this.toggleCollapsed());
        this.collapseBtn.classList.add('vela-dtb-collapse');
        this.root.appendChild(this.collapseBtn);
        this.paintMeasure();
        this.paintEraser();
        this.paintMagnet();
        this.paintStay();
        this.paintDrawingsSync();
        this.paintCollapse();
        this.highlight();
    }

    /** Collapse to a slim expand-strip / restore the full bar, and tell the host so a
     *  docked renderer can resize its gutter reservation. */
    private toggleCollapsed(): void {
        this.collapsed = !this.collapsed;
        this.closeFlyout();
        this.styleRoot();
        this.paintCollapse();
        this.onCollapse(this.collapsed);
    }

    private paintCollapse(): void {
        const b = this.collapseBtn;
        if (!b) return;
        const label = this.t(this.collapsed ? TEXT.expand : TEXT.collapse);
        b.innerHTML = hitHtml(this.collapsed ? EXPAND_ICON : COLLAPSE_ICON, 12);
        b.setAttribute('aria-label', label);
        this.tipText.set(b, label);
    }

    /** A cell: a full-width icon button (arms/toggles the primary action) plus, when
     *  {@link opts.multi} is set, a chevron button absolutely pinned to the right. The icon spans the
     *  whole cell so its glyph stays centered in the bar (aligned with the single-icon buttons); the
     *  hover/active tint lives on a centered square (`.vela-dtb-hit`) that hugs the glyph, not the whole
     *  row. The chevron is its own hover target — revealed on cell hover, tinted only on its own hover. */
    private makeCell(
        label: string,
        opts: { iconSvg?: string; multi: boolean; onIcon: () => void; onArrow?: () => void },
    ): { cell: HTMLDivElement; icon: HTMLButtonElement; arrow: HTMLButtonElement | null } {
        const cell = document.createElement('div');
        cell.className = 'vela-dtb-cell';
        const icon = document.createElement('button');
        icon.type = 'button';
        icon.className = 'vela-dtb-icon';
        icon.setAttribute('aria-label', label);
        if (opts.iconSvg) icon.innerHTML = hitHtml(opts.iconSvg);
        icon.addEventListener('click', opts.onIcon);
        cell.appendChild(icon);
        let arrow: HTMLButtonElement | null = null;
        if (opts.multi && opts.onArrow) {
            const onArrow = opts.onArrow;
            arrow = document.createElement('button'); // its own hover target, hidden until the cell is hovered (CSS)
            arrow.type = 'button';
            arrow.className = 'vela-dtb-arrow';
            arrow.setAttribute('aria-label', this.t(TEXT.more, { tool: label }));
            arrow.innerHTML = arrowHitHtml(ARROW_ICON);
            arrow.addEventListener('click', (e) => {
                e.stopPropagation();
                onArrow();
            });
            cell.appendChild(arrow);
        }
        this.tipDisposers.push(
            attachChromeTooltip(cell, { host: this.host, theme: () => this.theme, text: () => this.tipText.get(cell) ?? label, placement: 'right' }),
        );
        return { cell, icon, arrow };
    }

    private makeGroupCell(g: ToolGroup): HTMLElement {
        // The chevron opens the menu beside an icon that arms a tool. Without a tool the icon
        // opens the menu itself, so it needs none.
        const multi = g.tools.length > 0 && g.tools.length + (g.actions?.length ?? 0) > 1;
        const { cell, icon } = this.makeCell(this.t(g.label), {
            multi,
            onIcon: () => this.onGroupIconClick(g),
            onArrow: multi ? () => this.onArrowClick(g) : undefined,
        });
        if (g.tools.length === 0) icon.setAttribute('aria-haspopup', 'menu');
        cell.dataset.group = g.id; // a host finds a group's cell by id, never by its label
        this.groupCells.set(g.id, cell);
        this.groupIcons.set(g.id, icon);
        return cell;
    }

    private makeMagnetCell(): HTMLElement {
        const { cell, icon } = this.makeCell(this.t(TEXT.magnetSnap), {
            iconSvg: MAGNET_ICON,
            multi: true,
            onIcon: () => this.toggleMagnet(),
            onArrow: () => this.onMagnetArrowClick(),
        });
        this.magnetCell = cell;
        this.magnetIcon = icon;
        return cell;
    }

    /** Cursor returns to select/idle: an active measure/eraser mode exits through its own
     *  toggle callback (disarming a tool via `onArm(null)` alone can't — the host treats a
     *  null arm as a no-op side effect of entering those modes), then the tool disarms. */
    private onCursorClick(): void {
        if (this.measureActive) this.onMeasure();
        if (this.eraserActive) this.onEraser();
        this.onArm(null);
    }

    /** Clicking the icon arms the group's last-used tool (it does NOT open the flyout). A
     *  group with no tool yet has only its menu to offer, so there the icon toggles it. */
    private onGroupIconClick(group: ToolGroup): void {
        if (group.tools.length === 0) {
            this.onArrowClick(group);
            return;
        }
        const type = this.toolOf(group)?.type;
        if (type) this.onArm(type);
    }

    /** The tool the group's icon shows and arms: its last-used one while that tool is still
     *  listed, else its first. */
    private toolOf(group: ToolGroup): ToolGroup['tools'][number] | undefined {
        const type = this.lastUsed.get(group.id);
        return group.tools.find((t) => t.type === type) ?? group.tools[0];
    }

    /** Clicking the chevron toggles the group's flyout (same group → close; another → switch). */
    private onArrowClick(group: ToolGroup): void {
        const wasOpen = this.flyoutOwnerId === group.id;
        this.closeFlyout();
        if (!wasOpen) this.openGroupFlyout(group);
    }

    /** The magnet icon toggles the last-used strength on/off; the chevron opens the strength menu. */
    private toggleMagnet(): void {
        this.applyMagnet(this.magnetMode === 'off' ? this.lastMagnetOn : 'off');
    }

    private onMagnetArrowClick(): void {
        const wasOpen = this.flyoutOwnerId === MAGNET_ID;
        this.closeFlyout();
        if (!wasOpen) this.openMagnetFlyout();
    }

    /** Set the magnet mode, notify the renderer, and repaint (used by the menu + icon toggle). */
    private applyMagnet(mode: SnapMode): void {
        this.magnetMode = mode;
        if (mode !== 'off') this.lastMagnetOn = mode;
        this.onMagnet(mode);
        this.paintMagnet();
        this.highlight();
    }

    /** Reflect the magnet mode externally (e.g. if set programmatically) without notifying back. */
    setMagnetMode(mode: SnapMode): void {
        this.magnetMode = mode;
        if (mode !== 'off') this.lastMagnetOn = mode;
        this.paintMagnet();
        this.highlight();
    }

    /** Highlight the Measure ruler button while the transient ruler is armed. */
    setMeasureActive(active: boolean): void {
        this.measureActive = active;
        this.paintMeasure();
        this.highlight();
    }

    private paintMeasure(): void {
        const b = this.measureBtn;
        if (!b) return;
        b.dataset.active = this.measureActive ? '1' : '';
    }

    /** Highlight the Eraser button while erase mode is active. */
    setEraserActive(active: boolean): void {
        this.eraserActive = active;
        this.paintEraser();
        this.highlight();
    }

    private paintEraser(): void {
        const b = this.eraserBtn;
        if (!b) return;
        b.dataset.active = this.eraserActive ? '1' : '';
    }

    private paintMagnet(): void {
        const cell = this.magnetCell;
        const icon = this.magnetIcon;
        if (!cell || !icon) return;
        this.tipText.set(cell, this.t(this.magnetMode === 'off' ? TEXT.magnetOff : this.magnetMode === 'weak' ? TEXT.magnetWeak : TEXT.magnetStrong));
        const on = this.magnetMode !== 'off';
        cell.dataset.active = on ? '1' : '';
        icon.style.opacity = on ? '1' : '0.5';
    }

    /** Toggle stay-in-drawing-mode on/off and notify the renderer. */
    private toggleStay(): void {
        this.stayActive = !this.stayActive;
        this.onStayMode(this.stayActive);
        this.paintStay();
    }

    /** Reflect stay-in-drawing-mode externally without notifying back. */
    setStayMode(on: boolean): void {
        this.stayActive = on;
        this.paintStay();
    }

    private paintStay(): void {
        const b = this.stayBtn;
        if (!b) return;
        b.dataset.active = this.stayActive ? '1' : '';
        b.style.opacity = this.stayActive ? '1' : '0.5';
    }

    /** Toggle drawings sync on/off and notify the host. */
    private toggleDrawingsSync(): void {
        this.syncActive = !this.syncActive;
        this.onDrawingsSync?.(this.syncActive);
        this.paintDrawingsSync();
    }

    /** Reflect drawings sync externally (e.g. set through the API) without notifying back. */
    setDrawingsSyncMode(on: boolean): void {
        this.syncActive = on;
        this.paintDrawingsSync();
    }

    private paintDrawingsSync(): void {
        const b = this.syncBtn;
        if (!b) return;
        b.dataset.active = this.syncActive ? '1' : '';
        b.style.opacity = this.syncActive ? '1' : '0.5';
    }

    // ── flyout ──
    /** Create the positioned flyout panel anchored to a cell, register it as open, and start the
     *  outside-dismiss. Callers fill it with items. */
    private beginFlyout(ownerId: string, cell: HTMLElement): HTMLDivElement {
        const t = this.theme;
        const back = this.exitingFlyouts.get(ownerId);
        if (back) {
            this.exitingFlyouts.delete(ownerId);
            back.exit.cancel();
            back.fly.replaceChildren();
        }
        const fly = back?.fly ?? document.createElement('div');
        fly.className = 'vela-dtb-flyout';
        // A detached card like the topbar dropdowns, on the bar's own surface: over a chart of
        // that same color its edge comes from the menu border + shadow.
        fly.style.cssText =
            `position:absolute;z-index:23;display:flex;flex-direction:column;gap:2px;padding:4px;border-radius:var(--vela-radius-md);` +
            `background:var(--vela-surface);border:1px solid ${this.borderOverride ?? 'var(--vela-border-strong)'};box-shadow:var(--vela-shadow);pointer-events:auto;` +
            `overflow-y:auto;overscroll-behavior:contain;`;
        // The flyout is hosted OUTSIDE the bar root (it must escape its overflow), so it
        // carries its own copy of the tokens.
        applyChromeTokens(fly, t);
        const host = layerHost(cell, this.host);
        host.appendChild(fly);
        const r = cell.getBoundingClientRect();
        const rootR = this.root.getBoundingClientRect();
        const hostR = host.getBoundingClientRect();
        const top = r.top - hostR.top;
        fly.style.left = `${rootR.right - hostR.left + FLYOUT_GAP}px`;
        fly.style.top = `${top}px`;
        // Cap height to the remaining space in the host so long tool lists scroll instead of clipping.
        fly.style.maxHeight = `${Math.max(120, hostR.height - top - 8)}px`;
        this.flyout = fly;
        this.flyoutOwnerId = ownerId;
        this.flyoutCell = cell;
        cell.classList.add('vela-open'); // keep the opening cell highlighted (+ square its right corners) while open
        this.highlight();
        // dismiss on the next OUTSIDE press; this click's pointerdown already fired, so add synchronously
        document.addEventListener('pointerdown', this.onOutside);
        return fly;
    }

    private openGroupFlyout(group: ToolGroup): void {
        const cell = this.groupCells.get(group.id);
        if (!cell) return;
        const fly = this.beginFlyout(group.id, cell);
        const sections: ToolSection[] = group.sections ?? [{ label: '', tools: group.tools }];
        const actions = group.actions ?? [];
        const badge = sections.some((s) => s.tools.some((tool) => !!tool.icon)) || actions.some((a) => !!a.icon);
        // Without a tool the menu would open on bare commands: the group's name says whose.
        if (group.tools.length === 0) fly.appendChild(this.flyoutHeader(this.t(group.label)));
        for (let si = 0; si < sections.length; si++) {
            const section = sections[si]!;
            if (section.label) {
                if (si > 0) fly.appendChild(this.flyoutSeparator());
                fly.appendChild(this.flyoutHeader(this.t(section.label)));
            }
            for (const tool of section.tools) {
                fly.appendChild(
                    this.makeFlyoutItem({
                        icon: tool.icon,
                        badge,
                        label: this.t(tool.label),
                        selected: tool.type === this.active,
                        shortcut: this.shortcuts.get(tool.type),
                        onSelect: () => this.onArm(tool.type),
                        favorite: {
                            type: tool.type,
                            toggle: () => this.onToggleFavorite(tool.type, !this.favorites.has(tool.type)),
                        },
                    }),
                );
            }
        }
        if (actions.length > 0 && group.tools.length > 0) fly.appendChild(this.flyoutSeparator());
        for (const action of actions) {
            fly.appendChild(
                this.makeFlyoutItem({
                    icon: action.icon ? icon(action.icon) : undefined,
                    badge,
                    label: action.label,
                    action: action.id,
                    onSelect: () => {
                        this.closeFlyout();
                        action.run();
                    },
                }),
            );
        }
        announceSurface(fly, true, 'menu', cell);
    }

    private openMagnetFlyout(): void {
        const cell = this.magnetCell;
        if (!cell) return;
        const fly = this.beginFlyout(MAGNET_ID, cell);
        fly.appendChild(this.flyoutHeader(this.t(TEXT.magnet)));
        const modes: readonly [SnapMode, MessageLike][] = [
            ['off', TEXT.off],
            ['weak', TEXT.weak],
            ['strong', TEXT.strong],
        ];
        for (const [mode, label] of modes) {
            fly.appendChild(
                this.makeFlyoutItem({
                    label: this.t(label),
                    selected: mode === this.magnetMode,
                    onSelect: () => {
                        this.applyMagnet(mode);
                        this.closeFlyout();
                    },
                }),
            );
        }
        announceSurface(fly, true, 'menu', cell);
    }

    private flyoutHeader(text: string): HTMLElement {
        const t = this.theme;
        const header = document.createElement('div');
        header.textContent = upperCase(text, this.i18n?.().locale);
        header.style.cssText =
            `padding:6px 12px 2px 8px;font:var(--vela-font-size-sm) ${t.fontFamily};font-weight:600;letter-spacing:0.04em;` +
            `color:var(--vela-fg-muted);user-select:none;`;
        return header;
    }

    private flyoutSeparator(): HTMLElement {
        const div = document.createElement('div');
        div.style.cssText = `height:1px;margin:4px 8px;background:${this.borderColor};`;
        return div;
    }

    /** A flyout row, left to right: optional leading icon badge, label, a check when it's the
     *  selected entry, an optional shortcut hint, and — at the far right — the favorite star (tool
     *  rows). Hover tint is CSS (`.vela-dtb-item:hover`), so navigating the menu stays smooth. */
    private makeFlyoutItem(opts: {
        icon?: string;
        /** Reserve the badge column on an icon-less row (a flyout whose other rows carry icons),
         *  so labels align. A row with an icon always gets its badge. */
        badge?: boolean;
        label: string;
        selected?: boolean;
        /** Shortcut hint (pre-formatted display string) rendered right-aligned, left of the star. */
        shortcut?: string;
        onSelect: () => void;
        /** Star toggle (tool rows only — mode rows have no favorites). */
        favorite?: { type: DrawingTypeKey; toggle: () => void };
        /** A command row's action id, written as `data-action`: what tells it from a tool row. */
        action?: string;
    }): HTMLButtonElement {
        const t = this.theme;
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'vela-dtb-item';
        item.setAttribute('aria-label', opts.label);
        const badged = opts.badge === true || !!opts.icon;
        // A badged row grows to the 24px badge, so it trims its own vertical padding.
        const box = badged ? 'gap:10px;padding:4px 10px 4px 6px;' : 'gap:8px;padding:5px 10px 5px 8px;';
        item.style.cssText = `display:flex;align-items:center;${box}cursor:pointer;color:${t.textColor};border-radius:var(--vela-radius-sm);font:13px ${t.fontFamily};white-space:nowrap;min-width:148px;`;
        if (opts.selected) item.dataset.selected = '1';
        if (opts.action) item.dataset.action = opts.action;
        if (badged) {
            const badge = document.createElement('span');
            badge.className = 'vela-dtb-badge';
            if (opts.icon) badge.innerHTML = opts.icon;
            item.appendChild(badge);
        }
        const label = document.createElement('span');
        label.textContent = opts.label;
        label.style.cssText = 'flex:1 1 auto;text-align:left;';
        item.appendChild(label);
        const check = document.createElement('span');
        check.style.cssText = 'width:14px;height:14px;display:flex;align-items:center;justify-content:center;flex:none;';
        if (opts.selected) check.innerHTML = sizedIcon(CHECK_ICON);
        item.appendChild(check);
        if (opts.shortcut) {
            const hint = document.createElement('span');
            hint.className = 'vela-dtb-hint';
            hint.textContent = opts.shortcut;
            hint.style.cssText = `flex:none;font:var(--vela-font-size-md) ${t.fontFamily};color:var(--vela-fg-muted);`;
            item.appendChild(hint);
        }
        if (opts.favorite) {
            const star = document.createElement('span');
            star.className = 'vela-dtb-star';
            star.setAttribute('role', 'button');
            this.paintStar(star, opts.favorite.type);
            this.starEls.set(opts.favorite.type, star);
            // Swallow the WHOLE pointer sequence: the row arms its tool on click, and a
            // pointerdown that starts on the star must never reach it (nor the flyout's
            // outside-dismiss listener).
            for (const ev of ['pointerdown', 'pointerup', 'mousedown', 'mouseup'] as const) {
                star.addEventListener(ev, (e) => e.stopPropagation());
            }
            star.addEventListener('click', (e) => {
                e.stopPropagation();
                e.preventDefault();
                opts.favorite!.toggle();
            });
            item.appendChild(star);
        }
        item.addEventListener('click', (e) => {
            e.stopPropagation();
            opts.onSelect();
        });
        return item;
    }

    private readonly onOutside = (e: PointerEvent): void => {
        const target = e.target as Node;
        // presses inside the toolbar (arrows/cells) are handled by their own click handlers — don't
        // dismiss here, or an arrow's pointerdown would close the flyout before its click can toggle it.
        if (this.flyout && !this.flyout.contains(target) && !this.root.contains(target)) this.closeFlyout();
    };

    private closeFlyout(): void {
        this.starEls.clear();
        const fly = this.flyout;
        if (fly) {
            // Cleared before announcing: a listener that closes the flyout must not re-enter.
            this.flyout = null;
            announceSurface(fly, false, 'menu', this.flyoutCell);
            const owner = this.flyoutOwnerId ?? '';
            const exit = holdForExit(fly, () => {
                if (this.exitingFlyouts.get(owner)?.fly === fly) this.exitingFlyouts.delete(owner);
                fly.remove();
            });
            if (exit) this.exitingFlyouts.set(owner, { fly, exit });
            this.flyoutCell?.classList.remove('vela-open');
            this.flyoutCell = null;
            this.flyoutOwnerId = null;
            document.removeEventListener('pointerdown', this.onOutside);
            this.highlight();
        }
    }

    private paintGroupIcon(group: ToolGroup): void {
        const iconBtn = this.groupIcons.get(group.id);
        if (!iconBtn) return;
        const tool = this.toolOf(group);
        iconBtn.innerHTML = hitHtml(tool?.icon ?? group.icon ?? EMPTY_GROUP_ICON);
        // The tip names the tool the icon arms (the group's last-used), not the group label.
        const cell = this.groupCells.get(group.id);
        if (cell) this.tipText.set(cell, this.t(tool?.label ?? group.label));
    }

    /** Reconcile active tints from state (armed group / open flyout / cursor / modes). Active is a
     *  `data-active` attribute the stylesheet paints — no inline background, so hover never sticks. */
    private highlight(): void {
        const activeGroup = this.active ? this.def.groups.find((g) => g.tools.some((t) => t.type === this.active)) : null;
        for (const [id, cell] of this.groupCells) {
            const on = id === activeGroup?.id; // armed group only — flyout-open tints the chevron via vela-open
            cell.dataset.active = on ? '1' : '';
        }
        if (this.cursorBtn) this.cursorBtn.dataset.active = this.active == null && !this.measureActive && !this.eraserActive ? '1' : '';
        this.paintMeasure();
        this.paintEraser();
        this.paintMagnet();
        this.paintStay();
    }

    private makeButton(icon: string, title: string, onClick: () => void): HTMLButtonElement {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'vela-dtb-btn';
        btn.setAttribute('aria-label', title); // not `title` — we render our own 2s-dwell tooltip
        this.tipText.set(btn, title);
        if (icon) btn.innerHTML = hitHtml(icon);
        this.tipDisposers.push(
            attachChromeTooltip(btn, { host: this.host, theme: () => this.theme, text: () => this.tipText.get(btn) ?? title, placement: 'right' }),
        );
        btn.addEventListener('click', onClick);
        return btn;
    }

    private divider(): HTMLElement {
        const d = document.createElement('div');
        d.style.cssText = `width:24px;height:1px;margin:2px auto;flex:none;background:${this.borderColor};`;
        return d;
    }
}

const MAGNET_ID = '__magnet__';

const STYLE_ID = 'vela-drawing-toolbar-styles';
/** Inject the scoped CSS that inline styles can't express: the centered hit-square that carries the
 *  hover/active tint (so the highlight hugs the icon rather than filling the row), the chevron's own
 *  hover target, and the chevron reveal — all `:hover`/`[data-active]`-driven and transitioned so
 *  state changes never lag or stick. Colors come from CSS variables on the root (set in
 *  {@link DrawingToolbar.styleRoot}). Idempotent — one shared sheet for all toolbars. */
function ensureStyles(): void {
    if (typeof document === 'undefined') return;
    let s = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
    if (!s) {
        s = document.createElement('style');
        s.id = STYLE_ID;
        document.head.appendChild(s);
    }
    s.textContent = css`@layer vela.chrome {

.vela-dtb-hit{width:22px;height:22px;display:flex;align-items:center;justify-content:center;border-radius:${t.radius.md};transition:background ${t.dur.fast} ease,color ${t.dur.fast} ease;}
.vela-dtb-hit--arrow{width:11px;height:22px;}
.vela-dtb-btn{position:relative;width:100%;height:30px;flex:none;display:flex;align-items:center;justify-content:center;cursor:pointer;color:inherit;background:transparent;border:none;padding:0;transition:color ${t.dur.fast} ease;}
.vela-dtb-btn:hover{color:${t.fg.bright};}
.vela-dtb-btn:hover .vela-dtb-hit{background:${t.hover};}
.vela-dtb-btn[data-active='1']{color:${t.fg.bright};}
.vela-dtb-btn[data-active='1'] .vela-dtb-hit{background:${t.active};}
.vela-dtb-cell{position:relative;display:flex;align-items:center;justify-content:center;width:100%;height:30px;}
.vela-dtb-icon{flex:none;width:26px;height:30px;display:flex;align-items:center;justify-content:center;background:transparent;border:none;color:inherit;cursor:pointer;padding:0;transition:color ${t.dur.fast} ease;}
.vela-dtb-icon:hover{color:${t.fg.bright};}
.vela-dtb-cell[data-active='1'] .vela-dtb-icon{color:${t.fg.bright};}
.vela-dtb-cell[data-active='1'] .vela-dtb-icon .vela-dtb-hit{background:${t.active};}
.vela-dtb-arrow{position:absolute;inset-inline-end:1px;top:50%;transform:translateY(-50%);display:flex;align-items:center;justify-content:center;background:transparent;border:none;color:inherit;cursor:pointer;padding:0;opacity:0;pointer-events:none;transition:opacity ${t.dur.fast} ease,color ${t.dur.fast} ease;}
.vela-dtb-cell:hover .vela-dtb-arrow,.vela-dtb-icon:hover~.vela-dtb-arrow,.vela-dtb-cell.vela-open .vela-dtb-arrow{opacity:1;pointer-events:auto;}
.vela-dtb-arrow:hover{color:${t.fg.bright};}
.vela-dtb-icon:hover .vela-dtb-hit,.vela-dtb-arrow:hover .vela-dtb-hit{background:${t.hover};}
.vela-dtb-cell.vela-open .vela-dtb-arrow .vela-dtb-hit{background:${t.active};}
.vela-dtb-cell.vela-open .vela-dtb-arrow:hover .vela-dtb-hit{background:${t.hover};}
.vela-dtb-collapse{margin-top:auto;}
.vela-dtb[data-collapsed='1']>*:not(.vela-dtb-collapse){display:none;}
.vela-dtb[data-collapsed='1'] .vela-dtb-collapse .vela-dtb-hit{width:14px;}
.vela-dtb-item{background:transparent;border:none;transition:background ${t.dur.fast} ease;}
.vela-dtb-item:hover{background:${t.hover.strong};}
.vela-dtb-badge{width:24px;height:24px;padding:3px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;flex:none;border-radius:${t.radius.md};background:${t.hover};border:1px solid ${t.border};color:${t.fg.muted};transition:background ${t.dur.fast} ease,border-color ${t.dur.fast} ease,color ${t.dur.fast} ease;}
.vela-dtb-badge:empty{background:transparent;border-color:transparent;}
.vela-dtb-badge svg{width:100%;height:100%;}
.vela-dtb-item:hover .vela-dtb-badge:not(:empty){background:${t.active};color:${t.fg.bright};}
.vela-dtb-item[data-selected='1'] .vela-dtb-badge:not(:empty){background:color-mix(in srgb,${t.fg.bright} 83%,${t.surface});border-color:color-mix(in srgb,${t.fg.bright} 40%,transparent);color:${t.surface};}
.vela-dtb-star{width:26px;height:22px;margin:-3px -5px -3px 0;padding:3px 5px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;flex:none;opacity:0;color:inherit;border-radius:${t.radius.sm};transition:opacity .1s ease,color .1s ease,background .1s ease;}
.vela-dtb-star svg{width:16px;height:16px;}
.vela-dtb-item:hover .vela-dtb-star{opacity:.55;}
.vela-dtb-star:hover{opacity:1 !important;background:${t.hover.strong};}
.vela-dtb-star.vela-fav{opacity:.95;color:${t.highlight};}
}`;
}

const CURSOR_ICON = icon('cursor');
const RULER_ICON = icon('ruler');
/** Double chevrons for the bottom collapse/expand toggle. */
const COLLAPSE_ICON = icon('chevrons-left');
const EXPAND_ICON = icon('chevrons-right');
const MAGNET_ICON = icon('magnet');
/** Pen with a padlock — stay-in-drawing-mode (tools remain armed after each placement). */
const STAY_ICON = icon('pen-lock');
/** Pen with stacked panes — sync new drawings onto every linked chart. */
const SYNC_ICON = icon('pen-sync');
const ERASER_ICON = icon('eraser');
/** A right-pointing chevron for the group/magnet flyout arrow (beside the icon). */
const ARROW_ICON = icon('chevron-right');
/** A host group kept on the bar empty, registered without an icon of its own. */
const EMPTY_GROUP_ICON = icon('plus');
/** A check mark for the selected entry in a flyout (e.g. the current magnet strength). */
const CHECK_ICON = icon('check');
const STAR_ICON = icon('star');
const STAR_FILLED_ICON = icon('star-filled');

/** Force an inline SVG icon to fill its 18px slot. */
function sizedIcon(svg: string): string {
    return svg.replace('<svg ', '<svg width="100%" height="100%" ');
}

/** Wrap an SVG in a centered, fixed-size span (default 18px) so it sits consistently in a button. */
function iconSpan(svg: string, size = 18): string {
    if (!svg) return '';
    return `<span style="width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;">${sizedIcon(svg)}</span>`;
}

/** A button's inner content: the glyph inside a centered square (`.vela-dtb-hit`) that carries the
 *  hover/active highlight, so the tint hugs the icon instead of stretching across the whole row. */
function hitHtml(svg: string, iconSize = 18): string {
    return `<span class="vela-dtb-hit">${iconSpan(svg, iconSize)}</span>`;
}

/** The chevron's inner content: same hover/active tint as the icon hit, in a narrow pill beside it. */
function arrowHitHtml(svg: string): string {
    return `<span class="vela-dtb-hit vela-dtb-hit--arrow">${iconSpan(svg, 11)}</span>`;
}
