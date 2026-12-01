// AiAttachments: the files of a message or of a prompt being written, and the documents a
// response cites. `grid` shows thumbnails (in a sent message), `inline` compact chips with
// the name beside a small preview (in the prompt input), `list` rows with the name over the
// type and size. An image previews from its address; anything else shows the icon of what it
// is. With `onRemove` each one has a remove button; in `inline`, resting on a chip opens a
// hover card with the full name and a larger image.
import { css, defineStyles } from '../lib/css';
import { defineComponent } from '../lib/define';
import { disposeWithin } from '../lib/dispose';
import { h } from '../lib/h';
import { t } from '../lib/t';
import { variants, type VariantProps } from '../lib/variants';
import { createButton } from './button';
import { attachHoverCard } from './hover-card';
import { iconEl } from '../lib/icons';
import { msg, textOf, type Translator } from '../lib/i18n';
import { kitTranslator } from '../lib/kit-text';
import { ensureAiIcons } from '../lib/ai-icons';
import { attachmentLabel, formatBytes, MEDIA_ICONS, mediaCategory, type AiAttachment } from '../lib/media';

export type { AiAttachment } from '../lib/media';

export const aiAttachmentsDef = defineComponent({
    name: 'ai-attachments',
    parts: ['root', 'item', 'preview', 'image', 'info', 'name', 'meta', 'card-image'],
    settings: { radius: t.radius.md, 'tile-size': '88px', gap: '8px' },
});

export const aiAttachmentsVariants = variants({ variant: ['grid', 'inline', 'list'] });

export type AiAttachmentsVariant = (typeof aiAttachmentsVariants.spec.variant)[number];

const TEXT = {
    remove: msg('ui.ai.attachments.remove', 'Remove {name}'),
};

export interface AiAttachmentsProps extends VariantProps<typeof aiAttachmentsVariants> {
    items: readonly AiAttachment[];
    /** Gives each attachment a remove button; the host then drops it from `items`. */
    onRemove?: (attachment: AiAttachment) => void;
    /** A press on an attachment (open it, preview it). */
    onSelect?: (attachment: AiAttachment, e: MouseEvent) => void;
    /** The hover card of the `inline` chips (default true). */
    hoverCard?: boolean;
    /** The list's accessible name. */
    label?: string;
    i18n?: Translator | null;
    /** Extra class names (layout hooks). */
    className?: string;
}

export interface AiAttachmentsHandle {
    readonly el: HTMLElement;
    setItems(items: readonly AiAttachment[]): void;
    destroy(): void;
}

const injectStyles = defineStyles(
    'vela-ui-ai-attachments',
    css`
        @layer vela.ui {
            [data-slot='ai-attachments'] {
                gap: ${aiAttachmentsDef.vars.gap};
                min-width: 0;
                max-width: 100%;

                &:where(:not([hidden])) {
                    display: flex;
                    flex-wrap: wrap;
                    align-items: flex-start;
                }
                &[data-variant='list'] {
                    flex-direction: column;
                    flex-wrap: nowrap;
                    align-items: stretch;
                    gap: 6px;
                }
            }
            [data-slot='ai-attachments-item'] {
                position: relative;
                min-width: 0;
                border: 1px solid ${t.border};
                border-radius: ${aiAttachmentsDef.vars.radius};
                background: ${t.surface.elev};
                color: ${t.fg};
                font-size: 12.5px;
                user-select: none;
                -webkit-user-select: none;

                &:where(:not([hidden])) {
                    display: flex;
                    align-items: center;
                }
                &[data-clickable] {
                    cursor: pointer;
                }
                &[data-variant='grid'] {
                    flex: none;
                    width: ${aiAttachmentsDef.vars['tile-size']};
                    height: ${aiAttachmentsDef.vars['tile-size']};
                    overflow: hidden;
                    flex-direction: column;
                    justify-content: center;
                    gap: 6px;
                    padding: 6px;
                    background: ${t.surface.sunken};
                    text-align: center;
                }
                &[data-variant='grid'][data-category='image'] {
                    padding: 0;
                }
                &[data-variant='inline'] {
                    gap: 6px;
                    max-width: 220px;
                    height: 30px;
                    padding-inline: 4px 8px;
                }
                &[data-variant='inline'][data-removable] {
                    padding-inline-end: 2px;
                }
                &[data-variant='list'] {
                    gap: 10px;
                    padding: 8px 10px;
                }
            }
            [data-slot='ai-attachments-preview'] {
                flex: none;
                overflow: hidden;
                border-radius: ${t.radius.sm};
                color: ${t.fg.muted};

                &:where(:not([hidden])) {
                    display: flex;
                    align-items: center;
                    justify-content: center;
                }
                & > [data-icon] {
                    width: 1em;
                    height: 1em;
                    font-size: 16px;
                    line-height: 0;
                }
                & > [data-icon] > svg {
                    width: 100%;
                    height: 100%;
                }
                &:is([data-variant='grid'] *) {
                    flex: 1 1 auto;
                    width: 100%;
                    min-height: 0;
                    border-radius: 0;
                }
                &:is([data-variant='grid'] *) > [data-icon] {
                    font-size: 24px;
                }
                &:is([data-variant='inline'] *) {
                    width: 22px;
                    height: 22px;
                }
                &:is([data-variant='list'] *) {
                    width: 40px;
                    height: 40px;
                    background: ${t.surface.sunken};
                }
            }
            [data-slot='ai-attachments-image'],
            [data-slot='ai-attachments-card-image'] {
                width: 100%;
                height: 100%;
                object-fit: cover;

                &:where(:not([hidden])) {
                    display: block;
                }
            }
            [data-slot='ai-attachments-card-image'] {
                height: auto;
                max-height: 220px;
                border-radius: ${t.radius.sm};
                object-fit: contain;
            }
            [data-slot='ai-attachments-info'] {
                flex: 1 1 auto;
                min-width: 0;

                &:where(:not([hidden])) {
                    display: flex;
                    flex-direction: column;
                }
                &:is([data-variant='grid'] *) {
                    flex: none;
                    width: 100%;
                }
                &:is([data-variant='grid'][data-category='image'] > *) {
                    display: none;
                }
            }
            [data-slot='ai-attachments-name'] {
                min-width: 0;
                overflow: hidden;
                color: ${t.fg.bright};
                font-weight: 500;
                line-height: 16px;
                text-overflow: ellipsis;
                white-space: nowrap;

                &:is([data-variant='grid'] *) {
                    font-size: 11px;
                    font-weight: 400;
                }
            }
            [data-slot='ai-attachments-meta'] {
                min-width: 0;
                overflow: hidden;
                color: ${t.fg.muted};
                font-size: 11.5px;
                line-height: 15px;
                text-overflow: ellipsis;
                white-space: nowrap;

                &:is([data-variant='grid'] *),
                &:is([data-variant='inline'] *) {
                    display: none;
                }
            }
            /* The remove button, a kit Button: over a tile's corner, shown on hover or focus. */
            [data-slot='ai-attachments-item'] > [data-slot='button'] {
                flex: none;
                width: 22px;
                height: 22px;
                padding: 0;
                border-radius: 999px;

                &:is([data-variant='grid'] > *) {
                    position: absolute;
                    inset-block-start: 4px;
                    inset-inline-end: 4px;
                    border-color: ${t.border};
                    background: ${t.surface.overlay};
                    color: ${t.fg.bright};
                    opacity: 0;
                }
                &:is([data-variant='grid']:hover > *, [data-variant='grid']:focus-within > *) {
                    opacity: 1;
                }
                @media (hover: none) {
                    &:is([data-variant='grid'] > *) {
                        opacity: 1;
                    }
                }
            }
        }
    `,
);

