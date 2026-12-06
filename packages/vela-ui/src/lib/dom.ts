// DOM helpers the components share.

/** The document or shadow root a machine looks its parts up in. An element that is not in a
 *  document yet answers with its own detached tree, which has no lookup by id: its document
 *  stands in, and finds nothing until the element is attached. */
export function lookupRootOf(el: Element): Document | ShadowRoot {
    const root = el.getRootNode();
    return 'getElementById' in root ? (root as Document | ShadowRoot) : el.ownerDocument;
}
