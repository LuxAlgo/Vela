import { msg } from '../../../core/i18n/message';
import { textOf } from '../../../core/i18n/text';
import type { MessageLike, Translator } from '../../../core/i18n/types';
import { icon } from '../../../core/icons';
import { createControlCluster } from '../../../ui/controlSurface';

/** A pane as seen by the hover controls (a thin projection of the renderer's PaneNode). */
export interface PaneControlView {
    id: string;
    kind: 'price' | 'study';
    collapsed: boolean;
    maximized: boolean;
    top: number;
    height: number;
    /** Position among panes (0 = topmost) + total, to gate move-up/down. */
    index: number;
    count: number;
}

export interface PaneControlsDeps {
    panes(): PaneControlView[];
    /** Right-gutter width in px — the cluster pins just left of the axis columns. */
    rightAxis(): number;
    onMove(paneId: string, dir: 'up' | 'down'): void;
    onToggleCollapse(paneId: string): void;
    onToggleMaximize(paneId: string): void;
    /** The chart's translator (button tooltips). Absent: English. */
    i18n?(): Translator;
}

const TEXT = {
    moveUp: msg('chart.paneControls.moveUp', 'Move panel up'),
    moveDown: msg('chart.paneControls.moveDown', 'Move panel down'),
    expand: msg('chart.paneControls.expand', 'Expand panel'),
    collapse: msg('chart.paneControls.collapse', 'Collapse panel'),
    restore: msg('chart.paneControls.restore', 'Restore panel'),
    maximize: msg('chart.paneControls.maximize', 'Maximize panel'),
};

const ICONS = {
    up: icon('chevron-up'),
    down: icon('chevron-down'),
    collapse: icon('pane-collapse'),
    expand: icon('pane-expand'),
    maximize: icon('maximize'),
    restore: icon('restore'),
};

/**
 * Per-pane hover button cluster, pinned to the top-right of each pane's data area (just
 * left of the axis columns). Shown while the cursor is inside that pane; a collapsed pane
 * additionally keeps a standalone expand chip visible so it can always be re-expanded. Study panes
 * get move-up / move-down / collapse / maximize / remove; the price pane gets maximize only.
 * A DOM overlay in the plot, matching the settings-button + legend pattern.
 */
export class PaneControls {
    private readonly root: HTMLDivElement;
    private readonly clusters = new Map<string, HTMLDivElement>();
    private hoverPaneId: string | null = null;
    /** Mobile: hover clusters are meaningless without a cursor — suppressed; a
     *  collapsed pane's standalone expand chip stays (the only way back up). */
    private suspended = false;

    constructor(private readonly plot: HTMLElement, private readonly deps: PaneControlsDeps) {
        this.root = document.createElement('div');
        Object.assign(this.root.style, { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '6' });
        this.plot.appendChild(this.root);
        // Track hover on the PLOT (not the data canvas) so moving the cursor onto a cluster —
        // a plot child that sits above the canvas — keeps its own pane's cluster revealed,
        // instead of the canvas's pointerleave hiding it before it can be clicked.
        this.plot.addEventListener('pointermove', this.onPlotMove);
        this.plot.addEventListener('pointerleave', this.onPlotLeave);
        this.refresh();
    }

    /** Reveal the cluster for the pane under the cursor, resolved from the pointer's y in the plot. */
    private readonly onPlotMove = (e: PointerEvent): void => {
        if (this.suspended) return;
        const rect = this.plot.getBoundingClientRect();
        const y = e.clientY - rect.top;
        let hit: string | null = null;
        for (const p of this.deps.panes()) {
            if (y >= p.top && y <= p.top + p.height) { hit = p.id; break; }
        }
        this.setHoverPane(hit);
    };

    private readonly onPlotLeave = (): void => this.setHoverPane(null);

    /** Rebuild the clusters (pane set / kind / collapse-maximize state changed). */
    refresh(): void {
        const panes = this.deps.panes();
        const seen = new Set<string>();
        for (const p of panes) {
            seen.add(p.id);
            let cluster = this.clusters.get(p.id);
            if (!cluster) {
                cluster = createControlCluster(this.plot.ownerDocument);
                this.root.appendChild(cluster);
                this.clusters.set(p.id, cluster);
            }
            this.buildButtons(cluster, p);
        }
        for (const [id, cluster] of this.clusters) {
            if (!seen.has(id)) { cluster.remove(); this.clusters.delete(id); }
        }
        this.reposition();
    }

