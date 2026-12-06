// AiSuggestions: prompts a user can send with one press, as a row of pills that scrolls
// sideways when it runs out of room (`wrap` lets it take more lines instead). A press reports
// the suggestion's value; what happens next (filling the prompt, sending it) is the host's.
// Each pill is a kit Button (outline, sm): a theme restyles them as buttons, or from the root.
import { css, defineStyles } from '../lib/css';
import { defineComponent } from '../lib/define';
import { disposeWithin } from '../lib/dispose';
import { h } from '../lib/h';
import { t } from '../lib/t';
import { variants, type VariantProps } from '../lib/variants';
import { createButton } from './button';

export const aiSuggestionsDef = defineComponent({
    name: 'ai-suggestions',
    parts: ['root'],
    settings: { gap: '8px', radius: '999px' },
});

export const aiSuggestionsVariants = variants({ layout: ['scroll', 'wrap'] });

export interface AiSuggestion {
    /** The pill's text. */
    label: string;
    /** What a press reports (default: the label). */
    value?: string;
    /** Icon id from the kit's registry, before the text. */
    icon?: string;
}

export interface AiSuggestionsProps extends VariantProps<typeof aiSuggestionsVariants> {
    items: ReadonlyArray<string | AiSuggestion>;
    onSelect?: (value: string, e: MouseEvent) => void;
    /** The row's accessible name. */
    label?: string;
    disabled?: boolean;
    /** Extra class names (layout hooks). */
    className?: string;
}

export interface AiSuggestionsHandle {
    readonly el: HTMLElement;
    setItems(items: ReadonlyArray<string | AiSuggestion>): void;
    setDisabled(disabled: boolean): void;
    destroy(): void;
}

const injectStyles = defineStyles(
    'vela-ui-ai-suggestions',
    css`
        @layer vela.ui {
            [data-slot='ai-suggestions'] {
                gap: ${aiSuggestionsDef.vars.gap};
                min-width: 0;
                max-width: 100%;

                &:where(:not([hidden])) {
                    display: flex;
                    align-items: center;
                }
                &[data-layout='scroll'] {
                    overflow-x: auto;
                    scrollbar-width: none;
                }
                &[data-layout='scroll']::-webkit-scrollbar {
                    display: none;
                }
                &[data-layout='wrap'] {
                    flex-wrap: wrap;
                }
            }
            [data-slot='ai-suggestions'] > [data-slot='button'] {
                flex: none;
                padding: 0 14px;
                border-color: ${t.border};
                border-radius: ${aiSuggestionsDef.vars.radius};
                font-size: 13px;
            }
        }
    `,
);

export function createAiSuggestions(props: AiSuggestionsProps): AiSuggestionsHandle {
    injectStyles(document);
    let disabled = props.disabled ?? false;
    const el = h('div', {
        className: props.className,
        slot: aiSuggestionsDef.slot('root'),
        attrs: { ...aiSuggestionsVariants(props), role: 'group', 'aria-label': props.label ?? null },
    });
    const setItems = (items: ReadonlyArray<string | AiSuggestion>): void => {
        disposeWithin(el);
        el.replaceChildren(
            ...items.map((item) => {
                const s = typeof item === 'string' ? { label: item } : item;
                const button = createButton({ text: s.label, icon: s.icon, variant: 'outline', size: 'sm', disabled, onClick: (e) => props.onSelect?.(s.value ?? s.label, e) });
                return button.el;
            }),
        );
        el.hidden = items.length === 0;
    };
    setItems(props.items);
    return {
        el,
        setItems,
        setDisabled(next) {
            disabled = next;
            for (const button of el.querySelectorAll('button')) button.disabled = next;
        },
        destroy: () => el.remove(),
    };
}
