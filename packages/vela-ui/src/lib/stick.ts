// Keeps a scroller at its end while its content grows, the way a conversation follows a
// response as it streams, and lets go the moment the user scrolls back to read. Reaching the
// end again, by hand or through `scrollToBottom`, picks the following back up.

export interface StickOptions {
    /** The element that scrolls. */
    viewport: HTMLElement;
    /** The element inside it whose growth is followed. */
    content: HTMLElement;
    /** px from the end still counted as "at the end" (default 24). */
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

export function stickToBottom(opts: StickOptions): StickHandle {
    const { viewport, content } = opts;
    const threshold = opts.threshold ?? 24;
    let stuck = true;
    let lastTop = viewport.scrollTop;

    const distance = (): number => viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    const set = (next: boolean): void => {
        if (next === stuck) return;
        stuck = next;
        opts.onChange?.(next);
    };
    const pin = (): void => {
        viewport.scrollTop = viewport.scrollHeight;
        lastTop = viewport.scrollTop;
    };
    // Only a move toward the start lets go: growth and a smooth scroll to the end both move
    // the other way, and neither is the user reading back.
    const onScroll = (): void => {
        const top = viewport.scrollTop;
        if (distance() <= threshold) set(true);
        else if (top < lastTop) set(false);
        lastTop = top;
    };
    const onResize = (): void => {
        if (stuck) pin();
    };

    viewport.addEventListener('scroll', onScroll, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onResize);
    observer?.observe(content);
    observer?.observe(viewport);

    return {
        get atBottom() {
            return stuck;
        },
        scrollToBottom(behavior = 'auto') {
            set(true);
            if (behavior === 'smooth' && typeof viewport.scrollTo === 'function') viewport.scrollTo({ top: viewport.scrollHeight, behavior });
            else pin();
        },
        update: onResize,
        destroy() {
            viewport.removeEventListener('scroll', onScroll);
            observer?.disconnect();
        },
    };
}
