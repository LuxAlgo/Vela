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
    technical: VantageTechnicalSnapshot;
    limitations: readonly string[];
}

export interface VantageTechnicalSnapshot {
    ema20: number | null;
    ema50: number | null;
    rsi14: number | null;
    macd: { macd: number | null; signal: number | null; histogram: number | null } | null;
    bollingerBands: { upper: number | null; middle: number | null; lower: number | null };
    volume: { current: number | null; average20: number | null; ratio: number | null };
    structure: { trend: 'bullish' | 'bearish' | 'range'; lastHigh: number | null; lastLow: number | null };
}

export interface VantagePositionSizeInput {
    accountBalance: number;
    riskPercent: number;
    entryPrice: number;
    stopLossPrice: number;
}

export interface VantagePositionSizeResult {
    valid: boolean;
    units: number | null;
    riskAmount: number | null;
    riskPerUnit: number | null;
    issues: readonly string[];
}

export interface VantageRiskRewardInput {
    direction: 'long' | 'short';
    entryPrice: number;
    stopLossPrice: number;
    takeProfitPrice: number;
}

export interface VantageRiskRewardResult {
    valid: boolean;
    risk: number | null;
    reward: number | null;
    ratio: number | null;
    issues: readonly string[];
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
