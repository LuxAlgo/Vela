// The shell's bars, mounted elsewhere on the page. A bar is one element: placing it in another
// row means moving that element and carrying along what it took from the shell it left. The
// box around it holds the theme, the layout mode and the language, hands its keys and its
// surfaces' events back to the shell, and gives its menus a layer of their own, since they
// would be clipped by the row they open from as much as by the chart they left.
import { css } from '@luxalgo/vela-ui/css';
import { createPageLayer, type PageLayer } from '@luxalgo/vela-ui/page-layer';
import { SURFACE_CLOSE_EVENT, SURFACE_OPEN_EVENT } from '@luxalgo/vela-ui/surface-events';
import type { VelaTheme } from '../core/options';
import { ensureUIHost } from '../ui';
import { injectChromeStyles } from '../ui/chromeStyles';

/** The bars of the shell that can be mounted elsewhere on the page. */
export type WorkspaceBar = 'topbar' | 'drawingToolbar' | 'bottombar';

const STYLE_ID = 'vela-bar-outposts';
const CSS = css`@layer vela.chrome {

.vela-ws-outpost { position: relative; display: flex; flex: 1 1 auto; min-width: 0; height: 100%; }
/* The edge of a bar parts it from the charts beside it. */
.vela-ws-outpost > .vela-widget-topbar { flex: 1 1 auto; min-width: 0; border-bottom: none; }
.vela-ws-outpost > .vela-widget-bottombar { flex: 1 1 auto; min-width: 0; border-top: none; }

}`;

/** What a bar reads on the shell's root. */
const ROOT_ATTRIBUTES = ['data-layout', 'data-vela-sidebar', 'lang', 'dir'];

interface Outpost {
    box: HTMLElement;
    layer: PageLayer;
    /** Holds the bar's place in the shell. */
    home: Comment;
    bar: HTMLElement;
}

export interface BarOutpostsDeps {
    root: HTMLElement;
    theme(): VelaTheme;
    onKeydown(ev: KeyboardEvent): void;
    onSurface(ev: Event): void;
}

export class BarOutposts {
    private readonly out = new Map<WorkspaceBar, Outpost>();

    constructor(private readonly deps: BarOutpostsDeps) {}

    /** Mount `bar` in `host`, from the shell or from the host it was in. */
    send(id: WorkspaceBar, bar: HTMLElement, host: HTMLElement): void {
        const placed = this.out.get(id);
        if (placed) {
            if (placed.box.parentNode !== host) host.appendChild(placed.box);
            return;
        }
        const doc = host.ownerDocument;
        injectChromeStyles(STYLE_ID, CSS, doc);
        const box = doc.createElement('div');
        box.className = 'vela-ws-outpost';
        const home = doc.createComment(`vela-${id}`);
        bar.replaceWith(home);
        box.appendChild(bar);
        box.addEventListener('keydown', this.deps.onKeydown);
        box.addEventListener(SURFACE_OPEN_EVENT, this.deps.onSurface);
        box.addEventListener(SURFACE_CLOSE_EVENT, this.deps.onSurface);
        this.out.set(id, { box, layer: createPageLayer(box), home, bar });
        this.sync();
        host.appendChild(box);
    }

    /** Bring the bar back to its place in the shell. */
    recall(id: WorkspaceBar): void {
        const placed = this.out.get(id);
        if (!placed) return;
        this.out.delete(id);
        placed.home.replaceWith(placed.bar);
        placed.layer.destroy();
        placed.box.remove();
    }

    /** Re-read the shell's theme, layout mode and language. */
    sync(): void {
        for (const { box } of this.out.values()) {
            ensureUIHost(box, this.deps.theme());
            for (const name of ROOT_ATTRIBUTES) {
                const value = this.deps.root.getAttribute(name);
                if (value === null) box.removeAttribute(name);
                else box.setAttribute(name, value);
            }
        }
    }

    /** Whether `node` is in a bar mounted elsewhere. */
    contains(node: Node | null): boolean {
        for (const { box } of this.out.values()) if (box.contains(node)) return true;
        return false;
    }

    destroy(): void {
        for (const { box, layer } of this.out.values()) {
            layer.destroy();
            box.remove();
        }
        this.out.clear();
    }
}
