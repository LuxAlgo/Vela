import { describe, it, expect } from 'vitest';
import { computePositionTrade, createDrawing, deserializeDrawing, PositionTool, type PositionTradeBar, type Projector } from '../src/core/drawings';

const HR = 3600000;

/** One bar per hour: [open, high, low, close] at hour `i`. */
function bars(rows: Array<[number, number, number, number]>, start = 0): PositionTradeBar[] {
    return rows.map(([open, high, low, close], i) => ({ time: (start + i) * HR, open, high, low, close }));
}

/** Linear projector over a fixed bar series; `barsInRange` serves the bars by open time. */
function projector(series: PositionTradeBar[], barsKey = 'k1'): Projector {
    return {
        xOf: (t) => t / HR,
        yOf: (price, paneId) => (paneId === 'price' ? 100 - price : null),
        pxToPoint: (x, y) => ({ time: x * HR, price: 100 - y }),
        paneIdAtY: () => 'price',
        barsInRange: (from, to) => series.filter((b) => b.time >= from && b.time <= to),
        barsKey,
        barMs: HR,
        width: 200,
        height: 100,
    };
}

/** A long: entry 50, stop 45, target 60, spanning hours 0 → 10. */
function longBox(): PositionTool {
    return createDrawing('position', {
        paneId: 'price',
        anchors: [
            { time: 0, price: 50 },
            { time: 10 * HR, price: 45 },
            { time: 10 * HR, price: 60 },
        ],
    })! as PositionTool;
}

