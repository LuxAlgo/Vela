# VANTAGE API documentation

## Context

- `captureVantageContext(chart, options)` captures a defensive chart snapshot.
- `VantageChartContext` contains market, provider, symbol facts, visible range,
  replay, bars, indicators, drawings, scene and data-window state.

## Analysis

- `analyzeVantageContext(context)` returns direction, evidence, support, resistance,
  ATR-style volatility, technical values and limitations.
- `analyzeVantageTechnical(bars)` returns EMA, RSI, MACD, Bollinger Bands, volume and
  structure values.

## Data validation

`validateVantageBars(bars)` returns `valid`, `closedBars` and a list of timestamp,
price, OHLC and ordering issues.

## Drawings

`buildSupportResistancePlan(context)` creates a level plan.
`VantageDrawingController.apply(chart, plan)` creates horizontal drawings.
`VantageDrawingController.remove(chart)` removes only drawings created by that
controller.

## Risk

- `calculateVantagePositionSize(input)` validates account risk inputs and returns units,
  risk amount and risk per unit.
- `calculateVantageRiskReward(input)` validates direction-aware stop and target prices
  and returns risk, reward and their ratio.

All functions are deterministic and make no network or broker calls.
