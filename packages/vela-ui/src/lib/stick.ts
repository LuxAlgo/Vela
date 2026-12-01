// Keeps a scroller at its end while its content grows, the way a conversation follows a
// response as it streams, and lets go the moment the reader moves back to read, however
// little. Coming back to the end, by hand or through `scrollToBottom`, picks the following
// back up. Two things can move a scroller toward its start: the reader, and the layout (a
// part that folds clamps the scroller to its new end). Only the reader lets go.

export interface StickOptions {
    /** The element that scrolls. */
    viewport: HTMLElement;
    /** The element inside it whose growth is followed. */
    content: HTMLElement;
    /** How close to the end, in px, a reader who scrolls back down must come for the following to resume (default 24). */
    threshold?: number;
    /** The scroller left the end, or returned to it. */
    onChange?: (atBottom: boolean) => void;
}

export interface StickHandle {
    /** Whether the scroller is following its content. */
    readonly atBottom: boolean;
    scrollToBottom(behavior?: ScrollBehavior): void;
    /** Re-pin now, for a change no observer reports. */
    update(): void;
    destroy(): void;
}

/** How long after a wheel, a touch or a key the scroll events that follow are the reader's (ms): a smooth scroll spans several frames. */
const INTENT_MS = 250;

/** The keys that move a scroller toward its start. */
const KEYS_TOWARD_START: ReadonlySet<string> = new Set(['ArrowUp', 'PageUp', 'Home']);

export function stickToBottom(opts: StickOptions): StickHandle {
    const { viewport, content } = opts;
    const threshold = opts.threshold ?? 24;
    let stuck = true;
    let lastTop = viewport.scrollTop;
    // The scroller's sizes as last seen: a scroll event that follows a change of either may be
    // the layout's doing.
    let lastHeight = viewport.scrollHeight;
    let lastClient = viewport.clientHeight;
    /** Until when a move of the scroller is the reader's own. */
    let intentUntil = 0;
    /** A pointer is down on the scroller: a text selection, a drag of the scrollbar, a finger. */
    let held = false;

    const now = (): number => (typeof performance === 'undefined' ? Date.now() : performance.now());
    const distance = (): number => viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    const set = (next: boolean): void => {
        if (next === stuck) return;
        stuck = next;
        opts.onChange?.(next);
    };
    /** Take the sizes in; true when either changed since they were last seen. */
    const resized = (): boolean => {
        const height = viewport.scrollHeight;
        const client = viewport.clientHeight;
        const changed = height !== lastHeight || client !== lastClient;
        lastHeight = height;
        lastClient = client;
        return changed;
    };
    const pin = (): void => {
        viewport.scrollTop = viewport.scrollHeight;
        lastTop = viewport.scrollTop;
    };

    const onScroll = (): void => {
        const top = viewport.scrollTop;
        const byLayout = resized();
        const byReader = held || now() < intentUntil;
        if (top < lastTop) {
            // Any move toward the start by the reader lets go, even one that leaves the end in
            // reach: content that grows faster than they scroll would otherwise pull them back
            // at every frame. A move the layout made is put right instead.
            if (byReader || !byLayout) set(false);
            else if (stuck) pin();
        } else if (top > lastTop && distance() <= threshold) set(true);
        lastTop = viewport.scrollTop;
    };
    const onResize = (): void => {
        resized();
        if (stuck) {
            // Content that arrives must not move the page under a selection or a drag. A
            // shrink still clamps the scroller to its end: that move is not the pointer's.
            if (!held) pin();
            else if (distance() <= 0) lastTop = viewport.scrollTop;
        } else if (distance() <= 0) set(true);
    };

    const intend = (): void => {
        intentUntil = now() + INTENT_MS;
    };
    const onWheel = (e: WheelEvent): void => {
        if (e.deltaY < 0) intend();
    };
    const onKey = (e: KeyboardEvent): void => {
        if (KEYS_TOWARD_START.has(e.key) || (e.key === ' ' && e.shiftKey)) intend();
    };
    const onDown = (): void => {
        held = true;
    };
    const onUp = (): void => {
        if (!held) return;
        held = false;
        if (stuck) pin();
    };

    const passive = { passive: true } as const;
    viewport.addEventListener('scroll', onScroll, passive);
    viewport.addEventListener('wheel', onWheel, passive);
    viewport.addEventListener('touchmove', intend, passive);
    viewport.addEventListener('keydown', onKey);
    viewport.addEventListener('pointerdown', onDown, passive);
    // The release can land anywhere: a selection dragged out of the scroller ends outside it.
    const page = viewport.ownerDocument.defaultView;
    page?.addEventListener('pointerup', onUp, passive);
    page?.addEventListener('pointercancel', onUp, passive);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onResize);
    observer?.observe(content);
    observer?.observe(viewport);

    return {
        get atBottom() {
            return stuck;
        },
        scrollToBottom(behavior = 'auto') {
            set(true);
            resized();
            if (behavior === 'smooth' && typeof viewport.scrollTo === 'function') viewport.scrollTo({ top: viewport.scrollHeight, behavior });
            else pin();
        },
        update: onResize,
        destroy() {
            viewport.removeEventListener('scroll', onScroll);
            viewport.removeEventListener('wheel', onWheel);
            viewport.removeEventListener('touchmove', intend);
            viewport.removeEventListener('keydown', onKey);
            viewport.removeEventListener('pointerdown', onDown);
            page?.removeEventListener('pointerup', onUp);
            page?.removeEventListener('pointercancel', onUp);
            observer?.disconnect();
        },
    };
}
