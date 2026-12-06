// AiPromptInput: where a prompt is written and sent. A text area that grows with its text up
// to a height, then scrolls, over a footer: the attach button and the host's own tools (a
// model picker) at its start, the send button at its end. Enter sends, Shift+Enter breaks
// the line. The send button follows `status`: an arrow when `ready`, a spinner once
// `submitted`, a stop square while `streaming` (a press then calls `onStop`), a retry mark on
// `error`. Files come from the attach button, a paste or a drop onto the box (Zag's
// file-upload machine checks their type, size and count), and show above the text as
// AiAttachments until sent or removed.
import { css, defineStyles } from '../lib/css';
import { defineComponent } from '../lib/define';
import { disposeWithin, ownTeardown } from '../lib/dispose';
import { append, h, type Child } from '../lib/h';
import { t } from '../lib/t';
import { createButton, type ButtonHandle } from './button';
import { iconMarkup } from '../lib/icons';
import { msg, textOf, type MessageDescriptor, type Translator } from '../lib/i18n';
import { kitTranslator } from '../lib/kit-text';
import { nextUid, normalizeProps, runMachine, spreadProps, type HandleOf } from '../lib/zag';
import * as fileUpload from '@zag-js/file-upload';
import { lookupRootOf } from '../lib/dom';
import { ensureAiIcons } from '../lib/ai-icons';
import type { AiAttachment } from '../lib/media';
import { createAiAttachments, type AiAttachmentsHandle } from './ai-attachments';

export const aiPromptInputDef = defineComponent({
    name: 'ai-prompt-input',
    parts: ['root', 'attachments', 'textarea', 'footer', 'tools', 'input'],
    settings: {
        radius: t.radius.lg,
        'focus-ring': `0 0 0 3px ${t.focus.soft}`,
        background: t.surface.elev,
        'min-height': '44px',
        'max-height': '200px',
        'submit-radius': '999px',
    },
});

/** Where a chat request stands: nothing in flight, sent and waiting for the first token,
 *  receiving the response, or failed. */
export type AiChatStatus = 'ready' | 'submitted' | 'streaming' | 'error';

const TEXT: Record<'placeholder' | 'attach' | 'send' | 'stop' | 'retry' | 'working', MessageDescriptor> = {
    placeholder: msg('ui.ai.promptInput.placeholder', 'Ask anything…'),
    attach: msg('ui.ai.promptInput.attach', 'Attach files'),
    send: msg('ui.ai.promptInput.send', 'Send'),
    stop: msg('ui.ai.promptInput.stop', 'Stop'),
    retry: msg('ui.ai.promptInput.retry', 'Send again'),
    working: msg('ui.ai.promptInput.working', 'Sending'),
};

const SUBMIT: Readonly<Record<AiChatStatus, { icon: string; label: keyof typeof TEXT }>> = {
    ready: { icon: 'arrow-up', label: 'send' },
    submitted: { icon: 'loader', label: 'working' },
    streaming: { icon: 'ai-stop', label: 'stop' },
    error: { icon: 'reset', label: 'retry' },
};

export interface AiPromptFileOptions {
    /** The types taken: MIME types or extensions (`['image/*', '.pdf']`). Default: any. */
    accept?: string | string[];
    /** How many files a prompt holds (default 10). */
    maxFiles?: number;
    /** Bytes per file (default: no limit). */
    maxFileSize?: number;
}

export interface AiPromptMessage {
    text: string;
    files: AiAttachment[];
}

export interface AiPromptFileRejection {
    file: File;
    /** Why: `TOO_MANY_FILES`, `FILE_INVALID_TYPE`, `FILE_TOO_LARGE`… */
    errors: string[];
}

export interface AiPromptInputProps {
    /** The text it starts with. */
    defaultValue?: string;
    placeholder?: string;
    status?: AiChatStatus;
    disabled?: boolean;
    /** File attachments; false turns them off (no button, no paste, no drop). */
    files?: AiPromptFileOptions | false;
    /** Controls at the footer's start, after the attach button: a model picker, a toggle. */
    tools?: Child;
    /** Sent with Enter or the send button. The text and files then clear; when the promise
     *  it returns rejects, they come back. */
    onSubmit?: (message: AiPromptMessage) => void | Promise<unknown>;
    /** A press on the send button while a response is on its way. */
    onStop?: () => void;
    onValueChange?: (value: string) => void;
    /** Files the options refused. */
    onFileReject?: (rejections: AiPromptFileRejection[]) => void;
    /** Submitted with a form under this name. */
    name?: string;
    i18n?: Translator | null;
    /** Extra class names (layout hooks). */
    className?: string;
}

