// Price-action tools: a fair value gap, an order block and a liquidity level are each placed on
// one candle, found on the candles around it, and followed as price comes back — each runs right
// until the event the user picked (tested, half-filled, filled, broken, swept), then marks it.
import { describe, it, expect } from 'vitest';
import {
    buildToolbar,
    captureToolDefaults,
    captureToolTemplate,
    createDrawing,
    deserializeDrawing,
    resetDrawingSettings,
    type FairValueGap,
    type Liquidity,
    type OrderBlock,
    type Projector,
} from '../src/core/drawings';
import { DrawingInteraction } from '../src/renderers/native/drawings/DrawingInteraction';
import { blockState, gapAt, gapState, liquidityState, nearestBarIndex, nearestGap, type PriceActionBar } from '../src/core/drawings/priceAction';
import { createTranslator, type MessageLike } from '../src/plugin';

/** Toolbar and drawing text as an English chart shows it. */
const english = createTranslator({ locale: 'en' });
const en = (m: MessageLike | null | undefined): string | null | undefined => (m == null ? m : english.t(m));


const MIN1 = 60_000;
const MIN5 = 300_000;
const MIN15 = 900_000;
/** Candles from [open, high, low, close] rows at `stepMs` spacing. */
function candles(rows: ReadonlyArray<readonly [number, number, number, number]>, stepMs = MIN5, startMs = 0): PriceActionBar[] {
    return rows.map(([open, high, low, close], i) => ({ time: startMs + i * stepMs, open, high, low, close }));
}

// A bullish gap at bar 2: bar 1's high (102) stays below bar 3's low (104).
const GAP_UP = candles([
    [100, 101, 99, 100.5],
    [100.5, 102, 100, 101.8], // 1
    [101.8, 106, 100.8, 105.5], // 2 — the displacement candle
    [105.5, 107, 104, 106.5], // 3
    [106.5, 107.5, 104.5, 107], // 4
    [107, 107.2, 103.5, 104], // 5 — trades into the gap (top 104)
    [104, 106, 102.8, 103], // 6 — past halfway (103)
    [103, 104, 101.5, 101.8], // 7 — through the bottom (102): filled, and closes below it
    [101.8, 103, 101, 101.2], // 8
]);

/** x = (time − origin) / stepMs · 10 px, y = 300 − price · 2. */
const proj = (bars: readonly PriceActionBar[], stepMs = MIN5, originMs = 0): Projector => ({
    xOf: (t) => ((t - originMs) / stepMs) * 10,
    yOf: (price, paneId) => (paneId === 'price' ? 300 - price * 2 : null),
    pxToPoint: (x, y) => ({ time: originMs + (x / 10) * stepMs, price: (300 - y) / 2 }),
    paneIdAtY: () => 'price',
    barMs: stepMs,
    width: 400,
    height: 300,
    barsInRange: (from, to) => bars.filter((b) => b.time >= from && b.time <= to),
});

describe('finding the formation on the candles', () => {
    it('a bullish fair value gap is the space between the first candle’s high and the third candle’s low', () => {
        expect(gapAt(GAP_UP, 2)).toEqual({ bull: true, top: 104, bottom: 102 });
        expect(gapAt(GAP_UP, 1)).toBeNull();
    });

    it('a click a candle or two off still finds the nearest gap', () => {
        expect(nearestGap(GAP_UP, 4)?.index).toBe(2);
        expect(nearestGap(GAP_UP, 8)).toBeNull();
    });

    it('a click between candles lands on the nearest one', () => {
        expect(nearestBarIndex(GAP_UP, 2 * MIN5 + MIN5 * 0.4)).toBe(2);
        expect(nearestBarIndex(GAP_UP, 2 * MIN5 + MIN5 * 0.6)).toBe(3);
        expect(nearestBarIndex(GAP_UP, -1e9)).toBe(0);
        expect(nearestBarIndex(GAP_UP, 1e12)).toBe(GAP_UP.length - 1);
    });
});