class AiAttachmentsImpl implements AiAttachmentsHandle {
    readonly el: HTMLElement;
    private readonly variant: AiAttachmentsVariant;
    private readonly i18n: Translator | null;
    private detach: Array<() => void> = [];

    constructor(private readonly props: AiAttachmentsProps) {
        injectStyles(document);
        ensureAiIcons();
        this.i18n = props.i18n ?? kitTranslator();
        this.variant = aiAttachmentsVariants.resolve(props).variant;
        this.el = h('div', { className: props.className, slot: aiAttachmentsDef.slot('root'), attrs: { ...aiAttachmentsVariants(props), role: 'list', 'aria-label': props.label ?? null } });
        this.setItems(props.items);
    }

    setItems(items: readonly AiAttachment[]): void {
        this.clear();
        this.el.replaceChildren(...items.map((item) => this.item(item)));
        this.el.hidden = items.length === 0;
    }

    destroy(): void {
        this.clear();
        this.el.remove();
    }

    private clear(): void {
        for (const off of this.detach) off();
        this.detach = [];
        disposeWithin(this.el);
    }

    private item(attachment: AiAttachment): HTMLElement {
        const slot = aiAttachmentsDef.slot;
        const category = mediaCategory(attachment);
        const name = attachmentLabel(attachment);
        const image = category === 'image' && attachment.url ? attachment.url : null;
        const preview = h('div', { slot: slot('preview') });
        if (image) preview.appendChild(h('img', { slot: slot('image'), attrs: { src: image, alt: '', draggable: 'false' } }));
        else {
            const icon = iconEl(MEDIA_ICONS[category], document);
            icon.dataset.icon = '';
            preview.appendChild(icon);
        }
        const meta = [attachment.mediaType, attachment.size === undefined ? '' : formatBytes(attachment.size)].filter(Boolean).join(' · ');
        const info = h('div', { slot: slot('info') }, h('span', { slot: slot('name'), text: name }), meta ? h('span', { slot: slot('meta'), text: meta }) : null);
        const onSelect = this.props.onSelect;
        const el = h(
            'div',
            {
                slot: slot('item'),
                // The item carries the variant too, so its parts key on it without the root.
                data: { variant: this.variant, category, removable: !!this.props.onRemove, clickable: !!onSelect },
                attrs: { role: 'listitem', title: this.variant === 'grid' ? name : null },
                on: onSelect
                    ? {
                          click: (e) => {
                              if (!(e.target instanceof Element && e.target.closest('button'))) onSelect(attachment, e);
                          },
                      }
                    : undefined,
            },
            preview,
            info,
        );
        if (this.props.onRemove) {
            const onRemove = this.props.onRemove;
            const remove = createButton({
                variant: 'ghost',
                size: 'icon-xs',
                icon: 'close',
                label: textOf(this.i18n, TEXT.remove).replace('{name}', name),
                onClick: () => onRemove(attachment),
            });
            el.appendChild(remove.el);
        }
        if (this.variant === 'inline' && this.props.hoverCard !== false) {
            const root = this.el;
            this.detach.push(
                attachHoverCard(
                    el,
                    () => ({
                        title: name,
                        description: meta || undefined,
                        icon: MEDIA_ICONS[category],
                        body: image ? h('img', { slot: slot('card-image'), attrs: { src: image, alt: '' } }) : undefined,
                        wide: !!image,
                    }),
                    {
                        // Read when the card opens: the chip is in the document by then.
                        get host() {
                            return (root.closest('.vela-ui') as HTMLElement | null) ?? root.ownerDocument.body;
                        },
                        side: 'top',
                    },
                ),
            );
        }
        return el;
    }
}

export function createAiAttachments(props: AiAttachmentsProps): AiAttachmentsHandle {
    return new AiAttachmentsImpl(props);
}
