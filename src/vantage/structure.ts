import type { OHLCV } from '../core/model/ohlcv';
import type {
    VantageDealingRange,
    VantageLiquidityPool,
    VantagePriceZone,
    VantageStructure,
    VantageStructureEvent,
    VantageSwing,
} from './types';

/** Tuning for the structure scan. Defaults are the values the VANTAGE analyst uses. */
export interface VantageStructureOptions {
    /** Bars either side of a pivot that must stay inside it. */
    swingStrength?: number;
    /** Two swings within this fraction of price form an equal high or low. */
    equalTolerance?: number;
    /** How far back an order block is searched for, in bars. */
    zoneLookback?: number;
    maxEvents?: number;
    maxZones?: number;
}

const DEFAULTS: Required<VantageStructureOptions> = {
    swingStrength: 2,
    equalTolerance: 0.001,
    zoneLookback: 30,
    maxEvents: 12,
    maxZones: 6,
};

/**
 * Confirmed pivots: a swing high is higher than `strength` bars on each side. The right-hand
 * side is why a pivot only exists `strength` bars after its own index — the structure scan
 * below waits for that before it may break the level, so nothing here reads the future.
 */
export function detectVantageSwings(bars: readonly OHLCV[], strength = DEFAULTS.swingStrength): VantageSwing[] {
    const swings: VantageSwing[] = [];
    for (let index = strength; index < bars.length - strength; index += 1) {
        const bar = bars[index]!;
        let isHigh = true;
        let isLow = true;
        for (let probe = index - strength; probe <= index + strength; probe += 1) {
            if (probe === index) continue;
            const other = bars[probe]!;
            if (other.high >= bar.high) isHigh = false;
            if (other.low <= bar.low) isLow = false;
            if (!isHigh && !isLow) break;
        }
        if (isHigh) swings.push({ index, time: bar.time, price: bar.high, kind: 'high' });
        if (isLow) swings.push({ index, time: bar.time, price: bar.low, kind: 'low' });
    }
    return swings;
}

/** Breaks of confirmed swings, classified against the trend established by earlier breaks. */
export function detectVantageStructureEvents(
    bars: readonly OHLCV[],
    swings: readonly VantageSwing[],
    strength = DEFAULTS.swingStrength,
): VantageStructureEvent[] {
    const events: VantageStructureEvent[] = [];
    let trend: 'bullish' | 'bearish' | null = null;
    let lastHigh: VantageSwing | null = null;
    let lastLow: VantageSwing | null = null;
    let brokenHigh = -1;
    let brokenLow = -1;
    let pointer = 0;

    for (let index = 0; index < bars.length; index += 1) {
        while (pointer < swings.length && swings[pointer]!.index + strength < index) {
            const swing = swings[pointer]!;
            if (swing.kind === 'high') {
                if (swing.index > brokenHigh) lastHigh = swing;
            } else if (swing.index > brokenLow) {
                lastLow = swing;
            }
            pointer += 1;
        }

        const bar = bars[index]!;
        if (lastHigh !== null && bar.close > lastHigh.price) {
            events.push({
                kind: trend === 'bearish' ? 'choch' : 'bos',
                direction: 'bullish',
                level: lastHigh.price,
                index,
                time: bar.time,
                price: bar.close,
            });
            trend = 'bullish';
            brokenHigh = lastHigh.index;
            lastHigh = null;
        } else if (lastLow !== null && bar.close < lastLow.price) {
            events.push({
                kind: trend === 'bullish' ? 'choch' : 'bos',
                direction: 'bearish',
                level: lastLow.price,
                index,
                time: bar.time,
                price: bar.close,
            });
            trend = 'bearish';
            brokenLow = lastLow.index;
            lastLow = null;
        }
    }
    return events;
}