describe('a fair value gap follows price back into it', () => {
    it('it records when price tested it, reached its halfway line, filled it, and closed through it', () => {
        const s = gapState(GAP_UP, 2)!;
        expect([s.tested, s.half, s.filled, s.inverted]).toEqual([5, 6, 7, 7]);
        expect(s.mid).toBe(103);
    });

    it('each extension stops the gap at its own event, or runs on', () => {
        const d = createDrawing('fairvaluegap', { paneId: 'price', anchors: [{ time: 2 * MIN5, price: 103 }] }) as FairValueGap;
        const right = (extend: string): number => {
            d.applySettings({ 'gap.extend': extend });
            return d.zone(proj(GAP_UP))!.x2;
        };
        expect([right('tested'), right('half'), right('filled')]).toEqual([55, 65, 75]); // bars 5, 6, 7
        expect(right('always')).toBe(400); // the chart's edge
    });

    it('on the chart it spans from the first candle to the fill, with its halfway line and a dot where it filled', () => {
        const d = createDrawing('fairvaluegap', { paneId: 'price', anchors: [{ time: 2 * MIN5, price: 103 }] }) as FairValueGap;
        const z = d.zone(proj(GAP_UP))!;
        expect(z.x1).toBe(5); // bar 1's left edge
        expect(z.x2).toBe(75); // bar 7's right edge
        expect([z.yTop, z.yBottom]).toEqual([300 - 104 * 2, 300 - 102 * 2]);
        expect(z.midY).toBe(300 - 103 * 2);
        expect(z.marker).toEqual({ x: 70, y: 300 - 102 * 2 });
        expect(z.faded).toBe(true);
        expect(d.hitTest(40, 300 - 103 * 2, proj(GAP_UP), 2)).toBe(true);
        expect(d.hitTest(90, 300 - 103 * 2, proj(GAP_UP), 2)).toBe(false);
    });

    it('set to flip, a filled gap that price closed through carries on the other way', () => {
        const d = createDrawing('fairvaluegap', { paneId: 'price', anchors: [{ time: 2 * MIN5, price: 103 }], props: { inverse: true } }) as FairValueGap;
        const z = d.zone(proj(GAP_UP))!;
        expect(z.flip).not.toBeNull();
        expect(z.flip!.x1).toBe(65);
        expect(z.flip!.fill).toBe(d.gap.downColor);
        expect(z.faded).toBe(false);
    });

    it('with no gap near the candle there is nothing to draw, but the guide at the candle still selects it', () => {
        const d = createDrawing('fairvaluegap', { paneId: 'price', anchors: [{ time: 8 * MIN5, price: 101 }] }) as FairValueGap;
        expect(d.zone(proj(GAP_UP))).toBeNull();
        expect(d.hitTest(80, 50, proj(GAP_UP), 2)).toBe(true);
        expect(d.hitTest(60, 50, proj(GAP_UP), 2)).toBe(false);
    });
});

// A down-close candle at bar 1 (a bullish block: body 98–100), then price leaves, returns and breaks.
const BLOCK = candles([
    [99, 100, 98.5, 99.5],
    [100, 100.5, 97.5, 98], // 1 — the block (body 98–100, range 97.5–100.5)
    [98, 103, 97.8, 102.5], // 2 — still touching the block
    [102.5, 105, 101, 104.5], // 3 — clear of it (low 101 > top 100)
    [104.5, 105, 99.5, 100.5], // 4 — back into it (low 99.5 ≤ 100)
    [100.5, 101, 98.8, 99], // 5 — past halfway (99)
    [99, 99.2, 96, 96.5], // 6 — closes below the bottom (98): broken
    [96.5, 97.5, 95, 97], // 7 — below the block
    [97, 98.5, 96.5, 98.2], // 8 — back up into it from below: the breaker is retested
]);

