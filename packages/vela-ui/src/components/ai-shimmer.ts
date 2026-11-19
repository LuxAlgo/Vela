// AiShimmer: a line of text with a highlight sweeping across it, for work in progress that
// has words ("Thinking…", "Searching the web"). The text keeps its muted color and a band of
// the bright one crosses it, from before its start to past its end, then again. The band's
// width follows the text's length (`spread` px per character), so a short word and a long
// sentence shimmer alike; `duration` is how long one crossing takes. With reduced motion the
// text stays still.
import { css, defineStyles } from '../lib/css';
import { defineComponent } from '../lib/define';
import { h } from '../lib/h';
import { t } from '../lib/t';

export const aiShimmerDef = defineComponent({
    name: 'ai-shimmer',
    parts: ['root'],
    settings: { color: t.fg.muted, highlight: t.fg.bright },
});

export type AiShimmerTag = 'span' | 'p' | 'div' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';

export interface AiShimmerProps {
    text: string;
    /** The element it is (default `span`). */
    as?: AiShimmerTag;
    /** Seconds one crossing takes (default: about 2). */
    duration?: number;
    /** The highlight's half-width, in px per character of the text (default 2). */
    spread?: number;
    /** Extra class names (layout hooks). */
    className?: string;
}

export interface AiShimmerHandle {
    readonly el: HTMLElement;
    /** New text; the highlight's width follows its length. */
    setText(text: string): void;
    destroy(): void;
}

const injectStyles = defineStyles(
    'vela-ui-ai-shimmer',
    css`
        @layer vela.ui {
            [data-slot='ai-shimmer'] {
                --_base: ${aiShimmerDef.vars.color};
                --_peak: ${aiShimmerDef.vars.highlight};
                color: transparent;
                /* The band, over the text's own color: both clipped to the letters. */
                background-image:
                    linear-gradient(90deg, transparent calc(50% - var(--_spread, 20px)), var(--_peak), transparent calc(50% + var(--_spread, 20px))),
                    linear-gradient(var(--_base), var(--_base));
                background-size:
                    250% 100%,
                    auto;
                background-repeat: no-repeat, repeat;
                background-clip: text;
                -webkit-background-clip: text;
                animation: vela-ai-shimmer var(--_duration, calc(${t.dur.med} * 12)) linear infinite;

                &:where(:not([hidden])) {
                    display: inline-block;
                }
                @media (prefers-reduced-motion: reduce) {
                    & {
                        animation: none;
                        color: var(--_base);
                        background-image: none;
                    }
                }
            }
            @keyframes vela-ai-shimmer {
                from {
                    background-position:
                        100% center,
                        0 0;
                }
                to {
                    background-position:
                        0% center,
                        0 0;
                }
            }
        }
    `,
);

export function createAiShimmer(props: AiShimmerProps): AiShimmerHandle {
    injectStyles(document);
    const el = h(props.as ?? 'span', { className: props.className, slot: aiShimmerDef.slot('root') });
    const spread = props.spread ?? 2;
    const setText = (text: string): void => {
        el.textContent = text;
        el.style.setProperty('--_spread', `${Math.max(1, Math.round(text.length * spread))}px`);
    };
    if (props.duration !== undefined && props.duration > 0) el.style.setProperty('--_duration', `${props.duration}s`);
    setText(props.text);
    return { el, setText, destroy: () => el.remove() };
}
