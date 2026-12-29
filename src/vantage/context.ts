import type { Vela } from '../Vela';
import type { VantageChartContext } from './types';

export interface VantageContextOptions {
    bars?: number;
}

function clonePlain<T>(value: T): T {
    if (Array.isArray(value)) return value.map((item) => clonePlain(item)) as T;
    if (value !== null && typeof value === 'object') {
        const copy: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value)) copy[key] = clonePlain(item);
        return copy as T;
    }
    return value;
}

export function captureVantageContext(chart: Vela, options: VantageContextOptions = {}): VantageChartContext {
    const bars = chart.bars(options.bars).map((bar) => ({ ...bar }));
    const market = clonePlain(chart.market);
    const resolved = chart.data.resolve(market.symbol ?? '');

    return {
        capturedAt: Date.now(),
        market,
        resolvedProvider: resolved?.provider ?? null,
        symbolFacts: clonePlain(chart.symbolFacts()),
        visibleRange: clonePlain(chart.getVisibleRange()),
        replay: clonePlain(chart.replay.state),
        latest: bars[bars.length - 1] ? { ...bars[bars.length - 1]! } : null,
        bars,
        indicators: chart.indicators().map((indicator) => ({
            id: indicator.id,
            title: indicator.title,
            nativeType: indicator.nativeType,
            language: indicator.language,
            visible: indicator.visible,
        })),
        drawings: clonePlain(chart.drawings.all()),
        scene: clonePlain(chart.inspect()),
        dataWindow: clonePlain(chart.renderer.dataWindowReadout()),
    };
}
