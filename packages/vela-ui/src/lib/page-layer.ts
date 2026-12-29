// Page-wide surfaces. A dialog opens over the page, not inside the chart it came from: it is
// `position: fixed`, which already escapes every `overflow: hidden` around it. Two things on
// a host page can still hold it back: an ancestor that fixed elements are laid out against (a
// `transform`, a `contain`, a `filter`: what docking and grid layouts put on their panels), and
// a stacking context that leaves it under the panels beside its own. Such a surface moves to
// the browser's top layer, which no ancestor clips or covers.
//
// The top layer is the exception, not the rule: nothing of the page can stack above it, so a
// modal the page opens over the chart would end up behind a surface raised without need.
//
// Raising a surface leaves it where it is in the document, so it keeps its theme, its layout
// mode, its focus order and the events it bubbles to the shell.

import { lookupRootOf } from './dom';
import { injectStyles } from './styles';

const STYLE_ID = 'vela-ui-page-layer';
/** The box a browser gives an element in the top layer, undone. In the theme layer, under every
 *  component's own rules: a raised surface keeps its look. */
const CSS = `@layer vela.theme {
.vela-ui-layer[popover] { right: auto; bottom: auto; width: auto; height: auto; margin: 0; padding: 0; border: 0; overflow: visible; color: inherit; background: transparent; }
}`;

/** The part of a dialog that spans the page: what floats out of a dialog mounts in it. */
const DIALOG_LAYER = "[data-slot='dialog-positioner']";

/** How far inside its corners a panel is probed, clear of its rounding and its entrance scale. */
const PROBE_INSET_PX = 14;

/**
 * Where a layer opened from `from` mounts: the dialog `from` sits in, else `fallback`. A list,
 * a menu or a tooltip opened from a dialog belongs to that dialog's layer: anywhere else it
 * would show under a raised dialog, or be clipped by the chart the dialog came from.
 */
export function layerHost(from: Element | null | undefined, fallback: HTMLElement): HTMLElement {
    return from?.closest<HTMLElement>(DIALOG_LAYER) ?? fallback;
}

/**
 * The bounds a surface mounted in `mount` keeps to, for Zag's positioning: the page in a layer
 * that spans it, else whatever clips it. Zag finds what clips an element by walking up the
 * document, where a raised layer still has the row or the panel it escaped above it.
 */
export function layerBounds(mount: HTMLElement): HTMLElement | 'clippingAncestors' {
    return mount.matches(DIALOG_LAYER) ? mount : 'clippingAncestors';
}

/** Whether something around `layer`, a fixed element with `inset: 0`, keeps it from the viewport's bounds. */
function isBoxedIn(layer: HTMLElement): boolean {
    const page = layer.ownerDocument.documentElement;
    const r = layer.getBoundingClientRect();
    const off = (a: number, b: number): boolean => Math.abs(a - b) > 1.5;
    return off(r.left, 0) || off(r.top, 0) || off(r.width, page.clientWidth) || off(r.height, page.clientHeight);
}

/** Whether another part of the page shows over `panel`. */
function isCovered(panel: HTMLElement): boolean {
    const root = panel.getRootNode() as Document | ShadowRoot;
    const { body } = panel.ownerDocument;
    const r = panel.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || typeof root.elementFromPoint !== 'function') return false;
    const inset = Math.min(PROBE_INSET_PX, r.width / 4, r.height / 4);
    const xs = [r.left + inset, r.right - inset];
    const ys = [r.top + inset, r.bottom - inset];
    // A modal dialog's machine turns the page's pointer events off, which hides the page from
    // hit testing. Lifted for the reads below: nothing paints or dispatches in between.
    const held = body.style.pointerEvents;
    body.style.pointerEvents = 'auto';
    try {
        return xs.some((x) =>
            ys.some((y) => {
                const hit = root.elementFromPoint(x, y); // null outside the viewport
                return hit !== null && !panel.contains(hit);
            }),
        );
    } finally {
        body.style.pointerEvents = held;
    }
}

/**
 * Raise a surface's `layers` (bottom to top; the last one holds `panel`) into the browser's
 * top layer when the page would clip or cover them. Call it once they are laid out. Does
 * nothing in a browser without the popover API: the surface stays in its box there.
 */
export function raiseIfHeldBack(layers: readonly HTMLElement[], panel: HTMLElement): void {
    const top = layers[layers.length - 1];
    if (top && (isBoxedIn(top) || isCovered(panel))) raise(layers);
}

function raise(layers: readonly HTMLElement[]): void {
    for (const el of layers) {
        if (typeof el.showPopover !== 'function') return;
        injectStyles(STYLE_ID, CSS, lookupRootOf(el));
        el.setAttribute('popover', 'manual'); // manual: closing stays the component's business
        el.showPopover();
    }
}

/** More than an entrance animation moves a surface by. */
const OFF_PLACE_PX = 10;

/**
 * Raise a fixed `el` that was placed at `left`, `top` in the viewport and landed elsewhere: it
 * is laid out against something around it, which clips it as well.
 */
export function raiseIfOffPlace(el: HTMLElement, left: number, top: number): void {
    if (el.hasAttribute('popover')) return;
    const r = el.getBoundingClientRect();
    if (Math.abs(r.left - left) > OFF_PLACE_PX || Math.abs(r.top - top) > OFF_PLACE_PX) raise([el]);
}

/** Bring raised `layers` back down. Safe on layers that were never raised. */
export function lowerLayers(layers: readonly HTMLElement[]): void {
    for (const el of layers) el.removeAttribute('popover');
}

/** What a dialog fills in a shell on its phone layout. */
export type PhoneFill = 'shell' | 'screen' | 'card';

/** From this share of the viewport up, the shell stands for the whole screen. */
const SHELL_IS_SCREEN = 0.6;
/** Below this viewport width a dialog has no room to stand as a card. */
const CARD_MIN_VIEWPORT_PX = 640;

/**
 * A shell on its phone layout is not always a phone: a small chart panel on a wide page has
 * it too. Its dialogs fill the shell when the shell is most of the screen, the screen when a
 * phone shows the chart among other things, and stand as a phone-sized card on a wide page.
 */
export function phoneFill(shell: HTMLElement): PhoneFill {
    const page = shell.ownerDocument.documentElement;
    const r = shell.getBoundingClientRect();
    if (r.width * r.height >= SHELL_IS_SCREEN * page.clientWidth * page.clientHeight) return 'shell';
    return page.clientWidth < CARD_MIN_VIEWPORT_PX ? 'screen' : 'card';
}
