import { msg } from '../../i18n/message';
import type { SerializedDrawing } from '../Drawing';
import type { Projector } from '../geometry';
import type { SettingsSchema } from '../schema';
import { firstBarIndexAtOrAfter, gapFollowup, gapState, type PriceActionBar } from '../priceAction';
import { BEARISH, BULLISH } from '../../palette';
import { afterCandleTime, PriceActionZone, resolveBarMs, type ZoneFormation, type ZoneSettings } from './PriceActionZone';

/** Snapshotted 3-candle gap so timeframe switches preserve the placed zone. */
export interface GapOrigin {
    anchorTime: number;
    time: number;
    startTime: number;
    endTime: number;
    barMs?: number;
    bull: boolean;
    top: number;
    bottom: number;
}

/** A fair value gap's settings (round-trip through `props`). */
export interface GapSettings extends ZoneSettings {
    extend: 'tested' | 'half' | 'filled' | 'always';
    /** Once filled, a close through the far side carries the gap on the other way. */
    inverse: boolean;
}

const EXTEND_OPTIONS = [
    { value: 'tested', label: msg('drawing.fairvaluegap.option.tested', 'Until tested') },
    { value: 'half', label: msg('drawing.fairvaluegap.option.half', 'Until 50%') },
    { value: 'filled', label: msg('drawing.fairvaluegap.option.filled', 'Until filled') },
    { value: 'always', label: msg('drawing.fairvaluegap.option.always', 'Always') },
];

function defaults(): GapSettings {
    return { extend: 'filled', upColor: `${BULLISH}33`, downColor: `${BEARISH}33`, midline: true, border: false, fade: true, inverse: false };
}

function parseGapSettings(props: Record<string, unknown>): GapSettings {
    const d = defaults();
    const p = props as Partial<GapSettings>;
    return {
        extend: EXTEND_OPTIONS.some((o) => o.value === p.extend) ? p.extend! : d.extend,
        upColor: typeof p.upColor === 'string' ? p.upColor : d.upColor,
        downColor: typeof p.downColor === 'string' ? p.downColor : d.downColor,
        midline: typeof p.midline === 'boolean' ? p.midline : d.midline,
        border: typeof p.border === 'boolean' ? p.border : d.border,
        fade: typeof p.fade === 'boolean' ? p.fade : d.fade,
        inverse: typeof p.inverse === 'boolean' ? p.inverse : d.inverse,
    };
}

function parseGapOrigin(raw: unknown): GapOrigin | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const o = raw as Partial<GapOrigin>;
    if (
        !Number.isFinite(o.anchorTime) ||
        !Number.isFinite(o.time) ||
        !Number.isFinite(o.startTime) ||
        !Number.isFinite(o.endTime) ||
        typeof o.bull !== 'boolean' ||
        !Number.isFinite(o.top) ||
        !Number.isFinite(o.bottom)
    ) {
        return undefined;
    }
    const barMs = typeof o.barMs === 'number' && Number.isFinite(o.barMs) && o.barMs > 0 ? o.barMs : undefined;
    return {
        anchorTime: o.anchorTime!,
        time: o.time!,
        startTime: o.startTime!,
        endTime: o.endTime!,
        ...(barMs !== undefined ? { barMs } : {}),
        bull: o.bull,
        top: Math.max(o.top!, o.bottom!),
        bottom: Math.min(o.top!, o.bottom!),
    };
}

/**
 * A fair value gap: three candles where the third leaves a gap with the first, an imbalance
 * price often returns to. Placed with one click on the middle candle (or near it — the nearest
 * gap is used), it runs right until price tests it, reaches its halfway line or fills it, then
 * marks where. Found and followed on the candles, so it updates as new ones arrive.
 */
export class FairValueGap extends PriceActionZone {
    readonly type = 'fairvaluegap' as const;
    declare gap: GapSettings;
    private origin?: GapOrigin;

