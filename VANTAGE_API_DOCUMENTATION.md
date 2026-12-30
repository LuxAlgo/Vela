# VANTAGE API documentation

Everything below is exported from `@luxalgo/vela/vantage` and re-exported from
`src/vantage/index.ts`. Every function is deterministic, synchronous unless stated, and makes
no network, model or broker call.

## Context

- `captureVantageContext(chart, options)` captures a defensive chart snapshot; `options.bars`
  limits the copied series (500 in the terminal).
- `VantageChartContext` carries market, provider, symbol facts, visible range, replay state,
  copied bars, indicators, drawings, scene counts and data-window state.

## Analysis

- `analyzeVantageContext(context)` returns direction, evidence, support, resistance, an
  ATR-style volatility block, the technical snapshot and explicit limitations.
- `analyzeVantageTechnical(bars)` returns EMA 20/50, RSI 14, MACD (line, signal, histogram),
  Bollinger Bands, volume (current, 20-bar average, ratio) and a recent high/low structure
  summary.
- `calculateEma`, `calculateRsi`, `calculateMacd`, `calculateBollingerBands` are the
  individual calculations; each returns `null` (or null fields) until the period is filled.

## Structure

- `analyzeVantageStructure(bars, options?)` returns swings, break-of-structure and
  change-of-character events, order blocks, fair value gaps, liquidity pools, sweeps, the
  dealing range and a trend read. `VantageStructureOptions` tunes swing strength and the
  number of retained zones.
- The individual detectors are exported for hosts that want one piece:
  `detectVantageSwings`, `detectVantageStructureEvents`, `detectVantageOrderBlocks`,
  `detectVantageFairValueGaps`, `detectVantageLiquidity`, `detectVantageDealingRange`.

## ICT levels and sessions

- `analyzeVantageIctLevels(bars, timezone = 'America/New_York')` returns previous
  day/week/month extremes, current opens, the opening gap and the optimal trade entry.
- `analyzeVantageSessions(bars, sessions = VANTAGE_SESSIONS)` returns the latest range of each
  session window; `VANTAGE_KILL_ZONES` and `VANTAGE_SESSIONS` are the shipped definitions.
- `zonedClock(time, timezone)` returns the local wall clock for a timestamp, and
  `vantageOptimalTradeEntry(from, to)` returns the 62–79% retracement band. Sessions are
  computed in named IANA timezones, so daylight saving shifts the windows correctly.
- `VantageClock` is the return type of `zonedClock`.

## Multi-timeframe

- `VANTAGE_MTF_TIMEFRAMES` is the nine-frame ladder the analyst uses.
- `aggregateVantageBars(bars, timeframe)` buckets a series onto a higher timeframe on the UTC
  grid (open-to-close merge, summed volume, nothing interpolated).
- `analyzeVantageBias(frames)` returns the weighted `bias` (`bullish` | `bearish` |
  `neutral`), a `score`, the per-frame reads and a summary.

## Trade setups

- `buildVantageSetup(structure, options)` turns a structure read into one plan: direction,
  entry, stop, three labelled targets, reward-to-risk, position size and evidence.
  `options` is `{ price, atr?, bias?, accountBalance?, riskPercent? }`. A setup with no
  qualifying structure or no usable price is returned with `valid: false` and a reason in
  `scenarios.noTrade`; no price is invented.

## Risk

- `calculateVantagePositionSize(input)` validates account risk inputs and returns units, risk
  amount and risk per unit.
- `calculateVantageRiskReward(input)` validates direction-aware stop and target prices and
  returns risk, reward and their ratio.

## Drawings and annotations

- `buildSupportResistancePlan(context)` creates a horizontal-level plan.
- `VantageDrawingController.apply(chart, plan)` creates drawings; `.remove(chart)` removes only
  the drawings that controller created.
- `VantageAnnotationController.apply(chart, layer, plan)` draws one annotation layer
  (`'structure' | 'liquidity' | 'setup' | 'ict'`); `.remove(chart, layer)` drops exactly that
  layer's drawings, `.remove(chart)` drops all of them, and `.count(layer)` reports how many
  are currently drawn. Drawings are ordinary, selectable chart drawings, so a user can move or
  delete them.
- The terminal wraps that controller in `frontend/modules/annotations.ts`
  (`VantageAnnotations.apply/count/clearLayer/clear`) and keeps a separate
  `VantageDrawingController` for the level-preview tool.

## Validation

`validateVantageBars(bars)` returns `valid`, `closedBars` and a list of timestamp, price, OHLC
and ordering issues.

## Types

`VantageChartContext`, `VantageEvidence`, `VantageAnalysis`, `VantageIndicatorSnapshot`,
`VantageLevel`, `VantageDrawingPlan`, `VantageDataIssue`, `VantageDataValidation`,
`VantageTechnicalSnapshot`, `VantagePositionSizeInput`, `VantagePositionSizeResult`,
`VantageRiskRewardInput`, `VantageRiskRewardResult`, `VantageSwing`, `VantageStructureEvent`,
`VantagePriceZone`, `VantageLiquidityPool`, `VantageDealingRange`, `VantageStructure`,
`VantageSessionDefinition`, `VantageSessionRange`, `VantagePeriodLevels`, `VantageIctLevels`,
`VantageSetupTarget`, `VantageTradeSetup`, `VantageTimeframeFrame`, `VantageTimeframeRead`,
`VantageMultiTimeframeBias`, `VantageAnnotationLayer`, `VantageAnnotationPlan`.

## Application API

The VANTAGE terminal talks to `backend/market-server.mjs`; the routes are documented in
`VANTAGE_ARCHITECTURE_DOCUMENTATION.md` and `VANTAGE_COMPLETE_TECHNICAL_AUDIT.md`. They are
not part of the published package.
