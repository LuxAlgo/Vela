// AiTool: one call a model made to a tool, as a card that folds: a header with the tool's
// name and where the call stands (pending, running, completed, error), over the parameters it
// was called with and what it returned. Parameters and results that are data show as JSON in
// an AiCodeBlock; a result can also be an element of the host's own (a chart, a table). The
// fold is Zag's collapsible machine.
import { css, defineStyles } from '../lib/css';
import { defineComponent } from '../lib/define';
import { disposeWithin, ownTeardown } from '../lib/dispose';
import { h } from '../lib/h';
import { t } from '../lib/t';
import { iconEl, iconMarkup } from '../lib/icons';
import { msg, textOf, type MessageDescriptor, type Translator } from '../lib/i18n';
import { kitTranslator } from '../lib/kit-text';
import { createDisclosure, type Disclosure } from '../lib/disclosure';
import { ensureAiIcons } from '../lib/ai-icons';
import { createAiCodeBlock } from './ai-code-block';

export const aiToolDef = defineComponent({
    name: 'ai-tool',
    parts: ['root', 'trigger', 'icon', 'name', 'status', 'chevron', 'content', 'body', 'section', 'label', 'error'],
    settings: { radius: t.radius.md, 'status-radius': '5px' },
});

export type AiToolState = 'pending' | 'running' | 'completed' | 'error';

const STATE_TEXT: Readonly<Record<AiToolState, MessageDescriptor>> = {
    pending: msg('ui.ai.tool.pending', 'Pending'),
    running: msg('ui.ai.tool.running', 'Running'),
    completed: msg('ui.ai.tool.completed', 'Completed'),
    error: msg('ui.ai.tool.error', 'Error'),
};
const STATE_ICON: Readonly<Record<AiToolState, string>> = { pending: 'clock', running: 'loader', completed: 'circle-check', error: 'circle-x' };
const TEXT = {
    input: msg('ui.ai.tool.parameters', 'Parameters'),
    output: msg('ui.ai.tool.result', 'Result'),
    error: msg('ui.ai.tool.errorLabel', 'Error'),
};

export interface AiToolProps {
    /** The tool's name, or a title for the call. */
    name: string;
    /** Where the call stands (default `pending`). */
    state?: AiToolState;
    /** What the tool was called with: data shows as JSON, a string as written (arguments
     *  that are still streaming). */
    input?: unknown;
    /** What it returned: data shows as JSON, a string as text, an element as it is. */
    output?: unknown;
    /** Why it failed. */
    error?: string;
    /** Icon id from the kit's registry (default a wrench). */
    icon?: string;
    /** Open when created (default closed). */
    defaultOpen?: boolean;
    /** Opened or closed by the user. */
    onOpenChange?: (open: boolean) => void;
    i18n?: Translator | null;
    /** Extra class names (layout hooks). */
    className?: string;
}

export interface AiToolHandle {
    readonly el: HTMLElement;
    readonly open: boolean;
    readonly state: AiToolState;
    /** Open or close it without calling `onOpenChange`. */
    setOpen(open: boolean): void;
    setState(state: AiToolState): void;
    setName(name: string): void;
    setInput(input: unknown): void;
    /** The result; it moves a `pending` or `running` call to `completed`. */
    setOutput(output: unknown): void;
    /** The failure; it moves the call to `error`. Null clears it. */
    setError(error: string | null): void;
    destroy(): void;
}