    constructor(init: Partial<SerializedDrawing> & { paneId: string }) {
        super(init);
        if (!this.gap) this.gap = defaults();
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
        const s = c && gapState(c.bars, c.at);
        if (!c || !a || !s) {
            this.origin = undefined;
            return;
        }
        const prev = c.bars[s.index - 1];
        const mid = c.bars[s.index];
        const next = c.bars[s.index + 1];
        if (!prev || !mid || !next) {
            this.origin = undefined;
            return;
        }
        const barMs = resolveBarMs(proj, c.bars);
        this.origin = {
            anchorTime: a.time,
            time: mid.time,
            startTime: prev.time,
            endTime: next.time,
            ...(barMs !== undefined ? { barMs } : {}),
            bull: s.bull,
            top: s.top,
            bottom: s.bottom,
        };
    }

    private activeOrigin(): GapOrigin | undefined {
        const a = this.anchors[0];
        return this.origin && a && a.time === this.origin.anchorTime ? this.origin : undefined;
    }

    protected settings(): GapSettings {
        return this.gap;
    }

    protected formation(bars: readonly PriceActionBar[], at: number): ZoneFormation | null {
        const { extend, inverse } = this.gap;
        const origin = this.activeOrigin();
        if (origin) {
            const scanFrom = firstBarIndexAtOrAfter(bars, afterCandleTime(origin.endTime, origin.barMs));
            const s = gapFollowup(bars, scanFrom, at, origin.bull, origin.top, origin.bottom);
            const flip = inverse && extend === 'filled' && s.inverted !== null ? { from: s.inverted, to: null } : null;
            return {
                ...s,
                start: at,
                startTime: origin.startTime,
                handleTime: origin.time,
                sourceBarMs: origin.barMs,
                end: extend === 'always' ? null : s[extend],
                flip,
            };
        }
        const s = gapState(bars, at);
        if (!s) return null;
        const flip = inverse && extend === 'filled' && s.inverted !== null ? { from: s.inverted, to: null } : null;
        return { ...s, start: s.index - 1, end: extend === 'always' ? null : s[extend], flip };
    }

    schema(): SettingsSchema {
        return {
            fields: [
                { path: 'gap.extend', label: msg('drawing.fairvaluegap.gapExtend', 'Extend right'), kind: 'select', options: EXTEND_OPTIONS, group: 'behavior' },
                { path: 'gap.upColor', label: msg('drawing.fairvaluegap.gapUpColor', 'Bullish'), kind: 'color', group: 'fill' },
                { path: 'gap.downColor', label: msg('drawing.fairvaluegap.gapDownColor', 'Bearish'), kind: 'color', group: 'fill' },
                { path: 'gap.midline', label: msg('drawing.fairvaluegap.gapMidline', 'Midline'), kind: 'boolean', group: 'line' },
                { path: 'gap.border', label: msg('drawing.fairvaluegap.gapBorder', 'Border'), kind: 'boolean', group: 'line' },
                { path: 'gap.fade', label: msg('drawing.fairvaluegap.gapFade', 'Fade at end'), kind: 'boolean', group: 'behavior', when: { path: 'gap.extend', in: ['tested', 'half', 'filled'] } },
                { path: 'gap.inverse', label: msg('drawing.fairvaluegap.gapInverse', 'Flip on close'), kind: 'boolean', group: 'behavior', when: { path: 'gap.extend', in: ['filled'] } },
            ],
        };
    }

    override settingsProps(): Record<string, unknown> {
        return { ...this.gap };
    }

    protected override writeProps(): Record<string, unknown> {
        return this.origin ? { ...this.gap, origin: { ...this.origin } } : { ...this.gap };
    }

    protected override readProps(props: Record<string, unknown>): void {
        this.gap = parseGapSettings(props);
        this.origin = parseGapOrigin(props.origin);
    }

    override applyProps(props: Record<string, unknown>): void {
        this.gap = parseGapSettings(props);
        if ('origin' in props) this.origin = parseGapOrigin(props.origin);
    }
}
