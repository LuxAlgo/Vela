// AiModelSelector: picks the model a prompt goes to. A button that shows the current model
// (its maker's logo and its name) opens a search palette in a dialog: a search field over the
// models, grouped by maker, each with its logo, its name, the logos of the services that
// serve it and a check on the current one. Typing filters the list; the arrow keys move
// through it while the caret stays in the field, Enter picks, Escape closes. The dialog is
// the kit's Dialog and the list runs Zag's listbox machine, which moves the highlight and
// says it to assistive technology; picking is the component's own, as the machine reports a
// selection only when it changes and a press on the current model must still close. Logos come from the host's `logo`
// function: an address draws as a one-color mark in the text's color, so it reads on any
// theme; without one, the maker's initial stands in.
import { css, defineStyles } from '../lib/css';
import { defineComponent } from '../lib/define';
import { ownTeardown } from '../lib/dispose';
import { h } from '../lib/h';
import { t } from '../lib/t';
import { createButton, type ButtonHandle } from './button';
import { createDialog, type Dialog } from './dialog';
import { iconEl } from '../lib/icons';
import { msg, textOf, type Translator } from '../lib/i18n';
import { kitTranslator } from '../lib/kit-text';
import { nextUid, normalizeProps, runMachine, spreadProps, type HandleOf } from '../lib/zag';
import * as listbox from '@zag-js/listbox';
import { lookupRootOf } from '../lib/dom';
import { matchScore } from '../lib/search';

export const aiModelSelectorDef = defineComponent({
    name: 'ai-model-selector',
    parts: ['root', 'logo', 'content', 'search', 'input', 'list', 'group', 'heading', 'item', 'name', 'hint', 'providers', 'check', 'empty'],
    settings: { width: '440px', 'list-height': '320px', 'item-radius': t.radius.sm, 'logo-size': '14px' },
});

const TEXT = {
    title: msg('ui.ai.modelSelector.title', 'Model selector'),
    search: msg('ui.ai.modelSelector.search', 'Search models…'),
    empty: msg('ui.ai.modelSelector.empty', 'No models found.'),
    choose: msg('ui.ai.modelSelector.choose', 'Select a model'),
};

export interface AiModel {
    /** What a pick reports: the id a request names the model by. */
    id: string;
    name: string;
    /** The maker it lists under ("Anthropic"). Models without one list first, ungrouped. */
    group?: string;
    /** The maker's logo key, handed to `logo` ("anthropic"). */
    provider?: string;
    /** Logo keys of the services that serve it, drawn stacked at the row's end. */
    providers?: readonly string[];
    /** Muted text after the name: a context size, a price tier. */
    hint?: string;
    /** More words the search finds it by. */
    keywords?: string;
    disabled?: boolean;
}

export interface AiModelSelectorProps {
    models: readonly AiModel[];
    /** The id of the model picked to start with. Without it, nothing is picked. */
    defaultValue?: string;
    /** Picked by the user. */
    onValueChange?: (id: string, model: AiModel) => void;
    /** The logo of a maker or a service, by its key: an address (drawn as a one-color mark in
     *  the text's color), an element of your own, or null for the key's initial. */
    logo?: (key: string) => string | Node | null | undefined;
    /** The button's text while nothing is picked (default "Select a model"). */
    placeholder?: string;
    /** Where the dialog mounts (default: the button's kit host, read when it first opens). */
    host?: HTMLElement;
    disabled?: boolean;
    /** Opened or closed. */
    onOpenChange?: (open: boolean) => void;
    i18n?: Translator | null;
    /** Extra class names (layout hooks). */
    className?: string;
}

export interface AiModelSelectorHandle {
    readonly el: HTMLElement;
    /** The button that opens the palette. */
    readonly trigger: HTMLButtonElement;
    /** The id of the model picked, or `''`. */
    readonly value: string;
    readonly open: boolean;
    /** Pick a model without calling `onValueChange`. */
    setValue(id: string): void;
    setModels(models: readonly AiModel[]): void;
    setDisabled(disabled: boolean): void;
    show(): void;
    hide(): void;
    destroy(): void;
}

