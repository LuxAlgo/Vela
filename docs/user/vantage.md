# VANTAGE chart context

The `@luxalgo/vela/vantage` subpath provides a typed, read-only foundation for deterministic
chart analysis. It does not call a language model and does not place orders.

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

## Read market structure

```ts
import { analyzeVantageStructure } from '@luxalgo/vela/vantage';

const structure = analyzeVantageStructure(chart.bars(500));
console.log(structure.trend, structure.events, structure.orderBlocks, structure.range);
```

The read covers confirmed swings, break of structure and change of character, order blocks,
fair value gaps, liquidity pools, liquidity sweeps and the dealing range. Each detector is
also exported on its own (`detectVantageSwings`, `detectVantageOrderBlocks`, and so on).

## ICT levels and sessions

```ts
import { analyzeVantageIctLevels, analyzeVantageSessions } from '@luxalgo/vela/vantage';

const levels = analyzeVantageIctLevels(chart.bars(500), 'America/New_York');
const sessions = analyzeVantageSessions(chart.bars(500));
```

`analyzeVantageIctLevels` returns the previous day, week and month extremes, the current
opens, the opening gap and the optimal trade entry. `analyzeVantageSessions` returns the latest
range of each session window. Sessions use named IANA timezones, so daylight saving shifts the
windows correctly instead of drifting by an hour twice a year.

## Multi-timeframe bias

```ts
import { VANTAGE_MTF_TIMEFRAMES, aggregateVantageBars, analyzeVantageBias } from '@luxalgo/vela/vantage';

// One series per timeframe from your provider, then one weighted read.
const frames = await Promise.all(VANTAGE_MTF_TIMEFRAMES.map(async (timeframe) => ({
    timeframe,
    bars: await provider.getBars('BTCUSDT', timeframe, { limit: 200 }),
})));
const bias = analyzeVantageBias(frames);
console.log(bias.bias, bias.score, bias.frames, bias.summary);

// A timeframe your provider does not serve can be built from a lower one.
const hourly = aggregateVantageBars(chart.bars(500), '240');
```

Aggregation buckets on the UTC grid and merges open-to-close with summed volume; nothing is
interpolated, and it only builds a *higher* timeframe from a lower series. The bias weights the
frames into one `bullish` / `bearish` / `neutral` read.

## Plan a trade setup

```ts
import { buildVantageSetup } from '@luxalgo/vela/vantage';

const setup = buildVantageSetup(structure, {
    price: context.latest?.close ?? 0,
    atr: analysis.volatility.atr,
    bias: bias.bias,
    accountBalance: 10_000,
    riskPercent: 1,
});
if (setup.valid) console.log(setup.entry, setup.stop, setup.targets, setup.riskReward);
```

Targets come from levels already in the data (dealing-range equilibrium, liquidity pools).
When the series holds no qualifying level, the setup reports `valid: false` with a reason
instead of inventing prices.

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

const reward = calculateVantageRiskReward({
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
    VantageAnnotationController,
    VantageDrawingController,
} from '@luxalgo/vela/vantage';

const plan = buildSupportResistancePlan(context);
const controller = new VantageDrawingController();

// The host applies this only after user approval.
const ids = controller.apply(chart, plan);

// Remove only drawings owned by this controller.
controller.remove(chart);

// Analysis layers: 'structure' | 'liquidity' | 'setup' | 'ict'
const annotations = new VantageAnnotationController();
annotations.apply(chart, 'structure', { structure, setup, ict });
annotations.remove(chart, 'structure');
```

AI or host-generated drawings must be previewed and approved before insertion. Both
controllers track the drawing IDs they create and remove only those drawings.

## Validate OHLC data

```ts
import { validateVantageBars } from '@luxalgo/vela/vantage';

const result = validateVantageBars(chart.bars());
if (!result.valid) console.log(result.issues);
```

Validation reports finite values, basic OHLC relationships, duplicate timestamps,
and timestamp ordering. It does not fabricate missing bars or estimate live prices.

## Run the reference terminal

The repository ships a terminal that wires all of the above into a 2×2 workspace with an
analyst panel and chart annotation layers:

```bash
npm run vantage
```

See [VANTAGE setup and configuration](../../VANTAGE_SETUP_AND_CONFIGURATION.md) for ports and
the standalone build, and [the feature inventory](../../VANTAGE_FEATURE_INVENTORY.md) for what
the terminal surfaces today.
