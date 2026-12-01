// AiResponse: a model's markdown answer, rendered as it streams. `append` adds the text that
// arrived; only the blocks whose source changed are rebuilt, so the text above the one being
// written keeps its selection and its code blocks their scroll position. While `streaming`, a
// construct the text has opened and not closed yet shows as if closed (bold from its first
// word, an open fence as a code block). Raw HTML is never interpreted, links open in a new
// tab and take web, mail and phone addresses only, and images show as links unless `images`
// is set. Fenced code renders through AiCodeBlock. `muted` is the tone of secondary text
// (a model's reasoning), `sm` its size.
import { css, defineStyles } from '../lib/css';
import { defineComponent } from '../lib/define';
import { disposeWithin } from '../lib/dispose';
import { h } from '../lib/h';
import { t } from '../lib/t';
import { variants, type VariantProps } from '../lib/variants';
import { iconMarkup } from '../lib/icons';
import { msg, textOf, type Translator } from '../lib/i18n';
import { kitTranslator } from '../lib/kit-text';
import { parseMarkdown, type MarkdownBlock, type MarkdownInline } from '../lib/markdown';
import { safeUrl } from '../lib/media';
import { createAiCodeBlock, type AiCodeBlockHandle, type AiCodeHighlighter } from './ai-code-block';

export const aiResponseDef = defineComponent({
    name: 'ai-response',
    parts: ['root', 'heading', 'paragraph', 'list', 'item', 'check', 'quote', 'rule', 'table-wrap', 'table', 'cell', 'link', 'code', 'image'],
    settings: {
        gap: '12px',
        'font-size': '14px',
        'line-height': '1.6',
        'code-radius': t.radius.sm,
        'table-radius': t.radius.md,
        'font-mono': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    },
});

export const aiResponseVariants = variants({ tone: ['default', 'muted'], size: ['md', 'sm'] });

const TEXT = {
    done: msg('ui.ai.response.taskDone', 'Done'),
    todo: msg('ui.ai.response.taskTodo', 'To do'),
};

export interface AiResponseProps extends VariantProps<typeof aiResponseVariants> {
    /** The markdown to start with. */
    text?: string;
    /** The text is still arriving (see the file's note). */
    streaming?: boolean;
    /** Show the images a response embeds. Off by default: an image address is fetched as
     *  soon as it renders, which a response can use to send data out. */
    images?: boolean;
    /** Highlights fenced code (see AiCodeBlock). */
    highlight?: AiCodeHighlighter;
    /** A press on a link; call `preventDefault` to handle it yourself. */
    onLinkClick?: (href: string, e: MouseEvent) => void;
    i18n?: Translator | null;
    /** Extra class names (layout hooks). */
    className?: string;
}

export interface AiResponseHandle {
    readonly el: HTMLElement;
    /** The markdown shown, as received. */
    readonly text: string;
    /** Replace the text. */
    setText(text: string): void;
    /** Add the text that arrived. Renders on the next frame; `flush` renders now. */
    append(delta: string): void;
    setStreaming(streaming: boolean): void;
    flush(): void;
    destroy(): void;
}

