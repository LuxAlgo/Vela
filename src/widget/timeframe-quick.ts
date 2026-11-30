// Timeframe quick entry — the "type a number to change timeframe" dialog. Opens seeded
// with the first typed character; shows a live human hint from the timeframe grammar;
// Enter applies the canonical value.
import { msg } from '../core/i18n/message';
import { textOf } from '../core/i18n/text';
import type { MessageLike, Translator } from '../core/i18n/types';
import { Dialog } from '@luxalgo/vela-ui/dialog';
import { injectChromeStyles } from '../ui/chromeStyles';
import { parseTimeframe } from './timeframe';
import { css } from '@luxalgo/vela-ui/css';
import { t } from '@luxalgo/vela-ui/t';

const STYLE_ID = 'vela-widget-tfquick';
const CSS = css`@layer vela.chrome {

.vela-tq-input {
    display: block;
    margin: 0 auto;
    width: 220px;
    box-sizing: border-box;
    height: 40px;
    background: ${t.surface.elev};
    color: ${t.fg};
    border: 1px solid ${t.border};
    border-radius: 8px;
    padding: 0 12px;
    font-size: 18px;
    text-align: center;
    outline: none;
}
.vela-tq-input:focus { border-color: ${t.border.strong}; }
.vela-tq-hint { margin-top: ${t.space[2]}; text-align: center; color: ${t.fg.muted}; min-height: 1.2em; }
.vela-tq-hint[data-invalid] { color: ${t.danger}; }

}`;

const TEXT = {
    title: msg('widget.timeframeQuick.title', 'Change timeframe'),
    // The codes are what the field accepts, typed as is in every language.
    example: msg('widget.timeframeQuick.example', 'e.g. 15, 4H, D, 3M'),
    invalid: msg('widget.timeframeQuick.invalid', 'Not a timeframe'),
    unavailable: msg('widget.topbar.timeframeUnavailable', 'Not available for this symbol'),
};

export interface TimeframeQuickOptions {
    onApply: (canonical: string) => void;
    onOpenChange?: (open: boolean) => void;
    host?: HTMLElement;
    /** The shell's translator. Absent: English. */
    i18n?: Translator;
    /**
     * Whether the active symbol can serve `canonical`, asked before a typed timeframe is
     * applied. `false` keeps the dialog open with an explanation. `undefined` says the
     * question no longer applies (the market changed while it was asked): the entry is
     * dropped. Omitted, every valid timeframe applies.
     */
    isAvailable?: (canonical: string) => Promise<boolean | undefined>;
}

export class TimeframeQuick {
    private readonly dialog: Dialog;
    private readonly input: HTMLInputElement;
    private readonly hint: HTMLElement;
    private readonly i18n: Translator | null;
    private submission = 0;

    private t(text: MessageLike): string {
        return textOf(this.i18n, text);
    }

    constructor(opts: TimeframeQuickOptions) {
        this.i18n = opts.i18n ?? null;
        const doc = (opts.host ?? document.body).ownerDocument;
        injectChromeStyles(STYLE_ID, CSS, doc);
        this.input = doc.createElement('input');
        this.input.className = 'vela-tq-input';
        this.input.setAttribute('spellcheck', 'false');
        this.hint = doc.createElement('div');
        this.hint.className = 'vela-tq-hint';
        this.hint.setAttribute('aria-live', 'polite');
        this.dialog = new Dialog({
            title: this.t(TEXT.title),
            ...(this.i18n ? { i18n: this.i18n } : {}),
            host: opts.host,
            draggable: true,
            closeOnInteractOutside: true,
            content: (body) => body.append(this.input, this.hint),
            onOpenChange: (open) => opts.onOpenChange?.(open),
        });
        this.input.addEventListener('input', () => {
            const { selectionStart, selectionEnd } = this.input;
            this.input.value = this.input.value.toUpperCase();
            this.input.setSelectionRange(selectionStart, selectionEnd);
            this.renderHint();
        });
        this.input.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            const parsed = parseTimeframe(this.input.value);
            if (parsed.valid && parsed.canonical !== undefined) {
                if (opts.isAvailable) {
                    const submission = ++this.submission;
                    const available = await opts.isAvailable(parsed.canonical);
                    if (submission !== this.submission || !this.isOpen || available === undefined) return;
                    if (!available) {
                        this.hint.textContent = this.t(TEXT.unavailable);
                        this.hint.dataset.invalid = '1';
                        return;
                    }
                }
                this.close();
                opts.onApply(parsed.canonical);
            }
        });
    }

    /** The dialog's title in the shell's language, re-read on every open. */
    relabel(): void {
        this.dialog.titleEl.textContent = this.t(TEXT.title);
        this.dialog.setI18n(this.i18n);
    }

    open(seed = ''): void {
        this.relabel();
        this.dialog.show();
        this.input.value = seed.toUpperCase();
        this.renderHint();
        setTimeout(() => {
            this.input.focus();
            this.input.setSelectionRange(this.input.value.length, this.input.value.length);
        }, 0);
    }

    get isOpen(): boolean {
        return this.dialog.open;
    }

    /** Text typed at the entry that never reached its field: closed, it opens seeded
     *  with the text; open (the field takes focus a tick after the dialog does, and a
     *  fast typist's next key lands in that tick), it extends the entry. */
    type(text: string): void {
        if (!this.isOpen) {
            this.open(text);
            return;
        }
        this.input.value += text.toUpperCase();
        this.renderHint();
    }

    close(): void {
        this.dialog.hide();
    }

    destroy(): void {
        ++this.submission;
        this.dialog.destroy();
    }

    private renderHint(): void {
        ++this.submission;
        const raw = this.input.value.trim();
        const parsed = parseTimeframe(raw, this.i18n);
        if (!raw) {
            this.hint.textContent = this.t(TEXT.example);
            delete this.hint.dataset.invalid;
        } else if (parsed.valid) {
            this.hint.textContent = parsed.label ?? '';
            delete this.hint.dataset.invalid;
        } else {
            this.hint.textContent = this.t(TEXT.invalid);
            this.hint.dataset.invalid = '1';
        }
    }
}
