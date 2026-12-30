# VANTAGE implementation tracker

Every VelaCharts capability is inventoried in `VANTAGE_FEATURE_INVENTORY.md`; this tracker
records implementation and verification status per feature. "Verified" means the check named
in the Verification column was actually run on this branch.

## Intelligence layer (`src/vantage/`)

| Feature | Implementation | Verification | Status |
| --- | --- | --- | --- |
| Chart context capture | Defensive public-API snapshot | `test/vantage-context` | COMPLETE |
| Deterministic market analysis | Trend, evidence, ATR, support, resistance, limitations | `test/vantage-analysis` | COMPLETE |
| EMA 20 and EMA 50 | Deterministic close-series calculation | `test/vantage-technical` | COMPLETE |
| RSI 14 | Wilder-style relative strength | `test/vantage-technical` | COMPLETE |
| MACD | EMA 12/26 line, EMA 9 signal, histogram | `test/vantage-technical` (null before the slow period; sign, signal and histogram identity on a rising series) | COMPLETE |
| Bollinger Bands | 20-bar population standard deviation | `test/vantage-technical` | COMPLETE |
| Volume analysis | Current, 20-bar average and ratio | `test/vantage-technical` | COMPLETE |
| Market structure summary | Recent trend and high/low context | `test/vantage-technical` | COMPLETE |
| OHLC validation | Finite, relationship, duplicate and order checks | `test/vantage-validation` | COMPLETE |
| Drawing preview and ownership | Horizontal levels with explicit apply/remove | `test/vantage-analysis`; browser check of the layer toggle | COMPLETE |
| Position sizing | Account balance, risk percent and unit risk | `test/vantage-risk` | COMPLETE |
| Reward-to-risk | Direction-aware stop and target validation | `test/vantage-risk` | COMPLETE |
| Market structure engine | Confirmed swings, BOS/CHOCH, order blocks, fair value gaps, liquidity pools, sweeps, dealing range | `test/vantage-structure`; browser check of the Structure layer | COMPLETE |
| ICT reference levels | Previous day/week extremes, day open, opening gap, optimal trade entry | `test/vantage-ict`; AI panel table | COMPLETE |
| Session ranges and kill zones | Named IANA timezones, so daylight saving shifts the windows | `test/vantage-ict`; AI panel session line | COMPLETE |
| Multi-timeframe bias | Nine timeframes aggregated into one weighted bias and per-frame reads | `test/vantage-structure`; AI panel MTF table | COMPLETE |
| Trade setup generation | Entry, stop, three targets, reward-to-risk and position size from the captured structure | `test/vantage-setup`; AI panel setup block | COMPLETE |
| Chart annotation layers | Structure, liquidity, setup and ICT drawings toggled from the panel | `VantageAnnotationController`; browser check of toggle on and off | COMPLETE |

## Application (`frontend/`, `backend/`)

| Feature | Implementation | Verification | Status |
| --- | --- | --- | --- |
| Single-window VANTAGE shell | Branded topbar and tool row around the multi-chart workspace | Browser check of the 2×2 terminal | COMPLETE |
| Frontend/backend split | Vite frontend and Node market-data API, proxied under `/api` | `/api/health` returned `{"status":"ok","liveProvider":"Binance","paperTrading":true}` | COMPLETE |
| Realtime market candles | Binance REST history plus backend SSE stream | Browser check: 500 live bars in every cell | COMPLETE |
| Market data API | history, ticker, symbols, info, stream | Direct probes returned real Binance values | COMPLETE |
| Live watchlist | Ticker polling rendered in the intelligence panel | Browser check: five rows with live prices and 24-hour change | COMPLETE |
| Market scanner | Ticker table in the bottom panel | Browser check: four rows with price, 24-hour change and volume | COMPLETE |
| Paper order entry | Manual in-memory paper buy/sell at the live last price, balance-guarded | `POST /api/paper/order` filled 0.001 BTC at the live price and debited the paper balance; ledger reset to `{"balance":100000,"orders":[],"positions":[]}` by restarting the service | COMPLETE |
| Paper positions and fills on the chart | Not implemented | — | NOT IMPLEMENTED |
| Paper journal panel | Reads `/api/paper/account` | Browser check of the Journal tab | COMPLETE |
| Provider adapter | VANTAGE provider with 45m/3h aggregation from a base interval | `test/vantage-market-provider`; live charts load | COMPLETE |
| Modular architecture | Separate AI, annotation, workspace, market-provider and trading-intelligence modules | Typecheck, build and targeted tests | COMPLETE |

