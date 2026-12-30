import type {
    VantagePositionSizeInput,
    VantagePositionSizeResult,
    VantageRiskRewardInput,
    VantageRiskRewardResult,
} from './types';

export function calculateVantagePositionSize(input: VantagePositionSizeInput): VantagePositionSizeResult {
    const issues: string[] = [];
    if (!Number.isFinite(input.accountBalance) || input.accountBalance <= 0) {
        issues.push('Account balance must be a positive finite number.');
    }
    if (!Number.isFinite(input.riskPercent) || input.riskPercent <= 0 || input.riskPercent > 100) {
        issues.push('Risk percent must be greater than 0 and no more than 100.');
    }
    if (!Number.isFinite(input.entryPrice) || input.entryPrice <= 0) {
        issues.push('Entry price must be a positive finite number.');
    }
    if (!Number.isFinite(input.stopLossPrice) || input.stopLossPrice <= 0) {
        issues.push('Stop-loss price must be a positive finite number.');
    }
    const riskPerUnit = Number.isFinite(input.entryPrice) && Number.isFinite(input.stopLossPrice)
        ? Math.abs(input.entryPrice - input.stopLossPrice)
        : 0;
    if (riskPerUnit === 0) issues.push('Entry and stop-loss prices must be different.');
    if (issues.length > 0) {
        return { valid: false, units: null, riskAmount: null, riskPerUnit: riskPerUnit || null, issues };
    }

    const riskAmount = input.accountBalance * (input.riskPercent / 100);
    return {
        valid: true,
        units: riskAmount / riskPerUnit,
        riskAmount,
        riskPerUnit,
        issues,
    };
}

export function calculateVantageRiskReward(input: VantageRiskRewardInput): VantageRiskRewardResult {
    const issues: string[] = [];
    if (!['long', 'short'].includes(input.direction)) {
        issues.push('Direction must be long or short.');
    }
    if (![input.entryPrice, input.stopLossPrice, input.takeProfitPrice].every((value) =>
        Number.isFinite(value) && value > 0,
    )) {
        issues.push('Entry, stop-loss and take-profit prices must be positive finite numbers.');
    }
    if (issues.length > 0) {
        return { valid: false, risk: null, reward: null, ratio: null, issues };
    }

    const risk = input.direction === 'long'
        ? input.entryPrice - input.stopLossPrice
        : input.stopLossPrice - input.entryPrice;
    const reward = input.direction === 'long'
        ? input.takeProfitPrice - input.entryPrice
        : input.entryPrice - input.takeProfitPrice;
    if (risk <= 0) issues.push('Stop-loss must be beyond the entry for the selected direction.');
    if (reward <= 0) issues.push('Take-profit must be beyond the entry for the selected direction.');
    if (issues.length > 0) {
        return { valid: false, risk: risk > 0 ? risk : null, reward: reward > 0 ? reward : null, ratio: null, issues };
    }

    return { valid: true, risk, reward, ratio: reward / risk, issues };
}
