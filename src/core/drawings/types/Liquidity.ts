import { msg } from '../../i18n/message';
import type { AnchorSlot, SerializedDrawing } from '../Drawing';
import type { Projector } from '../geometry';
import type { SettingsSchema } from '../schema';
import { LINE_FIELDS } from '../schema';
import { firstBarIndexAtOrAfter, liquidityFollowup, liquidityState, type LiquidityState } from '../priceAction';
import { afterCandleTime, PriceActionTool, resolveBarMs } from './PriceActionZone';

/** Snapshotted candle swing extreme so timeframe switches preserve the placed liquidity level. */
export interface LiquidityOrigin {
    anchorTime: number;
    anchorPrice: number;
    time: number;
    barMs?: number;
    high: boolean;
    price: number;
}

/** A liquidity level's settings (round-trip through `props`). */
export interface LiquiditySettings {
    /** How far right the level runs. A close beyond it takes it too, so "until swept" also
     *  stops at a break. */
    extend: 'swept' | 'broken' | 'always';
    /** Mark the candle that swept the level. */
    markSweep: boolean;
}

const EXTEND_OPTIONS = [
    { value: 'swept', label: msg('drawing.liquidity.option.swept', 'Until swept') },
    { value: 'broken', label: msg('drawing.liquidity.option.broken', 'Until broken') },
    { value: 'always', label: msg('drawing.liquidity.option.always', 'Always') },
];

function defaults(): LiquiditySettings {
    return { extend: 'swept', markSweep: true };
}

function parseLiquiditySettings(props: Record<string, unknown>): LiquiditySettings {
    const d = defaults();
    const p = props as Partial<LiquiditySettings>;
    return {
        extend: EXTEND_OPTIONS.some((o) => o.value === p.extend) ? p.extend! : d.extend,
        markSweep: typeof p.markSweep === 'boolean' ? p.markSweep : d.markSweep,
    };
}

function parseLiquidityOrigin(raw: unknown): LiquidityOrigin | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const o = raw as Partial<LiquidityOrigin>;
    if (
        !Number.isFinite(o.anchorTime) ||
        !Number.isFinite(o.anchorPrice) ||
        !Number.isFinite(o.time) ||
        typeof o.high !== 'boolean' ||
        !Number.isFinite(o.price)
    ) {
        return undefined;
    }
    const barMs = typeof o.barMs === 'number' && Number.isFinite(o.barMs) && o.barMs > 0 ? o.barMs : undefined;
    return {
        anchorTime: o.anchorTime!,
        anchorPrice: o.anchorPrice!,
        time: o.time!,
        ...(barMs !== undefined ? { barMs } : {}),
        high: o.high,
        price: o.price!,
    };
}

/** A liquidity level in pixels, ready to paint. */
export interface LiquidityGeometry {
    x1: number;
    x2: number;
    y: number;
    /** Where the level was swept: just past the sweeping candle's wick. */
    sweep: { x: number; y: number } | null;
    handle: [number, number];
}

/**
 * Liquidity resting above a candle's high (buy-side) or below its low (sell-side) — the
 * stops price tends to run before turning. Placed with one click on the candle, nearer its
 * high or its low; the level runs right until price sweeps it or closes beyond it, and the
 * sweep is marked.
 */
export class Liquidity extends PriceActionTool {
    readonly type = 'liquidity' as const;
    declare liq: LiquiditySettings;
    private origin?: LiquidityOrigin;

    constructor(init: Partial<SerializedDrawing> & { paneId: string }) {
        super(init);
        if (!this.liq) this.liq = defaults();
    }

    override anchorSchema(): { min: number; max: number; slots: AnchorSlot[] } {
        // The anchor's price picks the side: nearer the candle's high or its low.
        return { min: 1, max: 1, slots: [{ role: 'candle', free: 'both' }] };
    }

    override onPlaced(proj: Projector): void {
        this.captureOrigin(proj);
    }

    override onDragEnd(proj: Projector): void {
        const a = this.anchors[0];
        if (!a) return;
        if (this.origin && a.time === this.origin.anchorTime && a.price === this.origin.anchorPrice) return;
        this.captureOrigin(proj);
    }