export interface AiPromptInputHandle {
    readonly el: HTMLFormElement;
    readonly textarea: HTMLTextAreaElement;
    /** The element that holds the host's tools. */
    readonly tools: HTMLElement;
    readonly value: string;
    readonly status: AiChatStatus;
    /** The files attached and not sent yet. */
    readonly files: readonly AiAttachment[];
    /** New text, without calling `onValueChange`. */
    setValue(value: string): void;
    setStatus(status: AiChatStatus): void;
    setDisabled(disabled: boolean): void;
    /** Attach files as if the user had picked them (they go through the same checks). */
    addFiles(files: readonly File[]): void;
    /** Drop the text and the files. */
    clear(): void;
    focus(): void;
    /** Send what is written, as Enter does. */
    submit(): void;
    destroy(): void;
}

const injectStyles = defineStyles(
    'vela-ui-ai-prompt-input',
    css`
        @layer vela.ui {
            [data-slot='ai-prompt-input'] {
                position: relative;
                width: 100%;
                min-width: 0;
                margin: 0;
                border: 1px solid ${t.border.strong};
                border-radius: ${aiPromptInputDef.vars.radius};
                background: ${aiPromptInputDef.vars.background};
                color: ${t.fg.bright};
                transition:
                    border-color ${t.dur.fast} ease,
                    box-shadow ${t.dur.fast} ease;

                &:where(:not([hidden])) {
                    display: flex;
                    flex-direction: column;
                }
                &:hover {
                    border-color: ${t.fg.muted};
                }
                &:focus-within,
                &[data-dragging] {
                    border-color: ${t.focus};
                    box-shadow: ${aiPromptInputDef.vars['focus-ring']};
                }
                &[data-dragging] {
                    background: color-mix(in srgb, ${t.focus} 6%, ${aiPromptInputDef.vars.background});
                }
                &[data-disabled] {
                    opacity: 0.6;
                }
            }
            [data-slot='ai-prompt-input-attachments'] {
                padding: 10px 10px 0;
            }
            [data-slot='ai-prompt-input-textarea'] {
                width: 100%;
                min-height: ${aiPromptInputDef.vars['min-height']};
                max-height: ${aiPromptInputDef.vars['max-height']};
                padding: 12px 14px 4px;
                border: 0;
                background: transparent;
                color: inherit;
                font: inherit;
                font-size: 14px;
                line-height: 20px;
                outline: 2px solid transparent;
                resize: none;

                &:where(:not([hidden])) {
                    display: block;
                }
                &::placeholder {
                    color: currentColor;
                    opacity: 0.4;
                }
            }
            [data-slot='ai-prompt-input-footer'] {
                gap: 8px;
                padding: 6px 8px 8px;

                &:where(:not([hidden])) {
                    display: flex;
                    align-items: center;
                }
            }
            [data-slot='ai-prompt-input-tools'] {
                flex: 1 1 auto;
                gap: 4px;
                min-width: 0;

                &:where(:not([hidden])) {
                    display: flex;
                    align-items: center;
                }
            }
            /* The send button, a kit Button, at the footer's end. */
            [data-slot='ai-prompt-input-footer'] > [data-slot='button'] {
                flex: none;
                border-radius: ${aiPromptInputDef.vars['submit-radius']};

                &[data-status='submitted'] > [data-icon] {
                    animation: vela-ai-prompt-input-spin calc(${t.dur.med} * 5) linear infinite;
                }
            }
            /* The attach button, a kit Button; the host's own tools keep their look. */
            [data-slot='ai-prompt-input-tools'] > [data-attach] {
                flex: none;
                border-radius: ${aiPromptInputDef.vars['submit-radius']};
            }
            @keyframes vela-ai-prompt-input-spin {
                to {
                    transform: rotate(360deg);
                }
            }
        }
    `,
);

interface Attached {
    file: File;
    attachment: AiAttachment;
    revoke: (() => void) | null;
}

class AiPromptInputImpl implements AiPromptInputHandle {
    readonly el: HTMLFormElement;
    readonly textarea: HTMLTextAreaElement;
    readonly tools: HTMLElement;
    private readonly submitButton: ButtonHandle;
    private readonly attachButton: ButtonHandle | null = null;
    private readonly attachmentsEl: HTMLElement;
    private readonly attachments: AiAttachmentsHandle | null = null;
    private readonly upload: HandleOf<typeof fileUpload.machine> | null = null;
    private uploadApi: fileUpload.Api | null = null;
    private readonly i18n: Translator | null;
    private readonly release: () => void;
    private attached: Attached[] = [];
    private current: AiChatStatus;
    private disabled: boolean;
    private composing = false;

