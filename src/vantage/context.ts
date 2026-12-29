import type { Vela } from '../Vela';
import type { VantageChartContext } from './types';

export interface VantageContextOptions {
    bars?: number;
}

export function captureVantageContext(chart: Vela, options: VantageContextOptions = {}): VantageChartContext {
    const bars = chart.bars(options.bars);
    const market = chart.market;
    const resolved = chart.data.resolve(market.symbol ?? '');

    return {
        capturedAt: Date.now(),
        market,
        resolvedProvider: resolved?.provider ?? null,
        symbolFacts: chart.symbolFacts(),
        visibleRange: chart.getVisibleRange(),
        replay: chart.replay.state,
        latest: bars[bars.length - 1] ? { ...bars[bars.length - 1]! } : null,
        bars,
        indicators: chart.indicators().map((indicator) => ({
            id: indicator.id,
            title: indicator.title,
            nativeType: indicator.nativeType,
            language: indicator.language,
            visible: indicator.visible,
        })),
        drawings: chart.drawings.all(),
        scene: chart.inspect(),
        dataWindow: chart.renderer.dataWindowReadout(),
    };
}