    private t(m: MessageLike): string {
        return textOf(this.deps.i18n?.() ?? null, m);
    }

    private buildButtons(cluster: HTMLDivElement, p: PaneControlView): void {
        cluster.textContent = '';
        if (p.kind === 'study') {
            cluster.appendChild(this.button(ICONS.up, this.t(TEXT.moveUp), p.index <= 1, () => this.deps.onMove(p.id, 'up'), { role: 'up' }));
            cluster.appendChild(this.button(ICONS.down, this.t(TEXT.moveDown), p.index >= p.count - 1, () => this.deps.onMove(p.id, 'down'), { role: 'down' }));
            cluster.appendChild(
                this.button(p.collapsed ? ICONS.expand : ICONS.collapse, this.t(p.collapsed ? TEXT.expand : TEXT.collapse), false, () => this.deps.onToggleCollapse(p.id), {
                    role: 'collapse',
                    // A collapsed pane keeps its expand button permanently visible; the "selected"
                    // white-on-black chip makes it read as an active state the user can always click.
                    selected: p.collapsed,
                }),
            );
        }
        // Maximize only makes sense when there's more than one pane to trade space between —
        // a lone price pane can't be "expanded", so it gets no button (and thus no cluster).
        if (p.count > 1) {
            cluster.appendChild(
                this.button(p.maximized ? ICONS.restore : ICONS.maximize, this.t(p.maximized ? TEXT.restore : TEXT.maximize), false, () => this.deps.onToggleMaximize(p.id), {
                    role: 'maximize',
                    // Same inverse-chip treatment as the collapsed pane's expand toggle: the
                    // maximized state must read as an active state, not just a swapped glyph.
                    selected: p.maximized,
                }),
            );
        }
    }

    private button(
        svg: string,
        title: string,
        disabled: boolean,
        onClick: () => void,
        opts: { role: 'up' | 'down' | 'collapse' | 'maximize'; selected?: boolean },
    ): HTMLButtonElement {
        const b = document.createElement('button');
        b.type = 'button';
        b.title = title;
        b.innerHTML = svg;
        b.disabled = disabled;
        b.dataset.role = opts.role;
        b.className = opts.selected ? 'vela-pc-btn vela-pc-on' : 'vela-pc-btn';
        if (!disabled) b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
        return b;
    }

    /** Reposition each cluster to the top-right of its pane's data area. */
    reposition(): void {
        const rightPx = this.deps.rightAxis() + 6;
        const byId = new Map(this.deps.panes().map((p) => [p.id, p]));
        for (const [id, cluster] of this.clusters) {
            const p = byId.get(id);
            if (!p) { cluster.style.display = 'none'; continue; }
            const hovered = id === this.hoverPaneId;
            // An empty cluster (e.g. a lone price pane with no maximize) never shows.
            const hasButtons = cluster.children.length > 0;
            // STATE chips stay visible without hover: a collapsed pane's expand chip (always —
            // it is the only way back up, mobile included) and a MAXIMIZED pane's restore chip
            // (desktop only — mobile's own chrome reflects that state), so the isolation state
            // reads at a glance instead of only under the cursor.
            const solo = !hovered && (p.collapsed || (!this.suspended && p.maximized));
            const visible = hasButtons && (hovered || solo) && p.height > 8;
            cluster.style.right = `${rightPx}px`;
            // Center the cluster inside the ~26px collapsed strip (24 = cluster height incl. padding).
            cluster.style.top = p.collapsed
                ? `${p.top + Math.max(1, Math.round((p.height - 24) / 2))}px`
                : `${p.top + 4}px`;
            cluster.style.display = visible ? 'flex' : 'none';
            if (visible) cluster.classList.toggle('vela-control-solo', solo);
        }
    }

    /** Show the cluster for the pane the cursor is in (null hides all). */
    setHoverPane(paneId: string | null): void {
        if (this.hoverPaneId === paneId) return;
        this.hoverPaneId = paneId;
        this.reposition();
    }

    /** Mobile suppression: no hover clusters (touch has no cursor; the shell's own
     *  chrome covers maximize), while collapsed panes keep their expand chips. */
    setSuspended(on: boolean): void {
        if (on === this.suspended) return;
        this.suspended = on;
        if (on) this.hoverPaneId = null;
        this.reposition();
    }

    destroy(): void {
        this.plot.removeEventListener('pointermove', this.onPlotMove);
        this.plot.removeEventListener('pointerleave', this.onPlotLeave);
        this.root.remove();
        this.clusters.clear();
    }
}
