// AiActions: the row of small buttons under a message (copy, retry, rate): bare icon buttons,
// each named by a tooltip. An action with `copy` copies that text when pressed and shows a
// check for a moment (Zag's clipboard machine); one with `pressed` is a toggle (a thumbs-up
// that stays on). The row is a toolbar to screen readers. Each action is a kit Button (ghost,
// icon-xs) carrying its id as `data-action`.
import { css, defineStyles } from '../lib/css';
import { defineComponent } from '../lib/define';
import { ownTeardown } from '../lib/dispose';
import { h } from '../lib/h';
import { createButton, type ButtonHandle } from './button';
import { msg, textOf, type Translator } from '../lib/i18n';
import { kitTranslator } from '../lib/kit-text';
import { createTooltip, type Tooltip } from './tooltip';
import { attachCopy, type CopyHandle } from '../lib/copy';
import { ensureAiIcons } from '../lib/ai-icons';

export const aiActionsDef = defineComponent({
    name: 'ai-actions',
    parts: ['root'],
    settings: { gap: '2px' },
});

const TEXT = {
    copied: msg('ui.ai.actions.copied', 'Copied'),
};

export interface AiAction {
    /** Stable: what `setPressed` and `setDisabled` name. */
    id: string;
    /** Icon id from the kit's registry. */
    icon: string;
    /** The button's name: its tooltip and what a screen reader reads. */
    label: string;
    onClick?: (e: MouseEvent) => void;
    /** Makes it a copy button: the text a press copies, read at each press. */
    copy?: () => string;
    /** Makes it a toggle and sets its first state; `iconPressed` is its icon while on. */
    pressed?: boolean;
    iconPressed?: string;
    onPressedChange?: (pressed: boolean) => void;
    disabled?: boolean;
}

export interface AiActionsProps {
    items: readonly AiAction[];
    /** The toolbar's accessible name. */
    label?: string;
    /** Where the tooltips mount. Give it when the row is built before it is in the
     *  document; otherwise each tooltip is created on first use, in the row's own host. */
    host?: HTMLElement;
    i18n?: Translator | null;
    /** Extra class names (layout hooks). */
    className?: string;
}

export interface AiActionsHandle {
    readonly el: HTMLElement;
    setPressed(id: string, pressed: boolean): void;
    setDisabled(id: string, disabled: boolean): void;
    destroy(): void;
}

const injectStyles = defineStyles(
    'vela-ui-ai-actions',
    css`
        @layer vela.ui {
            [data-slot='ai-actions'] {
                gap: ${aiActionsDef.vars.gap};

                &:where(:not([hidden])) {
                    display: inline-flex;
                    align-items: center;
                }
            }
        }
    `,
);

interface Entry {
    action: AiAction;
    button: ButtonHandle;
    label: string;
    tooltip: Tooltip | null;
    copy: CopyHandle | null;
}

class AiActionsImpl implements AiActionsHandle {
    readonly el: HTMLElement;
    private readonly entries = new Map<string, Entry>();
    private readonly byButton = new WeakMap<Element, Entry>();
    private readonly release: () => void;
    // The tooltip of the button the pointer or the focus is entering: created here, in the
    // capture phase, so the tooltip's own listeners still see this very event.
    private readonly onEnter = (e: Event): void => {
        const button = e.target instanceof Element ? e.target.closest('button') : null;
        const entry = button ? this.byButton.get(button) : undefined;
        if (entry) this.tooltipOf(entry);
    };

    constructor(private readonly props: AiActionsProps) {
        injectStyles(document);
        ensureAiIcons();
        const i18n = props.i18n ?? kitTranslator();
        this.el = h('div', { className: props.className, slot: aiActionsDef.slot('root'), attrs: { role: 'toolbar', 'aria-label': props.label ?? null } });
        for (const action of props.items) {
            const toggle = action.pressed !== undefined;
            const button = createButton({
                variant: 'ghost',
                size: 'icon-xs',
                icon: action.icon,
                iconPressed: action.iconPressed,
                label: action.label,
                disabled: action.disabled,
                onClick: action.onClick,
                ...(toggle ? { defaultPressed: action.pressed, onPressedChange: action.onPressedChange } : {}),
            });
            button.el.dataset.action = action.id;
            const entry: Entry = { action, button, label: action.label, tooltip: null, copy: null };
            if (action.copy) {
                const read = action.copy;
                entry.copy = attachCopy(button.el, {
                    value: read,
                    icon: action.icon,
                    label: (copied) => (copied ? textOf(i18n, TEXT.copied) : action.label),
                    onStatusChange: (copied) => {
                        entry.label = copied ? textOf(i18n, TEXT.copied) : action.label;
                        entry.tooltip?.setContent(entry.label);
                    },
                });
            }
            this.entries.set(action.id, entry);
            this.byButton.set(button.el, entry);
            this.el.appendChild(button.el);
            if (props.host) this.tooltipOf(entry);
        }
        this.el.addEventListener('pointerover', this.onEnter, true);
        this.el.addEventListener('focus', this.onEnter, true);
        this.release = ownTeardown(this.el, () => {
            this.el.removeEventListener('pointerover', this.onEnter, true);
            this.el.removeEventListener('focus', this.onEnter, true);
            for (const entry of this.entries.values()) {
                entry.copy?.stop();
                entry.tooltip?.destroy();
            }
        });
    }

    setPressed(id: string, pressed: boolean): void {
        this.entries.get(id)?.button.setPressed(pressed);
    }

    setDisabled(id: string, disabled: boolean): void {
        this.entries.get(id)?.button.setDisabled(disabled);
    }

    destroy(): void {
        this.release();
    }

    private tooltipOf(entry: Entry): void {
        if (entry.tooltip) return;
        entry.tooltip = createTooltip({ trigger: entry.button.el, content: entry.label, host: this.props.host, side: 'bottom', openDelay: 300 });
    }
}

export function createAiActions(props: AiActionsProps): AiActionsHandle {
    return new AiActionsImpl(props);
}