    constructor(private readonly props: AiPromptInputProps) {
        injectStyles(document);
        ensureAiIcons();
        this.i18n = props.i18n ?? kitTranslator();
        this.current = props.status ?? 'ready';
        this.disabled = props.disabled ?? false;
        const slot = aiPromptInputDef.slot;
        const text = (key: keyof typeof TEXT): string => textOf(this.i18n, TEXT[key]);

        this.textarea = h('textarea', {
            slot: slot('textarea'),
            attrs: { rows: '1', name: props.name ?? null, placeholder: props.placeholder ?? text('placeholder'), 'aria-label': props.placeholder ?? text('placeholder') },
            on: {
                input: () => {
                    this.grow();
                    this.paint();
                    props.onValueChange?.(this.textarea.value);
                },
                keydown: (e) => this.onKeyDown(e),
                compositionstart: () => {
                    this.composing = true;
                },
                compositionend: () => {
                    this.composing = false;
                },
                paste: (e) => {
                    if (this.uploadApi?.setClipboardFiles(e.clipboardData)) e.preventDefault();
                },
            },
        });
        this.textarea.value = props.defaultValue ?? '';

        this.submitButton = createButton({ variant: 'default', size: 'icon-sm', icon: SUBMIT[this.current].icon, label: text('send') });
        this.submitButton.el.type = 'submit';

        this.tools = h('div', { slot: slot('tools') });
        this.attachmentsEl = h('div', { slot: slot('attachments') });
        this.attachmentsEl.hidden = true;
        this.el = h(
            'form',
            { className: props.className, slot: slot('root'), attrs: { novalidate: true }, on: { submit: (e) => this.onFormSubmit(e) } },
            this.attachmentsEl,
            this.textarea,
            h('div', { slot: slot('footer') }, this.tools, this.submitButton.el),
        );

        if (props.files !== false) {
            const options = props.files ?? {};
            this.attachButton = createButton({ variant: 'ghost', size: 'icon-sm', icon: 'ai-attach', label: text('attach') });
            this.attachButton.el.dataset.attach = '';
            this.tools.appendChild(this.attachButton.el);
            const input = h('input', { slot: slot('input') });
            this.el.appendChild(input);
            this.attachments = createAiAttachments({ variant: 'inline', items: [], i18n: this.i18n, onRemove: (a) => this.removeFile(a) });
            this.attachmentsEl.appendChild(this.attachments.el);
            const id = nextUid('vela-ai-prompt');
            const attach = this.attachButton.el;
            this.upload = runMachine(
                fileUpload.machine,
                () => ({
                    id,
                    accept: options.accept as fileUpload.Props['accept'],
                    maxFiles: options.maxFiles ?? 10,
                    maxFileSize: options.maxFileSize ?? Number.POSITIVE_INFINITY,
                    disabled: this.disabled,
                    // The page keeps its own handling of a drop outside the box.
                    preventDocumentDrop: false,
                    getRootNode: () => lookupRootOf(this.el),
                    onFileChange: (details) => this.syncFiles(details.acceptedFiles),
                    onFileReject: (details) => {
                        if (details.files.length) props.onFileReject?.(details.files.map((r) => ({ file: r.file, errors: r.errors.map(String) })));
                    },
                }),
                (service) => {
                    const api = fileUpload.connect(service, normalizeProps);
                    this.uploadApi = api;
                    // The whole box takes a drop; it stays a form to screen readers, so the
                    // dropzone's own role, name and tab stop are left out.
                    const { role: _role, tabIndex: _tabIndex, 'aria-label': _label, id: _id, ...dropzone } = api.getDropzoneProps({ disableClick: true }) as Record<string, unknown>;
                    spreadProps(this.el, { ...api.getRootProps(), ...dropzone }, id);
                    spreadProps(attach, { ...api.getTriggerProps(), 'aria-label': text('attach') }, id);
                    spreadProps(input, api.getHiddenInputProps(), id);
                },
            );
        }
        append(this.tools, [props.tools]);
        this.el.toggleAttribute('data-disabled', this.disabled);
        this.textarea.disabled = this.disabled;
        this.paint();
        this.release = ownTeardown(this.el, () => {
            this.upload?.stop();
            this.revokeAll();
            this.attachments?.destroy();
            disposeWithin(this.tools);
        });
    }

    get value(): string {
        return this.textarea.value;
    }

    get status(): AiChatStatus {
        return this.current;
    }

    get files(): readonly AiAttachment[] {
        return this.attached.map((a) => a.attachment);
    }

    setValue(value: string): void {
        this.textarea.value = value;
        this.grow();
        this.paint();
    }

    setStatus(status: AiChatStatus): void {
        this.current = status;
        this.paint();
    }