describe('an order block', () => {
    it('a down-close candle marks demand; its body is the zone unless the full range is chosen', () => {
        expect(blockState(BLOCK, 1, 'body')).toMatchObject({ bull: true, top: 100, bottom: 98 });
        expect(blockState(BLOCK, 1, 'wick')).toMatchObject({ top: 100.5, bottom: 97.5 });
    });

    it('tests count only after price has left the block; then it is tested, half-filled, broken and retested', () => {
        const s = blockState(BLOCK, 1, 'body')!;
        expect([s.tested, s.half, s.broken, s.retest]).toEqual([4, 5, 6, 8]);
    });

    it('a block closed through before price ever left it is broken all the same', () => {
        const failed = candles([
            [99, 100, 98.5, 99.5],
            [100, 100.5, 97.5, 98], // 1 — the block (body 98–100)
            [98, 99, 95, 95.5], // 2 — closes below 98 without ever trading above 100
        ]);
        expect(blockState(failed, 1, 'body')).toMatchObject({ tested: null, broken: 2 });
    });

    it('once broken it can carry on as a breaker, the other way, until price returns to it', () => {
        const d = createDrawing('orderblock', { paneId: 'price', anchors: [{ time: MIN5, price: 99 }] }) as OrderBlock;
        const z = d.zone(proj(BLOCK))!;
        expect(z.x2).toBe(65); // stopped at the break
        expect(z.flip).toMatchObject({ x1: 55, x2: 85 });
        expect(z.flip!.fill).toBe(d.block.downColor);
        d.applySettings({ 'block.breaker': false });
        expect(d.zone(proj(BLOCK))!.flip).toBeNull();
    });
});

// A swing high at bar 2 (high 105), swept by bar 5's wick, closed above by bar 7.
const SWEEP = candles([
    [100, 101, 99, 100.5],
    [100.5, 103, 100, 102.5],
    [102.5, 105, 102, 103], // 2 — the high
    [103, 103.5, 100, 100.5],
    [100.5, 102, 99.5, 101.5],
    [101.5, 105.6, 101, 104], // 5 — wicks above 105 and closes back below: a sweep
    [104, 104.8, 102, 103],
    [103, 106, 102.5, 105.5], // 7 — closes above: broken
]);

describe('a liquidity level', () => {
    it('it rests above the high, is swept by a wick through it that closes back below, and broken by a close beyond', () => {
        const s = liquidityState(SWEEP, 2, 'high')!;
        expect([s.price, s.swept, s.broken]).toEqual([105, 5, 7]);
    });

    it('a candle that closes beyond the level breaks it without sweeping it, and "until swept" stops there too', () => {
        const breakout = candles([
            [100, 101, 99, 100.5],
            [100.5, 105, 100, 104], // 1 — the high
            [104, 108, 103.5, 107.5], // 2 — straight through, closing above
        ]);
        expect(liquidityState(breakout, 1, 'high')).toMatchObject({ swept: null, broken: 2 });
        const d = createDrawing('liquidity', { paneId: 'price', anchors: [{ time: MIN5, price: 104.5 }] }) as Liquidity;
        const l = d.line(proj(breakout))!;
        expect(l.x2).toBe(25); // bar 2's right edge
        expect(l.sweep).toBeNull();
    });

    it('a click nearer the candle’s high sets buy-side liquidity, nearer its low sell-side', () => {
        const hi = createDrawing('liquidity', { paneId: 'price', anchors: [{ time: 2 * MIN5, price: 104.5 }] }) as Liquidity;
        const lo = createDrawing('liquidity', { paneId: 'price', anchors: [{ time: 2 * MIN5, price: 102.2 }] }) as Liquidity;
        expect(hi.state(proj(SWEEP))).toMatchObject({ high: true, price: 105 });
        expect(lo.state(proj(SWEEP))).toMatchObject({ high: false, price: 102 });
    });

    it('the line runs to the sweep, which is marked just past the sweeping wick', () => {
        const d = createDrawing('liquidity', { paneId: 'price', anchors: [{ time: 2 * MIN5, price: 104.5 }] }) as Liquidity;
        const l = d.line(proj(SWEEP))!;
        expect([l.x1, l.x2, l.y]).toEqual([20, 55, 300 - 105 * 2]);
        expect(l.sweep).toEqual({ x: 50, y: 300 - 105.6 * 2 - 9 });
        expect(d.hitTest(40, l.y, proj(SWEEP), 3)).toBe(true);
    });
});

