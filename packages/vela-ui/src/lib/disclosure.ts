// A header that shows and hides a content, over Zag's collapsible machine: the reasoning, a
// tool call and the sources of a response all fold this way. The machine owns the button's
// ARIA and keyboard, and keeps the content in the document until its closing animation ends.
import * as collapsible from '@zag-js/collapsible';
import { nextUid, normalizeProps, runMachine, spreadProps } from './zag';
import { lookupRootOf } from './dom';

export interface DisclosureOptions {
    /** Takes `data-state`. */
    root: HTMLElement;
    /** A button: a press toggles the content. */
    trigger: HTMLElement;
    /** Hidden while closed. */
    content: HTMLElement;
    defaultOpen?: boolean;
    disabled?: boolean;
    /** Opened or closed by the user. */
    onOpenChange?: (open: boolean) => void;
}

export interface Disclosure {
    /** Where it is, or where `setOpen` has just sent it. */
    readonly open: boolean;
    /** Open or close it without calling `onOpenChange`. */
    setOpen(open: boolean): void;
    stop(): void;
}

export function createDisclosure(opts: DisclosureOptions): Disclosure {
    const id = nextUid('vela-ai-disclosure');
    let api: collapsible.Api | null = null;
    let open = opts.defaultOpen ?? false;
    // The machine acts on an event after the call that sent it returns: the state `setOpen`
    // asked for is remembered until the machine reports it, and that report is not the user's.
    let quiet: boolean | null = null;
    const handle = runMachine(
        collapsible.machine,
        {
            id,
            defaultOpen: open,
            disabled: opts.disabled ?? false,
            getRootNode: () => lookupRootOf(opts.root),
            onOpenChange: (details) => {
                const own = quiet === details.open;
                quiet = null;
                if (!own) opts.onOpenChange?.(details.open);
            },
        },
        (service) => {
            api = collapsible.connect(service, normalizeProps);
            if (quiet === null) open = api.open;
            spreadProps(opts.root, api.getRootProps(), id);
            spreadProps(opts.trigger, api.getTriggerProps(), id);
            spreadProps(opts.content, api.getContentProps(), id);
        },
    );
    return {
        get open() {
            return open;
        },
        setOpen(next) {
            if (!api || next === open) return;
            open = next;
            quiet = next;
            api.setOpen(next);
        },
        stop: () => handle.stop(),
    };
}