const injectStyles = defineStyles(
    'vela-ui-ai-response',
    css`
        @layer vela.ui {
            [data-slot='ai-response'] {
                min-width: 0;
                color: ${t.fg};
                font-size: ${aiResponseDef.vars['font-size']};
                line-height: ${aiResponseDef.vars['line-height']};
                overflow-wrap: anywhere;
                user-select: text;
                -webkit-user-select: text;

                &:where(:not([hidden])) {
                    display: flex;
                    flex-direction: column;
                    gap: ${aiResponseDef.vars.gap};
                }
                &[data-tone='muted'] {
                    color: ${t.fg.muted};
                }
                &[data-size='sm'] {
                    gap: 8px;
                    font-size: 13px;
                    line-height: 1.55;
                }
            }
            [data-slot='ai-response-paragraph'] {
                margin: 0;

                &:is([data-slot='ai-response-item'] > *) {
                    margin-top: 6px;
                }
            }
            [data-slot='ai-response-heading'] {
                margin: 4px 0 0;
                color: ${t.fg.bright};
                font-size: 1em;
                font-weight: 600;
                line-height: 1.3;

                &[data-level='1'] {
                    font-size: 1.4em;
                }
                &[data-level='2'] {
                    font-size: 1.22em;
                }
                &[data-level='3'] {
                    font-size: 1.08em;
                }
                &:first-child {
                    margin-top: 0;
                }
                &:is([data-tone='muted'] > *) {
                    color: ${t.fg};
                }
            }
            [data-slot='ai-response-list'] {
                margin: 0;
                padding-inline-start: 1.5em;

                &[data-task] {
                    padding-inline-start: 0.25em;
                    list-style: none;
                }
                &:is([data-slot='ai-response-item'] > *) {
                    margin-top: 6px;
                }
            }
            [data-slot='ai-response-item'] {
                padding-inline-start: 2px;

                &::marker {
                    color: ${t.fg.muted};
                }
                & + [data-slot='ai-response-item'] {
                    margin-top: 4px;
                }
                & > [data-slot='ai-code-block'] {
                    margin-top: 6px;
                }
                &[data-checked] {
                    padding-inline-start: 0;
                }
            }
            [data-slot='ai-response-check'] {
                width: 14px;
                height: 14px;
                margin-inline-end: 8px;
                border: 1px solid ${t.border.strong};
                border-radius: ${aiResponseDef.vars['code-radius']};
                color: ${t.selected.fg};
                vertical-align: -2px;

                &:where(:not([hidden])) {
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                }
                &[data-checked='true'] {
                    border-color: ${t.selected.bg};
                    background: ${t.selected.bg};
                }
                & > svg {
                    width: 10px;
                    height: 10px;
                }
            }
            [data-slot='ai-response-quote'] {
                margin: 0;
                padding-inline-start: 12px;
                border-inline-start: 2px solid ${t.border.strong};
                color: ${t.fg.muted};

                &:where(:not([hidden])) {
                    display: flex;
                    flex-direction: column;
                    gap: 8px;
                }
                &:is([data-slot='ai-response-item'] > *) {
                    margin-top: 6px;
                }
            }
            [data-slot='ai-response-rule'] {
                width: 100%;
                margin: 4px 0;
                border: 0;
                border-top: 1px solid ${t.border};
            }
            [data-slot='ai-response-code'] {
                padding: 1px 5px;
                border-radius: ${aiResponseDef.vars['code-radius']};
                background: ${t.hover};
                color: ${t.fg.bright};
                font-family: ${aiResponseDef.vars['font-mono']};
                font-size: 0.9em;
            }
            [data-slot='ai-response-link'] {
                color: ${t.accent.bright};
                text-decoration: underline;
                text-decoration-color: color-mix(in srgb, currentColor 45%, transparent);
                text-underline-offset: 2px;
                cursor: pointer;

                &:hover {
                    text-decoration-color: currentColor;
                }
                &:focus-visible {
                    outline: 2px solid ${t.focus};
                    outline-offset: 2px;
                    border-radius: ${aiResponseDef.vars['code-radius']};
                }
            }
            [data-slot='ai-response-table-wrap'] {
                max-width: 100%;
                overflow-x: auto;
                border: 1px solid ${t.border};
                border-radius: ${aiResponseDef.vars['table-radius']};

                &:is([data-slot='ai-response-item'] > *) {
                    margin-top: 6px;
                }
            }
            [data-slot='ai-response-table'] {
                width: 100%;
                border-collapse: collapse;
                font-size: 0.93em;
                font-variant-numeric: tabular-nums;
            }
            [data-slot='ai-response-cell'] {
                padding: 6px 10px;
                border-bottom: 1px solid ${t.border.faint};
                text-align: start;
                vertical-align: top;

                &[data-head] {
                    border-bottom-color: ${t.border};
                    background: ${t.surface.sunken};
                    color: ${t.fg.bright};
                    font-weight: 600;
                    white-space: nowrap;
                }
                &[data-align='center'] {
                    text-align: center;
                }
                &[data-align='end'] {
                    text-align: end;
                }
                &[data-last] {
                    border-bottom: 0;
                }
            }
            [data-slot='ai-response-image'] {
                max-width: 100%;
                height: auto;
                border-radius: ${aiResponseDef.vars['table-radius']};
            }
        }
    `,
);

