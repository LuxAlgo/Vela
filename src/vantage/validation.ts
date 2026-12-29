import type { OHLCV } from '../core/model/ohlcv';
import type { VantageDataIssue, VantageDataValidation } from './types';

export function validateVantageBars(bars: readonly OHLCV[]): VantageDataValidation {
    const issues: VantageDataIssue[] = [];
    const seen = new Set<number>();
    let closedBars = 0;

    bars.forEach((bar, index) => {
        if (!Number.isFinite(bar.time) || bar.time < 0) {
            issues.push({ code: 'invalid-time', index, message: 'A bar timestamp is missing or invalid.' });
        }
        if (![bar.open, bar.high, bar.low, bar.close].every(Number.isFinite)) {
            issues.push({ code: 'invalid-price', index, message: 'One or more OHLC prices are not finite numbers.' });
        } else if (bar.high < bar.low || bar.high < bar.open || bar.high < bar.close || bar.low > bar.open || bar.low > bar.close) {
            issues.push({ code: 'invalid-ohlc', index, message: 'The bar violates basic OHLC relationships.' });
        }
        if (seen.has(bar.time)) {
            issues.push({ code: 'duplicate-time', index, message: 'More than one bar opens at the same timestamp.' });
        }
        seen.add(bar.time);
        if (index > 0 && bar.time <= bars[index - 1]!.time) {
            issues.push({ code: 'out-of-order', index, message: 'Bars are not strictly ordered by open time.' });
        }
        closedBars += 1;
    });

    return { valid: issues.length === 0, issues, closedBars };
}