const injectStyles = defineStyles(
    'vela-ui-ai-tool',
    css`
        @layer vela.ui {
            [data-slot='ai-tool'] {
                min-width: 0;
                overflow: hidden;
                border: 1px solid ${t.border};
                border-radius: ${aiToolDef.vars.radius};
                background: ${t.surface.elev};
            }
            [data-slot='ai-tool-trigger']:where(:not([hidden])) {
                all: unset;
                box-sizing: border-box;
                display: flex;
                align-items: center;
                gap: 8px;
                width: 100%;
                min-height: 38px;
                padding: 6px 10px;
                color: ${t.fg.bright};
                font-size: 13px;
                cursor: pointer;
                user-select: none;
                -webkit-tap-highlight-color: transparent;
                transition: background ${t.dur.fast} ease;

                &:hover {
                    background: ${t.hover};
                }
                &:focus-visible {
                    outline: 2px solid ${t.focus};
                    outline-offset: -2px;
                }
            }
            [data-slot~='ai-tool-icon'],
            [data-slot~='ai-tool-chevron'] {
                flex: none;
                width: 1em;
                height: 1em;
                color: ${t.fg.muted};
                font-size: 14px;
                line-height: 0;

                & > svg {
                    width: 100%;
                    height: 100%;
                }
            }
            [data-slot~='ai-tool-chevron'] {
                margin-inline-start: auto;
                transition: transform ${t.dur.med} ease;

                &:is([data-state='open'] > *) {
                    transform: rotate(180deg);
                }
            }
            [data-slot='ai-tool-name'] {
                min-width: 0;
                overflow: hidden;
                font-weight: 500;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            [data-slot='ai-tool-status'] {
                flex: none;
                gap: 5px;
                height: 20px;
                padding: 0 7px;
                border-radius: ${aiToolDef.vars['status-radius']};
                background: ${t.hover};
                color: ${t.fg.muted};
                font-size: 11.5px;
                font-weight: 500;
                line-height: 1;
                white-space: nowrap;

                &:where(:not([hidden])) {
                    display: inline-flex;
                    align-items: center;
                }
                & > svg {
                    flex: none;
                    width: 12px;
                    height: 12px;
                }
                &[data-status='running'] > svg {
                    animation: vela-ai-tool-spin calc(${t.dur.med} * 5) linear infinite;
                }
                &[data-status='completed'] > svg {
                    color: ${t.up};
                }
                &[data-status='error'] {
                    background: color-mix(in srgb, ${t.danger} 14%, transparent);
                    color: ${t.danger};
                }
            }
            /* One row that animates between 0fr and 1fr: the content's own height, which no
               rule has to know. */
            [data-slot='ai-tool-content'] {
                grid-template-rows: 1fr;

                &:where(:not([hidden])) {
                    display: grid;
                }
                &[data-state='open'] {
                    animation: vela-ai-tool-open ${t.dur.med} ${t.ease};
                }
                &[data-state='closed'] {
                    animation: vela-ai-tool-close ${t.dur.med} ${t.ease};
                }
            }
            [data-slot='ai-tool-body'] {
                min-height: 0;
                overflow: hidden;
            }
            [data-slot='ai-tool-section'] {
                padding: 10px;
                border-top: 1px solid ${t.border.faint};

                &:where(:not([hidden])) {
                    display: flex;
                    flex-direction: column;
                    gap: 6px;
                }
            }
            [data-slot='ai-tool-label'] {
                color: ${t.fg.muted};
                font-size: 10px;
                font-weight: 700;
                letter-spacing: 0.08em;
                text-transform: uppercase;
            }
            [data-slot='ai-tool-error'] {
                padding: 8px 10px;
                border-radius: ${aiToolDef.vars.radius};
                background: color-mix(in srgb, ${t.danger} 10%, transparent);
                color: ${t.danger};
                font-size: 12.5px;
                line-height: 1.45;
                overflow-wrap: anywhere;
                white-space: pre-wrap;
                user-select: text;
                -webkit-user-select: text;
            }
            @keyframes vela-ai-tool-spin {
                to {
                    transform: rotate(360deg);
                }
            }
            @keyframes vela-ai-tool-open {
                from {
                    grid-template-rows: 0fr;
                }
                to {
                    grid-template-rows: 1fr;
                }
            }
            @keyframes vela-ai-tool-close {
                from {
                    grid-template-rows: 1fr;
                }
                to {
                    grid-template-rows: 0fr;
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

/** Data as the JSON a reader checks; a string that is JSON is laid out the same way. */
function asCode(value: unknown): { code: string; language: string } {
    if (typeof value === 'string') {
        try {
            return { code: JSON.stringify(JSON.parse(value), null, 2), language: 'json' };
        } catch {
            return { code: value, language: '' };
        }
    }
    try {
        return { code: JSON.stringify(value, null, 2) ?? String(value), language: 'json' };
    } catch {
        return { code: String(value), language: '' };
    }
}

class AiToolImpl implements AiToolHandle {
    readonly el: HTMLElement;
    private readonly nameEl: HTMLElement;
    private readonly status: HTMLElement;
    private readonly sections: Record<'input' | 'output' | 'error', HTMLElement>;
    private readonly disclosure: Disclosure;
    private readonly i18n: Translator | null;
    private readonly release: () => void;
    private current: AiToolState;

    constructor(props: AiToolProps) {
        injectStyles(document);
        ensureAiIcons();
        this.i18n = props.i18n ?? kitTranslator();
        this.current = props.state ?? 'pending';
        const slot = aiToolDef.slot;
        this.nameEl = h('span', { slot: slot('name'), text: props.name });
        this.status = h('span', { slot: slot('status') });
        const section = (): HTMLElement => h('div', { slot: slot('section') });
        this.sections = { input: section(), output: section(), error: section() };
        const trigger = h(
            'button',
            { slot: slot('trigger'), attrs: { type: 'button' } },
            part(props.icon ?? 'ai-tool', slot('icon')),
            this.nameEl,
            this.status,
            part('chevron-down', slot('chevron')),
        );
        const content = h('div', { slot: slot('content') }, h('div', { slot: slot('body') }, this.sections.input, this.sections.output, this.sections.error));
        this.el = h('div', { className: props.className, slot: slot('root') }, trigger, content);
        this.disclosure = createDisclosure({ root: this.el, trigger, content, defaultOpen: props.defaultOpen, onOpenChange: props.onOpenChange });
        this.fill('input', props.input);
        this.fill('output', props.output);
        this.fill('error', props.error);
        this.paint();
        this.release = ownTeardown(this.el, () => {
            this.disclosure.stop();
            disposeWithin(content);
        });
    }

    get open(): boolean {
        return this.disclosure.open;
    }

    get state(): AiToolState {
        return this.current;
    }

    setOpen(open: boolean): void {
        this.disclosure.setOpen(open);
    }

    setState(state: AiToolState): void {
        this.current = state;
        this.paint();
    }

    setName(name: string): void {
        this.nameEl.textContent = name;
    }

    setInput(input: unknown): void {
        this.fill('input', input);
    }

    setOutput(output: unknown): void {
        this.fill('output', output);
        if (output !== undefined && output !== null && (this.current === 'pending' || this.current === 'running')) this.setState('completed');
    }

    setError(error: string | null): void {
        this.fill('error', error);
        if (error !== null) this.setState('error');
    }

    destroy(): void {
        this.release();
    }

    private fill(kind: 'input' | 'output' | 'error', value: unknown): void {
        const el = this.sections[kind];
        disposeWithin(el);
        el.replaceChildren();
        el.hidden = value === undefined || value === null || value === '';
        if (el.hidden) return;
        el.appendChild(h('div', { slot: aiToolDef.slot('label'), text: textOf(this.i18n, TEXT[kind]) }));
        if (kind === 'error') el.appendChild(h('div', { slot: aiToolDef.slot('error'), text: String(value), attrs: { role: 'alert' } }));
        else if (value instanceof Node) el.appendChild(value);
        else el.appendChild(createAiCodeBlock({ ...asCode(value), i18n: this.i18n }).el);
    }

    private paint(): void {
        this.el.setAttribute('data-status', this.current);
        this.status.setAttribute('data-status', this.current);
        this.status.innerHTML = iconMarkup(STATE_ICON[this.current]) ?? '';
        this.status.append(textOf(this.i18n, STATE_TEXT[this.current]));
    }
}

export function createAiTool(props: AiToolProps): AiToolHandle {
    return new AiToolImpl(props);
}
