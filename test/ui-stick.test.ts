// @vitest-environment jsdom
// A conversation follows its end while a response streams, and lets go when the reader moves
// back. Following must never fight the reader: a small move toward the start lets go even
// while the content keeps growing, and a pointer held on the scroller is left alone. It must
// not let go on its own either: a scroll the layout caused (a part that folded, a shrink) is
// not the reader.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stickToBottom, type StickHandle } from '../packages/vela-ui/src/lib/stick';

/** A scroller with a layout of its own: jsdom lays nothing out. */
function scroller(clientHeight: number, contentHeight: number) {
    const viewport = document.createElement('div');
    const content = document.createElement('div');
    viewport.append(content);
    document.body.append(viewport);
    const box = { client: clientHeight, height: contentHeight, top: 0 };
    const max = (): number => Math.max(0, box.height - box.client);
    Object.defineProperties(viewport, {
        clientHeight: { get: () => box.client },
        scrollHeight: { get: () => Math.max(box.height, box.client) },
        scrollTop: {
            get: () => box.top,
            set: (value: number) => {
                box.top = Math.max(0, Math.min(value, max()));
            },
        },
    });
    return {
        viewport,
        content,
        box,
        max,
        /** The scroller moved by itself or by the reader: its scroll event. */
        scrolled: () => viewport.dispatchEvent(new Event('scroll')),
        /** The reader moves the scroller by `by` px (negative: toward the start). */
        userScroll(by: number) {
            box.top = Math.max(0, Math.min(box.top + by, max()));
            viewport.dispatchEvent(new Event('scroll'));
        },
        /** The content's height changes, as a layout leaves it: the scroller is clamped to its new end. */
        layout(by: number) {
            box.height += by;
            box.top = Math.min(box.top, max());
        },
    };
}

let observers: Array<() => void> = [];
/** What the browser does after a layout that changed an observed box. */
const observe = (): void => observers.forEach((notify) => notify());

beforeEach(() => {
    observers = [];
    vi.stubGlobal(
        'ResizeObserver',
        class {
            constructor(callback: () => void) {
                observers.push(callback);
            }
            observe(): void {}
            disconnect(): void {}
        },
    );
});

