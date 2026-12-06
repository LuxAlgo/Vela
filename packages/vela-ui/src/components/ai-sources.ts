// AiSources: the pages a response drew on, folded under a line that counts them ("Used 3
// sources"). Each source is a link that opens in a new tab, its title over the site it is on;
// an address that is not a web address shows as text. The fold is Zag's collapsible machine.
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
import { hostOf, safeUrl } from '../lib/media';

export const aiSourcesDef = defineComponent({
    name: 'ai-sources',
    parts: ['root', 'trigger', 'icon', 'label', 'chevron', 'content', 'list', 'item', 'title', 'host'],
    settings: { radius: t.radius.sm },
});

const TEXT = {
    one: msg('ui.ai.sources.one', 'Used 1 source'),
    many: msg('ui.ai.sources.many', 'Used {count} sources'),
};

export interface AiSource {
    url: string;
    /** The page's title (default: the address). */
    title?: string;
}

export interface AiSourcesProps {
    sources: readonly AiSource[];
    /** The header's text (default "Used N sources"). */
    label?: string;
    /** Open when created (default closed). */
    defaultOpen?: boolean;
    /** Opened or closed by the user. */
    onOpenChange?: (open: boolean) => void;
    /** A press on a source; call `preventDefault` to handle it yourself. */
    onSelect?: (source: AiSource, e: MouseEvent) => void;
    i18n?: Translator | null;
    /** Extra class names (layout hooks). */
    className?: string;
}

export interface AiSourcesHandle {
    readonly el: HTMLElement;
    readonly open: boolean;
    /** Open or close it without calling `onOpenChange`. */
    setOpen(open: boolean): void;
    setSources(sources: readonly AiSource[]): void;
    destroy(): void;
}

const injectStyles = defineStyles(
    'vela-ui-ai-sources',
    css`
        @layer vela.ui {
            [data-slot='ai-sources'] {
                min-width: 0;
            }
            [data-slot='ai-sources-trigger']:where(:not([hidden])) {
                all: unset;
                display: inline-flex;
                align-items: center;
                gap: 6px;
                max-width: 100%;
                border-radius: ${aiSourcesDef.vars.radius};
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
            [data-slot~='ai-sources-icon'],
            [data-slot~='ai-sources-chevron'] {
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
            [data-slot~='ai-sources-chevron'] {
                font-size: 12px;
                transition: transform ${t.dur.med} ease;

                &:is([data-state='open'] > *) {
                    transform: rotate(180deg);
                }
            }
            /* One row that animates between 0fr and 1fr: the content's own height, which no
               rule has to know. */
            [data-slot='ai-sources-content'] {
                grid-template-rows: 1fr;

                &:where(:not([hidden])) {
                    display: grid;
                }
                &[data-state='open'] {
                    animation: vela-ai-sources-open ${t.dur.med} ${t.ease};
                }
                &[data-state='closed'] {
                    animation: vela-ai-sources-close ${t.dur.med} ${t.ease};
                }
            }
            [data-slot='ai-sources-list'] {
                min-height: 0;
                overflow: hidden;
                margin: 0;
                padding: 8px 0 0;
                list-style: none;

                &:where(:not([hidden])) {
                    display: flex;
                    flex-direction: column;
                    gap: 2px;
                }
            }
            [data-slot='ai-sources-item'] {
                gap: 8px;
                min-width: 0;
                padding: 5px 8px;
                border-radius: ${aiSourcesDef.vars.radius};
                color: ${t.fg};
                font-size: 13px;
                line-height: 18px;
                text-decoration: none;
                transition: background ${t.dur.fast} ease;

                &:where(:not([hidden])) {
                    display: flex;
                    align-items: baseline;
                }
                &[href] {
                    cursor: pointer;
                }
                &[href]:hover {
                    background: ${t.hover};
                }
                &:focus-visible {
                    outline: 2px solid ${t.focus};
                    outline-offset: -2px;
                }
            }
            [data-slot='ai-sources-title'] {
                min-width: 0;
                overflow: hidden;
                color: ${t.fg.bright};
                font-weight: 500;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            [data-slot='ai-sources-host'] {
                flex: none;
                max-width: 45%;
                overflow: hidden;
                color: ${t.fg.muted};
                font-size: 12px;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            @keyframes vela-ai-sources-open {
                from {
                    grid-template-rows: 0fr;
                    opacity: 0;
                }
                to {
                    grid-template-rows: 1fr;
                    opacity: 1;
                }
            }
            @keyframes vela-ai-sources-close {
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

class AiSourcesImpl implements AiSourcesHandle {
    readonly el: HTMLElement;
    private readonly label: HTMLElement;
    private readonly list: HTMLElement;
    private readonly disclosure: Disclosure;
    private readonly i18n: Translator | null;
    private readonly release: () => void;

    constructor(private readonly props: AiSourcesProps) {
        injectStyles(document);
        ensureAiIcons();
        this.i18n = props.i18n ?? kitTranslator();
        const slot = aiSourcesDef.slot;
        this.label = h('span', { slot: slot('label') });
        this.list = h('ul', { slot: slot('list') });
        const trigger = h('button', { slot: slot('trigger'), attrs: { type: 'button' } }, part('ai-globe', slot('icon')), this.label, part('chevron-down', slot('chevron')));
        const content = h('div', { slot: slot('content') }, this.list);
        this.el = h('div', { className: props.className, slot: slot('root') }, trigger, content);
        this.disclosure = createDisclosure({ root: this.el, trigger, content, defaultOpen: props.defaultOpen, onOpenChange: props.onOpenChange });
        this.setSources(props.sources);
        this.release = ownTeardown(this.el, () => this.disclosure.stop());
    }

    get open(): boolean {
        return this.disclosure.open;
    }

    setOpen(open: boolean): void {
        this.disclosure.setOpen(open);
    }

    setSources(sources: readonly AiSource[]): void {
        const slot = aiSourcesDef.slot;
        const count = sources.length;
        this.label.textContent = this.props.label ?? (count === 1 ? textOf(this.i18n, TEXT.one) : textOf(this.i18n, TEXT.many).replace('{count}', String(count)));
        this.el.hidden = count === 0;
        this.list.replaceChildren(
            ...sources.map((source) => {
                const href = safeUrl(source.url);
                const web = href !== null && /^https?:/i.test(href) ? href : null;
                const title = h('span', { slot: slot('title'), text: source.title || source.url });
                const host = web && source.title ? h('span', { slot: slot('host'), text: hostOf(web) }) : null;
                const row = web
                    ? h('a', { slot: slot('item'), attrs: { href: web, target: '_blank', rel: 'noopener noreferrer' }, on: { click: (e) => this.props.onSelect?.(source, e) } }, title, host)
                    : h('span', { slot: slot('item') }, title);
                return h('li', {}, row);
            }),
        );
    }

    destroy(): void {
        this.release();
    }
}

export function createAiSources(props: AiSourcesProps): AiSourcesHandle {
    return new AiSourcesImpl(props);
}
