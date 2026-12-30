# VANTAGE remaining tasks

The inventory (`VANTAGE_FEATURE_INVENTORY.md`) lists what exists; this file lists what is left.
Items are ordered by what unblocks the most.

## Surface what the library already has

Each of these is implemented and tested in the library but unreachable from the terminal. See
the gap register in `VANTAGE_FEATURE_INVENTORY.md`.

- Indicator picker, presets and templates in the terminal.
- A replay control, and a Strategy Tester tab that uses it instead of describing it.
- Heatmap, compare overlay, volume profile and screenshot entry points.
- Object tree and data window (the workspace sidebar is off by default).
- Paper fills as chart marks, and modelled paper positions with an unrealised P&L.

## Fix the refresh pattern before adding polling

- The analyst panel and the watchlist re-fetch all their data on every chart `load:end` and
  `market:changed` event: 30 ticker requests in half a second and 49 history requests in seven
  seconds were logged while four cells started. Cache the frames and tickers, debounce the
  panel refresh, and only then add a poll timer.
- The analyst paints once before the first bars arrive and shows "No usable last price is
  available" until the next repaint. Hold the first render until `load:end`.
- Label which timeframe the multi-timeframe bias covers, so a bearish bias next to a bullish
  active-chart structure does not read as a contradiction.
- Key the analyst off the active chart's own data state: a cell that shows "No registered
  provider serves …" currently still gets a bias and MTF table from the market API.

## Requires external credentials or services

- AI model selection, provider fallback and structured orchestration.
- News aggregation, economic calendar and source-attributed fundamental reports.
- MT5 terminal detection, telemetry and trade-journal synchronization.
- Authenticated application backend and persistent database.

## Requires a separate application or host

- Backtest execution with commission, spread and slippage models.
- Alert rules and notifications.
- Detachable host windows and multi-monitor window management.

## Safety boundary

Live order execution remains intentionally unimplemented. Broker credential storage and
automatic trade placement must not be added without an explicit separate design,
authorization and manual approval workflow.

## Manual verification still outstanding

- Mobile and tablet layouts of the terminal.
- Coinbase and Hyperliquid live providers (unit suites pass; no live network run).
