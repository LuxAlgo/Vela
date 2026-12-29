import type { OHLCV } from '../core/model/ohlcv';
import type { SerializedDrawing } from '../core/drawings/Drawing';
import type { MarketSnapshot } from '../core/options';
import type { SymbolFacts } from '../core/ports/MarketDataFeed';
import type { SceneInspection } from '../core/engine/inspect';
import type { ReplayState } from '../core/ReplayControl';
import type { DataWindowReadout } from '../core/ports/IChartRenderer';

export interface VantageIndicatorSnapshot {
    id: string;
    title: string;
    nativeType?: string;
    language?: string;
    visible: boolean;
}

export interface VantageChartContext {
    capturedAt: number;
    market: MarketSnapshot;
    resolvedProvider: string | null;
    symbolFacts: SymbolFacts | null;
    visibleRange: { from: number; to: number } | null;
    replay: ReplayState;
    latest: OHLCV | null;
    bars: readonly OHLCV[];
    indicators: readonly VantageIndicatorSnapshot[];
    drawings: readonly SerializedDrawing[];
    scene: SceneInspection;
    dataWindow: DataWindowReadout | null;
}

export interface VantageEvidence {
    label: string;
    observed: string;
}

export interface VantageAnalysis {
    instrument: string;
    timeframe: string;
    capturedAt: number;
    direction: 'bullish' | 'bearish' | 'neutral';
    evidence: readonly VantageEvidence[];
    support: readonly number[];
    resistance: readonly number[];
    volatility: { atr: number | null; percent: number | null };
    limitations: readonly string[];
}

export interface VantageLevel {
    kind: 'support' | 'resistance';
    price: number;
}

export interface VantageDrawingPlan {
    title: 'VANTAGE support and resistance';
    levels: readonly VantageLevel[];
}

export interface VantageDataIssue {
    code: 'invalid-price' | 'invalid-time' | 'invalid-ohlc' | 'duplicate-time' | 'out-of-order';
    index: number;
    message: string;
}

export interface VantageDataValidation {
    valid: boolean;
    issues: readonly VantageDataIssue[];
    closedBars: number;
}
