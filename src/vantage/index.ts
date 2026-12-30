export { captureVantageContext } from './context';
export type { VantageContextOptions } from './context';
export { analyzeVantageContext, buildSupportResistancePlan } from './analysis';
export { VantageDrawingController } from './drawings';
export { validateVantageBars } from './validation';
export {
    analyzeVantageTechnical,
    calculateEma,
    calculateRsi,
    calculateMacd,
    calculateBollingerBands,
} from './technical';
export { calculateVantagePositionSize, calculateVantageRiskReward } from './risk';
export type {
    VantageChartContext,
    VantageEvidence,
    VantageAnalysis,
    VantageIndicatorSnapshot,
    VantageLevel,
    VantageDrawingPlan,
    VantageDataIssue,
    VantageDataValidation,
    VantageTechnicalSnapshot,
    VantagePositionSizeInput,
    VantagePositionSizeResult,
    VantageRiskRewardInput,
    VantageRiskRewardResult,
} from './types';
