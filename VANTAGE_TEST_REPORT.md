# VANTAGE test report

Results on this branch, run from the repository root.

## The four-way gate

| Check | Command | Result |
| --- | --- | --- |
| Tests | `npm run test` | 320 files, 4,026 tests passed (137.2 s) |
| Types | `npm run typecheck` | clean |
| Lint | `npm run lint` | clean; stylelint reports 54 files clean and 35 files with no new violations against the 151-entry baseline |
| Build | `npx tsup` | clean: ESM and CJS bundles plus every declaration file |

`npm run build:vantage` also passes (Vite production build of the terminal, with the usual
"chunk larger than 500 kB" warning).

**Environment note.** `npm run build` fails in this sandbox with
`ERR_WORKER_OUT_OF_MEMORY` during the declaration step unless the worker heap is raised:
`NODE_OPTIONS=--max-old-space-size=6144 npx tsup`. The bundle step itself succeeds at the
default size; the dts worker is what runs out. This is a sandbox memory limit, not a code
defect.

## Targeted VANTAGE tests

`npx vitest run test/vantage-*.test.ts` covers the intelligence layer:

- `test/vantage-context` — defensive capture, bar copies, chart state.
- `test/vantage-analysis` — trend, evidence, ATR, support/resistance, drawing plans.
- `test/vantage-technical` — EMA, RSI, MACD (null before the slow period; sign, signal and
  histogram identity on a rising series), Bollinger Bands, volume ratio, structure summary.
- `test/vantage-validation` — OHLC integrity and ordering issues.
- `test/vantage-structure` — swings, BOS/CHOCH, order blocks, fair value gaps, liquidity
  pools, sweeps, dealing range, multi-timeframe bias.
- `test/vantage-ict` — previous day/week levels, day open, opening gap, optimal trade entry,
  DST-aware session ranges.
- `test/vantage-setup` — entry, stop, targets, reward-to-risk, sizing, invalid-setup paths.
- `test/vantage-risk` — position size and direction-aware risk/reward validation.
- `test/vantage-market-provider` — the `vantage` provider name, timeframe normalisation and
  45m/3h aggregation.
- `test/vantage-trading-intelligence` — watchlist ticker fetching.

## Live stack probes

Run against the sandbox stack (frontend on port 3000, market server on 5191 inside the same
container):

| Probe | Result |
| --- | --- |
| `GET /api/health` | `{"status":"ok","liveProvider":"Binance","paperTrading":true}` |
| `GET /api/market/history?symbol=BTCUSDT&interval=60&limit=3` | three real hourly bars |
| `GET /api/market/ticker?symbol=BTCUSDT` | live price, bid, ask, 24-hour change and volume |
| `GET /api/market/symbols` | symbol list |
| `GET /api/market/info?symbol=BTCUSDT` | tick size, session, timezone |
| `POST /api/paper/order` (0.001 BTC buy) | filled at the live last price; balance debited from 100,000 to 99,951.22 |
| `GET /api/paper/account` after a service restart | `{"balance":100000,"orders":[],"positions":[]}` |

## Browser checks

Driven in the preview against the live stack:

- Terminal renders the topbar, tool row, 2×2 grid and intelligence panel; every cell loads
  500 bars.
- Analyst panel computes a bias, structure, ATR, RSI, range position, a trade setup with
  reward-to-risk, and a nine-row multi-timeframe table.
- Structure layer toggles annotations on and off.
- Watchlist shows five symbols with live prices and 24-hour change.
- Market Scanner shows a symbol, price, 24-hour change and volume table.
- Journal shows the paper balance and filled-order count, with the "paper only" notice.
- Timeframe switch to 4H reloads data and the selector follows the active cell.

## Observed during these checks

- The preview logged 30 `/api/market/ticker` requests in half a second while four cells were
  starting, and 49 `/api/market/history` requests in seven seconds once the analyst panel
  began computing its nine-timeframe bias. Both are bounded (one burst per chart event, not a
  runaway loop), but the panel re-renders on every chart `load:end` and `market:changed`
  event, so each re-render repeats its data loads. Caching or debouncing the panel refresh is
  the obvious follow-up.
- On a fresh page load the analyst can paint once before the first bars arrive, showing
  "No usable last price is available" until the next `load:end` repaint. It resolves itself,
  but the empty first paint is visible.
- The panel shows the nine-timeframe bias next to the active chart's structure trend without
  labelling which timeframe each covers, so "BEARISH bias" can sit beside
  "Structure: bullish" and look contradictory. Both are correct for their own scope.
- A cell whose symbol the workspace rejects (`BTCUSD` shows "No registered provider serves
  BTCUSD (registered: vantage)") still produced a bias and a nine-row MTF table in the analyst
  panel, because the frames come from `/api/market/history` rather than from the chart. The
  panel and the chart disagree in that state.
