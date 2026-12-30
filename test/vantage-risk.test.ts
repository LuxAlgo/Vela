import { describe, expect, it } from 'vitest';
import { calculateVantagePositionSize, calculateVantageRiskReward } from '../src/vantage';

describe('VANTAGE risk calculations', () => {
    it('calculates position size and risk amount', () => {
        const result = calculateVantagePositionSize({
            accountBalance: 10_000,
            riskPercent: 1,
            entryPrice: 100,
            stopLossPrice: 98,
        });
        expect(result.valid).toBe(true);
        expect(result.riskAmount).toBe(100);
        expect(result.riskPerUnit).toBe(2);
        expect(result.units).toBe(50);
    });

    it('rejects invalid position and risk-reward inputs', () => {
        expect(calculateVantagePositionSize({
            accountBalance: 0,
            riskPercent: 2,
            entryPrice: 100,
            stopLossPrice: 98,
        }).valid).toBe(false);

        expect(calculateVantageRiskReward({
            direction: 'long',
            entryPrice: 100,
            stopLossPrice: 102,
            takeProfitPrice: 106,
        }).valid).toBe(false);
    });

    it('calculates long and short reward-to-risk ratios', () => {
        const longResult = calculateVantageRiskReward({
            direction: 'long',
            entryPrice: 100,
            stopLossPrice: 98,
            takeProfitPrice: 104,
        });
        expect(longResult.valid).toBe(true);
        expect(longResult.ratio).toBe(2);

        const shortResult = calculateVantageRiskReward({
            direction: 'short',
            entryPrice: 100,
            stopLossPrice: 102,
            takeProfitPrice: 96,
        });
        expect(shortResult.valid).toBe(true);
        expect(shortResult.ratio).toBe(2);
    });
});
