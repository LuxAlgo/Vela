import { msg } from '../../i18n/message';
import type { SerializedDrawing } from '../Drawing';
import type { Projector } from '../geometry';
import type { SettingsSchema } from '../schema';
import { blockFollowup, blockState, firstBarIndexAtOrAfter, type PriceActionBar } from '../priceAction';
import { BEARISH, BULLISH } from '../../palette';
import { afterCandleTime, PriceActionZone, resolveBarMs, type ZoneFormation, type ZoneSettings } from './PriceActionZone';

/** Snapshotted source candle for an order block so timeframe switches preserve the placed zone. */
export interface BlockOrigin {
    anchorTime: number;
    time: number;
    barMs?: number;
    bull: boolean;
    bodyTop: number;
    bodyBottom: number;
    wickTop: number;
    wickBottom: number;
}

/** An order block's settings (round-trip through `props`). */
export interface BlockSettings extends ZoneSettings {
    /** The candle's body, or its whole range from high to low. */
    range: 'body' | 'wick';
    extend: 'tested' | 'half' | 'broken' | 'always';
    /** Once broken, the block carries on the other way until price returns to it. */
    breaker: boolean;
}

const RANGE_OPTIONS = [
    { value: 'body', label: msg('drawing.orderblock.option.body', 'Body') },
    { value: 'wick', label: msg('drawing.orderblock.option.wick', 'Full range') },
];
const EXTEND_OPTIONS = [
    { value: 'tested', label: msg('drawing.orderblock.option.tested', 'Until tested') },
    { value: 'half', label: msg('drawing.orderblock.option.half', 'Until 50%') },
    { value: 'broken', label: msg('drawing.orderblock.option.broken', 'Until broken') },
    { value: 'always', label: msg('drawing.orderblock.option.always', 'Always') },
];

function defaults(): BlockSettings {
    return { range: 'body', extend: 'broken', upColor: `${BULLISH}29`, downColor: `${BEARISH}29`, midline: true, border: true, fade: true, breaker: true };
}

function parseBlockSettings(props: Record<string, unknown>): BlockSettings {
    const d = defaults();
    const p = props as Partial<BlockSettings>;
    return {
        range: p.range === 'body' || p.range === 'wick' ? p.range : d.range,
        extend: EXTEND_OPTIONS.some((o) => o.value === p.extend) ? p.extend! : d.extend,
        upColor: typeof p.upColor === 'string' ? p.upColor : d.upColor,
        downColor: typeof p.downColor === 'string' ? p.downColor : d.downColor,
        midline: typeof p.midline === 'boolean' ? p.midline : d.midline,
        border: typeof p.border === 'boolean' ? p.border : d.border,
        fade: typeof p.fade === 'boolean' ? p.fade : d.fade,
        breaker: typeof p.breaker === 'boolean' ? p.breaker : d.breaker,
    };
}

function parseBlockOrigin(raw: unknown): BlockOrigin | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const o = raw as Partial<BlockOrigin>;
    if (
        !Number.isFinite(o.anchorTime) ||
        !Number.isFinite(o.time) ||
        typeof o.bull !== 'boolean' ||
        !Number.isFinite(o.bodyTop) ||
        !Number.isFinite(o.bodyBottom) ||
        !Number.isFinite(o.wickTop) ||
        !Number.isFinite(o.wickBottom)
    ) {
        return undefined;
    }
    const barMs = typeof o.barMs === 'number' && Number.isFinite(o.barMs) && o.barMs > 0 ? o.barMs : undefined;
    return {
        anchorTime: o.anchorTime!,
        time: o.time!,
        ...(barMs !== undefined ? { barMs } : {}),
        bull: o.bull,
        bodyTop: Math.max(o.bodyTop!, o.bodyBottom!),
        bodyBottom: Math.min(o.bodyTop!, o.bodyBottom!),
        wickTop: Math.max(o.wickTop!, o.wickBottom!),
        wickBottom: Math.min(o.wickTop!, o.wickBottom!),
    };
}

/**
 * An order block: the last opposite candle before a move, a zone price often comes back to.
 * Placed with one click on the candle — a down-close candle marks demand, an up-close one
 * supply — it runs right until price tests it, reaches its halfway line or closes through it.
 * A broken block can carry on as a breaker, the other way, until price returns to it.
 */
export class OrderBlock extends PriceActionZone {
    readonly type = 'orderblock' as const;
    declare block: BlockSettings;
    private origin?: BlockOrigin;

