// AiMessage: one turn of a conversation. A `user` message is a bubble at the end of the row,
// its text kept as typed; an `assistant` message runs the full width with no bubble, and its
// content stacks whatever the turn produced (reasoning, tool calls, the response, sources); a
// `system` message is a centered note. Attachments sit above the content, the actions row
// below it. The text is selectable, unlike the rest of a kit host.
import { css, defineStyles } from '../lib/css';
import { defineComponent } from '../lib/define';
import { disposeWithin } from '../lib/dispose';
import { append, h, type Child } from '../lib/h';
import { t } from '../lib/t';

export const aiMessageDef = defineComponent({
    name: 'ai-message',
    parts: ['root', 'attachments', 'content', 'actions'],
    settings: { gap: '8px', 'bubble-radius': t.radius.lg, 'bubble-background': t.hover, 'bubble-max-width': '80%' },
});

export type AiMessageRole = 'user' | 'assistant' | 'system';

export interface AiMessageProps {
    from: AiMessageRole;
    /** What the message holds: text, or the components of the turn. */
    content?: Child;
    /** Above the content: the files sent with the message (an AiAttachments). */
    attachments?: Child;
    /** Below the content: its buttons (an AiActions). */
    actions?: Child;
    /** Extra class names (layout hooks). */
    className?: string;
}

export interface AiMessageHandle {
    readonly el: HTMLElement;
    /** The element that holds the content, to add the parts of a turn as they arrive. */
    readonly content: HTMLElement;
    /** Add to the content. */
    append(...children: Child[]): void;
    /** Replace the actions row; null removes it. */
    setActions(actions: Child | null): void;
    /** Replace the attachments; null removes them. */
    setAttachments(attachments: Child | null): void;
    /** Release every control inside the message, and remove it. */
    destroy(): void;
}

const injectStyles = defineStyles(
    'vela-ui-ai-message',
    css`
        @layer vela.ui {
            [data-slot='ai-message'] {
                gap: ${aiMessageDef.vars.gap};
                width: 100%;
                min-width: 0;

                &:where(:not([hidden])) {
                    display: flex;
                    flex-direction: column;
                    align-items: flex-start;
                }
                &[data-from='user'] {
                    align-items: flex-end;
                }
                &[data-from='system'] {
                    align-items: center;
                }
            }
            [data-slot='ai-message-content'] {
                gap: 12px;
                min-width: 0;
                max-width: 100%;
                color: ${t.fg};
                font-size: 14px;
                line-height: 1.55;
                overflow-wrap: anywhere;
                user-select: text;
                -webkit-user-select: text;

                &:where(:not([hidden])) {
                    display: flex;
                    flex-direction: column;
                }
                /* A message of files alone draws no empty bubble. */
                &:empty {
                    display: none;
                }
                &:is([data-from='assistant'] > *) {
                    width: 100%;
                }
                &:is([data-from='user'] > *) {
                    max-width: ${aiMessageDef.vars['bubble-max-width']};
                    padding: 8px 14px;
                    border-radius: ${aiMessageDef.vars['bubble-radius']};
                    background: ${aiMessageDef.vars['bubble-background']};
                    color: ${t.fg.bright};
                    white-space: pre-wrap;
                }
                &:is([data-from='system'] > *) {
                    color: ${t.fg.muted};
                    font-size: 12px;
                    text-align: center;
                }
            }
            [data-slot='ai-message-attachments'] {
                max-width: 100%;

                &:is([data-from='user'] > *) {
                    max-width: ${aiMessageDef.vars['bubble-max-width']};
                }
            }
            [data-slot='ai-message-actions'] {
                min-height: 26px;

                &:where(:not([hidden])) {
                    display: flex;
                    align-items: center;
                }
            }
        }
    `,
);

export function createAiMessage(props: AiMessageProps): AiMessageHandle {
    injectStyles(document);
    const slot = aiMessageDef.slot;
    const content = h('div', { slot: slot('content') }, props.content);
    const el = h('div', { className: props.className, slot: slot('root'), data: { from: props.from } }, content);
    const regions: { attachments: HTMLElement | null; actions: HTMLElement | null } = { attachments: null, actions: null };
    const setRegion = (part: 'attachments' | 'actions', children: Child | null | undefined): void => {
        const old = regions[part];
        if (old) {
            disposeWithin(old);
            old.remove();
        }
        regions[part] = null;
        if (children === null || children === undefined || children === false) return;
        const region = h('div', { slot: slot(part) });
        append(region, [children]);
        regions[part] = region;
        if (part === 'attachments') content.before(region);
        else el.appendChild(region);
    };
    setRegion('attachments', props.attachments);
    setRegion('actions', props.actions);
    return {
        el,
        content,
        append: (...children) => append(content, children),
        setActions: (actions) => setRegion('actions', actions),
        setAttachments: (attachments) => setRegion('attachments', attachments),
        destroy() {
            disposeWithin(el);
            el.remove();
        },
    };
}
