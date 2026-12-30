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
- `src/vantage/structure.ts` reads smart-money structure: swings, break of structure and
  change of character, order blocks, fair value gaps, liquidity pools, sweeps and the
  dealing range.
- `src/vantage/ict.ts` derives ICT reference levels and daylight-saving-aware session
  ranges from named IANA timezones.
- `src/vantage/multitimeframe.ts` aggregates bars across nine timeframes into one bias.
- `src/vantage/setup.ts` turns the structure read into a trade setup with entry, stop,
  targets, reward-to-risk and position size.
- `playground/vantage-ai.ts` provides a local AI-style demonstration panel.
- `frontend/` is the VANTAGE terminal: a 2×2 Vela workspace, an AI Analyst panel that runs
  the modules above, and annotation layers drawn on the chart.

## Existing charting capabilities

The chart library includes a native renderer, WebGL2 and canvas fallback, workspace
layouts, live provider adapters, replay, indicators, drawing tools, crosshair,
timeframes, persistence and synchronized multi-chart cells.

## Not present

No user database, authentication service, broker credential store, autonomous trade
engine, news service, economic-calendar service or MT5 terminal bridge is present.
The market server in `backend/` is a read-through proxy for Binance's public data plus an
in-memory paper ledger — it holds no credentials and no persistent state. The repository
also intentionally ships no scripting engine implementation.

## Security and safety

VANTAGE calculations remain local and descriptive. Drawing application requires a host
action. No live order execution or broker account access is implemented or enabled.
