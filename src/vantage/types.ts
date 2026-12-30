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

export interface VantageSwing {
    index: number;
    time: number;
    price: number;
    kind: 'high' | 'low';
}

export interface VantageStructureEvent {
    kind: 'bos' | 'choch';
    direction: 'bullish' | 'bearish';
    /** The swing whose level was broken. */
    level: number;
    index: number;
    time: number;
    price: number;
}

export interface VantagePriceZone {
    direction: 'bullish' | 'bearish';
    /** Lower boundary of the zone. */
    from: number;
    /** Upper boundary of the zone. */
    to: number;
    index: number;
    time: number;
    /** How many later bars traded back into the zone. */
    retests: number;
    /** Price closed beyond the far side of the zone. */
    mitigated: boolean;
}

export interface VantageLiquidityPool {
    kind: 'equal-high' | 'equal-low' | 'buy-side-sweep' | 'sell-side-sweep';
    price: number;
    index: number;
    time: number;
    /** Swings that formed an equal high or low. */
    touches: number;
}

export interface VantageDealingRange {
    high: number;
    low: number;
    equilibrium: number;
    /** Where price sits inside the range right now. */
    position: 'premium' | 'discount' | 'equilibrium';
    highIndex: number;
    lowIndex: number;
}

export interface VantageStructure {
    trend: 'bullish' | 'bearish' | 'range';
    swings: readonly VantageSwing[];
    events: readonly VantageStructureEvent[];
    orderBlocks: readonly VantagePriceZone[];
    fairValueGaps: readonly VantagePriceZone[];
    liquidity: readonly VantageLiquidityPool[];
    range: VantageDealingRange | null;
    displacement: { direction: 'bullish' | 'bearish'; ratio: number; index: number } | null;
}

export interface VantageSessionDefinition {
    name: string;
    /** IANA zone the window is expressed in; DST is resolved by the platform. */
    timezone: string;
    /** `HH:MM` local start. */
    start: string;
    /** `HH:MM` local end; a window may run past midnight. */
    end: string;
}

export interface VantageSessionRange {
    name: string;
    timezone: string;
    high: number;
    low: number;
    open: number;
    close: number;
    bars: number;
    /** The window that produced this range is the one containing the latest bar. */
    active: boolean;
}

export interface VantagePeriodLevels {
    high: number;
    low: number;
    open: number;
    close: number;
}

export interface VantageIctLevels {
    previousDay: VantagePeriodLevels | null;
    previousWeek: VantagePeriodLevels | null;
    previousMonth: VantagePeriodLevels | null;
    /** Open of the period that contains the latest bar. */
    dayOpen: number | null;
    weekOpen: number | null;
    monthOpen: number | null;
    /** Gap between the current period's open and the previous period's close. */
    openingGap: number | null;
    timezone: string;
}

export interface VantageSetupTarget {
    label: 'TP1' | 'TP2' | 'TP3';
    price: number;
    /** Why this level exists in the captured data. */
    basis: string;
}

export interface VantageTradeSetup {
    valid: boolean;
    direction: 'long' | 'short' | 'none';
    entry: number | null;
    stop: number | null;
    targets: readonly VantageSetupTarget[];
    riskReward: number | null;
    sizing: VantagePositionSizeResult | null;
    scenarios: {
        immediate: string;
        confirmation: string;
        alternative: string;
        noTrade: readonly string[];
    };
    evidence: readonly string[];
    invalidation: readonly string[];
}

export interface VantageTimeframeFrame {
    timeframe: string;
    bars: readonly OHLCV[];
}

export interface VantageTimeframeRead {
    timeframe: string;
    trend: 'bullish' | 'bearish' | 'range';
    lastEvent: VantageStructureEvent | null;
    close: number;
    changePercent: number;
    rsi14: number | null;
    weight: number;
}

export interface VantageMultiTimeframeBias {
    bias: 'bullish' | 'bearish' | 'neutral';
    score: number;
    frames: readonly VantageTimeframeRead[];
    summary: readonly string[];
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
