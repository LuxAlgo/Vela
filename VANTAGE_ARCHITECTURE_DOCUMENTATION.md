# VANTAGE architecture documentation

## Data flow

1. `captureVantageContext` reads public chart APIs.
2. The returned context contains copied bars and chart state.
3. `validateVantageBars` checks OHLC integrity.
4. `analyzeVantageContext` calculates descriptive trend and technical values.
5. The host may preview a support/resistance drawing plan.
6. `VantageDrawingController` applies or removes drawings only after host approval.

## Module boundaries

The VANTAGE modules belong to the charting library and contain no browser-only,
network, database or broker dependencies. The core remains environment-agnostic.

## Public entry points

Consumers import VANTAGE APIs from `@luxalgo/vela/vantage`. The playground imports
the source entry directly for live development.

## VANTAGE module boundaries

- `frontend/modules/market-provider.ts` adapts the VANTAGE market API to the Vela
  `DataProvider` port.
- `frontend/modules/workspace-manager.ts` owns workspace creation, layout, theme,
  persistence and Vela chart interaction.
- `frontend/modules/ai-analyst.ts` renders deterministic chart analysis.
- `frontend/modules/annotations.ts` translates analysis into explicitly applied Vela
  drawings.
- `frontend/modules/trading-intelligence.ts` contains live watchlist and scanner data
  access.
- `frontend/vantage.ts` composes these modules and owns the shared application shell.

## Safety boundary

Risk calculations do not submit orders. Live order execution, credential storage,
broker account access and autonomous trading require a separate, explicitly
authorized application layer that is outside this repository.