    setDisabled(disabled: boolean): void {
        this.disabled = disabled;
        this.textarea.disabled = disabled;
        this.el.toggleAttribute('data-disabled', disabled);
        this.upload?.flush();
        this.paint();
    }

    addFiles(files: readonly File[]): void {
        this.uploadApi?.setFiles([...this.attached.map((a) => a.file), ...files]);
    }

    clear(): void {
        this.textarea.value = '';
        this.uploadApi?.clearFiles();
        this.grow();
        this.paint();
    }

    focus(): void {
        this.textarea.focus();
    }

    submit(): void {
        if (this.disabled || this.busy()) return;
        const text = this.textarea.value.trim();
        const files = this.files.slice();
        if (!text && files.length === 0) return;
        const raw = this.textarea.value;
        const kept = this.attached.map((a) => a.file);
        // The previews stay valid for the message that now shows them.
        for (const a of this.attached) a.revoke = null;
        this.clear();
        let result: void | Promise<unknown>;
        try {
            result = this.props.onSubmit?.({ text, files });
        } catch (error) {
            this.restore(raw, kept);
            throw error;
        }
        if (result && typeof (result as Promise<unknown>).then === 'function') (result as Promise<unknown>).then(undefined, () => this.restore(raw, kept));
    }

    destroy(): void {
        this.release();
    }

    private busy(): boolean {
        return this.current === 'submitted' || this.current === 'streaming';
    }

    /** A failed send hands the prompt back, unless the user has started another. */
    private restore(text: string, files: File[]): void {
        if (this.textarea.value || this.attached.length) return;
        this.setValue(text);
        if (files.length) this.uploadApi?.setFiles(files);
    }

    private onKeyDown(e: KeyboardEvent): void {
        if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
        // Enter confirms a composition (an IME candidate), it does not send.
        if (this.composing || e.isComposing) return;
        e.preventDefault();
        this.submit();
    }

    private onFormSubmit(e: SubmitEvent): void {
        e.preventDefault();
        if (this.busy()) this.props.onStop?.();
        else this.submit();
    }

    private removeFile(attachment: AiAttachment): void {
        const entry = this.attached.find((a) => a.attachment.id === attachment.id);
        if (entry) this.uploadApi?.deleteFile(entry.file);
    }

    /** Follow the machine's accepted files: keep what stays, make what is new, drop the rest. */
    private syncFiles(files: readonly File[]): void {
        const next: Attached[] = [];
        for (const file of files) {
            const known = this.attached.find((a) => a.file === file);
            if (known) {
                next.push(known);
                continue;
            }
            const image = file.type.startsWith('image/') && typeof URL.createObjectURL === 'function';
            const url = image ? URL.createObjectURL(file) : undefined;
            next.push({
                file,
                attachment: { id: nextUid('vela-ai-file'), kind: 'file', filename: file.name, mediaType: file.type || undefined, size: file.size, url, file },
                revoke: url ? () => URL.revokeObjectURL(url) : null,
            });
        }
        for (const old of this.attached) if (!next.includes(old)) old.revoke?.();
        this.attached = next;
        this.attachments?.setItems(next.map((a) => a.attachment));
        this.attachmentsEl.hidden = next.length === 0;
        this.paint();
    }

    private revokeAll(): void {
        for (const a of this.attached) a.revoke?.();
    }

    private grow(): void {
        const ta = this.textarea;
        ta.style.height = 'auto';
        const max = parseFloat(getComputedStyle(ta).maxHeight);
        const full = ta.scrollHeight;
        ta.style.height = full ? `${full}px` : '';
        ta.style.overflowY = Number.isFinite(max) && full > max ? 'auto' : 'hidden';
    }

    private paint(): void {
        const { icon, label } = SUBMIT[this.current];
        const button = this.submitButton.el;
        const name = textOf(this.i18n, TEXT[label]);
        const slot = button.querySelector<HTMLElement>('[data-icon]');
        if (slot && slot.dataset.shown !== icon) {
            slot.innerHTML = iconMarkup(icon) ?? '';
            slot.dataset.shown = icon;
        }
        button.setAttribute('aria-label', name);
        button.setAttribute('data-status', this.current);
        this.el.setAttribute('data-status', this.current);
        const empty = this.textarea.value.trim() === '' && this.attached.length === 0;
        // Stop stays available while a response is on its way, whatever the box holds.
        button.disabled = this.disabled || (this.current === 'submitted' ? !this.props.onStop : this.current === 'streaming' ? false : empty);
    }
}

export function createAiPromptInput(props: AiPromptInputProps = {}): AiPromptInputHandle {
    return new AiPromptInputImpl(props);
}
