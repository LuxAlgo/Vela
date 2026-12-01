// AiCodeBlock: a block of code under a header that names its language and holds a copy
// button (Zag's clipboard machine: the button shows a check for a moment after a press). Long
// lines scroll sideways. The code is plain text unless the host passes `highlight`, which
// returns the highlighted nodes for a language it knows; the kit ships no highlighter.
import { css, defineStyles } from '../lib/css';
import { defineComponent } from '../lib/define';
import { ownTeardown } from '../lib/dispose';
import { h } from '../lib/h';
import { t } from '../lib/t';
import { createButton } from './button';
import { msg, textOf, type Translator } from '../lib/i18n';
import { kitTranslator } from '../lib/kit-text';
import { attachCopy, type CopyHandle } from '../lib/copy';

export const aiCodeBlockDef = defineComponent({
    name: 'ai-code-block',
    parts: ['root', 'header', 'language', 'body', 'code'],
    settings: {
        radius: t.radius.md,
        'font-mono': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        'font-size': '12.5px',
        'max-height': 'none',
    },
});

const TEXT = {
    copy: msg('ui.ai.codeBlock.copy', 'Copy code'),
    copied: msg('ui.ai.codeBlock.copied', 'Copied'),
};

/** The highlighted nodes of `code`, or nothing to show it as plain text. */
export type AiCodeHighlighter = (code: string, language: string) => Node | null | undefined;

export interface AiCodeBlockProps {
    code: string;
    /** The language's name, shown in the header and handed to `highlight`. */
    language?: string;
    /** The copy button (default true). */
    copy?: boolean;
    highlight?: AiCodeHighlighter;
    /** A press on the copy button copied the code. */
    onCopy?: (code: string) => void;
    i18n?: Translator | null;
    /** Extra class names (layout hooks). */
    className?: string;
}

export interface AiCodeBlockHandle {
    readonly el: HTMLElement;
    readonly code: string;
    /** New code, and a new language when given: a block that is still streaming grows in
     *  place, keeping its scroll position. */
    setCode(code: string, language?: string): void;
    destroy(): void;
}

const injectStyles = defineStyles(
    'vela-ui-ai-code-block',
    css`
        @layer vela.ui {
            [data-slot='ai-code-block'] {
                min-width: 0;
                max-width: 100%;
                overflow: hidden;
                border: 1px solid ${t.border};
                border-radius: ${aiCodeBlockDef.vars.radius};
                background: ${t.surface.sunken};
                color: ${t.fg.bright};

                &:where(:not([hidden])) {
                    display: flex;
                    flex-direction: column;
                }
            }
            [data-slot='ai-code-block-header'] {
                min-height: 32px;
                padding-block: 2px;
                padding-inline: 12px 4px;
                border-bottom: 1px solid ${t.border.faint};
                color: ${t.fg.muted};
                font-size: 11.5px;
                user-select: none;
                -webkit-user-select: none;

                &:where(:not([hidden])) {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 8px;
                }
            }
            [data-slot='ai-code-block-language'] {
                min-width: 0;
                overflow: hidden;
                font-family: ${aiCodeBlockDef.vars['font-mono']};
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            /* The copy button, a kit Button. */
            [data-slot='ai-code-block-header'] > [data-slot='button'] {
                margin-inline-start: auto;

                &[data-copied] {
                    color: ${t.up};
                }
            }
            [data-slot='ai-code-block-body'] {
                margin: 0;
                max-height: ${aiCodeBlockDef.vars['max-height']};
                padding: 10px 12px;
                overflow: auto;
                font-family: ${aiCodeBlockDef.vars['font-mono']};
                font-size: ${aiCodeBlockDef.vars['font-size']};
                line-height: 1.55;
                tab-size: 4;
                white-space: pre;
                user-select: text;
                -webkit-user-select: text;

                &:focus-visible {
                    outline: 2px solid ${t.focus};
                    outline-offset: -2px;
                }
            }
            [data-slot='ai-code-block-code'] {
                font: inherit;
            }
        }
    `,
);

class AiCodeBlockImpl implements AiCodeBlockHandle {
    readonly el: HTMLElement;
    private readonly header: HTMLElement;
    private readonly languageEl: HTMLElement;
    private readonly codeEl: HTMLElement;
    private readonly copy: CopyHandle | null = null;
    private readonly release: () => void;
    private source: string;
    private language: string;

    constructor(private readonly props: AiCodeBlockProps) {
        injectStyles(document);
        const i18n = props.i18n ?? kitTranslator();
        this.source = props.code;
        this.language = props.language ?? '';
        this.languageEl = h('span', { slot: aiCodeBlockDef.slot('language') });
        this.codeEl = h('code', { slot: aiCodeBlockDef.slot('code') });
        this.header = h('div', { slot: aiCodeBlockDef.slot('header') }, this.languageEl);
        if (props.copy !== false) {
            const button = createButton({ variant: 'ghost', size: 'icon-xs', icon: 'clone', label: textOf(i18n, TEXT.copy) });
            this.copy = attachCopy(button.el, {
                value: () => this.source,
                label: (copied) => textOf(i18n, copied ? TEXT.copied : TEXT.copy),
                onCopy: props.onCopy,
            });
            this.header.appendChild(button.el);
        }
        this.el = h(
            'div',
            { className: props.className, slot: aiCodeBlockDef.slot('root') },
            this.header,
            h('pre', { slot: aiCodeBlockDef.slot('body'), attrs: { tabindex: '0' } }, this.codeEl),
        );
        this.paint();
        this.release = ownTeardown(this.el, () => this.copy?.stop());
    }

    get code(): string {
        return this.source;
    }

    setCode(code: string, language?: string): void {
        if (code === this.source && (language === undefined || language === this.language)) return;
        this.source = code;
        if (language !== undefined) this.language = language;
        this.paint();
    }

    destroy(): void {
        this.release();
    }

    private paint(): void {
        this.languageEl.textContent = this.language;
        this.el.setAttribute('data-language', this.language);
        this.header.hidden = this.props.copy === false && !this.language;
        const highlighted = this.language ? this.props.highlight?.(this.source, this.language) : null;
        if (highlighted) this.codeEl.replaceChildren(highlighted);
        else this.codeEl.textContent = this.source;
    }
}

export function createAiCodeBlock(props: AiCodeBlockProps): AiCodeBlockHandle {
    return new AiCodeBlockImpl(props);
}