describe('position tool / trade progress', () => {
    it('stays a plan while price never reaches the entry', () => {
        const t = computePositionTrade(bars([[55, 56, 52, 54], [54, 57, 51, 56]]), 50, 45, 60);
        expect(t).toEqual({ status: 'pending' });
    });

    it('opens when a candle reaches the entry and follows the latest close', () => {
        const t = computePositionTrade(bars([[55, 56, 52, 53], [53, 54, 49, 51], [51, 55, 50, 54]]), 50, 45, 60);
        expect(t).toEqual({ status: 'open', fillTime: 1 * HR, lastTime: 2 * HR, lastPrice: 54 });
    });

    it('opens when price gaps across the entry between two candles', () => {
        const t = computePositionTrade(bars([[53, 54, 51, 52], [48, 49, 47, 48]]), 50, 45, 60);
        expect(t).toMatchObject({ status: 'open', fillTime: 1 * HR, lastPrice: 48 });
    });

    it('a long closes as a win on the first candle that reaches the target', () => {
        const t = computePositionTrade(bars([[51, 52, 49, 51], [51, 58, 50, 57], [57, 61, 56, 59], [59, 70, 40, 41]]), 50, 45, 60);
        expect(t).toEqual({ status: 'closed', fillTime: 0, exitTime: 2 * HR, exitPrice: 60, outcome: 'target' });
    });

    it('a long closes as a loss on the first candle that reaches the stop', () => {
        const t = computePositionTrade(bars([[51, 52, 49, 50], [50, 51, 44, 46]]), 50, 45, 60);
        expect(t).toEqual({ status: 'closed', fillTime: 0, exitTime: 1 * HR, exitPrice: 45, outcome: 'stop' });
    });

    it('a candle that reaches both the target and the stop counts as stopped', () => {
        const t = computePositionTrade(bars([[51, 52, 49, 50], [50, 62, 44, 55]]), 50, 45, 60);
        expect(t).toMatchObject({ status: 'closed', outcome: 'stop', exitTime: 1 * HR });
    });

    it('the fill candle only counts as a win when it closes at or past the target', () => {
        const spansOnly = computePositionTrade(bars([[59, 61, 49, 55]]), 50, 45, 60);
        expect(spansOnly).toMatchObject({ status: 'open', lastPrice: 55 });
        const closesPast = computePositionTrade(bars([[50, 61, 49, 60.5]]), 50, 45, 60);
        expect(closesPast).toMatchObject({ status: 'closed', outcome: 'target', exitTime: 0 });
    });

    it('the fill candle counts as stopped when it reaches the stop', () => {
        const t = computePositionTrade(bars([[52, 53, 44, 51]]), 50, 45, 60);
        expect(t).toMatchObject({ status: 'closed', outcome: 'stop', exitTime: 0 });
    });

    it('a short wins when price falls to the target and loses when it rises to the stop', () => {
        const win = computePositionTrade(bars([[49, 51, 48, 49], [49, 50, 39, 41]]), 50, 55, 40);
        expect(win).toMatchObject({ status: 'closed', outcome: 'target', exitPrice: 40 });
        const loss = computePositionTrade(bars([[49, 51, 48, 49], [49, 56, 48, 54]]), 50, 55, 40);
        expect(loss).toMatchObject({ status: 'closed', outcome: 'stop', exitPrice: 55 });
    });

    it('only candles inside the box count', () => {
        const d = longBox();
        // fills inside the box, then the target is hit two hours after the box ends
        const series = bars([[51, 52, 49, 51], ...Array.from({ length: 10 }, (): [number, number, number, number] => [51, 55, 48, 52]), [52, 61, 51, 60]]);
        expect(d.trade(projector(series))).toMatchObject({ status: 'open', lastTime: 10 * HR });
        // a candle before the box that touched the entry doesn't fill it
        const before = bars([[49, 51, 48, 50], [55, 56, 54, 55]], -1);
        expect(d.trade(projector(before, 'k2'))).toEqual({ status: 'pending' });
    });

    it('follows new candles as they arrive', () => {
        const d = longBox();
        const series = bars([[51, 52, 49, 51]]);
        expect(d.trade(projector(series, 'a'))).toMatchObject({ status: 'open', lastPrice: 51 });
        series.push({ time: 1 * HR, open: 51, high: 61, low: 50, close: 60 });
        expect(d.trade(projector(series, 'b'))).toMatchObject({ status: 'closed', outcome: 'target' });
    });

    it('turning trade progress off keeps the box a static plan', () => {
        const d = longBox();
        d.showProgress = false;
        expect(d.trade(projector(bars([[51, 52, 49, 51]])))).toEqual({ status: 'pending' });
    });

    it('the header adds the trade state: open profit or loss, target hit, stopped', () => {
        const d = longBox();
        expect(d.headerLabel(undefined, { status: 'pending' })).toBe('LONG  ·  R:R 2.00');
        expect(d.headerLabel(undefined, { status: 'open', fillTime: 0, lastTime: HR, lastPrice: 52 })).toBe('LONG  ·  R:R 2.00  ·  Open +4.00%');
        expect(d.headerLabel(undefined, { status: 'open', fillTime: 0, lastTime: HR, lastPrice: 48 })).toBe('LONG  ·  R:R 2.00  ·  Open −4.00%');
        expect(d.headerLabel(undefined, { status: 'closed', fillTime: 0, exitTime: HR, exitPrice: 60, outcome: 'target' })).toBe('LONG  ·  R:R 2.00  ·  Target hit +20.00%');
        expect(d.headerLabel(undefined, { status: 'closed', fillTime: 0, exitTime: HR, exitPrice: 45, outcome: 'stop' })).toBe('LONG  ·  R:R 2.00  ·  Stopped −10.00%');
    });

    it('trade progress is on by default and the switch survives save and reload', () => {
        const d = longBox();
        expect(d.showProgress).toBe(true);
        d.showProgress = false;
        const restored = deserializeDrawing(d.serialize()) as PositionTool;
        expect(restored.showProgress).toBe(false);
    });

    it('variable-length bars (e.g. monthly) do not pull in a shorter bar before the entry', () => {
        const jan = Date.UTC(2026, 0, 1);
        const feb = Date.UTC(2026, 1, 1);
        const mar = Date.UTC(2026, 2, 1);
        const apr = Date.UTC(2026, 3, 1);
        const may = Date.UTC(2026, 4, 1);
        const series: PositionTradeBar[] = [
            { time: jan, open: 55, high: 56, low: 54, close: 55 },
            { time: feb, open: 55, high: 55, low: 44, close: 46 }, // hits entry + stop BEFORE the box
            { time: mar, open: 55, high: 58, low: 54, close: 56 },
            { time: apr, open: 56, high: 59, low: 55, close: 57 },
            { time: may, open: 57, high: 59, low: 55, close: 58 },
        ];
        const proj: Projector = {
            ...projector(series, 'monthly'),
            barMs: 31 * 86_400_000, // median month length (31d), longer than February (28d)
        };
        const d = createDrawing('position', {
            paneId: 'price',
            anchors: [
                { time: mar, price: 50 },
                { time: may, price: 45 },
                { time: may, price: 60 },
            ],
        })! as PositionTool;
        expect(d.trade(proj)).toEqual({ status: 'pending' });
        // An entry placed partway through March still includes March's candle (and not February's).
        const midMar = createDrawing('position', {
            paneId: 'price',
            anchors: [
                { time: mar + 2 * 86_400_000, price: 55 },
                { time: may, price: 45 },
                { time: may, price: 60 },
            ],
        })! as PositionTool;
        expect(midMar.trade(proj)).toEqual({ status: 'open', fillTime: mar, lastTime: may, lastPrice: 58 });
    });

    it('ignores degenerate setups where stop and target sit on the same side of entry', () => {
        expect(computePositionTrade(bars([[50, 52, 49, 51]]), 50, 55, 60)).toEqual({ status: 'pending' });
        expect(computePositionTrade(bars([[50, 52, 49, 51]]), 50, 45, 40)).toEqual({ status: 'pending' });
    });

    it('rounds tiny losses to +0.00% instead of showing −0.00%', () => {
        const d = longBox();
        expect(d.headerLabel(undefined, { status: 'open', fillTime: 0, lastTime: HR, lastPrice: 49.999 })).toBe('LONG  ·  R:R 2.00  ·  Open +0.00%');
    });
});
