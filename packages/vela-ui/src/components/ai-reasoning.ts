// AiReasoning: a model's thinking, folded under a line that says what it is doing. While the
// reasoning streams the line shimmers ("Thinking…", an AiShimmer) and the content is open,
// following the text; until the first word arrives the line stands alone, so it also serves
// as the wait before a model starts to think; once it ends the line reads how long it took and the content closes on its own a
// moment later. A user who opens or closes it by hand keeps it that way. The fold is Zag's
// collapsible machine; the text renders as a muted AiResponse.
import { css, defineStyles } from '../lib/css';
import { defineComponent } from '../lib/define';
import { ownTeardown } from '../lib/dispose';
import { h } from '../lib/h';
import { t } from '../lib/t';
import { iconEl } from '../lib/icons';
import { msg, textOf, type Translator } from '../lib/i18n';
import { kitTranslator } from '../lib/kit-text';
import { createDisclosure, type Disclosure } from '../lib/disclosure';
import { ensureAiIcons } from '../lib/ai-icons';
import { createAiResponse, type AiResponseHandle } from './ai-response';
import { createAiShimmer } from './ai-shimmer';

export const aiReasoningDef = defineComponent({
    name: 'ai-reasoning',
    parts: ['root', 'trigger', 'icon', 'label', 'chevron', 'content', 'body'],
    settings: { radius: t.radius.sm },
});

const TEXT = {
    thinking: msg('ui.ai.reasoning.thinking', 'Thinking…'),
    thought: msg('ui.ai.reasoning.thought', 'Thought for a few seconds'),
    thoughtOne: msg('ui.ai.reasoning.thoughtOne', 'Thought for 1 second'),
    thoughtFor: msg('ui.ai.reasoning.thoughtFor', 'Thought for {seconds} seconds'),
};

export interface AiReasoningProps {
    /** The reasoning so far, as markdown. */
    text?: string;
    /** The reasoning is still arriving. */
    streaming?: boolean;
    /** Seconds the model thought. Without it, the time `streaming` stayed on is shown. */
    duration?: number;
    /** Open when created (default: open while streaming). */
    defaultOpen?: boolean;
    /** ms after the reasoning ends before the content closes on its own (default 1000);
     *  false leaves it open. */
    autoClose?: number | false;
    /** Opened or closed by the user. */
    onOpenChange?: (open: boolean) => void;
    i18n?: Translator | null;
    /** Extra class names (layout hooks). */
    className?: string;
}

export interface AiReasoningHandle {
    readonly el: HTMLElement;
    readonly open: boolean;
    readonly text: string;
    /** Open or close it without calling `onOpenChange`. */
    setOpen(open: boolean): void;
    setText(text: string): void;
    /** Add the reasoning that arrived. */
    append(delta: string): void;
    setStreaming(streaming: boolean): void;
    /** Seconds the model thought, when the host knows better than the clock. */
    setDuration(seconds: number): void;
    destroy(): void;
}

const injectStyles = defineStyles(
    'vela-ui-ai-reasoning',
    css`
        @layer vela.ui {
            [data-slot='ai-reasoning'] {
                min-width: 0;
            }
            [data-slot='ai-reasoning-trigger']:where(:not([hidden])) {
                all: unset;
                display: inline-flex;
                align-items: center;
                gap: 6px;
                max-width: 100%;
                border-radius: ${aiReasoningDef.vars.radius};
                color: ${t.fg.muted};
                font-size: 13px;
                line-height: 20px;
                cursor: pointer;
                user-select: none;
                -webkit-tap-highlight-color: transparent;
                transition: color ${t.dur.fast} ease;

                &:hover {
                    color: ${t.fg};
                }
                &:focus-visible {
                    outline: 2px solid ${t.focus};
                    outline-offset: 2px;
                }
            }
            [data-slot~='ai-reasoning-icon'],
            [data-slot~='ai-reasoning-chevron'] {
                flex: none;
                width: 1em;
                height: 1em;
                font-size: 14px;
                line-height: 0;

                & > svg {
                    width: 100%;
                    height: 100%;
                }
            }
            [data-slot~='ai-reasoning-chevron'] {
                font-size: 12px;
                transition: transform ${t.dur.med} ease;

                &:is([data-state='open'] > *) {
                    transform: rotate(180deg);
                }
            }
            [data-slot='ai-reasoning-label'] {
                min-width: 0;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            /* One row that animates between 0fr and 1fr: the content's own height, which no
               rule has to know. */
            [data-slot='ai-reasoning-content'] {
                grid-template-rows: 1fr;

                &:where(:not([hidden])) {
                    display: grid;
                }
                &[data-state='open'] {
                    animation: vela-ai-reasoning-open ${t.dur.med} ${t.ease};
                }
                &[data-state='closed'] {
                    animation: vela-ai-reasoning-close ${t.dur.med} ${t.ease};
                }
            }
            [data-slot='ai-reasoning-body'] {
                min-height: 0;
                overflow: hidden;

                /* Nothing thought yet: the header stands alone. */
                &:is([data-empty] *) {
                    display: none;
                }
                & > [data-slot='ai-response'] {
                    margin-top: 8px;
                    padding-inline-start: 12px;
                    border-inline-start: 2px solid ${t.border};
                }
            }
            @keyframes vela-ai-reasoning-open {
                from {
                    grid-template-rows: 0fr;
                    opacity: 0;
                }
                to {
                    grid-template-rows: 1fr;
                    opacity: 1;
                }
            }
            @keyframes vela-ai-reasoning-close {
                from {
                    grid-template-rows: 1fr;
                    opacity: 1;
                }
                to {
                    grid-template-rows: 0fr;
                    opacity: 0;
                }
            }
        }
    `,
);