    private captureOrigin(proj: Projector): void {
        const c = this.candles(proj);
        const a = this.anchors[0];
        const bar = c && c.bars[c.at];
        if (!c || !a || !bar) return;
        const high = a.price >= (bar.high + bar.low) / 2;
        const barMs = resolveBarMs(proj, c.bars);
        this.origin = {
            anchorTime: a.time,
            anchorPrice: a.price,
            time: bar.time,
            ...(barMs !== undefined ? { barMs } : {}),
            high,
            price: high ? bar.high : bar.low,
        };
    }

    private activeOrigin(): LiquidityOrigin | undefined {
        const a = this.anchors[0];
        return this.origin && a && a.time === this.origin.anchorTime && a.price === this.origin.anchorPrice
            ? this.origin
            : undefined;
    }

    state(proj: Projector): LiquidityState | null {
        const c = this.candles(proj);
        const a = this.anchors[0];
        if (!c || !a) return null;
        const origin = this.activeOrigin();
        if (origin) {
            const scanFrom = firstBarIndexAtOrAfter(c.bars, afterCandleTime(origin.time, origin.barMs));
            return liquidityFollowup(c.bars, scanFrom, c.at, origin.high, origin.price);
        }
        const bar = c.bars[c.at]!;
        return liquidityState(c.bars, c.at, a.price >= (bar.high + bar.low) / 2 ? 'high' : 'low');
    }

    line(proj: Projector): LiquidityGeometry | null {
        const c = this.candles(proj);
        const s = this.state(proj);
        if (!c || !s) return null;
        const y = proj.yOf(s.price, this.paneId);
        if (y == null) return null;
        const { bars } = c;
        const { extend, markSweep } = this.liq;
        const end = extend === 'always' ? null : extend === 'broken' ? s.broken : (s.swept ?? s.broken);
        const origin = this.activeOrigin();
        const x1 = proj.xOf(origin ? origin.time : bars[s.index]!.time);
        let sweep: LiquidityGeometry['sweep'] = null;
        if (markSweep && s.swept !== null && (end === null || s.swept <= end)) {
            const b = bars[s.swept]!;
            const wick = proj.yOf(s.high ? b.high : b.low, this.paneId);
            if (wick != null) sweep = { x: proj.xOf(b.time), y: wick + (s.high ? -9 : 9) };
        }
        return { x1, x2: this.rightEdge(proj, bars, end), y, sweep, handle: [x1, y] };
    }

    hitTest(px: number, py: number, proj: Projector, tol: number): boolean {
        const l = this.line(proj);
        return l != null && px >= l.x1 - tol && px <= l.x2 + tol && Math.abs(py - l.y) <= tol;
    }

    handlePoints(proj: Projector): Array<[number, number]> {
        const l = this.line(proj);
        return l ? [l.handle] : this.anchorHandle(proj);
    }

    bounds(proj: Projector): { x: number; y: number; w: number; h: number } | null {
        const l = this.line(proj);
        if (!l) return null;
        return { x: l.x1, y: l.y - 4, w: Math.max(1, Math.min(proj.width, l.x2) - l.x1), h: 8 };
    }

    schema(): SettingsSchema {
        return {
            fields: [
                ...LINE_FIELDS,
                { path: 'liq.extend', label: msg('drawing.liquidity.liqExtend', 'Extend right'), kind: 'select', options: EXTEND_OPTIONS, group: 'behavior' },
                { path: 'liq.markSweep', label: msg('drawing.liquidity.liqMarkSweep', 'Mark sweep'), kind: 'boolean', group: 'behavior' },
            ],
        };
    }

    override settingsProps(): Record<string, unknown> {
        return { ...this.liq };
    }

    protected override writeProps(): Record<string, unknown> {
        return this.origin ? { ...this.liq, origin: { ...this.origin } } : { ...this.liq };
    }

    protected override readProps(props: Record<string, unknown>): void {
        this.liq = parseLiquiditySettings(props);
        this.origin = parseLiquidityOrigin(props.origin);
    }

    override applyProps(props: Record<string, unknown>): void {
        this.liq = parseLiquiditySettings(props);
        if ('origin' in props) this.origin = parseLiquidityOrigin(props.origin);
    }
}