let handle: StickHandle | null = null;
afterEach(() => {
    handle?.destroy();
    handle = null;
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

function setup(clientHeight = 400, contentHeight = 1000) {
    const s = scroller(clientHeight, contentHeight);
    const changes: boolean[] = [];
    handle = stickToBottom({ viewport: s.viewport, content: s.content, onChange: (atBottom) => changes.push(atBottom) });
    handle.scrollToBottom();
    /** One streamed piece of content: the layout grows, then the observers hear of it. */
    const grow = (by: number): void => {
        s.layout(by);
        observe();
    };
    return { ...s, stick: handle, changes, grow };
}

describe('stickToBottom', () => {
    it('follows its content as it grows', () => {
        const { stick, box, max, grow, changes } = setup();
        expect(box.top).toBe(600);
        grow(250);
        grow(40);
        expect(box.top).toBe(max());
        expect(box.top).toBe(890);
        expect(stick.atBottom).toBe(true);
        expect(changes).toEqual([]);
    });

    it('lets go on a small move toward the start, even while the content keeps growing', () => {
        const { stick, box, max, grow, userScroll, changes } = setup();
        // A slow scroll up during a fast stream: a few px between two pieces of content.
        userScroll(-6);
        expect(stick.atBottom).toBe(false);
        expect(changes).toEqual([false]);
        const held = box.top;
        for (let frame = 0; frame < 20; frame++) {
            grow(40);
            userScroll(-6);
        }
        expect(stick.atBottom).toBe(false);
        expect(box.top).toBe(held - 20 * 6);
        expect(max() - box.top).toBeGreaterThan(800);
        expect(changes).toEqual([false]);
    });

    it('follows again once the reader is back at the end, not merely near it', () => {
        const { stick, box, max, grow, userScroll, changes } = setup();
        userScroll(-10);
        expect(stick.atBottom).toBe(false);
        // Still within the threshold of the end, and still let go: the reader has not come back.
        grow(5);
        expect(stick.atBottom).toBe(false);
        userScroll(-200);
        userScroll(190);
        expect(stick.atBottom).toBe(false);
        userScroll(20);
        expect(max() - box.top).toBeLessThanOrEqual(24);
        expect(stick.atBottom).toBe(true);
        grow(300);
        expect(box.top).toBe(max());
        expect(changes).toEqual([false, true]);
    });

    it('keeps following when the content shrinks under it', () => {
        const { stick, box, max, layout, scrolled, grow, changes } = setup();
        // A part folds: the layout clamps the scroller to its new end, the observers hear of it,
        // and the scroll event of the clamp arrives after.
        layout(-150);
        observe();
        scrolled();
        expect(stick.atBottom).toBe(true);
        grow(80);
        expect(box.top).toBe(max());
        expect(changes).toEqual([]);
    });

    it('does not take a scroll the layout caused for the reader moving back', () => {
        const { stick, box, max, layout, scrolled, changes } = setup();
        // A part is removed and a taller one added, with a layout read in between: the scroller
        // was clamped toward the start, its scroll event arrives before the observers do, and by
        // then the end is far below.
        layout(-100);
        layout(400);
        expect(max() - box.top).toBe(400);
        scrolled();
        expect(stick.atBottom).toBe(true);
        expect(box.top).toBe(max());
        observe();
        expect(box.top).toBe(max());
        expect(changes).toEqual([]);
    });

    it('lets go for the reader even when content lands in the same frame', () => {
        const { stick, box, layout, viewport, scrolled, changes } = setup();
        // The wheel says who is moving the scroller; the content that grew in the meantime does not hide it.
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -3 }));
        layout(40);
        box.top -= 3;
        scrolled();
        expect(stick.atBottom).toBe(false);
        observe();
        expect(box.top).toBe(597);
        expect(changes).toEqual([false]);
    });

    it('lets go for a key that moves toward the start, and for a touch', () => {
        for (const act of [(el: HTMLElement) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp' })), (el: HTMLElement) => el.dispatchEvent(new Event('touchmove'))]) {
            const { stick, box, layout, viewport, scrolled } = setup();
            act(viewport);
            layout(40);
            box.top -= 5;
            scrolled();
            expect(stick.atBottom).toBe(false);
            stick.destroy();
        }
    });

    it('leaves the scroller alone while a pointer is held on it, and catches up on release', () => {
        const { stick, box, max, grow, viewport, changes } = setup();
        // A text selection or a drag of the scrollbar: content that arrives must not move the page under it.
        viewport.dispatchEvent(new Event('pointerdown'));
        grow(120);
        expect(box.top).toBe(600);
        expect(stick.atBottom).toBe(true);
        window.dispatchEvent(new Event('pointerup'));
        expect(box.top).toBe(max());
        expect(changes).toEqual([]);
    });

    it('keeps following when a part folds while a pointer is held', () => {
        const { stick, box, max, layout, scrolled, viewport, changes } = setup();
        viewport.dispatchEvent(new Event('pointerdown'));
        layout(-150);
        observe();
        scrolled();
        expect(stick.atBottom).toBe(true);
        expect(box.top).toBe(max());
        // The reader then drags toward the start: that does let go.
        box.top -= 30;
        scrolled();
        expect(stick.atBottom).toBe(false);
        expect(changes).toEqual([false]);
    });

    it('follows again when nothing is left below, and on scrollToBottom', () => {
        const { stick, box, max, grow, userScroll, changes } = setup();
        userScroll(-300);
        grow(100);
        expect(box.top).toBe(300);
        // The content shrinks until the scroller sits at its end again.
        grow(-500);
        expect(box.top).toBe(max());
        expect(stick.atBottom).toBe(true);
        userScroll(-50);
        expect(stick.atBottom).toBe(false);
        stick.scrollToBottom();
        expect(box.top).toBe(max());
        expect(stick.atBottom).toBe(true);
        expect(changes).toEqual([false, true, false, true]);
    });

    it('stops listening on destroy', () => {
        const { stick, viewport, userScroll, changes } = setup();
        stick.destroy();
        viewport.dispatchEvent(new Event('pointerdown'));
        userScroll(-100);
        expect(changes).toEqual([]);
    });
});
