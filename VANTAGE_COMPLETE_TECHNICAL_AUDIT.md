# VANTAGE complete technical audit

## Repository identity

The repository implements Vela, an Apache-2.0 charting library. It is not a VANTAGE
application server, database, authentication service or broker terminal.

## Existing VANTAGE surfaces

- `src/vantage/context.ts` captures chart bars and public chart state defensively.
- `src/vantage/analysis.ts` calculates local deterministic evidence.
- `src/vantage/technical.ts` calculates EMA, RSI, MACD, Bollinger Bands and volume
  context.
- `src/vantage/risk.ts` validates position-size and reward-to-risk inputs.
- `src/vantage/drawings.ts` applies and removes only owned support/resistance drawings.
- `src/vantage/validation.ts` validates OHLC data.
- `playground/vantage-ai.ts` provides a local AI-style demonstration panel.

## Existing charting capabilities

The chart library includes a native renderer, WebGL2 and canvas fallback, workspace
layouts, live provider adapters, replay, indicators, drawing tools, crosshair,
timeframes, persistence and synchronized multi-chart cells.

## Not present

No application backend, user database, broker credential store, autonomous trade
engine, news service, economic-calendar service or MT5 terminal bridge is present.
The repository also intentionally ships no scripting engine implementation.

## Security and safety

VANTAGE calculations remain local and descriptive. Drawing application requires a host
action. No live order execution or broker account access is implemented or enabled.
