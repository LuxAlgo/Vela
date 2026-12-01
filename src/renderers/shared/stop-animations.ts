/**
 * Cancel the Web Animations running on `el` and everything under it. An infinite animation
 * started with `element.animate()` stays on the document's timeline after its element leaves
 * the DOM: it keeps the element (and the subtree it hangs in) alive and keeps ticking, so
 * whatever drops a node carrying one must cancel it first. CSS animations need no help — they
 * end with their element's removal — so a caller keeping `el` on screen passes its children.
 */
export function stopAnimations(el: Element): void {
    if (typeof el.getAnimations !== 'function') return; // no Web Animations (jsdom, old engines)
    for (const a of el.getAnimations({ subtree: true })) a.cancel();
}