    constructor(init: Partial<SerializedDrawing> & { paneId: string }) {
        super(init);
        if (!this.block) this.block = defaults();
    }

    override onPlaced(proj: Projector): void {
        this.captureOrigin(proj);
    }

    override onDragEnd(proj: Projector): void {
        const a = this.anchors[0];
        if (!a) return;
        if (this.origin && a.time === this.origin.anchorTime) return;
        this.captureOrigin(proj);
    }

    private captureOrigin(proj: Projector): void {
        const c = this.candles(proj);
        const a = this.anchors[0];
        const bar = c && c.bars[c.at];
        if (!c || !a || !bar) return;
        const barMs = resolveBarMs(proj, c.bars);
        this.origin = {
            anchorTime: a.time,
            time: bar.time,
            ...(barMs !== undefined ? { barMs } : {}),
            bull: bar.close < bar.open,
            bodyTop: Math.max(bar.open, bar.close),
            bodyBottom: Math.min(bar.open, bar.close),
            wickTop: bar.high,
            wickBottom: bar.low,
        };
    }

    private activeOrigin(): BlockOrigin | undefined {
        const a = this.anchors[0];
        return this.origin && a && a.time === this.origin.anchorTime ? this.origin : undefined;
    }

    protected settings(): BlockSettings {
        return this.block;
    }

    protected formation(bars: readonly PriceActionBar[], at: number): ZoneFormation | null {
        const { extend, breaker, range } = this.block;
        const origin = this.activeOrigin();
        if (origin) {
            const top = range === 'body' ? origin.bodyTop : origin.wickTop;
            const bottom = range === 'body' ? origin.bodyBottom : origin.wickBottom;
            const scanFrom = firstBarIndexAtOrAfter(bars, afterCandleTime(origin.time, origin.barMs));
            const s = blockFollowup(bars, scanFrom, at, origin.bull, top, bottom);
            const flip = breaker && extend === 'broken' && s.broken !== null ? { from: s.broken, to: s.retest } : null;
            return {
                ...s,
                start: at,
                startTime: origin.time,
                handleTime: origin.time,
                sourceBarMs: origin.barMs,
                end: extend === 'always' ? null : s[extend],
                flip,
            };
        }
        const s = blockState(bars, at, range);
        if (!s) return null;
        const flip = breaker && extend === 'broken' && s.broken !== null ? { from: s.broken, to: s.retest } : null;
        return { ...s, start: s.index, end: extend === 'always' ? null : s[extend], flip };
    }

    schema(): SettingsSchema {
        return {
            fields: [
                { path: 'block.range', label: msg('drawing.orderblock.blockRange', 'Zone'), kind: 'select', options: RANGE_OPTIONS, group: 'behavior' },
                { path: 'block.extend', label: msg('drawing.orderblock.blockExtend', 'Extend right'), kind: 'select', options: EXTEND_OPTIONS, group: 'behavior' },
                { path: 'block.upColor', label: msg('drawing.orderblock.blockUpColor', 'Bullish'), kind: 'color', group: 'fill' },
                { path: 'block.downColor', label: msg('drawing.orderblock.blockDownColor', 'Bearish'), kind: 'color', group: 'fill' },
                { path: 'block.midline', label: msg('drawing.orderblock.blockMidline', 'Midline'), kind: 'boolean', group: 'line' },
                { path: 'block.border', label: msg('drawing.orderblock.blockBorder', 'Border'), kind: 'boolean', group: 'line' },
                { path: 'block.fade', label: msg('drawing.orderblock.blockFade', 'Fade at end'), kind: 'boolean', group: 'behavior', when: { path: 'block.extend', in: ['tested', 'half', 'broken'] } },
                { path: 'block.breaker', label: msg('drawing.orderblock.blockBreaker', 'Breaker'), kind: 'boolean', group: 'behavior', when: { path: 'block.extend', in: ['broken'] } },
            ],
        };
    }

    override settingsProps(): Record<string, unknown> {
        return { ...this.block };
    }

    protected override writeProps(): Record<string, unknown> {
        return this.origin ? { ...this.block, origin: { ...this.origin } } : { ...this.block };
    }

    protected override readProps(props: Record<string, unknown>): void {
        this.block = parseBlockSettings(props);
        this.origin = parseBlockOrigin(props.origin);
    }

    override applyProps(props: Record<string, unknown>): void {
        this.block = parseBlockSettings(props);
        if ('origin' in props) this.origin = parseBlockOrigin(props.origin);
    }
}