describe('the price action tools in the toolbar and their settings', () => {
    it('they sit in their own Price Action section of the Fibonacci flyout, just above Gann', () => {
        const fib = buildToolbar(true).definition.groups.find((g) => g.id === 'fibonacci-gann')!;
        const labels = fib.sections!.map((s) => en(s.label));
        expect(labels.indexOf('Price Action')).toBe(labels.indexOf('Gann') - 1);
        expect(fib.sections!.find((s) => en(s.label) === 'Price Action')!.tools.map((t) => en(t.label))).toEqual(['Fair Value Gap', 'Order Block', 'Liquidity']);
    });

    it('their settings survive a save and a restore', () => {
        const d = createDrawing('fairvaluegap', { paneId: 'price', anchors: [{ time: 0, price: 1 }] }) as FairValueGap;
        d.applySettings({ 'gap.extend': 'half', 'gap.border': true, 'gap.upColor': '#00ff0040' });
        const back = createDrawing('fairvaluegap', { ...d.serialize(), paneId: 'price' }) as FairValueGap;
        expect(back.gap).toMatchObject({ extend: 'half', border: true, upColor: '#00ff0040' });
    });

    it('a saved document with unknown values falls back to the defaults', () => {
        const d = createDrawing('orderblock', { paneId: 'price', anchors: [{ time: 0, price: 1 }], props: { extend: 'nope', range: 7, border: 'yes' } }) as OrderBlock;
        expect(d.block).toMatchObject({ extend: 'broken', range: 'body', border: true });
    });

    it('options that matter only in some modes say which', () => {
        const d = createDrawing('fairvaluegap', { paneId: 'price', anchors: [{ time: 0, price: 1 }] })!;
        expect(d.schema().fields.find((f) => f.path === 'gap.inverse')?.when).toEqual({ path: 'gap.extend', in: ['filled'] });
    });
});