function zoneState(
    bars: readonly OHLCV[],
    zone: { from: number; to: number; index: number; direction: 'bullish' | 'bearish' },
    startIndex = zone.index + 1,
): {
    retests: number;
    mitigated: boolean;
} {
    let retests = 0;
    let mitigated = false;
    for (let index = startIndex; index < bars.length; index += 1) {
        const bar = bars[index]!;
        if (bar.low <= zone.to && bar.high >= zone.from) retests += 1;
        // A close beyond the far side of the zone means price left it behind.
        if (zone.direction === 'bullish' ? bar.close < zone.from : bar.close > zone.to) mitigated = true;
    }
    return { retests, mitigated };
}

/**
 * The last opposing candle before the displacement leg — where the orders that produced the
 * break are assumed to sit. Zones are the candle body, which is the tighter, more testable
 * reading of the same bar.
 */
export function detectVantageOrderBlocks(
    bars: readonly OHLCV[],
    events: readonly VantageStructureEvent[],
    options: VantageStructureOptions = {},
): VantagePriceZone[] {
    const { zoneLookback, maxZones } = { ...DEFAULTS, ...options };
    const zones: VantagePriceZone[] = [];

    for (const event of events) {
        const from = Math.max(0, event.index - zoneLookback);
        for (let index = event.index - 1; index >= from; index -= 1) {
            const bar = bars[index]!;
            const opposing = event.direction === 'bullish' ? bar.close < bar.open : bar.close > bar.open;
            if (!opposing) continue;
            const zone = {
                direction: event.direction,
                from: Math.min(bar.open, bar.close),
                to: Math.max(bar.open, bar.close),
                index,
                time: bar.time,
            };
            if (zone.to - zone.from <= 0) continue;
            zones.push({ ...zone, ...zoneState(bars, zone) });
            break;
        }
    }

    return zones.slice(-maxZones);
}

/** Three-bar imbalances: a gap between the wicks either side of the middle bar. */
export function detectVantageFairValueGaps(bars: readonly OHLCV[], maxZones = DEFAULTS.maxZones): VantagePriceZone[] {
    const gaps: VantagePriceZone[] = [];
    for (let index = 1; index < bars.length - 1; index += 1) {
        const before = bars[index - 1]!;
        const middle = bars[index]!;
        const after = bars[index + 1]!;
        // The bar that forms the gap is itself the first touch, so retests start after it.
        if (before.high < after.low) {
            const zone = { direction: 'bullish' as const, from: before.high, to: after.low, index, time: middle.time };
            gaps.push({ ...zone, ...zoneState(bars, zone, index + 2) });
        } else if (before.low > after.high) {
            const zone = { direction: 'bearish' as const, from: after.high, to: before.low, index, time: middle.time };
            gaps.push({ ...zone, ...zoneState(bars, zone, index + 2) });
        }
    }
    return gaps.slice(-maxZones);
}

/** Equal highs and lows, plus wicks that took a level out and closed back inside it. */
export function detectVantageLiquidity(
    bars: readonly OHLCV[],
    swings: readonly VantageSwing[],
    tolerance = DEFAULTS.equalTolerance,
): VantageLiquidityPool[] {
    const pools: VantageLiquidityPool[] = [];

    for (const kind of ['high', 'low'] as const) {
        const same = swings.filter((swing) => swing.kind === kind);
        for (let index = 1; index < same.length; index += 1) {
            const previous = same[index - 1]!;
            const current = same[index]!;
            const spread = Math.abs(current.price - previous.price);
            if (previous.price === 0 || spread / previous.price > tolerance) continue;
            const price = kind === 'high' ? Math.max(previous.price, current.price) : Math.min(previous.price, current.price);
            pools.push({
                kind: kind === 'high' ? 'equal-high' : 'equal-low',
                price,
                index: current.index,
                time: current.time,
                touches: 2,
            });
        }
    }

    const recent = bars.slice(-Math.min(bars.length, 120));
    const offset = bars.length - recent.length;
    for (const swing of swings) {
        if (swing.index < offset) continue;
        for (let index = swing.index + 1; index < bars.length; index += 1) {
            const bar = bars[index]!;
            const swept = swing.kind === 'high'
                ? bar.high > swing.price && bar.close < swing.price
                : bar.low < swing.price && bar.close > swing.price;
            if (!swept) continue;
            pools.push({
                kind: swing.kind === 'high' ? 'buy-side-sweep' : 'sell-side-sweep',
                price: swing.price,
                index,
                time: bar.time,
                touches: 1,
            });
            break;
        }
    }

    return pools.sort((a, b) => a.index - b.index).slice(-8);
}