const injectStyles = defineStyles(
    'vela-ui-ai-model-selector',
    css`
        @layer vela.ui {
            [data-slot='ai-model-selector'] {
                min-width: 0;

                &:where(:not([hidden])) {
                    display: inline-flex;
                }
                /* The button, a kit Button: the name gives way before the logo does. */
                & > [data-slot='button'] {
                    min-width: 0;
                    max-width: 100%;
                }
            }
            [data-slot='ai-model-selector-logo'] {
                flex: none;
                width: ${aiModelSelectorDef.vars['logo-size']};
                height: ${aiModelSelectorDef.vars['logo-size']};
                border-radius: ${aiModelSelectorDef.vars['item-radius']};
                font-size: 9px;
                font-weight: 700;
                line-height: 1;
                text-transform: uppercase;

                &:where(:not([hidden])) {
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                }
                &[data-mark] {
                    border-radius: 0;
                    background: currentColor;
                    mask: var(--_src) center / contain no-repeat;
                    -webkit-mask: var(--_src) center / contain no-repeat;
                }
                &[data-initial] {
                    background: ${t.hover.strong};
                    color: ${t.fg};
                }
                & > img,
                & > svg {
                    width: 100%;
                    height: 100%;
                    object-fit: contain;
                }
            }
            [data-slot='ai-model-selector-content'] {
                width: min(${aiModelSelectorDef.vars.width}, 88vw);
                min-height: 0;
                color: ${t.fg};

                &:where(:not([hidden])) {
                    display: flex;
                    flex-direction: column;
                }
            }
            [data-slot='ai-model-selector-search'] {
                flex: none;
                gap: 8px;
                height: 44px;
                padding: 0 12px;
                border-bottom: 1px solid ${t.border};
                color: ${t.fg.muted};

                &:where(:not([hidden])) {
                    display: flex;
                    align-items: center;
                }
                /* The registry's icons draw at 1em. */
                & > [data-icon] {
                    flex: none;
                    font-size: 15px;
                    line-height: 0;
                }
            }
            [data-slot='ai-model-selector-input'] {
                flex: 1 1 auto;
                min-width: 0;
                height: 100%;
                padding: 0;
                border: 0;
                background: transparent;
                color: ${t.fg.bright};
                font: inherit;
                font-size: 14px;
                outline: 2px solid transparent;

                &::placeholder {
                    color: currentColor;
                    opacity: 0.4;
                }
            }
            [data-slot='ai-model-selector-list'] {
                max-height: min(${aiModelSelectorDef.vars['list-height']}, 60vh);
                padding: 4px;
                overflow-x: hidden;
                overflow-y: auto;
                outline: 2px solid transparent;
                scroll-padding-block: 4px;
            }
            [data-slot='ai-model-selector-group'] + [data-slot='ai-model-selector-group'] {
                margin-top: 4px;
                padding-top: 4px;
                border-top: 1px solid ${t.border.faint};
            }
            [data-slot='ai-model-selector-heading'] {
                padding: 6px 8px 4px;
                color: ${t.fg.muted};
                font-size: 11.5px;
                font-weight: 500;
                user-select: none;
            }
            [data-slot='ai-model-selector-item'] {
                gap: 8px;
                min-height: 32px;
                padding: 4px 8px;
                border-radius: ${aiModelSelectorDef.vars['item-radius']};
                color: ${t.fg};
                font-size: 13px;
                cursor: pointer;
                user-select: none;
                -webkit-tap-highlight-color: transparent;

                &:where(:not([hidden])) {
                    display: flex;
                    align-items: center;
                }
                &[data-highlighted] {
                    background: ${t.hover};
                    color: ${t.fg.bright};
                }
                &[data-disabled] {
                    cursor: default;
                    opacity: 0.5;
                }
            }
            [data-slot='ai-model-selector-name'] {
                flex: 1 1 auto;
                min-width: 0;
                overflow: hidden;
                text-align: start;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            [data-slot='ai-model-selector-hint'] {
                flex: none;
                color: ${t.fg.muted};
                font-size: 11.5px;
                font-variant-numeric: tabular-nums;
            }
            [data-slot='ai-model-selector-providers'] {
                flex: none;
                color: ${t.fg.muted};

                &:where(:not([hidden])) {
                    display: inline-flex;
                    align-items: center;
                }
                /* Stacked: each logo on a disc of the dialog's surface, over the one before. */
                & > span {
                    width: 18px;
                    height: 18px;
                    border: 1px solid ${t.border};
                    border-radius: 50%;
                    background: ${t.surface};
                }
                & > span:where(:not([hidden])) {
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                }
                & > span + span {
                    margin-inline-start: -5px;
                }
                & > span > [data-slot='ai-model-selector-logo'] {
                    width: 10px;
                    height: 10px;
                    font-size: 7px;
                }
            }
            [data-slot='ai-model-selector-check'] {
                flex: none;
                width: 16px;
                height: 16px;
                color: ${t.fg.bright};
                visibility: hidden;

                &:is([data-state='checked'] > *) {
                    visibility: visible;
                }
                & > svg {
                    width: 100%;
                    height: 100%;
                }
            }
            [data-slot='ai-model-selector-empty'] {
                padding: 24px 12px;
                color: ${t.fg.muted};
                font-size: 13px;
                text-align: center;
            }
        }
    `,
);

