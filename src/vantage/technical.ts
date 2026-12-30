import type { OHLCV } from '../core/model/ohlcv';
import type { VantageTechnicalSnapshot } from './types';

export function calculateEma(values: readonly number[], period: number): number | null {
    if (!Number.isInteger(period) || period < 1 || values.length === 0) return null;
    const finite = values.filter((value) => Number.isFinite(value));
    if (finite.length === 0) return null;
    if (finite.length < period) return finite[finite.length - 1] ?? null;

    const multiplier = 2 / (period + 1);
    let ema = finite.slice(0, period).reduce((sum, value) => sum + value, 0) / period;

    for (let index = period; index < finite.length; index += 1) {
        ema = (finite[index]! - ema) * multiplier + ema;
    }
    return ema;
}

export function calculateRsi(values: readonly number[], period = 14): number | null {
    if (!Number.isInteger(period) || period < 1 || values.length < period + 1) return null;

    let averageGain = 0;
    let averageLoss = 0;
    for (let index = 1; index <= period; index += 1) {
        const change = values[index]! - values[index - 1]!;
        averageGain += Math.max(change, 0);
        averageLoss += Math.max(-change, 0);
    }
    averageGain /= period;
    averageLoss /= period;

    for (let index = period + 1; index < values.length; index += 1) {
        const change = values[index]! - values[index - 1]!;
        averageGain = ((averageGain * (period - 1)) + Math.max(change, 0)) / period;
        averageLoss = ((averageLoss * (period - 1)) + Math.max(-change, 0)) / period;
    }

    if (averageLoss === 0) return averageGain === 0 ? 50 : 100;
    const relativeStrength = averageGain / averageLoss;
    return 100 - (100 / (1 + relativeStrength));
}

export function calculateMacd(values: readonly number[], fast = 12, slow = 26, signal = 9): {
    macd: number | null;
    signal: number | null;
    histogram: number | null;
} | null {
    if (values.length < slow) return null;
    const macdValues: number[] = [];
    for (let index = slow - 1; index < values.length; index += 1) {
        const sample = values.slice(0, index + 1);
        const fastEma = calculateEma(sample, fast);
        const slowEma = calculateEma(sample, slow);
        if (fastEma !== null && slowEma !== null) macdValues.push(fastEma - slowEma);
    }
    if (macdValues.length === 0) return null;
    const macd = macdValues[macdValues.length - 1]!;
    const signalValue = calculateEma(macdValues, signal);
    return {
        macd,
        signal: signalValue,
        histogram: signalValue === null ? null : macd - signalValue,
    };
}

export function calculateBollingerBands(values: readonly number[], period = 20, multiplier = 2): {
    upper: number | null;
    middle: number | null;
    lower: number | null;
} {
    if (values.length === 0 || !Number.isInteger(period) || period < 1) {
        return { upper: null, middle: null, lower: null };
    }
    const sample = values.slice(-period);
    if (sample.length === 0) return { upper: null, middle: null, lower: null };
    const middle = sample.reduce((sum, value) => sum + value, 0) / sample.length;
    const variance = sample.reduce((sum, value) => sum + ((value - middle) ** 2), 0) / sample.length;
    const deviation = Math.sqrt(variance) * multiplier;
    return { upper: middle + deviation, middle, lower: middle - deviation };
}

export function analyzeVantageTechnical(bars: readonly OHLCV[]): VantageTechnicalSnapshot {
    const closes = bars.map((bar) => bar.close).filter(Number.isFinite);
    const volumes = bars.map((bar) => bar.volume).filter((value): value is number =>
        typeof value === 'number' && Number.isFinite(value),
    );
    const recent = bars.slice(-100);
    const recentHigh = recent.length > 0 ? Math.max(...recent.map((bar) => bar.high)) : null;
    const recentLow = recent.length > 0 ? Math.min(...recent.map((bar) => bar.low)) : null;
    const first = recent[0]?.close;
    const last = recent[recent.length - 1]?.close;
    const trend = first !== undefined && last !== undefined
        ? last > first * 1.005
            ? 'bullish'
            : last < first * 0.995
                ? 'bearish'
                : 'range'
        : 'range';
    const currentVolume = volumes.length > 0 ? volumes[volumes.length - 1]! : null;
    const volumeSample = volumes.slice(-20);
    const averageVolume = volumeSample.length > 0
        ? volumeSample.reduce((sum, value) => sum + value, 0) / volumeSample.length
        : null;

    return {
        ema20: calculateEma(closes, 20),
        ema50: calculateEma(closes, 50),
        rsi14: calculateRsi(closes, 14),
        macd: calculateMacd(closes),
        bollingerBands: calculateBollingerBands(closes),
        volume: {
            current: currentVolume,
            average20: averageVolume,
            ratio: currentVolume !== null && averageVolume !== null && averageVolume !== 0
                ? currentVolume / averageVolume
                : null,
        },
        structure: {
            trend,
            lastHigh: recentHigh,
            lastLow: recentLow,
        },
    };
}
