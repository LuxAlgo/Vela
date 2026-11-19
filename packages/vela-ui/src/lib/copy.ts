// Copy to the clipboard from a button, over Zag's clipboard machine: a press copies, the
// button says so for a moment (its icon turns into a check, its name changes), then returns.
import * as clipboard from '@zag-js/clipboard';
import { iconMarkup } from './icons';
import { nextUid, normalizeProps, runMachine, spreadProps } from './zag';
import { lookupRootOf } from './dom';

export interface CopyOptions {
    /** What a press copies, read at each press. */
    value: () => string;
    /** The button's accessible name in each state. */
    label: (copied: boolean) => string;
    /** ms the button stays in its copied state (default 2000). */
    timeout?: number;
    /** Icon ids from the kit's registry (default `clone` and `check`). */
    icon?: string;
    iconCopied?: string;
    /** A press copied this text. */
    onCopy?: (value: string) => void;
    /** The button entered or left its copied state. */
    onStatusChange?: (copied: boolean) => void;
}

export interface CopyHandle {
    readonly copied: boolean;
    /** Stop the machine and leave the button as it is. */
    stop(): void;
}

/** Make `trigger` (a kit button with an icon) copy `value()` when pressed. */
export function attachCopy(trigger: HTMLElement, opts: CopyOptions): CopyHandle {
    const id = nextUid('vela-ai-copy');
    const icons = { idle: opts.icon ?? 'clone', copied: opts.iconCopied ?? 'check' };
    let copied = false;
    const paint = (): void => {
        const slot = trigger.querySelector<HTMLElement>('[data-icon]');
        if (slot) slot.innerHTML = iconMarkup(copied ? icons.copied : icons.idle) ?? '';
    };
    const handle = runMachine(
        clipboard.machine,
        () => ({
            id,
            value: opts.value(),
            timeout: opts.timeout ?? 2000,
            getRootNode: () => lookupRootOf(trigger),
            onStatusChange: () => opts.onCopy?.(opts.value()),
        }),
        (service) => {
            const api = clipboard.connect(service, normalizeProps);
            spreadProps(trigger, { ...api.getTriggerProps(), 'aria-label': opts.label(api.copied) }, id);
            if (api.copied === copied) return;
            copied = api.copied;
            paint();
            opts.onStatusChange?.(copied);
        },
    );
    return {
        get copied() {
            return copied;
        },
        stop: () => handle.stop(),
    };
}