describe('cross-timeframe persistence for price action tools', () => {
    it('an order block placed on 5m keeps its 5m zone on 1m, even when 1m sub-bars are dojis or smaller', () => {
        const p5 = proj(BLOCK, MIN5);
        const ob = createDrawing('orderblock', { paneId: 'price', anchors: [{ time: MIN5, price: 99 }] }) as OrderBlock;
        ob.onPlaced(p5);
        const z5 = ob.zone(p5)!;
        expect([z5.yTop, z5.yBottom]).toEqual([300 - 100 * 2, 300 - 98 * 2]);

        // 1m bars covering [MIN5 .. 3*MIN5]: the opening 1m candle is a doji (99.5 -> 99.5) and
        // a 1m sub-bar inside the 5m block dips below 98 before closing back up — neither shrinks
        // nor breaks the 5m order block.
        const bars1m = candles(
            [
                [99.5, 99.6, 99.4, 99.5], // 5m+0m: doji (0-height body if re-evaluated on 1m!)
                [99.5, 99.5, 97.6, 97.8], // 5m+1m: inside the 5m candle, closes below 98
                [97.8, 99.0, 97.5, 98.5], // 5m+2m: still inside the 5m candle
                [98.5, 99.5, 98.2, 99.0], // 5m+3m
                [99.0, 100.0, 98.8, 98.0], // 5m+4m
                [98.0, 103.0, 98.1, 102.5], // 10m+0m: after the 5m OB candle, holds above 98
                [102.5, 104.0, 101.0, 103.5], // 10m+1m: leaves the block
            ],
            MIN1,
            MIN5,
        );
        const p1 = proj(bars1m, MIN1, MIN5);
        const z1 = ob.zone(p1)!;
        expect([z1.yTop, z1.yBottom]).toEqual([z5.yTop, z5.yBottom]);
        expect(z1.x1).toBe(-5); // left edge of the 5m+0m 1m bar
        expect(z1.x2).toBe(400); // unbroken after 5m close

        // Toggling Zone: Body ↔ Full range on the 1m chart still uses the 5m candle's wick range (97.5–100.5).
        ob.applySettings({ 'block.range': 'wick' });
        const z1Wick = ob.zone(p1)!;
        expect([z1Wick.yTop, z1Wick.yBottom]).toEqual([300 - 100.5 * 2, 300 - 97.5 * 2]);
    });

    it('an order block placed on 5m stays at its 5m levels on 15m and when history starts later on 1m', () => {
        const p5 = proj(BLOCK, MIN5);
        const ob = createDrawing('orderblock', { paneId: 'price', anchors: [{ time: MIN5, price: 99 }] }) as OrderBlock;
        ob.onPlaced(p5);

        // 15m bars where the 0m..15m candle is bullish with a small body (99–99.2): OB still shows 98–100.
        const bars15m = candles(
            [
                [99, 105, 97.5, 99.2], // 0m
                [99.2, 106, 99.0, 105.0], // 15m
            ],
            MIN15,
            0,
        );
        const z15 = ob.zone(proj(bars15m, MIN15, 0))!;
        expect([z15.yTop, z15.yBottom]).toEqual([300 - 100 * 2, 300 - 98 * 2]);

        // 1m chart whose loaded history starts AFTER the 5m OB candle (e.g. 1m budget shorter than 5m):
        // OB still renders across the chart at 98–100 rather than clamping onto bars[0].
        const later1m = candles(
            [
                [102, 103, 101, 102.5], // 10m
                [102.5, 104, 102, 103.5], // 11m
            ],
            MIN1,
            2 * MIN5,
        );
        const zLater = ob.zone(proj(later1m, MIN1, 2 * MIN5))!;
        expect([zLater.yTop, zLater.yBottom]).toEqual([300 - 100 * 2, 300 - 98 * 2]);
        expect(zLater.x1).toBeLessThan(0);
        expect(zLater.x2).toBe(400);
    });

    it('a fair value gap placed on 5m survives switching to 1m or 15m without disappearing', () => {
        const p5 = proj(GAP_UP, MIN5);
        const fvg = createDrawing('fairvaluegap', { paneId: 'price', anchors: [{ time: 2 * MIN5, price: 103 }] }) as FairValueGap;
        fvg.onPlaced(p5);
        const z5 = fvg.zone(p5)!;

        // 15m bars with NO 3-candle gap at all: the 5m gap [102, 104] remains visible.
        const noGap15m = candles(
            [
                [100, 107, 99, 106], // 0m (contains 5m bars 0..2)
                [106, 107.5, 103.5, 105], // 15m (contains 5m bars 3..5)
            ],
            MIN15,
            0,
        );
        const z15 = fvg.zone(proj(noGap15m, MIN15, 0))!;
        expect([z15.yTop, z15.yBottom]).toEqual([z5.yTop, z5.yBottom]);
        expect(z15.x2).toBe(400);

        // 1m bars inside candle 3 (15m..19m) do not fill the 5m gap before candle 3 closes; a 1m bar at 20m fills it.
        const bars1m = candles(
            [
                [105.5, 107, 101.5, 106.5], // 15m (inside 3rd 5m candle)
                [106.5, 107, 104.5, 106.5], // 16m
                [106.5, 107, 104.5, 106.5], // 17m
                [106.5, 107, 104.5, 106.5], // 18m
                [106.5, 107, 104.5, 106.5], // 19m
                [106.5, 107, 101.8, 102.2], // 20m (after 3rd 5m candle closes -> fills 102)
            ],
            MIN1,
            3 * MIN5,
        );
        const z1 = fvg.zone(proj(bars1m, MIN1, 3 * MIN5))!;
        expect([z1.yTop, z1.yBottom]).toEqual([z5.yTop, z5.yBottom]);
        expect(z1.x2).toBe(55); // 20m bar's right edge, not 15m bar's
    });

    it('a liquidity level placed on 5m keeps its exact 5m extreme across 1m and 15m', () => {
        const p5 = proj(SWEEP, MIN5);
        const liq = createDrawing('liquidity', { paneId: 'price', anchors: [{ time: 2 * MIN5, price: 104.5 }] }) as Liquidity;
        liq.onPlaced(p5);
        const l5 = liq.line(p5)!;
        expect(l5.y).toBe(300 - 105 * 2);

        // 1m sub-bars of the 2*MIN5 candle: opening bar only reaches 103.5, later sub-bar reaches 105.
        const bars1m = candles(
            [
                [102.5, 103.5, 102, 103], // 10m
                [103, 105, 102.8, 104], // 11m
                [104, 104.5, 103, 103.2], // 12m
                [103.2, 104, 102.5, 103], // 13m
                [103, 103.5, 102.5, 103], // 14m
                [103, 105.4, 102.8, 104.5], // 15m: first bar after 5m candle closes -> sweeps 105
            ],
            MIN1,
            2 * MIN5,
        );
        const l1 = liq.line(proj(bars1m, MIN1, 2 * MIN5))!;
        expect(l1.y).toBe(300 - 105 * 2);
        expect(l1.sweep).toEqual({ x: 50, y: 300 - 105.4 * 2 - 9 });
    });

    it('round-trips the snapshot through JSON and resetDrawingSettings without leaking into tool defaults or templates', () => {
        const p5 = proj(BLOCK, MIN5);
        const ob = createDrawing('orderblock', { paneId: 'price', anchors: [{ time: MIN5, price: 99 }] }) as OrderBlock;
        ob.onPlaced(p5);
        ob.applySettings({ 'block.border': false });

        // Tool defaults & saved templates omit the per-instance candle snapshot.
        expect(captureToolDefaults(ob).props).not.toHaveProperty('origin');
        expect(captureToolTemplate(ob).props).not.toHaveProperty('origin');

        // JSON restore keeps the snapshot on a 1m chart.
        const restored = deserializeDrawing(JSON.parse(JSON.stringify(ob.serialize()))) as OrderBlock;
        const bars1m = candles([[99.5, 99.6, 99.4, 99.5]], MIN1, MIN5);
        const p1 = proj(bars1m, MIN1, MIN5);
        expect([restored.zone(p1)!.yTop, restored.zone(p1)!.yBottom]).toEqual([300 - 100 * 2, 300 - 98 * 2]);

        // Resetting settings restores factory settings while preserving the snapshotted candle bounds.
        resetDrawingSettings(restored);
        expect(restored.block.border).toBe(true);
        expect([restored.zone(p1)!.yTop, restored.zone(p1)!.yBottom]).toEqual([300 - 100 * 2, 300 - 98 * 2]);
    });

    it('dragging an order block to a new candle via DrawingInteraction re-snapshots the target candle', () => {
        const twoBlocks = candles([
            [99, 100, 98.5, 99.5],
            [100, 100.5, 97.5, 98], // bar 1: body 98–100
            [102, 106, 101.5, 103], // bar 2: body 102–103
            [103, 108, 102.5, 107],
        ]);
        const p5 = proj(twoBlocks, MIN5);
        const ob = createDrawing('orderblock', { id: 'ob-1', paneId: 'price', anchors: [{ time: MIN5, price: 99 }] }) as OrderBlock;
        ob.onPlaced(p5);
        expect([ob.zone(p5)!.yTop, ob.zone(p5)!.yBottom]).toEqual([300 - 100 * 2, 300 - 98 * 2]);

        const intents: Array<{ kind: string; doc?: { props?: Record<string, unknown> } }> = [];
        const it = new DrawingInteraction({
            projector: () => p5,
            activeTool: () => null,
            drawings: () => [ob],
            hoveredId: () => 'ob-1',
            selectedIds: () => new Set(['ob-1']),
            emit: (i) => intents.push(i as { kind: string; doc?: { props?: Record<string, unknown> } }),
            changed: () => {},
            openSettings: () => {},
            snap: (pt) => pt,
            toolDefaults: () => undefined,
        });

        // Drag handle at bar 1 (x = 10, y = 300 - 99*2 = 102) over to bar 2 (x = 20, y = 102).
        it.down(10, 102);
        it.move(20, 102);
        it.up(20, 102);
        expect([ob.zone(p5)!.yTop, ob.zone(p5)!.yBottom]).toEqual([300 - 103 * 2, 300 - 102 * 2]);
        const edit = intents.find((i) => i.kind === 'edit');
        expect(edit?.doc?.props).toHaveProperty('origin');
    });
});