const SAFE_IMAGE = /^(?:https?:\/\/|data:image\/(?:png|jpeg|gif|webp|avif);base64,)/i;

interface Rendered {
    raw: string;
    lenient: boolean;
    el: HTMLElement;
    /** A top-level code block, which takes new code in place. */
    code: AiCodeBlockHandle | null;
}

class AiResponseImpl implements AiResponseHandle {
    readonly el: HTMLElement;
    private source: string;
    private streaming: boolean;
    private rendered: Rendered[] = [];
    private frame: number | null = null;
    private readonly i18n: Translator | null;
    private readonly onClick = (e: MouseEvent): void => {
        const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>(`[data-slot='${aiResponseDef.slot('link')}']`) : null;
        if (link && this.el.contains(link)) this.props.onLinkClick?.(link.href, e);
    };

    constructor(private readonly props: AiResponseProps) {
        injectStyles(document);
        this.i18n = props.i18n ?? kitTranslator();
        this.source = props.text ?? '';
        this.streaming = props.streaming ?? false;
        this.el = h('div', { className: props.className, slot: aiResponseDef.slot('root'), attrs: aiResponseVariants(props), data: { streaming: this.streaming } });
        if (props.onLinkClick) this.el.addEventListener('click', this.onClick);
        this.render();
    }

    get text(): string {
        return this.source;
    }

    setText(text: string): void {
        this.source = text;
        this.flush();
    }

    append(delta: string): void {
        if (!delta) return;
        this.source += delta;
        if (this.frame !== null) return;
        if (typeof requestAnimationFrame !== 'function') this.render();
        else
            this.frame = requestAnimationFrame(() => {
                this.frame = null;
                this.render();
            });
    }

    setStreaming(streaming: boolean): void {
        if (streaming === this.streaming) return;
        this.streaming = streaming;
        this.el.toggleAttribute('data-streaming', streaming);
        this.flush();
    }

    flush(): void {
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        this.frame = null;
        this.render();
    }

    destroy(): void {
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        this.frame = null;
        this.el.removeEventListener('click', this.onClick);
        disposeWithin(this.el);
    }

    private render(): void {
        const lenient = this.streaming;
        const blocks = parseMarkdown(this.source, { streaming: lenient });
        const next: Rendered[] = [];
        blocks.forEach((block, i) => {
            const prev = this.rendered[i];
            // Fenced code reads the same in both modes; the rest may close differently.
            if (prev && prev.raw === block.raw && (prev.lenient === lenient || block.type === 'code')) {
                next.push(prev);
                return;
            }
            if (prev?.code && block.type === 'code') {
                prev.code.setCode(block.text, block.language);
                prev.raw = block.raw;
                next.push(prev);
                return;
            }
            const made = this.build(block, lenient);
            if (prev) {
                disposeWithin(prev.el);
                prev.el.replaceWith(made.el);
            } else this.el.appendChild(made.el);
            next.push(made);
        });
        for (const stale of this.rendered.slice(blocks.length)) {
            disposeWithin(stale.el);
            stale.el.remove();
        }
        this.rendered = next;
    }

    private build(block: MarkdownBlock, lenient: boolean): Rendered {
        if (block.type === 'code') {
            const code = this.codeBlock(block.text, block.language);
            return { raw: block.raw, lenient, el: code.el, code };
        }
        return { raw: block.raw, lenient, el: this.block(block), code: null };
    }

    private codeBlock(code: string, language: string): AiCodeBlockHandle {
        return createAiCodeBlock({ code, language, highlight: this.props.highlight, i18n: this.i18n });
    }

