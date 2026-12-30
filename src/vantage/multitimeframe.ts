import type { OHLCV } from '../core/model/ohlcv';
import type {
    VantageMultiTimeframeBias,
    VantageTimeframeFrame,
    VantageTimeframeRead,
} from './types';
import { analyzeVantageStructure } from './structure';
import { calculateRsi } from './technical';

/** The frames the VANTAGE analyst reads, highest first. */
export const VANTAGE_MTF_TIMEFRAMES = ['M', 'W', 'D', '240', '60', '30', '15', '5', '1'] as const;

const WEIGHTS: Record<string, number> = { M: 6, W: 5, D: 4, '240': 3, '60': 2, '30': 1, '15': 1, '5': 1, '1': 1 };

const MINUTE_MS = 60_000;

function bucketStart(time: number, timeframe: string): number {
    if (timeframe === 'D') return Math.floor(time / 86_400_000) * 86_400_000;
    if (timeframe === 'W') {
        const day = Math.floor(time / 86_400_000) * 86_400_000;
        const weekday = new Date(day).getUTCDay();
        return day - ((weekday + 6) % 7) * 86_400_000;
    }
    if (timeframe === 'M') {
        const date = new Date(time);
        return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    }
    const minutes = Number(timeframe);
    if (!Number.isFinite(minutes) || minutes <= 0) return time;
    const size = minutes * MINUTE_MS;
    return Math.floor(time / size) * size;
}

/**
 * Builds a higher timeframe from a lower one by bucketing on the UTC grid. Bars are merged
 * open-to-close with summed volume; nothing is interpolated, so a frame built here carries
 * exactly the bars the source series had.
 */
export function aggregateVantageBars(bars: readonly OHLCV[], timeframe: string): OHLCV[] {
    const buckets = new Map<number, OHLCV>();
    for (const bar of bars) {
        const time = bucketStart(bar.time, timeframe);
        const existing = buckets.get(time);
        if (!existing) {
            buckets.set(time, { ...bar, time });
            continue;
        }
        existing.high = Math.max(existing.high, bar.high);
        existing.low = Math.min(existing.low, bar.low);
        existing.close = bar.close;
        existing.volume = (existing.volume ?? 0) + (bar.volume ?? 0);
    }
    return [...buckets.values()].sort((a, b) => a.time - b.time);
}

function readFrame(frame: VantageTimeframeFrame): VantageTimeframeRead {
    const bars = frame.bars;
    const structure = analyzeVantageStructure(bars);
    const closes = bars.map((bar) => bar.close);
    const first = closes[0] ?? 0;
    const last = closes[closes.length - 1] ?? 0;
    return {
        timeframe: frame.timeframe,
        trend: structure.trend,
        lastEvent: structure.events[structure.events.length - 1] ?? null,
        close: last,
        changePercent: first !== 0 ? ((last - first) / first) * 100 : 0,
        rsi14: calculateRsi(closes, 14),
        weight: WEIGHTS[frame.timeframe] ?? 1,
    };
}

/** Consolidates each frame's structure into one bias, weighted towards the higher frames. */
export function analyzeVantageBias(frames: readonly VantageTimeframeFrame[]): VantageMultiTimeframeBias {
    const reads = frames.filter((frame) => frame.bars.length >= 3).map(readFrame);
    if (reads.length === 0) {
        return {
            bias: 'neutral',
            score: 0,
            frames: [],
            summary: ['No timeframe had enough bars to read structure.'],
        };
    }

    const totalWeight = reads.reduce((sum, read) => sum + read.weight, 0);
    const score = reads.reduce((sum, read) => {
        const direction = read.trend === 'bullish' ? 1 : read.trend === 'bearish' ? -1 : 0;
        return sum + direction * read.weight;
    }, 0) / totalWeight * 100;

    const bias = score >= 15 ? 'bullish' : score <= -15 ? 'bearish' : 'neutral';
    const bullish = reads.filter((read) => read.trend === 'bullish').map((read) => read.timeframe);
    const bearish = reads.filter((read) => read.trend === 'bearish').map((read) => read.timeframe);
    const summary = [
        `${reads.length} timeframes read: ${bullish.length} bullish, ${bearish.length} bearish.`,
        bullish.length > 0 ? `Bullish structure on ${bullish.join(', ')}.` : 'No timeframe is bullish.',
        bearish.length > 0 ? `Bearish structure on ${bearish.join(', ')}.` : 'No timeframe is bearish.',
    ];

    return { bias, score, frames: reads, summary };
}