/** An address a logo may be drawn from: web addresses, addresses relative to the page, and
 *  images carried in the address itself. */
const SAFE_LOGO = /^(?:https?:\/\/|\/|\.{1,2}\/|data:image\/(?:svg\+xml|png|webp|gif)[;,])[^\u0000-\u001f"\\]*$/i;

class AiModelSelectorImpl implements AiModelSelectorHandle {
    readonly el: HTMLElement;
    readonly trigger: HTMLButtonElement;
    private readonly button: ButtonHandle;
    private readonly i18n: Translator | null;
    private readonly release: () => void;
    private readonly listId = nextUid('vela-ai-models');
    private models: readonly AiModel[];
    private current: string;
    private disabled: boolean;
    private dialog: Dialog | null = null;
    private machine: HandleOf<typeof listbox.machine> | null = null;
    private api: listbox.Api | null = null;
    private input: HTMLInputElement | null = null;
    private list: HTMLElement | null = null;
    /** The models the search leaves, in the order drawn, and the machine's view of them. */
    private shown: AiModel[] = [];
    private collection = this.collect([]);
    private rows = new Map<string, HTMLElement>();
    private groups: Array<{ id: string; el: HTMLElement; label: HTMLElement | null }> = [];

    constructor(private readonly props: AiModelSelectorProps) {
        injectStyles(document);
        this.i18n = props.i18n ?? kitTranslator();
        this.models = props.models;
        this.current = props.defaultValue !== undefined && props.models.some((m) => m.id === props.defaultValue) ? props.defaultValue : '';
        this.disabled = props.disabled ?? false;
        this.button = createButton({ variant: 'ghost', size: 'sm', text: '', disabled: this.disabled, onClick: () => this.show() });
        this.trigger = this.button.el;
        this.trigger.setAttribute('aria-haspopup', 'dialog');
        this.trigger.setAttribute('aria-expanded', 'false');
        this.el = h('span', { className: props.className, slot: aiModelSelectorDef.slot('root') }, this.trigger);
        this.paintTrigger();
        this.release = ownTeardown(this.el, () => {
            this.machine?.stop();
            this.dialog?.destroy();
        });
    }

    get value(): string {
        return this.current;
    }

    get open(): boolean {
        return this.dialog?.open ?? false;
    }

    setValue(id: string): void {
        this.current = this.models.some((m) => m.id === id) ? id : '';
        this.paintTrigger();
        this.machine?.flush();
    }

    setModels(models: readonly AiModel[]): void {
        this.models = models;
        if (!models.some((m) => m.id === this.current)) this.current = '';
        this.paintTrigger();
        if (this.dialog) this.filter(this.input?.value ?? '');
    }

    setDisabled(disabled: boolean): void {
        this.disabled = disabled;
        this.button.setDisabled(disabled);
        if (disabled) this.hide();
    }

    show(): void {
        if (this.disabled) return;
        this.build();
        this.input!.value = '';
        this.filter('');
        this.dialog!.show();
    }

    hide(): void {
        this.dialog?.hide();
    }

    destroy(): void {
        this.release();
    }

    private collect(models: AiModel[]) {
        return listbox.collection({ items: models, itemToValue: (m) => m.id, itemToString: (m) => m.name, isItemDisabled: (m) => m.disabled === true });
    }

    private logo(key: string | undefined): HTMLElement {
        const el = h('span', { slot: aiModelSelectorDef.slot('logo'), attrs: { 'aria-hidden': 'true' } });
        const initial = (): void => {
            el.removeAttribute('data-mark');
            el.style.removeProperty('--_src');
            el.setAttribute('data-initial', '');
            el.textContent = (key ?? '').trim().charAt(0) || '·';
        };
        const source = key ? this.props.logo?.(key) : null;
        if (source instanceof Node) el.appendChild(source);
        else if (typeof source === 'string' && SAFE_LOGO.test(source)) {
            el.setAttribute('data-mark', '');
            el.style.setProperty('--_src', `url("${source}")`);
            // A mark that does not load draws nothing at all: fall back to the initial.
            if (typeof Image === 'function') {
                const probe = new Image();
                probe.onerror = initial;
                probe.src = source;
            }
        } else initial();
        return el;
    }

    private paintTrigger(): void {
        const model = this.models.find((m) => m.id === this.current);
        this.trigger.replaceChildren();
        if (model) this.trigger.append(this.logo(model.provider), h('span', { slot: aiModelSelectorDef.slot('name'), text: model.name }));
        else this.trigger.append(this.props.placeholder ?? textOf(this.i18n, TEXT.choose));
        this.el.toggleAttribute('data-empty', !model);
    }

    /** The dialog and its list, made the first time the palette opens: the button is in the
     *  document by then, so the dialog mounts in its host and takes its theme. */
    private build(): void {
        if (this.dialog) return;
        const slot = aiModelSelectorDef.slot;
        const search = iconEl('search', document);
        search.dataset.icon = '';
        this.input = h('input', {
            slot: slot('input'),
            attrs: { type: 'text', placeholder: textOf(this.i18n, TEXT.search), 'aria-label': textOf(this.i18n, TEXT.search) },
            on: {
                input: () => this.filter(this.input!.value),
                keydown: (e) => {
                    if (e.key !== 'Enter' || e.isComposing) return;
                    e.preventDefault();
                    const id = this.api?.highlightedValue;
                    if (id) this.pick(id);
                },
            },
        });
        this.list = h('div', { slot: slot('list') });
        const content = h('div', { slot: slot('content') }, h('div', { slot: slot('search') }, search, this.input), this.list);
        this.dialog = createDialog({
            title: textOf(this.i18n, TEXT.title),
            content,
            host: this.props.host ?? (this.trigger.closest('.vela-ui') as HTMLElement | null) ?? this.trigger.ownerDocument.body,
            flush: true,
            dimBackdrop: true,
            // Not `closeOnBackdrop`: a modal dialog takes the pointer away from the page, its
            // own backdrop included, so a press beside the panel never reaches the backdrop.
            closeOnInteractOutside: true,
            i18n: this.i18n ?? undefined,
            initialFocusEl: () => this.input,
            onOpenChange: (open) => {
                this.trigger.setAttribute('aria-expanded', String(open));
                this.props.onOpenChange?.(open);
            },
        });
        // A palette opens on its search field: the dialog's title bar stays for assistive
        // technology (it names the dialog) and is not drawn.
        this.dialog.titleEl.parentElement!.style.display = 'none';

        const id = this.listId;
        this.machine = runMachine(
            listbox.machine,
            () => ({
                id,
                collection: this.collection,
                selectionMode: 'single' as const,
                value: this.current ? [this.current] : [],
                loopFocus: true,
                typeahead: false,
                getRootNode: () => lookupRootOf(content),
            }),
            (service) => {
                const api = (this.api = listbox.connect(service, normalizeProps));
                // No `autoHighlight`: the machine would send the highlight back to the first
                // model at its next step after a search, undoing the arrow key that caused
                // the step. `filter` places the highlight itself.
                spreadProps(this.input!, api.getInputProps(), id);
                spreadProps(this.list!, api.getContentProps(), id);
                for (const group of this.groups) {
                    spreadProps(group.el, api.getItemGroupProps({ id: group.id }), id);
                    if (group.label) spreadProps(group.label, api.getItemGroupLabelProps({ htmlFor: group.id }), id);
                }
                for (const item of this.shown) {
                    const row = this.rows.get(item.id);
                    if (row) spreadProps(row, api.getItemProps({ item, highlightOnHover: true }), id);
                }
            },
        );
    }

    private pick(id: string): void {
        const model = this.models.find((m) => m.id === id);
        if (!model || model.disabled) return;
        const changed = id !== this.current;
        this.current = id;
        this.paintTrigger();
        this.hide();
        if (changed) this.props.onValueChange?.(id, model);
    }

    /** Draw the models the search leaves, grouped, best match first within a group. */
    private filter(query: string): void {
        const slot = aiModelSelectorDef.slot;
        const scored = this.models
            .map((model, order) => ({ model, order, score: matchScore(`${model.name} ${model.group ?? ''} ${model.id} ${model.keywords ?? ''}`, query, model.name) }))
            .filter((m) => m.score > 0);
        const byGroup = new Map<string, typeof scored>();
        for (const entry of scored) {
            const key = entry.model.group ?? '';
            if (!byGroup.has(key)) byGroup.set(key, []);
            byGroup.get(key)!.push(entry);
        }
        // The group with the best match leads. Between equals (and with nothing typed, where
        // all are), ungrouped models lead and the groups keep the order their first model has.
        const best = (entries: typeof scored): number => Math.max(...entries.map((e) => e.score));
        const groups = [...byGroup.entries()].sort(([a, x], [b, y]) => best(y) - best(x) || (a === '' ? -1 : b === '' ? 1 : 0));
        this.shown = [];
        this.rows = new Map();
        this.groups = [];
        const nodes: HTMLElement[] = [];
        groups.forEach(([name, entries], index) => {
            entries.sort((a, b) => b.score - a.score || a.order - b.order);
            const label = name ? h('div', { slot: slot('heading'), text: name }) : null;
            const rows = entries.map(({ model }) => {
                const check = iconEl('check', document);
                check.dataset.slot = slot('check');
                const providers = model.providers?.length ? h('span', { slot: slot('providers') }, model.providers.map((key) => h('span', {}, this.logo(key)))) : null;
                const row = h(
                    'div',
                    { slot: slot('item'), on: { click: () => this.pick(model.id) } },
                    this.logo(model.provider),
                    h('span', { slot: slot('name'), text: model.name }),
                    model.hint ? h('span', { slot: slot('hint'), text: model.hint }) : null,
                    providers,
                    check,
                );
                this.shown.push(model);
                this.rows.set(model.id, row);
                return row;
            });
            const el = h('div', { slot: slot('group') }, label, rows);
            this.groups.push({ id: `${this.listId}-group-${index}`, el, label });
            nodes.push(el);
        });
        if (!nodes.length) nodes.push(h('div', { slot: slot('empty'), text: textOf(this.i18n, TEXT.empty), attrs: { role: 'presentation' } }));
        this.list!.replaceChildren(...nodes);
        this.list!.scrollTop = 0;
        this.collection = this.collect(this.shown);
        this.machine?.flush();
        // Where Enter lands: the current model while it is listed and nothing is typed, else
        // the best match.
        const first = this.shown.find((m) => !m.disabled);
        const target = !query.trim() && this.shown.some((m) => m.id === this.current) ? this.current : first?.id;
        if (target) this.api?.highlightValue(target);
        else this.api?.clearHighlightedValue();
    }
}

export function createAiModelSelector(props: AiModelSelectorProps): AiModelSelectorHandle {
    return new AiModelSelectorImpl(props);
}
