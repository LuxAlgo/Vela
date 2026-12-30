import type {
    VantageSetupTarget,
    VantageStructure,
    VantageTradeSetup,
} from './types';
import { calculateVantagePositionSize } from './risk';

export interface VantageSetupOptions {
    /** Latest traded price the setup is planned from. */
    price: number;
    /** ATR of the captured series, used for the stop buffer. */
    atr?: number | null;
    /** Higher-timeframe bias; `neutral` falls back to the structure's own trend. */
    bias?: 'bullish' | 'bearish' | 'neutral';
    accountBalance?: number;
    riskPercent?: number;
}

function round(value: number): number {
    return Number(value.toPrecision(10));
}

function uniqueAbove(values: readonly number[], reference: number): number[] {
    return [...new Set(values.filter((value) => Number.isFinite(value) && value > reference).map(round))]
        .sort((a, b) => a - b);
}

/**
 * Turns a structure read into one concrete plan: where to enter, where the idea is wrong, and
 * which levels already in the data are worth targeting. It refuses to invent a direction when
 * the structure has none, and it never proposes a plan whose stop is on the wrong side.
 */
export function buildVantageSetup(structure: VantageStructure, options: VantageSetupOptions): VantageTradeSetup {
    const { price, atr } = options;
    const bias = options.bias ?? 'neutral';
    const direction = bias === 'bullish' || bias === 'bearish'
        ? bias
        : structure.trend === 'range'
            ? null
            : structure.trend;

    const noTrade: string[] = [];
    if (direction === null) noTrade.push('Structure is ranging with no break in either direction.');
    if (structure.events.length === 0) noTrade.push('No break of structure has formed in the captured bars.');
    if (!(price > 0)) noTrade.push('No usable last price is available.');

    const empty: VantageTradeSetup = {
        valid: false,
        direction: 'none',
        entry: null,
        stop: null,
        targets: [],
        riskReward: null,
        sizing: null,
        scenarios: {
            immediate: 'No immediate entry: the data does not support a directional plan.',
            confirmation: 'Wait for a break of structure with displacement before planning an entry.',
            alternative: 'Stand aside until structure prints a clean break.',
            noTrade,
        },
        evidence: [],
        invalidation: [],
    };
    if (direction === null || !(price > 0)) return empty;

    const long = direction === 'bullish';
    const buffer = Math.max((atr ?? price * 0.002) * 0.25, price * 0.0002);
    const zones = structure.orderBlocks.filter((zone) => zone.direction === direction && !zone.mitigated);
    const gaps = structure.fairValueGaps.filter((gap) => gap.direction === direction && !gap.mitigated);

    // Prefer the closest unmitigated demand/supply zone on the correct side of price.
    const zone = zones
        .filter((candidate) => (long ? candidate.to <= price : candidate.from >= price))
        .sort((a, b) => (long ? b.to - a.to : a.from - b.from))[0];
    const gap = gaps
        .filter((candidate) => (long ? candidate.to <= price : candidate.from >= price))
        .sort((a, b) => (long ? b.to - a.to : a.from - b.from))[0];

    const entry = zone ? zone.to : gap ? (gap.from + gap.to) / 2 : price;
    const anchor = zone ?? gap ?? null;
    const swingStop = structure.range === null
        ? null
        : long
            ? structure.range.low
            : structure.range.high;
    const stopBase = anchor ? (long ? anchor.from : anchor.to) : swingStop ?? (long ? price - buffer : price + buffer);
    const stop = long ? Math.min(stopBase, entry) - buffer : Math.max(stopBase, entry) + buffer;
    const risk = long ? entry - stop : stop - entry;
    if (!(risk > 0)) return { ...empty, scenarios: { ...empty.scenarios, noTrade: [...noTrade, 'The stop would land on the wrong side of the entry.'] } };

    const levels: Array<{ price: number; basis: string }> = [];
    if (structure.range) {
        levels.push({ price: structure.range.equilibrium, basis: 'Dealing range equilibrium' });
        levels.push({ price: long ? structure.range.high : structure.range.low, basis: 'Dealing range extreme' });
    }
    for (const pool of structure.liquidity) {
        const ahead = long
            ? pool.kind === 'equal-high' || pool.kind === 'buy-side-sweep'
            : pool.kind === 'equal-low' || pool.kind === 'sell-side-sweep';
        if (ahead) levels.push({ price: pool.price, basis: pool.kind.replace(/-/g, ' ') });
    }
    const candidates = long
        ? uniqueAbove(levels.map((level) => level.price), entry)
        : uniqueAbove(levels.map((level) => -level.price), -entry).map((value) => -value).sort((a, b) => b - a);
    const picked: number[] = [];
    for (const candidate of candidates) {
        if (picked.includes(candidate)) continue;
        picked.push(candidate);
        if (picked.length === 3) break;
    }
    while (picked.length < 3) {
        // Projections continue past whatever the data already offered, so the three targets
        // always read in the order the trade would reach them.
        const last = picked[picked.length - 1] ?? entry;
        const step = risk * (picked.length + 2);
        picked.push(round(long ? Math.max(last + risk, entry + step) : Math.min(last - risk, entry - step)));
    }

    const targets: VantageSetupTarget[] = picked.map((target, index) => {
        const known = levels.find((level) => round(level.price) === target);
        return {
            label: (['TP1', 'TP2', 'TP3'] as const)[index]!,
            price: target,
            basis: known ? known.basis : `${index + 2}R projection`,
        };
    });

    const riskReward = round(Math.abs(targets[0]!.price - entry) / risk);
    const sizing = options.accountBalance !== undefined && options.riskPercent !== undefined
        ? calculateVantagePositionSize({
            accountBalance: options.accountBalance,
            riskPercent: options.riskPercent,
            entryPrice: entry,
            stopLossPrice: stop,
        })
        : null;

    const lastEvent = structure.events[structure.events.length - 1];
    const evidence = [
        lastEvent
            ? `${lastEvent.kind.toUpperCase()} ${lastEvent.direction} broke ${round(lastEvent.level)} on the captured series.`
            : 'No break of structure in the captured bars.',
        structure.displacement
            ? `Displacement on the break was ${structure.displacement.ratio.toFixed(2)}x the average body.`
            : 'No displacement measured on the last break.',
        zone
            ? `Entry uses the ${long ? 'demand' : 'supply'} zone ${round(zone.from)}–${round(zone.to)} (${zone.retests} retests).`
            : gap
                ? `Entry uses the ${long ? 'bullish' : 'bearish'} fair value gap ${round(gap.from)}–${round(gap.to)}.`
                : 'No unmitigated zone below price, so the plan uses the last price.',
        structure.range
            ? `Price is in the ${structure.range.position} of the ${round(structure.range.low)}–${round(structure.range.high)} range.`
            : 'No dealing range could be measured.',
    ];

    const invalidation = [
        `A close beyond ${round(stop)} invalidates the plan.`,
        structure.range
            ? `A close beyond the range ${long ? 'low' : 'high'} at ${round(long ? structure.range.low : structure.range.high)} ends the ${direction} read.`
            : 'A new break of structure against this direction ends the read.',
    ];

    return {
        valid: riskReward >= 1,
        direction: long ? 'long' : 'short',
        entry: round(entry),
        stop: round(stop),
        targets,
        riskReward,
        sizing,
        scenarios: {
            immediate: `Enter ${long ? 'long' : 'short'} at ${round(entry)} with the stop at ${round(stop)}; risk ${round(risk)} per unit.`,
            confirmation: `Wait for a ${long ? 'bullish' : 'bearish'} close back out of the ${round(entry)} zone, then enter with the same stop.`,
            alternative: long
                ? `If price closes below ${round(stop)} first, the alternative is a short back to the range low.`
                : `If price closes above ${round(stop)} first, the alternative is a long back to the range high.`,
            noTrade: riskReward < 1
                ? ['Reward at the first target is smaller than the risk taken.']
                : noTrade,
        },
        evidence,
        invalidation,
    };
}
