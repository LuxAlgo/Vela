# VANTAGE remaining tasks

## Requires external credentials or services

- AI model selection, provider fallback and structured orchestration.
- News aggregation, economic calendar and source-attributed fundamental reports.
- MT5 terminal detection, telemetry and trade-journal synchronization.
- Authenticated application backend and persistent database.

## Requires a separate application or host

- Paper trading ledger and replay engine.
- Backtest execution, commission, spread and slippage models.
- Dashboard sections for watchlists, scanner, news and journaling.
- Notifications and detachable host windows.
- Multi-monitor window management.

## Safety boundary

Live order execution remains intentionally unimplemented. Broker credential storage
and automatic trade placement must not be added without an explicit separate design,
authorization and manual approval workflow.

## Manual verification

- Confirm the complete 2×2 workspace renders in a real browser.
- Confirm symbol switching and timeframe switching update live candles.
- Confirm watchlist, AI analysis and paper order controls react correctly.
- Confirm mobile and tablet layouts.
