# VANTAGE chart context

The `@luxalgo/vela/vantage` subpath provides a typed, read-only foundation for
deterministic chart analysis. It does not call a language model and does not place
orders.

## Capture context

```ts
import { captureVantageContext } from '@luxalgo/vela/vantage';

const context = captureVantageContext(chart, { bars: 500 });
console.log(context.market, context.latest, context.indicators);
```

`captureVantageContext` reads only public chart APIs. Bar arrays are defensive copies,
and the returned context includes the active market, resolved provider, symbol facts,
visible range, replay state, indicators, drawings, scene counts, and data-window state.

## Deterministic analysis

```ts
import { analyzeVantageContext } from '@luxalgo/vela/vantage';

const analysis = analyzeVantageContext(context);
console.log(analysis.direction, analysis.evidence, analysis.support, analysis.resistance);
```

The analysis calculates trend direction from captured closes, ATR-style volatility,
support and resistance levels, and explicit limitations. It does not generate a
probability, a trade setup, or a profitable-trading claim.

The returned `technical` snapshot also reports EMA 20 and EMA 50, RSI 14, MACD,
Bollinger Bands, volume relative to a 20-bar average, and a recent high/low structure
summary.

## Calculate position size and risk/reward

```ts
import {
    calculateVantagePositionSize,
    calculateVantageRiskReward,
} from '@luxalgo/vela/vantage';

const position = calculateVantagePositionSize({
    accountBalance: 10_000,
    riskPercent: 1,
    entryPrice: 100,
    stopLossPrice: 98,
});

const setup = calculateVantageRiskReward({
    direction: 'long',
    entryPrice: 100,
    stopLossPrice: 98,
    takeProfitPrice: 104,
});
```

These functions validate inputs and calculate values only. They do not submit orders,
access broker accounts, or approve trades.

## Preview and apply drawings

```ts
import {
    buildSupportResistancePlan,
    VantageDrawingController,
} from '@luxalgo/vela/vantage';

const plan = buildSupportResistancePlan(context);
const controller = new VantageDrawingController();

// The host applies this only after user approval.
const ids = controller.apply(chart, plan);

// Remove only drawings owned by this controller.
controller.remove(chart);
```

AI or host-generated drawings must be previewed and approved before insertion.
`VantageDrawingController` tracks the drawing IDs it creates and removes only those
drawings.

## Validate OHLC data

```ts
import { validateVantageBars } from '@luxalgo/vela/vantage';

const result = validateVantageBars(chart.bars());
if (!result.valid) console.log(result.issues);
```

Validation reports finite values, basic OHLC relationships, duplicate timestamps,
and timestamp ordering. It does not fabricate missing bars or estimate live prices.