/** The dealing range the current price sits in, and which half of it that is. */
export function detectVantageDealingRange(
    bars: readonly OHLCV[],
    swings: readonly VantageSwing[],
): VantageDealingRange | null {
    if (bars.length === 0) return null;
    const lookback = Math.min(bars.length, 120);
    const offset = bars.length - lookback;
    const scope = swings.filter((swing) => swing.index >= offset);
    const last = bars[bars.length - 1]!;

    let high: number;
    let low: number;
    let highIndex: number;
    let lowIndex: number;
    if (scope.length >= 2) {
        const highest = scope.reduce((best, swing) => (swing.price > best.price ? swing : best));
        const lowest = scope.reduce((best, swing) => (swing.price < best.price ? swing : best));
        high = highest.price;
        low = lowest.price;
        highIndex = highest.index;
        lowIndex = lowest.index;
    } else {
        const window = bars.slice(-lookback);
        high = Math.max(...window.map((bar) => bar.high));
        low = Math.min(...window.map((bar) => bar.low));
        highIndex = bars.findIndex((bar) => bar.high === high);
        lowIndex = bars.findIndex((bar) => bar.low === low);
    }
    if (!(high > low)) return null;

    const equilibrium = (high + low) / 2;
    const band = (high - low) * 0.05;
    const position = last.close > equilibrium + band
        ? 'premium'
        : last.close < equilibrium - band
            ? 'discount'
            : 'equilibrium';

    return { high, low, equilibrium, position, highIndex, lowIndex };
}

function detectDisplacement(
    bars: readonly OHLCV[],
    events: readonly VantageStructureEvent[],
): VantageStructure['displacement'] {
    const event = events[events.length - 1];
    if (!event) return null;
    const window = bars.slice(Math.max(0, event.index - 20), event.index);
    if (window.length === 0) return null;
    const averageBody = window.reduce((sum, bar) => sum + Math.abs(bar.close - bar.open), 0) / window.length;
    if (averageBody <= 0) return null;
    const leg = bars.slice(Math.max(0, event.index - 2), event.index + 1);
    const largest = Math.max(...leg.map((bar) => Math.abs(bar.close - bar.open)));
    return { direction: event.direction, ratio: largest / averageBody, index: event.index };
}

/** Full structure read of one bar series: swings, breaks, zones, liquidity and the range. */
export function analyzeVantageStructure(
    bars: readonly OHLCV[],
    options: VantageStructureOptions = {},
): VantageStructure {
    const settings = { ...DEFAULTS, ...options };
    const swings = detectVantageSwings(bars, settings.swingStrength);
    const events = detectVantageStructureEvents(bars, swings, settings.swingStrength).slice(-settings.maxEvents);
    const orderBlocks = detectVantageOrderBlocks(bars, events, settings);
    const fairValueGaps = detectVantageFairValueGaps(bars, settings.maxZones);
    const liquidity = detectVantageLiquidity(bars, swings, settings.equalTolerance);
    const range = detectVantageDealingRange(bars, swings);
    const displacement = detectDisplacement(bars, events);
    const lastEvent = events[events.length - 1];

    return {
        trend: lastEvent?.direction ?? 'range',
        swings,
        events,
        orderBlocks,
        fairValueGaps,
        liquidity,
        range,
        displacement,
    };
}
