// Timeframe drawer (mobile) — the bottom-sheet counterpart of the topbar timeframe menu
// PLUS the desktop bottombar's range chips: date ranges first (horizontally scrollable),
// then the timeframe presets. Selection state is re-read on every open, so it always
// mirrors whatever path last changed the timeframe (quick entry, API, a range chip).
import { msg } from '../core/i18n/message';
import { textOf } from '../core/i18n/text';
import type { MessageLike, Translator } from '../core/i18n/types';
import { Drawer } from '@luxalgo/vela-ui/drawer';
import { injectChromeStyles } from '../ui/chromeStyles';
import { rangeLabel, type RangePreset } from './bottombar';
import { timeframeLabel } from './timeframe';
import { css } from '@luxalgo/vela-ui/css';
import { t } from '@luxalgo/vela-ui/t';

const STYLE_ID = 'vela-widget-tf-drawer';
const CSS = css`@layer vela.chrome {

.vela-tfd-heading {
    padding: 4px 2px 8px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.4px;
    text-transform: uppercase;
    color: ${t.fg.bright};
}
.vela-tfd-heading + .vela-tfd-ranges,
.vela-tfd-heading + .vela-tfd-grid { padding-top: 0; }
.vela-tfd-ranges {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
    /* Sideways-scrolling strip: keep its touches native scroll (the drawer body is pan-y). */
    touch-action: pan-x;
    padding: 0 2px 14px;
}
.vela-tfd-ranges::-webkit-scrollbar { display: none; }
.vela-tfd-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
    gap: 6px;
    padding-bottom: 4px;
}
.vela-tfd-chip {
    all: unset;
    box-sizing: border-box;
    min-height: 40px;
    padding: 0 14px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    border: 1px solid ${t.border};
    border-radius: 8px;
    font-size: 13px;
    font-weight: 600;
    color: ${t.fg};
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
}
.vela-tfd-chip:active { background: ${t.hover}; }
.vela-tfd-chip[data-active='1'] {
    color: ${t.fg.bright};
    border-color: ${t.fg.bright};
    background: ${t.hover};
}
.vela-tfd-chip:disabled {
    opacity: 0.38;
    cursor: not-allowed;
}

}`;

const TEXT = {
    dateRange: msg('widget.timeframeDrawer.dateRange', 'Date Range'),
    timeframes: msg('widget.timeframeDrawer.timeframes', 'Timeframes'),
};

export interface TimeframeDrawerOptions {
    host: HTMLElement;
    timeframes: readonly string[];
    ranges: readonly RangePreset[];
    /** Read live at open — the current timeframe (highlights its chip). */
    currentTimeframe: () => string;
    /** Read live at open — the active range chip id, or null. */
    activeRange: () => string | null;
    /** Read live at open — timeframes unavailable for the active symbol. */
    unavailableTimeframes?: () => readonly string[];
    onTimeframe: (tf: string) => void;
    onRange: (preset: RangePreset) => void;
    onOpenChange?: (open: boolean) => void;
    /** The shell's translator. Absent: English. */
    i18n?: Translator;
}

export class TimeframeDrawer {
    private readonly drawer: Drawer;
    private readonly rangeChips = new Map<string, HTMLButtonElement>();
    private readonly tfChips = new Map<string, HTMLButtonElement>();
    private readonly headings: Array<{ el: HTMLElement; text: MessageLike }> = [];

    constructor(private readonly opts: TimeframeDrawerOptions) {
        const doc = opts.host.ownerDocument;
        injectChromeStyles(STYLE_ID, CSS, doc);
        this.drawer = new Drawer({ host: opts.host, onOpenChange: opts.onOpenChange });

        const rangeHeading = doc.createElement('div');
        rangeHeading.className = 'vela-tfd-heading';
        this.headings.push({ el: rangeHeading, text: TEXT.dateRange });

        const ranges = doc.createElement('div');
        ranges.className = 'vela-tfd-ranges';
        for (const preset of opts.ranges) {
            const chip = doc.createElement('button');
            chip.className = 'vela-tfd-chip';
            chip.textContent = rangeLabel(preset.id, opts.i18n);
            chip.addEventListener('click', () => {
                opts.onRange(preset);
                this.drawer.hide();
            });
            this.rangeChips.set(preset.id, chip);
            ranges.appendChild(chip);
        }

        const tfHeading = doc.createElement('div');
        tfHeading.className = 'vela-tfd-heading';
        this.headings.push({ el: tfHeading, text: TEXT.timeframes });

        const grid = doc.createElement('div');
        grid.className = 'vela-tfd-grid';
        for (const tf of opts.timeframes) {
            const chip = doc.createElement('button');
            chip.className = 'vela-tfd-chip';
            chip.textContent = timeframeLabel(tf, opts.i18n);
            chip.addEventListener('click', () => {
                opts.onTimeframe(tf);
                this.drawer.hide();
            });
            this.tfChips.set(tf, chip);
            grid.appendChild(chip);
        }

        this.drawer.body.append(rangeHeading, ranges, tfHeading, grid);
        this.relabel();
    }

    /** Headings and chips in the current language. */
    private relabel(): void {
        const i18n = this.opts.i18n;
        for (const { el, text } of this.headings) el.textContent = textOf(i18n, text);
        for (const [id, chip] of this.rangeChips) chip.textContent = rangeLabel(id, i18n);
        for (const [tf, chip] of this.tfChips) chip.textContent = timeframeLabel(tf, i18n);
    }

    open(): void {
        this.relabel();
        this.refresh();
        this.drawer.show();
    }

    /** Reproject the current choices, including when metadata arrives while open. */
    refresh(): void {
        const tf = this.opts.currentTimeframe();
        const range = this.opts.activeRange();
        const unavailable = new Set(this.opts.unavailableTimeframes?.() ?? []);
        for (const [id, chip] of this.rangeChips) {
            if (range !== null && id === range) chip.dataset.active = '1';
            else delete chip.dataset.active;
        }
        for (const [id, chip] of this.tfChips) {
            if (range === null && id === tf) chip.dataset.active = '1';
            else delete chip.dataset.active;
            chip.disabled = unavailable.has(id);
        }
    }

    close(): void {
        this.drawer.hide();
    }

    destroy(): void {
        this.drawer.destroy();
    }
}