const part = (id: string, slot: string): HTMLElement => {
    const el = iconEl(id, document);
    el.dataset.slot = slot;
    return el;
};

class AiReasoningImpl implements AiReasoningHandle {
    readonly el: HTMLElement;
    private readonly label: HTMLElement;
    private readonly response: AiResponseHandle;
    private readonly disclosure: Disclosure;
    private readonly i18n: Translator | null;
    private readonly release: () => void;
    private streaming: boolean;
    private duration: number | undefined;
    private startedAt = 0;
    /** The user opened or closed it: it no longer opens or closes on its own. */
    private touched = false;
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor(private readonly props: AiReasoningProps) {
        injectStyles(document);
        ensureAiIcons();
        this.i18n = props.i18n ?? kitTranslator();
        this.streaming = props.streaming ?? false;
        this.duration = props.duration;
        if (this.streaming) this.startedAt = Date.now();
        const slot = aiReasoningDef.slot;
        this.label = h('span', { slot: slot('label') });
        this.response = createAiResponse({ text: props.text, streaming: this.streaming, tone: 'muted', size: 'sm', i18n: this.i18n });
        const trigger = h('button', { slot: slot('trigger'), attrs: { type: 'button' } }, part('ai-thinking', slot('icon')), this.label, part('chevron-down', slot('chevron')));
        const content = h('div', { slot: slot('content') }, h('div', { slot: slot('body') }, this.response.el));
        this.el = h('div', { className: props.className, slot: slot('root') }, trigger, content);
        this.disclosure = createDisclosure({
            root: this.el,
            trigger,
            content,
            defaultOpen: props.defaultOpen ?? this.streaming,
            onOpenChange: (open) => {
                this.touched = true;
                this.cancelClose();
                props.onOpenChange?.(open);
            },
        });
        this.paint();
        this.release = ownTeardown(this.el, () => {
            this.cancelClose();
            this.disclosure.stop();
            this.response.destroy();
        });
    }

    get open(): boolean {
        return this.disclosure.open;
    }

    get text(): string {
        return this.response.text;
    }

    setOpen(open: boolean): void {
        this.cancelClose();
        this.disclosure.setOpen(open);
    }

    setText(text: string): void {
        this.response.setText(text);
        this.el.toggleAttribute('data-empty', !text);
    }

    append(delta: string): void {
        this.response.append(delta);
        this.el.toggleAttribute('data-empty', !this.response.text);
    }

    setStreaming(streaming: boolean): void {
        if (streaming === this.streaming) return;
        this.streaming = streaming;
        this.response.setStreaming(streaming);
        this.cancelClose();
        if (streaming) {
            this.startedAt = Date.now();
            if (!this.touched) this.disclosure.setOpen(true);
        } else {
            this.duration ??= Math.max(1, Math.round((Date.now() - this.startedAt) / 1000));
            const delay = this.props.autoClose ?? 1000;
            if (!this.touched && delay !== false && this.disclosure.open) {
                this.timer = setTimeout(() => {
                    this.timer = null;
                    this.disclosure.setOpen(false);
                }, delay);
            }
        }
        this.paint();
    }

    setDuration(seconds: number): void {
        this.duration = seconds;
        this.paint();
    }

    destroy(): void {
        this.release();
    }

    private cancelClose(): void {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
    }

    private paint(): void {
        this.el.toggleAttribute('data-streaming', this.streaming);
        this.el.toggleAttribute('data-empty', !this.response.text);
        if (this.streaming) {
            this.label.replaceChildren(createAiShimmer({ text: textOf(this.i18n, TEXT.thinking), duration: 1 }).el);
            return;
        }
        const seconds = this.duration === undefined ? undefined : Math.round(this.duration);
        const text = seconds === undefined || seconds <= 0 ? textOf(this.i18n, TEXT.thought) : seconds === 1 ? textOf(this.i18n, TEXT.thoughtOne) : textOf(this.i18n, TEXT.thoughtFor).replace('{seconds}', String(seconds));
        this.label.textContent = text;
    }
}

export function createAiReasoning(props: AiReasoningProps = {}): AiReasoningHandle {
    return new AiReasoningImpl(props);
}