    private block(block: MarkdownBlock): HTMLElement {
        const slot = aiResponseDef.slot;
        switch (block.type) {
            case 'paragraph':
                return h('p', { slot: slot('paragraph') }, this.inline(block.children));
            case 'heading':
                return h(`h${Math.min(6, block.level)}` as 'h1', { slot: slot('heading'), data: { level: block.level } }, this.inline(block.children));
            case 'code':
                return this.codeBlock(block.text, block.language).el;
            case 'quote':
                return h('blockquote', { slot: slot('quote') }, block.children.map((b) => this.block(b)));
            case 'rule':
                return h('hr', { slot: slot('rule') });
            case 'list': {
                const tasks = block.items.some((item) => item.checked !== null);
                const items = block.items.map((item) => {
                    const li = h('li', { slot: slot('item'), data: { checked: item.checked === null ? null : String(item.checked) } });
                    if (item.checked !== null) {
                        const box = h('span', { slot: slot('check'), data: { checked: String(item.checked) }, attrs: { role: 'img', 'aria-label': textOf(this.i18n, item.checked ? TEXT.done : TEXT.todo) } });
                        if (item.checked) box.innerHTML = iconMarkup('check') ?? '';
                        li.appendChild(box);
                    }
                    // A lone opening paragraph is the item's own line, not a block inside it.
                    item.children.forEach((child, i) => {
                        if (i === 0 && child.type === 'paragraph') for (const node of this.inline(child.children)) li.appendChild(node);
                        else li.appendChild(this.block(child));
                    });
                    return li;
                });
                return h(block.ordered ? 'ol' : 'ul', { slot: slot('list'), data: { task: tasks }, attrs: { start: block.ordered && block.start !== 1 ? block.start : null } }, items);
            }
            case 'table': {
                const cell = (tag: 'th' | 'td', content: MarkdownInline[], column: number, last: boolean): HTMLElement =>
                    h(tag, { slot: slot('cell'), data: { head: tag === 'th', align: block.align[column] ?? null, last }, attrs: { scope: tag === 'th' ? 'col' : null } }, this.inline(content));
                const head = h('thead', {}, h('tr', {}, block.head.map((c, i) => cell('th', c, i, false))));
                const body = h(
                    'tbody',
                    {},
                    block.rows.map((row, r) => h('tr', {}, row.map((c, i) => cell('td', c, i, r === block.rows.length - 1)))),
                );
                return h('div', { slot: slot('table-wrap') }, h('table', { slot: slot('table') }, head, body));
            }
        }
    }

    private inline(nodes: readonly MarkdownInline[]): Node[] {
        const slot = aiResponseDef.slot;
        return nodes.flatMap((node): Node[] => {
            switch (node.type) {
                case 'text':
                    return [document.createTextNode(node.text)];
                case 'break':
                    return [h('br')];
                case 'code':
                    return [h('code', { slot: slot('code'), text: node.text })];
                case 'strong':
                    return [h('strong', {}, this.inline(node.children))];
                case 'em':
                    return [h('em', {}, this.inline(node.children))];
                case 'del':
                    return [h('del', {}, this.inline(node.children))];
                case 'link': {
                    const href = safeUrl(node.href);
                    return href ? [this.link(href, this.inline(node.children))] : this.inline(node.children);
                }
                case 'image': {
                    if (this.props.images && SAFE_IMAGE.test(node.src)) return [h('img', { slot: slot('image'), attrs: { src: node.src, alt: node.alt, loading: 'lazy', referrerpolicy: 'no-referrer' } })];
                    const href = safeUrl(node.src);
                    const label = document.createTextNode(node.alt || node.src);
                    return href && /^https?:/i.test(href) ? [this.link(href, [label])] : [label];
                }
            }
        });
    }

    private link(href: string, children: Node[]): HTMLElement {
        return h('a', { slot: aiResponseDef.slot('link'), attrs: { href, target: '_blank', rel: 'noopener noreferrer' } }, children);
    }
}

export function createAiResponse(props: AiResponseProps = {}): AiResponseHandle {
    return new AiResponseImpl(props);
}