## Library capabilities VANTAGE does not surface

These exist and are tested in the library; the terminal does not expose them yet. See the gap
register in `VANTAGE_FEATURE_INVENTORY.md`.

| Feature | Library status | Terminal exposure |
| --- | --- | --- |
| Indicator picker, presets and templates | COMPLETE (`test/classic-indicators`, `test/indicator-presets`) | NOT SURFACED |
| Replay | COMPLETE (`test/replay`, `test/workspace-replay`) | NOT SURFACED |
| Heatmap subsystem | COMPLETE (`test/heatmap`, `test/heatmap-painters`) | NOT SURFACED |
| Compare overlay | COMPLETE (`test/compare-symbol`) | NOT SURFACED |
| Volume profile (VPVR) | COMPLETE (`test/vpvr-profile`) | NOT SURFACED |
| Screenshot capture | COMPLETE (`test/workspace-screenshot`) | NOT SURFACED |
| Object tree and sidebar | COMPLETE (`test/workspace-sidebar`) | OFF BY DEFAULT |
| Binance, Coinbase and Hyperliquid chart providers | COMPLETE (`test/binance-provider`, `test/coinbase-provider`, `test/hyperliquid-provider`) | NOT REGISTERED (the `vantage` provider fronts Binance) |

## Blocked or intentionally absent

| Feature | Why | Status |
| --- | --- | --- |
| AI model orchestration | No model provider contract or credentials in this repository | BLOCKED BY CREDENTIALS |
| News and economic calendar | No data provider contract or keys; the tabs show an explicit empty state | BLOCKED BY CREDENTIALS |
| MT5 terminal integration | A browser chart library has no terminal process bridge | BLOCKED BY EXTERNAL SERVICE |
| Live order execution | Intentionally excluded | BLOCKED BY SAFETY |
| Authentication and database | This repository is a client library plus a stateless market proxy | BLOCKED BY ARCHITECTURE |
| Strategy definition and backtest execution | No strategy schema, fill model or commission model | NOT IMPLEMENTED |
| Alert rules and notifications | No rule engine; the Alerts tab is an explicit empty state | NOT IMPLEMENTED |

## Known limitations

- The bias, structure read and trade setup are deterministic calculations over the bars on
  screen. No model provider is wired in, so nothing here is a forecast or a recommendation.
- Targets are structure-derived levels (dealing-range equilibrium, liquidity pools). When the
  captured series holds no qualifying level a setup is reported as invalid instead of padded
  with invented prices.
- Market data comes from Binance's public API through the local market server. Without
  outbound network access the charts stay empty; nothing is fabricated as a fallback.
- Paper orders live in the market server's memory and reset when it restarts. There is no
  broker connection and no live order execution.
- The provider is registered as `vantage`: the symbol grammar only accepts
  `[A-Za-z0-9_.]` in a `name:SYMBOL` prefix, so a hyphenated provider name resolves to no
  provider and the chart silently loads zero bars.
- Opening the Watchlist or Scanner panel costs one request per symbol per render, and the
  panel re-renders on every chart `load:end` and `market:changed` event. With four cells
  starting at once the preview logged 30 ticker requests in half a second. It is bounded, not
  a runaway loop, but it should be debounced or cached before the watchlist polls on a timer.
