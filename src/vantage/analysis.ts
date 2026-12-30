import type { OHLCV } from '../core/model/ohlcv';
import type { VantageAnalysis, VantageChartContext, VantageDrawingPlan, VantageLevel } from './types';
import { analyzeVantageTechnical } from './technical';

function median(values: readonly number[]): number | null {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
        ? ((sorted[middle - 1]! + sorted[middle]!)) / 2
        : sorted[middle]!;
}

function trueRange(bar: OHLCV, previousClose: number | undefined): number {
    if (previousClose === undefined) return bar.high - bar.low;
    return Math.max(bar.high - bar.low, Math.abs(bar.high - previousClose), Math.abs(bar.low - previousClose));
}

function atr(bars: readonly OHLCV[], period = 14): number | null {
    if (bars.length < 2) return null;
    const ranges: number[] = [];
    for (let i = 1; i < bars.length; i += 1) ranges.push(trueRange(bars[i]!, bars[i - 1]!.close));
    const used = ranges.slice(-period);
    if (used.length === 0) return null;
    return used.reduce((sum, value) => sum + value, 0) / used.length;
}

function uniqueSorted(values: readonly number[]): number[] {
    return [...new Set(values.map((value) => Number(value.toPrecision(12))))].sort((a, b) => a - b);
}

export function analyzeVantageContext(context: VantageChartContext): VantageAnalysis {
    const bars = context.bars;
    const instrument = context.market.symbol ?? 'Unknown instrument';
    const timeframe = context.market.timeframe ?? 'Unknown timeframe';
    const limitations: string[] = [
        'This result uses only the chart bars in the captured context.',
        'It is descriptive analysis, not a trade recommendation or probability forecast.',
    ];

    if (bars.length < 2) {
        return {
            instrument,
            timeframe,
            capturedAt: context.capturedAt,
            direction: 'neutral',
            evidence: [{ label: 'Data availability', observed: 'Fewer than two bars are available, so no trend can be measured.' }],
            support: [],
            resistance: [],
            volatility: { atr: null, percent: null },
            technical: analyzeVantageTechnical(bars),
            limitations,
        };
    }

    const recent = bars.slice(-100);
    const first = recent[0]!;
    const last = recent[recent.length - 1]!;
    const change = last.close - first.close;
    const percentChange = first.close !== 0 ? (change / first.close) * 100 : 0;
    const short = recent.slice(-Math.min(20, recent.length));
    const shortFirst = short[0]!;
    const shortChange = last.close - shortFirst.close;
    const shortPercent = shortFirst.close !== 0 ? (shortChange / shortFirst.close) * 100 : 0;

    let direction: VantageAnalysis['direction'] = 'neutral';
    if (shortPercent > 0.5 && percentChange > 0) direction = 'bullish';
    else if (shortPercent < -0.5 && percentChange < 0) direction = 'bearish';

    const averageRange = atr(recent);
    const volatilityPercent = averageRange !== null && last.close !== 0 ? (averageRange / last.close) * 100 : null;

    const lowValues = recent.slice(-20).map((bar) => bar.low);
    const highValues = recent.slice(-20).map((bar) => bar.high);
    const supportMedian = median(lowValues);
    const resistanceMedian = median(highValues);
    const support = supportMedian === null ? [] : uniqueSorted([supportMedian, Math.min(...lowValues)]);
    const resistance = resistanceMedian === null ? [] : uniqueSorted([resistanceMedian, Math.max(...highValues)]);

    const evidence = [
        {
            label: 'Recent change',
            observed: `${shortPercent >= 0 ? '+' : ''}${shortPercent.toFixed(2)}% across the latest ${short.length} bars.`,
        },
        {
            label: 'Captured range',
            observed: `${percentChange >= 0 ? '+' : ''}${percentChange.toFixed(2)}% from ${first.close} to ${last.close}.`,
        },
        {
            label: 'Volatility',
            observed: averageRange === null
                ? 'Insufficient data to calculate an ATR.'
                : `14-bar ATR is ${averageRange.toFixed(6)} (${volatilityPercent?.toFixed(2) ?? '0'}% of the latest close).`,
        },
    ];

    if (context.replay.active) {
        limitations.push('The chart is in replay mode; the latest bar is not a live market bar.');
    }
    if (context.market.offline) {
        limitations.push('The chart is using offline sample or supplied data.');
    }
    if (context.resolvedProvider === null) {
        limitations.push('No provider identity is currently resolved for this chart.');
    }

    return {
        instrument,
        timeframe,
        capturedAt: context.capturedAt,
        direction,
        evidence,
        support,
        resistance,
        volatility: { atr: averageRange, percent: volatilityPercent },
        technical: analyzeVantageTechnical(recent),
        limitations,
    };
}

export function buildSupportResistancePlan(context: VantageChartContext): VantageDrawingPlan {
    const analysis = analyzeVantageContext(context);
    const levels: VantageLevel[] = [
        ...analysis.support.map((price) => ({ kind: 'support' as const, price })),
        ...analysis.resistance.map((price) => ({ kind: 'resistance' as const, price })),
    ];
    return {
        title: 'VANTAGE support and resistance',
        levels,
    };
}
