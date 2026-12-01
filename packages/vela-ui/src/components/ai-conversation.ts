// AiConversation: the scrolling column of a chat. It stays at its end while a response
// streams in, and lets go at the reader's first move back, by wheel, touch, key or scrollbar,
// however fast the response grows; a round button then appears over the end of the column
// and returns there. A pointer held on the column (a text selection) pauses the following. With nothing in it, it shows its empty
// state, centered. The messages go in `content`, a centered column of a readable width. To
// screen readers it is a log: additions are announced without stealing the focus.
import { css, defineStyles } from '../lib/css';
import { defineComponent } from '../lib/define';
import { disposeWithin, ownTeardown } from '../lib/dispose';
import { append, h, type Child } from '../lib/h';
import { t } from '../lib/t';
import { createButton } from './button';
import { createEmpty, type EmptyProps } from './empty';
import { msg, textOf, type Translator } from '../lib/i18n';
import { kitTranslator } from '../lib/kit-text';
import { ensureAiIcons } from '../lib/ai-icons';
import { stickToBottom, type StickHandle } from '../lib/stick';

export const aiConversationDef = defineComponent({
    name: 'ai-conversation',
    parts: ['root', 'viewport', 'content', 'empty'],
    settings: { 'max-width': '760px', gap: '24px', padding: '16px', 'scroll-shadow': t.shadow.toString() },
});

const TEXT = {
    scroll: msg('ui.ai.conversation.scrollToEnd', 'Scroll to the latest message'),
};

export interface AiConversationProps {
    /** The conversation's accessible name. */
    label?: string;
    /** What shows while there is no message: the props of an Empty, or an element. */
    empty?: EmptyProps | HTMLElement;
    /** How close to the end, in px, a reader who scrolls back down must come for the column to follow again (default 24). */
    threshold?: number;
    /** The column left its end, or returned to it. */
    onStickChange?: (atEnd: boolean) => void;
    i18n?: Translator | null;
    /** Extra class names (layout hooks). */
    className?: string;
}

export interface AiConversationHandle {
    readonly el: HTMLElement;
    /** The element that scrolls. */
    readonly viewport: HTMLElement;
    /** The column the messages go in. */
    readonly content: HTMLElement;
    /** Whether the column is following its end. */
    readonly atEnd: boolean;
    /** Add messages at the end. */
    append(...children: Child[]): void;
    /** Remove every message, releasing the controls inside them. */
    clear(): void;
    scrollToEnd(behavior?: ScrollBehavior): void;
    destroy(): void;
}

const injectStyles = defineStyles(
    'vela-ui-ai-conversation',
    css`
        @layer vela.ui {
            [data-slot='ai-conversation'] {
                position: relative;
                flex: 1 1 auto;
                min-width: 0;
                min-height: 0;

                &:where(:not([hidden])) {
                    display: flex;
                    flex-direction: column;
                }
            }
            [data-slot='ai-conversation-viewport'] {
                flex: 1 1 auto;
                min-height: 0;
                overflow-x: hidden;
                overflow-y: auto;
                overscroll-behavior: contain;
                scrollbar-gutter: stable both-edges;

                &:focus-visible {
                    outline: 2px solid ${t.focus};
                    outline-offset: -2px;
                }
            }
            [data-slot='ai-conversation-content'] {
                gap: ${aiConversationDef.vars.gap};
                width: 100%;
                max-width: ${aiConversationDef.vars['max-width']};
                margin-inline: auto;
                padding: ${aiConversationDef.vars.padding};

                &:where(:not([hidden])) {
                    display: flex;
                    flex-direction: column;
                }
            }
            [data-slot='ai-conversation-empty'] {
                position: absolute;
                inset: 0;
                padding: ${aiConversationDef.vars.padding};
                pointer-events: none;

                &:where(:not([hidden])) {
                    display: flex;
                    align-items: center;
                    justify-content: center;
                }
                & > * {
                    pointer-events: auto;
                }
            }
            /* The button that returns to the end, a kit Button. */
            [data-slot='ai-conversation'] > [data-slot='button'] {
                position: absolute;
                inset-block-end: 12px;
                inset-inline-start: 50%;
                border-radius: 999px;
                background: ${t.surface.overlay};
                box-shadow: ${aiConversationDef.vars['scroll-shadow']};
                transform: translateX(-50%);
                animation: vela-ai-conversation-scroll-in ${t.dur.med} ${t.ease};

                &:dir(rtl) {
                    transform: translateX(50%);
                }
            }
            @keyframes vela-ai-conversation-scroll-in {
                from {
                    opacity: 0;
                }
                to {
                    opacity: 1;
                }
            }
        }
    `,
);

class AiConversationImpl implements AiConversationHandle {
    readonly el: HTMLElement;
    readonly viewport: HTMLElement;
    readonly content: HTMLElement;
    private readonly emptyEl: HTMLElement | null;
    private readonly scrollButton: HTMLButtonElement;
    private readonly stick: StickHandle;
    private readonly observer: MutationObserver | null;
    private readonly release: () => void;

    constructor(props: AiConversationProps) {
        injectStyles(document);
        // The empty state may name one of the AI icons.
        ensureAiIcons();
        const i18n = props.i18n ?? kitTranslator();
        const slot = aiConversationDef.slot;
        this.content = h('div', { slot: slot('content') });
        this.viewport = h('div', { slot: slot('viewport'), attrs: { role: 'log', 'aria-label': props.label ?? null, tabindex: '0' } }, this.content);
        const empty = props.empty instanceof HTMLElement ? props.empty : props.empty ? createEmpty(props.empty).el : null;
        this.emptyEl = empty ? h('div', { slot: slot('empty') }, empty) : null;
        const button = createButton({ variant: 'outline', size: 'icon-sm', icon: 'arrow-down', label: textOf(i18n, TEXT.scroll), onClick: () => this.scrollToEnd('smooth') });
        button.el.hidden = true;
        this.scrollButton = button.el;
        this.el = h('div', { className: props.className, slot: slot('root') }, this.viewport, this.emptyEl, this.scrollButton);
        this.stick = stickToBottom({
            viewport: this.viewport,
            content: this.content,
            threshold: props.threshold,
            onChange: (atEnd) => {
                this.scrollButton.hidden = atEnd;
                this.el.toggleAttribute('data-at-end', atEnd);
                props.onStickChange?.(atEnd);
            },
        });
        this.el.toggleAttribute('data-at-end', true);
        this.observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => this.sync());
        this.observer?.observe(this.content, { childList: true });
        this.sync();
        this.release = ownTeardown(this.el, () => {
            this.observer?.disconnect();
            this.stick.destroy();
        });
    }

    get atEnd(): boolean {
        return this.stick.atBottom;
    }

    append(...children: Child[]): void {
        append(this.content, children);
        this.sync();
        this.stick.update();
    }

    clear(): void {
        disposeWithin(this.content);
        this.content.replaceChildren();
        this.sync();
        this.stick.scrollToBottom();
    }

    scrollToEnd(behavior?: ScrollBehavior): void {
        this.stick.scrollToBottom(behavior);
    }

    destroy(): void {
        this.release();
        disposeWithin(this.content);
        this.el.remove();
    }

    private sync(): void {
        const none = this.content.childElementCount === 0;
        this.el.toggleAttribute('data-empty', none);
        if (this.emptyEl) this.emptyEl.hidden = !none;
    }
}

export function createAiConversation(props: AiConversationProps = {}): AiConversationHandle {
    return new AiConversationImpl(props);
}
